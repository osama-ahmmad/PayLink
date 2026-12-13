import { Logger } from '@nestjs/common';
import * as net from 'node:net';
import type {
  NotificationBrokerConsumeOptions,
  NotificationBrokerMessage,
  NotificationEventBroker,
} from '../interfaces/notification-events.interface.js';

type RespValue = string | number | null | RespValue[];

export interface RedisStreamsBrokerConfig {
  readonly redisUrl: string;
  readonly streamKey?: string;
  readonly consumerGroup?: string;
  readonly consumerName?: string;
  readonly connectTimeoutMs?: number;
}

const DEFAULT_STREAM_KEY = 'paylink:notifications:events';
const DEFAULT_CONSUMER_GROUP = 'paylink-notification-workers';
const DEFAULT_CONNECT_TIMEOUT_MS = 5_000;

function encodeRespCommand(args: string[]): Buffer {
  const parts: string[] = [`*${args.length}\r\n`];
  for (const arg of args) {
    const byteLength = Buffer.byteLength(arg, 'utf8');
    parts.push(`$${byteLength}\r\n${arg}\r\n`);
  }
  return Buffer.from(parts.join(''), 'utf8');
}

function parseRespValue(
  buffer: Buffer,
  offset: number,
): { value: RespValue; nextOffset: number } | null {
  if (offset >= buffer.length) {
    return null;
  }

  const prefix = String.fromCharCode(buffer[offset]!);
  const crlfIndex = buffer.indexOf('\r\n', offset);
  if (crlfIndex === -1) {
    return null;
  }

  if (prefix === '+' || prefix === '-' || prefix === ':') {
    const line = buffer.toString('utf8', offset + 1, crlfIndex);
    if (prefix === '-') {
      throw new Error(`Redis error: ${line}`);
    }
    if (prefix === ':') {
      return { value: Number(line), nextOffset: crlfIndex + 2 };
    }
    return { value: line, nextOffset: crlfIndex + 2 };
  }

  if (prefix === '$') {
    const length = Number(buffer.toString('utf8', offset + 1, crlfIndex));
    if (length === -1) {
      return { value: null, nextOffset: crlfIndex + 2 };
    }
    const bodyStart = crlfIndex + 2;
    const bodyEnd = bodyStart + length;
    if (buffer.length < bodyEnd + 2) {
      return null;
    }
    return {
      value: buffer.toString('utf8', bodyStart, bodyEnd),
      nextOffset: bodyEnd + 2,
    };
  }

  if (prefix === '*') {
    const count = Number(buffer.toString('utf8', offset + 1, crlfIndex));
    if (count === -1) {
      return { value: null, nextOffset: crlfIndex + 2 };
    }
    const items: RespValue[] = [];
    let cursor = crlfIndex + 2;
    for (let i = 0; i < count; i++) {
      const parsed = parseRespValue(buffer, cursor);
      if (!parsed) {
        return null;
      }
      items.push(parsed.value);
      cursor = parsed.nextOffset;
    }
    return { value: items, nextOffset: cursor };
  }

  throw new Error(`Unexpected RESP prefix: ${prefix}`);
}

/**
 * Lightweight, zero-dependency Redis Streams broker client over TCP/RESP2
 * (`XADD`, `XGROUP CREATE ... MKSTREAM`, `XREADGROUP`, `XACK`, `PING`).
 *
 * Selected in ADR-002 for PayLink Phase 2 asynchronous event-driven delivery.
 */
export class RedisStreamsNotificationBroker implements NotificationEventBroker {
  readonly name = 'redis-streams';
  private readonly logger = new Logger(RedisStreamsNotificationBroker.name);
  private readonly host: string;
  private readonly port: number;
  private readonly password?: string;
  private readonly streamKey: string;
  private readonly consumerGroup: string;
  private readonly consumerName: string;
  private readonly connectTimeoutMs: number;
  private groupInitialized = false;

  constructor(config: RedisStreamsBrokerConfig) {
    const parsed = new URL(config.redisUrl);
    this.host = parsed.hostname || '127.0.0.1';
    this.port = parsed.port ? Number(parsed.port) : 6379;
    this.password = parsed.password
      ? decodeURIComponent(parsed.password)
      : undefined;
    this.streamKey = config.streamKey ?? DEFAULT_STREAM_KEY;
    this.consumerGroup = config.consumerGroup ?? DEFAULT_CONSUMER_GROUP;
    this.consumerName =
      config.consumerName ?? `worker-${process.pid}-${Date.now()}`;
    this.connectTimeoutMs =
      config.connectTimeoutMs ?? DEFAULT_CONNECT_TIMEOUT_MS;
  }

  async publish(message: NotificationBrokerMessage): Promise<string> {
    const serialized = JSON.stringify(message);
    const id = await this.sendCommand([
      'XADD',
      this.streamKey,
      '*',
      'eventType',
      message.eventType,
      'outboxEventId',
      message.outboxEventId,
      'data',
      serialized,
    ]);
    return String(id);
  }

  async consume(
    handler: (message: NotificationBrokerMessage) => Promise<void>,
    options?: NotificationBrokerConsumeOptions,
  ): Promise<number> {
    await this.ensureConsumerGroup();
    const count = Math.max(1, options?.maxMessages ?? 50);
    const blockMs = options?.blockMs;

    // 1. Reclaim any pending unacknowledged entries for this consumer first (crash recovery)
    let processed = await this.readAndAck(handler, '0', count);
    if (processed >= count) {
      return processed;
    }

    // 2. Read new entries from the consumer group
    const remaining = count - processed;
    processed += await this.readAndAck(handler, '>', remaining, blockMs);
    return processed;
  }

  async isReady(): Promise<boolean> {
    try {
      const pong = await this.sendCommand(['PING']);
      return pong === 'PONG';
    } catch {
      return false;
    }
  }

  async close(): Promise<void> {
    // Connections are short-lived per command for clean resilience across restarts
  }

  private async ensureConsumerGroup(): Promise<void> {
    if (this.groupInitialized) {
      return;
    }
    try {
      await this.sendCommand([
        'XGROUP',
        'CREATE',
        this.streamKey,
        this.consumerGroup,
        '0',
        'MKSTREAM',
      ]);
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      if (!msg.includes('BUSYGROUP')) {
        throw error;
      }
    }
    this.groupInitialized = true;
  }

  private async readAndAck(
    handler: (message: NotificationBrokerMessage) => Promise<void>,
    streamPosition: '0' | '>',
    count: number,
    blockMs?: number,
  ): Promise<number> {
    const args = [
      'XREADGROUP',
      'GROUP',
      this.consumerGroup,
      this.consumerName,
      'COUNT',
      String(count),
    ];
    if (blockMs !== undefined && blockMs > 0 && streamPosition === '>') {
      args.push('BLOCK', String(blockMs));
    }
    args.push('STREAMS', this.streamKey, streamPosition);

    const response = await this.sendCommand(args);
    if (!Array.isArray(response) || response.length === 0) {
      return 0;
    }

    let processed = 0;
    for (const streamEntry of response) {
      if (!Array.isArray(streamEntry) || streamEntry.length < 2) {
        continue;
      }
      const messages = streamEntry[1];
      if (!Array.isArray(messages)) {
        continue;
      }
      for (const entry of messages) {
        if (!Array.isArray(entry) || entry.length < 2) {
          continue;
        }
        const messageId = String(entry[0]);
        const fields = entry[1];
        if (!Array.isArray(fields)) {
          continue;
        }
        let rawData: string | null = null;
        for (let i = 0; i < fields.length - 1; i += 2) {
          if (String(fields[i]) === 'data') {
            rawData = String(fields[i + 1]);
            break;
          }
        }
        if (!rawData) {
          this.logger.warn(
            `Skipping malformed Redis stream message ${messageId} missing data field`,
          );
          await this.sendCommand([
            'XACK',
            this.streamKey,
            this.consumerGroup,
            messageId,
          ]);
          continue;
        }

        const parsed = JSON.parse(rawData) as NotificationBrokerMessage;
        await handler({ ...parsed, messageId });
        await this.sendCommand([
          'XACK',
          this.streamKey,
          this.consumerGroup,
          messageId,
        ]);
        processed += 1;
      }
    }

    return processed;
  }

  private async sendCommand(args: string[]): Promise<RespValue> {
    return new Promise<RespValue>((resolve, reject) => {
      const socket = net.createConnection({
        host: this.host,
        port: this.port,
      });

      let settled = false;
      let buffer = Buffer.alloc(0);
      let awaitingAuth = Boolean(this.password);

      const finish = (err: Error | null, result?: RespValue) => {
        if (settled) {
          return;
        }
        settled = true;
        socket.destroy();
        if (err) {
          reject(err);
        } else {
          resolve(result ?? null);
        }
      };

      socket.setTimeout(this.connectTimeoutMs, () => {
        finish(
          new Error(
            `Redis command timed out after ${this.connectTimeoutMs}ms (${this.host}:${this.port})`,
          ),
        );
      });

      socket.on('error', (err) => finish(err));

      socket.on('connect', () => {
        if (awaitingAuth && this.password) {
          socket.write(encodeRespCommand(['AUTH', this.password]));
        } else {
          socket.write(encodeRespCommand(args));
        }
      });

      socket.on('data', (chunk: Buffer) => {
        buffer = Buffer.concat([buffer, chunk]);
        try {
          const parsed = parseRespValue(buffer, 0);
          if (!parsed) {
            return;
          }
          buffer = buffer.subarray(parsed.nextOffset);
          if (awaitingAuth) {
            awaitingAuth = false;
            socket.write(encodeRespCommand(args));
            return;
          }
          finish(null, parsed.value);
        } catch (err) {
          finish(err instanceof Error ? err : new Error(String(err)));
        }
      });
    });
  }
}
