import { Logger } from '@nestjs/common';
import * as net from 'node:net';

type RespValue = string | number | null | RespValue[];

export interface RedisStreamsClientConfig {
  readonly redisUrl: string;
  readonly streamKey: string;
  readonly consumerGroup: string;
  readonly consumerName?: string;
  readonly connectTimeoutMs?: number;
  /**
   * Optional idle threshold (ms) for reclaiming stale pending entries left by
   * other consumers in the same consumer group via `XAUTOCLAIM` (Redis 6.2+).
   */
  readonly claimIdleTimeMs?: number;
}

export interface RedisStreamMessage<T> {
  readonly messageId: string;
  readonly eventType: string;
  readonly payload: T;
  readonly fields: Readonly<Record<string, string>>;
}

export interface RedisStreamConsumeOptions {
  readonly maxMessages?: number;
  readonly blockMs?: number;
  readonly claimIdleTimeMs?: number;
  /**
   * When true, handler failures leave the failing entry unacknowledged in the
   * consumer group's PEL, invoke `onError` (if supplied), and continue
   * processing subsequent entries in the same batch without head-of-line blocking.
   */
  readonly continueOnError?: boolean;
  readonly onError?: (
    message: RedisStreamMessage<unknown>,
    error: unknown,
  ) => void;
}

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
 * Domain-agnostic, zero-dependency Redis Streams transport client over
 * TCP/RESP2 (`PING`, `AUTH`, `XADD`, `XGROUP CREATE ... MKSTREAM`,
 * `XREADGROUP`, `XAUTOCLAIM`, `XACK`).
 *
 * Shared infrastructure under `common/broker/` used by both Notifications and
 * Reconciliation without coupling either domain module to the other.
 */
export class RedisStreamsClient {
  private readonly logger = new Logger(RedisStreamsClient.name);
  private readonly host: string;
  private readonly port: number;
  private readonly password?: string;
  private readonly streamKey: string;
  private readonly consumerGroup: string;
  private readonly consumerName: string;
  private readonly connectTimeoutMs: number;
  private readonly claimIdleTimeMs?: number;
  private groupInitialized = false;

  constructor(config: RedisStreamsClientConfig) {
    const parsed = new URL(config.redisUrl);
    this.host = parsed.hostname || '127.0.0.1';
    this.port = parsed.port ? Number(parsed.port) : 6379;
    this.password = parsed.password
      ? decodeURIComponent(parsed.password)
      : undefined;
    this.streamKey = config.streamKey;
    this.consumerGroup = config.consumerGroup;
    this.consumerName =
      config.consumerName ?? `worker-${process.pid}-${Date.now()}`;
    this.connectTimeoutMs =
      config.connectTimeoutMs ?? DEFAULT_CONNECT_TIMEOUT_MS;
    this.claimIdleTimeMs = config.claimIdleTimeMs;
  }

  getStreamKey(): string {
    return this.streamKey;
  }

  getConsumerGroup(): string {
    return this.consumerGroup;
  }

  getConsumerName(): string {
    return this.consumerName;
  }

  async publish(
    eventType: string,
    payload: unknown,
    extraFields?: Record<string, string>,
  ): Promise<string> {
    const serialized = JSON.stringify(payload);
    const args: string[] = [
      'XADD',
      this.streamKey,
      '*',
      'eventType',
      eventType,
    ];
    if (extraFields) {
      for (const [key, value] of Object.entries(extraFields)) {
        if (key === 'eventType' || key === 'data') {
          continue;
        }
        args.push(key, value);
      }
    }
    args.push('data', serialized);

    const id = await this.sendCommand(args);
    return String(id);
  }

  async ensureConsumerGroup(): Promise<void> {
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

  async consume<T>(
    handler: (message: RedisStreamMessage<T>) => Promise<void>,
    options?: RedisStreamConsumeOptions,
  ): Promise<number> {
    await this.ensureConsumerGroup();
    const count = Math.max(1, options?.maxMessages ?? 50);
    const blockMs = options?.blockMs;
    const effectiveClaimIdleMs =
      options?.claimIdleTimeMs ?? this.claimIdleTimeMs;

    // 1. Reclaim any pending unacknowledged entries owned by this consumer first (crash recovery)
    let processed = await this.readAndProcess(
      handler,
      '0',
      count,
      undefined,
      options,
    );
    if (processed >= count) {
      return processed;
    }

    // 2. Optionally reclaim stale pending entries left behind by other crashed consumers
    if (effectiveClaimIdleMs !== undefined && effectiveClaimIdleMs >= 0) {
      const remainingForClaim = count - processed;
      processed += await this.autoClaimAndProcess(
        handler,
        effectiveClaimIdleMs,
        remainingForClaim,
        options,
      );
      if (processed >= count) {
        return processed;
      }
    }

    // 3. Read new entries from the consumer group
    const remaining = count - processed;
    processed += await this.readAndProcess(
      handler,
      '>',
      remaining,
      blockMs,
      options,
    );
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

  async sendCommand(args: string[]): Promise<RespValue> {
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

  private async readAndProcess<T>(
    handler: (message: RedisStreamMessage<T>) => Promise<void>,
    streamPosition: '0' | '>',
    count: number,
    blockMs?: number,
    options?: RedisStreamConsumeOptions,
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
      processed += await this.processRawEntries(messages, handler, options);
    }

    return processed;
  }

  private async autoClaimAndProcess<T>(
    handler: (message: RedisStreamMessage<T>) => Promise<void>,
    minIdleTimeMs: number,
    count: number,
    options?: RedisStreamConsumeOptions,
  ): Promise<number> {
    const response = await this.sendCommand([
      'XAUTOCLAIM',
      this.streamKey,
      this.consumerGroup,
      this.consumerName,
      String(minIdleTimeMs),
      '0-0',
      'COUNT',
      String(count),
    ]);

    if (!Array.isArray(response) || response.length < 2) {
      return 0;
    }
    const reclaimedEntries = response[1];
    if (!Array.isArray(reclaimedEntries) || reclaimedEntries.length === 0) {
      return 0;
    }

    return this.processRawEntries(reclaimedEntries, handler, options);
  }

  private async processRawEntries<T>(
    entries: RespValue[],
    handler: (message: RedisStreamMessage<T>) => Promise<void>,
    options?: RedisStreamConsumeOptions,
  ): Promise<number> {
    let processed = 0;

    for (const entry of entries) {
      if (!Array.isArray(entry) || entry.length < 2) {
        continue;
      }
      const messageId = String(entry[0]);
      const rawFields = entry[1];
      if (!Array.isArray(rawFields)) {
        continue;
      }

      const fields: Record<string, string> = {};
      for (let i = 0; i < rawFields.length - 1; i += 2) {
        fields[String(rawFields[i])] = String(rawFields[i + 1]);
      }

      const rawData = fields.data;
      if (!rawData) {
        this.logger.warn(
          `Skipping malformed Redis stream message ${messageId} on ${this.streamKey} missing data field`,
        );
        await this.ack(messageId);
        continue;
      }

      let parsedPayload: T;
      try {
        parsedPayload = JSON.parse(rawData) as T;
      } catch (parseError) {
        this.logger.warn(
          `Skipping malformed JSON in Redis stream message ${messageId} on ${this.streamKey}: ${parseError instanceof Error ? parseError.message : 'parse error'}`,
        );
        await this.ack(messageId);
        continue;
      }

      const message: RedisStreamMessage<T> = {
        messageId,
        eventType: fields.eventType ?? '',
        payload: parsedPayload,
        fields,
      };

      try {
        await handler(message);
        await this.ack(messageId);
        processed += 1;
      } catch (handlerError) {
        if (options?.continueOnError) {
          options.onError?.(message, handlerError);
          continue;
        }
        throw handlerError;
      }
    }

    return processed;
  }

  private async ack(messageId: string): Promise<void> {
    await this.sendCommand([
      'XACK',
      this.streamKey,
      this.consumerGroup,
      messageId,
    ]);
  }
}
