import * as net from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { RedisStreamsClient } from './redis-streams.client.js';

interface StoredEntry {
  id: string;
  fields: string[];
  owner: string | null;
  acked: boolean;
}

function encodeBulk(value: string): string {
  return `$${Buffer.byteLength(value, 'utf8')}\r\n${value}\r\n`;
}

function encodeEntry(entry: StoredEntry): string {
  const fields = entry.fields.map((f) => encodeBulk(f)).join('');
  return `*2\r\n${encodeBulk(entry.id)}*${entry.fields.length}\r\n${fields}`;
}

function startStatefulFakeRespServer(options?: {
  failXadd?: boolean;
  busyGroup?: boolean;
}): Promise<{
  port: number;
  receivedCommands: string[][];
  entries: StoredEntry[];
  setFailXadd: (fail: boolean) => void;
  close: () => Promise<void>;
}> {
  const receivedCommands: string[][] = [];
  const entries: StoredEntry[] = [];
  let seq = 0;
  let failXadd = options?.failXadd ?? false;
  let groupCreated = options?.busyGroup ?? false;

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
            if (failXadd) {
              socket.write('-ERR simulated broker write failure\r\n');
              continue;
            }
            const id = `1700000000000-${++seq}`;
            entries.push({
              id,
              fields: args.slice(3),
              owner: null,
              acked: false,
            });
            socket.write(encodeBulk(id));
          } else if (cmd === 'XGROUP') {
            if (groupCreated) {
              socket.write('-BUSYGROUP Consumer Group name already exists\r\n');
            } else {
              groupCreated = true;
              socket.write('+OK\r\n');
            }
          } else if (cmd === 'XREADGROUP') {
            const consumer = args[3] ?? 'unknown';
            const countIdx = args.indexOf('COUNT');
            const count = countIdx >= 0 ? Number(args[countIdx + 1]) : 10;
            const streamKey = args[args.length - 2] ?? 'stream';
            const pos = args[args.length - 1];

            let matched: StoredEntry[] = [];
            if (pos === '0') {
              matched = entries
                .filter((e) => !e.acked && e.owner === consumer)
                .slice(0, count);
            } else {
              matched = entries
                .filter((e) => !e.acked && e.owner === null)
                .slice(0, count);
              for (const entry of matched) {
                entry.owner = consumer;
              }
            }

            if (matched.length === 0) {
              socket.write('*-1\r\n');
            } else {
              const items = matched.map((e) => encodeEntry(e)).join('');
              const resp =
                `*1\r\n*2\r\n${encodeBulk(streamKey)}` +
                `*${matched.length}\r\n${items}`;
              socket.write(resp);
            }
          } else if (cmd === 'XAUTOCLAIM') {
            const consumer = args[3] ?? 'unknown';
            const countIdx = args.indexOf('COUNT');
            const count = countIdx >= 0 ? Number(args[countIdx + 1]) : 10;

            const reclaimed = entries
              .filter(
                (e) => !e.acked && e.owner !== null && e.owner !== consumer,
              )
              .slice(0, count);
            for (const entry of reclaimed) {
              entry.owner = consumer;
            }

            const items = reclaimed.map((e) => encodeEntry(e)).join('');
            const resp =
              `*3\r\n${encodeBulk('0-0')}` +
              `*${reclaimed.length}\r\n${items}` +
              `*0\r\n`;
            socket.write(resp);
          } else if (cmd === 'XACK') {
            const id = args[3];
            const found = entries.find((e) => e.id === id);
            if (found) {
              found.acked = true;
              socket.write(':1\r\n');
            } else {
              socket.write(':0\r\n');
            }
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
        entries,
        setFailXadd: (fail: boolean) => {
          failXadd = fail;
        },
        close: () =>
          new Promise<void>((res) => {
            server.close(() => res());
          }),
      });
    });
  });
}

describe('RedisStreamsClient (shared domain-agnostic RESP2 transport)', () => {
  let closeServer: (() => Promise<void>) | null = null;

  afterEach(async () => {
    if (closeServer) {
      await closeServer();
      closeServer = null;
    }
  });

  it('publishes with XADD, creates consumer group (tolerating BUSYGROUP), consumes via XREADGROUP, and XACKs only after handler resolves', async () => {
    const server = await startStatefulFakeRespServer({ busyGroup: true });
    closeServer = server.close;

    const client = new RedisStreamsClient({
      redisUrl: `redis://127.0.0.1:${server.port}`,
      streamKey: 'paylink:shared:test',
      consumerGroup: 'shared-group',
      consumerName: 'worker-a',
    });

    expect(await client.isReady()).toBe(true);

    const streamId = await client.publish(
      'sample.event',
      { hello: 'world' },
      { eventId: 'evt-1' },
    );
    expect(streamId).toBe('1700000000000-1');

    const received: Array<{ id: string; eventType: string; hello: string }> =
      [];
    const processed = await client.consume<{ hello: string }>(async (msg) => {
      received.push({
        id: msg.messageId,
        eventType: msg.eventType,
        hello: msg.payload.hello,
      });
    });

    expect(processed).toBe(1);
    expect(received).toEqual([
      { id: '1700000000000-1', eventType: 'sample.event', hello: 'world' },
    ]);
    expect(server.entries[0]?.acked).toBe(true);
    await client.close();
  });

  it('does NOT XACK when handler throws and recovers the pending entry on restart (same consumer via 0 and new consumer via XAUTOCLAIM)', async () => {
    const server = await startStatefulFakeRespServer();
    closeServer = server.close;

    const worker1 = new RedisStreamsClient({
      redisUrl: `redis://127.0.0.1:${server.port}`,
      streamKey: 'paylink:shared:recovery',
      consumerGroup: 'recovery-group',
      consumerName: 'worker-1',
    });

    await worker1.publish('test.recover', { seq: 1 });
    await worker1.publish('test.recover', { seq: 2 });

    // Worker 1 reads msg 1 -> throws before ACK (simulates crash/transient failure)
    await expect(
      worker1.consume<{ seq: number }>(
        async () => {
          throw new Error('Transient downstream error');
        },
        { maxMessages: 1 },
      ),
    ).rejects.toThrow('Transient downstream error');

    expect(server.entries[0]?.acked).toBe(false);
    expect(server.entries[0]?.owner).toBe('worker-1');

    // Restarted Worker 1 (same consumerName) reclaims msg 1 via XREADGROUP ... 0
    const seenByRestartedSameConsumer: number[] = [];
    const recoveredSame = await worker1.consume<{ seq: number }>(
      async (msg) => {
        seenByRestartedSameConsumer.push(msg.payload.seq);
      },
      { maxMessages: 1 },
    );
    expect(recoveredSame).toBe(1);
    expect(seenByRestartedSameConsumer).toEqual([1]);
    expect(server.entries[0]?.acked).toBe(true);

    // Worker 1 reads msg 2 -> fails before ACK
    await expect(
      worker1.consume<{ seq: number }>(
        async () => {
          throw new Error('Crash before ACK');
        },
        { maxMessages: 1 },
      ),
    ).rejects.toThrow('Crash before ACK');
    expect(server.entries[1]?.acked).toBe(false);

    // Worker 2 (different consumerName) reclaims msg 2 via XAUTOCLAIM
    const worker2 = new RedisStreamsClient({
      redisUrl: `redis://127.0.0.1:${server.port}`,
      streamKey: 'paylink:shared:recovery',
      consumerGroup: 'recovery-group',
      consumerName: 'worker-2',
      claimIdleTimeMs: 0,
    });

    const seenByWorker2: number[] = [];
    const recoveredByPeer = await worker2.consume<{ seq: number }>(
      async (msg) => {
        seenByWorker2.push(msg.payload.seq);
      },
      { maxMessages: 5 },
    );
    expect(recoveredByPeer).toBe(1);
    expect(seenByWorker2).toEqual([2]);
    expect(server.entries[1]?.acked).toBe(true);
    expect(
      server.receivedCommands.some((cmd) => cmd[0] === 'XAUTOCLAIM'),
    ).toBe(true);
  });

  it('rejects publish cleanly when Redis returns an error and skips malformed JSON entries safely', async () => {
    const server = await startStatefulFakeRespServer({ failXadd: true });
    closeServer = server.close;

    const client = new RedisStreamsClient({
      redisUrl: `redis://127.0.0.1:${server.port}`,
      streamKey: 'paylink:shared:errors',
      consumerGroup: 'error-group',
      consumerName: 'worker-err',
    });

    await expect(
      client.publish('test.fail', { ok: false }),
    ).rejects.toThrow(/simulated broker write failure/i);

    // Inject malformed JSON entry directly
    server.entries.push({
      id: '1700000000000-99',
      fields: ['eventType', 'bad.event', 'data', '{not-valid-json'],
      owner: null,
      acked: false,
    });

    const handled: unknown[] = [];
    const count = await client.consume(async (msg) => {
      handled.push(msg);
    });

    expect(count).toBe(0);
    expect(handled).toHaveLength(0);
    expect(server.entries[0]?.acked).toBe(true);
  });
});
