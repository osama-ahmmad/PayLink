import * as net from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { ReconciliationReportStatus } from '../../../../common/enums/domain.enums.js';
import { RECONCILIATION_EVENT_TYPES } from '../interfaces/reconciliation-events.interface.js';
import { RedisStreamsReconciliationBroker } from './redis-streams-reconciliation.broker.js';

function encodeBulk(value: string): string {
  return `$${Buffer.byteLength(value, 'utf8')}\r\n${value}\r\n`;
}

function startFakeReconciliationRespServer(): Promise<{
  port: number;
  receivedCommands: string[][];
  close: () => Promise<void>;
}> {
  const receivedCommands: string[][] = [];
  const entries: Array<{
    id: string;
    fields: string[];
    owner: string | null;
    acked: boolean;
  }> = [];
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
            const id = `1700000001000-${++seq}`;
            entries.push({
              id,
              fields: args.slice(3),
              owner: null,
              acked: false,
            });
            socket.write(encodeBulk(id));
          } else if (cmd === 'XGROUP') {
            socket.write('+OK\r\n');
          } else if (cmd === 'XREADGROUP') {
            const consumer = args[3] ?? 'worker';
            const streamKey = args[args.length - 2] ?? 'stream';
            const pos = args[args.length - 1];
            const matched =
              pos === '0'
                ? entries.filter((e) => !e.acked && e.owner === consumer)
                : entries.filter((e) => !e.acked && e.owner === null);
            if (pos === '>') {
              matched.forEach((e) => {
                e.owner = consumer;
              });
            }
            if (matched.length === 0) {
              socket.write('*-1\r\n');
            } else {
              const encoded = matched
                .map(
                  (e) =>
                    `*2\r\n${encodeBulk(e.id)}*${e.fields.length}\r\n` +
                    e.fields.map((f) => encodeBulk(f)).join(''),
                )
                .join('');
              socket.write(
                `*1\r\n*2\r\n${encodeBulk(streamKey)}*${matched.length}\r\n${encoded}`,
              );
            }
          } else if (cmd === 'XACK') {
            const id = args[3];
            const entry = entries.find((e) => e.id === id);
            if (entry) {
              entry.acked = true;
            }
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

describe('RedisStreamsReconciliationBroker (RESP2 TCP integration)', () => {
  let closeServer: (() => Promise<void>) | null = null;

  afterEach(async () => {
    if (closeServer) {
      await closeServer();
      closeServer = null;
    }
  });

  it('uses isolated reconciliation stream & consumer group and executes XADD, XGROUP CREATE, XREADGROUP, and XACK', async () => {
    const server = await startFakeReconciliationRespServer();
    closeServer = server.close;

    const broker = new RedisStreamsReconciliationBroker({
      redisUrl: `redis://127.0.0.1:${server.port}`,
      consumerName: 'recon-test-worker',
    });

    expect(broker.name).toBe('redis-streams');
    expect(await broker.isReady()).toBe(true);

    const streamId = await broker.publish({
      eventId: 'outbox-77',
      outboxEventId: '77',
      aggregateType: 'ReconciliationReport',
      aggregateId: '500',
      eventType: RECONCILIATION_EVENT_TYPES.REPORT_GENERATED,
      occurredAt: '2026-12-17T02:00:00.000Z',
      payload: {
        eventType: RECONCILIATION_EVENT_TYPES.REPORT_GENERATED,
        reportId: '500',
        settlementFileId: '50',
        billerId: '10',
        billerCode: 'ELECTROCO',
        reportDate: '2026-12-17',
        totalRecords: 3,
        matchedRecords: 2,
        discrepancyRecords: 1,
        status: ReconciliationReportStatus.GENERATED,
      },
    });
    expect(streamId).toBe('1700000001000-1');

    const consumed: string[] = [];
    const count = await broker.consume(async (msg) => {
      consumed.push(`${msg.messageId}:${msg.eventType}:${msg.outboxEventId}`);
    });

    expect(count).toBe(1);
    expect(consumed).toEqual([
      `1700000001000-1:${RECONCILIATION_EVENT_TYPES.REPORT_GENERATED}:77`,
    ]);

    const xaddCmd = server.receivedCommands.find((c) => c[0] === 'XADD');
    expect(xaddCmd?.[1]).toBe('paylink:reconciliation:events');
    const xgroupCmd = server.receivedCommands.find((c) => c[0] === 'XGROUP');
    expect(xgroupCmd?.[2]).toBe('paylink:reconciliation:events');
    expect(xgroupCmd?.[3]).toBe('paylink-reconciliation-workers');

    await broker.close();
  });
});
