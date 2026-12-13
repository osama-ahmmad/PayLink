import * as net from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { NotificationChannel } from '../../../../common/enums/domain.enums.js';
import { NOTIFICATION_EVENT_TYPES } from '../interfaces/notification-events.interface.js';
import { RedisStreamsNotificationBroker } from './redis-streams-notification.broker.js';

function startFakeRespServer(): Promise<{
  port: number;
  receivedCommands: string[][];
  close: () => Promise<void>;
}> {
  const receivedCommands: string[][] = [];
  const storedEntries: Array<{ id: string; fields: string[] }> = [];
  let seq = 0;

  return new Promise((resolve) => {
    const server = net.createServer((socket) => {
      let buf = '';
      socket.on('data', (chunk) => {
        buf += chunk.toString('utf8');
        while (buf.length > 0) {
          const lines = buf.split('\r\n');
          if (!lines[0]?.startsWith('*')) {
            break;
          }
          const argc = Number(lines[0].slice(1));
          const neededLines = 1 + argc * 2 + 1;
          if (lines.length < neededLines) {
            break;
          }
          const args: string[] = [];
          for (let i = 0; i < argc; i++) {
            args.push(lines[2 + i * 2] ?? '');
          }
          buf = lines.slice(1 + argc * 2).join('\r\n');
          receivedCommands.push(args);

          const cmd = args[0]?.toUpperCase();
          if (cmd === 'PING') {
            socket.write('+PONG\r\n');
          } else if (cmd === 'XADD') {
            const id = `1700000000000-${++seq}`;
            storedEntries.push({ id, fields: args.slice(3) });
            socket.write(`$${id.length}\r\n${id}\r\n`);
          } else if (cmd === 'XGROUP') {
            socket.write('+OK\r\n');
          } else if (cmd === 'XREADGROUP') {
            const pos = args[args.length - 1];
            if (pos === '0' || storedEntries.length === 0) {
              socket.write('*-1\r\n');
            } else {
              const entry = storedEntries.shift()!;
              const streamKey = args[args.length - 2] ?? 'stream';
              const fieldChunks = entry.fields
                .map((f) => `$${Buffer.byteLength(f, 'utf8')}\r\n${f}\r\n`)
                .join('');
              const resp =
                `*1\r\n*2\r\n$${streamKey.length}\r\n${streamKey}\r\n` +
                `*1\r\n*2\r\n$${entry.id.length}\r\n${entry.id}\r\n` +
                `*${entry.fields.length}\r\n${fieldChunks}`;
              socket.write(resp);
            }
          } else if (cmd === 'XACK') {
            socket.write(':1\r\n');
          } else {
            socket.write('+OK\r\n');
          }
        }
      });
    });

    server.listen(0, '127.0.0.1', () => {
      const addr = server.address() as net.AddressInfo;
      resolve({
        port: addr.port,
        receivedCommands,
        close: () =>
          new Promise<void>((res) => {
            server.close(() => res());
          }),
      });
    });
  });
}

describe('RedisStreamsNotificationBroker (RESP2 TCP integration)', () => {
  let closeServer: (() => Promise<void>) | null = null;

  afterEach(async () => {
    if (closeServer) {
      await closeServer();
      closeServer = null;
    }
  });

  it('executes PING, XADD, XGROUP CREATE, XREADGROUP, and XACK over TCP', async () => {
    const server = await startFakeRespServer();
    closeServer = server.close;

    const broker = new RedisStreamsNotificationBroker({
      redisUrl: `redis://127.0.0.1:${server.port}`,
      streamKey: 'test:notifications',
      consumerGroup: 'test-group',
      consumerName: 'test-worker-1',
    });

    expect(await broker.isReady()).toBe(true);

    const streamId = await broker.publish({
      outboxEventId: '42',
      aggregateType: 'Payment',
      aggregateId: '101',
      eventType: NOTIFICATION_EVENT_TYPES.PAYMENT_COMPLETED,
      payload: {
        recipientUserId: '10',
        paymentId: '101',
        channel: NotificationChannel.SMS,
        destination: '+201001234567',
        messageBody: 'Payment completed via Redis Streams',
        eventType: NOTIFICATION_EVENT_TYPES.PAYMENT_COMPLETED,
      },
      occurredAt: '2026-12-13T12:00:00.000Z',
    });
    expect(streamId).toBe('1700000000000-1');

    const consumed: string[] = [];
    const count = await broker.consume(async (msg) => {
      consumed.push(`${msg.outboxEventId}:${msg.payload.messageBody}`);
    });

    expect(count).toBe(1);
    expect(consumed).toEqual(['42:Payment completed via Redis Streams']);

    const commandNames = server.receivedCommands.map((c) => c[0]);
    expect(commandNames).toContain('PING');
    expect(commandNames).toContain('XADD');
    expect(commandNames).toContain('XGROUP');
    expect(commandNames).toContain('XREADGROUP');
    expect(commandNames).toContain('XACK');

    await broker.close();
  });
});
