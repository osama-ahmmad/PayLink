import { HttpStatus } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import {
  OutboxEventStatus,
  ReconciliationReportStatus,
} from '../../../../common/enums/domain.enums.js';
import {
  DomainErrorCode,
  DomainException,
} from '../../../../common/exceptions/domain.exception.js';
import type { PrismaService } from '../../../../prisma/prisma.service.js';
import { InMemoryReconciliationBroker } from '../broker/in-memory-reconciliation.broker.js';
import {
  RECONCILIATION_EVENT_TYPES,
  type ReconciliationDiscrepancyDetectedEvent,
  type ReconciliationReportGeneratedEvent,
  type SettlementFileReceivedEvent,
} from '../interfaces/reconciliation-events.interface.js';
import type { ReconciliationService } from '../reconciliation.service.js';
import { BrokerReconciliationEventPublisher } from './broker-reconciliation-event.publisher.js';
import { ReconciliationEventConsumer } from './reconciliation-event.consumer.js';
import { ReconciliationOutboxRelayService } from './reconciliation-outbox-relay.service.js';

interface MockOutboxRow {
  id: bigint;
  aggregateType: string;
  aggregateId: bigint;
  eventType: string;
  payload: Record<string, unknown>;
  status: OutboxEventStatus;
  retryCount: number;
  nextAttemptAt: Date | null;
  publishedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

function createRelayHarness(options?: {
  ingestImpl?: ReturnType<typeof vi.fn>;
  maxPublishRetries?: number;
  publishRetryBaseDelayMs?: number;
  maxConsumeRetries?: number;
}) {
  let outboxSeq = 1n;
  const outboxRows: MockOutboxRow[] = [];

  const addOutboxRow = (
    eventType: string,
    payload: Record<string, unknown>,
    aggregateId = 200n,
  ): MockOutboxRow => {
    const now = new Date('2026-12-17T02:00:00.000Z');
    const row: MockOutboxRow = {
      id: outboxSeq++,
      aggregateType: 'ReconciliationReport',
      aggregateId,
      eventType,
      payload,
      status: OutboxEventStatus.PENDING,
      retryCount: 0,
      nextAttemptAt: null,
      publishedAt: null,
      createdAt: now,
      updatedAt: now,
    };
    outboxRows.push(row);
    return row;
  };

  const prismaMock = {
    outboxEvent: {
      findMany: vi.fn(
        async ({
          where,
        }: {
          where: {
            status: OutboxEventStatus;
            eventType: { in: string[] };
            OR: Array<{ nextAttemptAt?: null | { lte: Date } }>;
          };
        }) =>
          outboxRows.filter((row) => {
            if (row.status !== where.status) {
              return false;
            }
            if (!where.eventType.in.includes(row.eventType)) {
              return false;
            }
            return where.OR.some((cond) => {
              if (cond.nextAttemptAt === null) {
                return row.nextAttemptAt === null;
              }
              return (
                row.nextAttemptAt !== null &&
                cond.nextAttemptAt !== undefined &&
                row.nextAttemptAt.getTime() <= cond.nextAttemptAt.lte.getTime()
              );
            });
          }),
      ),
      update: vi.fn(
        async ({
          where,
          data,
        }: {
          where: { id: bigint };
          data: Partial<MockOutboxRow>;
        }) => {
          const row = outboxRows.find((r) => r.id === where.id)!;
          Object.assign(row, data, { updatedAt: new Date() });
          return row;
        },
      ),
    },
  };

  const ingestAndReconcile =
    options?.ingestImpl ??
    vi.fn(async () => ({
      idempotentReplay: false,
      settlementFile: { id: 10n },
      report: { id: 200n, discrepancyRecords: 1 },
      entries: [],
    }));

  const reconciliationServiceMock = {
    ingestAndReconcile,
  } as unknown as ReconciliationService;

  const broker = new InMemoryReconciliationBroker();
  const publisher = new BrokerReconciliationEventPublisher(broker);
  const consumer = new ReconciliationEventConsumer(reconciliationServiceMock);
  const relay = new ReconciliationOutboxRelayService(
    prismaMock as unknown as PrismaService,
    broker,
    publisher,
    consumer,
    undefined,
    {
      maxPublishRetries: options?.maxPublishRetries,
      publishRetryBaseDelayMs: options?.publishRetryBaseDelayMs,
      maxConsumeRetries: options?.maxConsumeRetries,
    },
  );

  return {
    prismaMock,
    outboxRows,
    addOutboxRow,
    ingestAndReconcile,
    reconciliationServiceMock,
    broker,
    publisher,
    consumer,
    relay,
  };
}

const sampleReportEvent: ReconciliationReportGeneratedEvent = {
  eventType: RECONCILIATION_EVENT_TYPES.REPORT_GENERATED,
  reportId: '200',
  settlementFileId: '10',
  billerId: '5',
  billerCode: 'ELECTROCO',
  reportDate: '2026-12-17',
  totalRecords: 4,
  matchedRecords: 3,
  discrepancyRecords: 1,
  status: ReconciliationReportStatus.GENERATED,
};

const sampleDiscrepancyEvent: ReconciliationDiscrepancyDetectedEvent = {
  eventType: RECONCILIATION_EVENT_TYPES.DISCREPANCY_DETECTED,
  reportId: '200',
  billerId: '5',
  billerCode: 'ELECTROCO',
  reportDate: '2026-12-17',
  discrepancyRecords: 1,
  criticalDiscrepancyCount: 1,
  amountMismatchCount: 0,
  missingInBillerCount: 0,
};

describe('ReconciliationOutboxRelayService (Broker Publishing, Consumption, Retries & Recovery)', () => {
  it('1. publishes PENDING reconciliation outbox events to broker and marks PUBLISHED only AFTER broker publish succeeds', async () => {
    const h = createRelayHarness();
    h.addOutboxRow(
      RECONCILIATION_EVENT_TYPES.REPORT_GENERATED,
      sampleReportEvent as unknown as Record<string, unknown>,
    );
    h.addOutboxRow(
      RECONCILIATION_EVENT_TYPES.DISCREPANCY_DETECTED,
      sampleDiscrepancyEvent as unknown as Record<string, unknown>,
    );

    const callOrder: string[] = [];
    const originalPublish = h.broker.publish.bind(h.broker);
    vi.spyOn(h.broker, 'publish').mockImplementation(async (msg) => {
      // Status MUST still be PENDING while broker.publish is executing
      const currentRow = h.outboxRows.find(
        (r) => r.id.toString() === msg.outboxEventId,
      );
      expect(currentRow?.status).toBe(OutboxEventStatus.PENDING);
      callOrder.push(`broker.publish:${msg.eventType}`);
      return originalPublish(msg);
    });
    const originalUpdate = h.prismaMock.outboxEvent.update;
    h.prismaMock.outboxEvent.update = vi.fn(async (args) => {
      callOrder.push(`outbox.update:${args.data.status}`);
      return originalUpdate(args);
    });

    const t0 = new Date('2026-12-17T02:01:00.000Z');
    const published = await h.relay.publishPendingOutboxEvents(50, t0);

    expect(published).toBe(2);
    expect(h.outboxRows[0]?.status).toBe(OutboxEventStatus.PUBLISHED);
    expect(h.outboxRows[0]?.publishedAt).toEqual(t0);
    expect(h.outboxRows[1]?.status).toBe(OutboxEventStatus.PUBLISHED);
    expect(h.broker.getPendingCount()).toBe(2);
    expect(callOrder).toEqual([
      `broker.publish:${RECONCILIATION_EVENT_TYPES.REPORT_GENERATED}`,
      `outbox.update:${OutboxEventStatus.PUBLISHED}`,
      `broker.publish:${RECONCILIATION_EVENT_TYPES.DISCREPANCY_DETECTED}`,
      `outbox.update:${OutboxEventStatus.PUBLISHED}`,
    ]);
  });

  it('2. on broker failure, never marks outbox PUBLISHED, schedules exponential backoff retries, and transitions to FAILED after exhausting retries', async () => {
    const h = createRelayHarness({
      maxPublishRetries: 2,
      publishRetryBaseDelayMs: 1_000,
    });
    h.addOutboxRow(
      RECONCILIATION_EVENT_TYPES.REPORT_GENERATED,
      sampleReportEvent as unknown as Record<string, unknown>,
    );

    vi.spyOn(h.broker, 'publish').mockRejectedValue(
      new Error('Redis connection refused'),
    );

    // Failure #1 -> remains PENDING, retryCount = 1, nextAttemptAt = t0 + 1000ms
    const t0 = new Date('2026-12-17T02:00:00.000Z');
    expect(await h.relay.publishPendingOutboxEvents(10, t0)).toBe(0);
    expect(h.outboxRows[0]?.status).toBe(OutboxEventStatus.PENDING);
    expect(h.outboxRows[0]?.retryCount).toBe(1);
    expect(h.outboxRows[0]?.publishedAt).toBeNull();
    expect(h.outboxRows[0]?.nextAttemptAt?.getTime()).toBe(
      t0.getTime() + 1_000,
    );

    // Before backoff elapses -> skipped
    expect(
      await h.relay.publishPendingOutboxEvents(
        10,
        new Date('2026-12-17T02:00:00.500Z'),
      ),
    ).toBe(0);

    // Failure #2 -> remains PENDING, retryCount = 2, nextAttemptAt = t1 + 2000ms
    const t1 = new Date('2026-12-17T02:00:01.000Z');
    expect(await h.relay.publishPendingOutboxEvents(10, t1)).toBe(0);
    expect(h.outboxRows[0]?.status).toBe(OutboxEventStatus.PENDING);
    expect(h.outboxRows[0]?.retryCount).toBe(2);
    expect(h.outboxRows[0]?.nextAttemptAt?.getTime()).toBe(
      t1.getTime() + 2_000,
    );

    // Failure #3 (exceeds maxPublishRetries=2) -> transitions to FAILED
    const t2 = new Date('2026-12-17T02:00:04.000Z');
    expect(await h.relay.publishPendingOutboxEvents(10, t2)).toBe(0);
    expect(h.outboxRows[0]?.status).toBe(OutboxEventStatus.FAILED);
    expect(h.outboxRows[0]?.retryCount).toBe(2);
    expect(h.outboxRows[0]?.nextAttemptAt).toBeNull();
    expect(h.outboxRows[0]?.publishedAt).toBeNull();
  });

  it('3. consumes inbound reconciliation.settlement_file.received and outbound events cleanly via worker cycle', async () => {
    const h = createRelayHarness();
    h.addOutboxRow(
      RECONCILIATION_EVENT_TYPES.REPORT_GENERATED,
      sampleReportEvent as unknown as Record<string, unknown>,
    );

    const inboundEvent: SettlementFileReceivedEvent = {
      eventId: 'evt-file-1',
      eventType: RECONCILIATION_EVENT_TYPES.SETTLEMENT_FILE_RECEIVED,
      occurredAt: '2026-12-17T02:00:00.000Z',
      billerId: '5',
      fileName: 'electroco-2026-12-17.csv',
      businessDate: '2026-12-17',
      storageKey: 'settlements/electroco/2026-12-17.csv',
      csvContent: 'payment_reference,amount,status\nPAY-1,100.00,PAID',
    };
    await h.publisher.publishSettlementFileReceived(inboundEvent);

    const cycle = await h.relay.runWorkerCycle(
      new Date('2026-12-17T02:02:00.000Z'),
    );

    expect(cycle.publishedOutboxEvents).toBe(1);
    expect(cycle.consumedBrokerMessages).toBe(2);
    expect(cycle.failedBrokerMessages).toBe(0);
    expect(cycle.duplicateBrokerMessages).toBe(0);
    expect(h.broker.getPendingCount()).toBe(0);
    expect(h.ingestAndReconcile).toHaveBeenCalledTimes(1);
  });

  it('4. protects against duplicate event delivery for both inbound settlement files and outbound domain events', async () => {
    const h = createRelayHarness();

    const inboundEvent: SettlementFileReceivedEvent = {
      eventId: 'evt-dup-1',
      eventType: RECONCILIATION_EVENT_TYPES.SETTLEMENT_FILE_RECEIVED,
      occurredAt: '2026-12-17T02:00:00.000Z',
      billerId: '5',
      fileName: 'electroco-dup.csv',
      businessDate: '2026-12-17',
      storageKey: 'settlements/electroco/dup.csv',
      csvContent: 'payment_reference,amount,status\nPAY-1,100.00,PAID',
    };

    // Publish the exact same event twice to simulate at-least-once duplicate delivery
    await h.publisher.publishSettlementFileReceived(inboundEvent);
    await h.publisher.publishSettlementFileReceived(inboundEvent);

    // Publish identical outbound event twice with same outboxEventId
    await h.publisher.publish(sampleReportEvent, { outboxEventId: '900' });
    await h.publisher.publish(sampleReportEvent, { outboxEventId: '900' });

    const cycle = await h.relay.runWorkerCycle();

    expect(cycle.consumedBrokerMessages).toBe(4);
    expect(cycle.duplicateBrokerMessages).toBe(2);
    expect(h.ingestAndReconcile).toHaveBeenCalledTimes(1);
    expect(h.broker.getPendingCount()).toBe(0);
  });

  it('5. retries transient consumer failures without premature ACK, dead-letters after max retries, and ACKs non-retryable validation errors', async () => {
    let attempts = 0;
    const h = createRelayHarness({
      maxConsumeRetries: 2,
      ingestImpl: vi.fn(async () => {
        attempts += 1;
        if (attempts <= 2) {
          throw new Error('Temporary DB connection reset');
        }
        return {
          idempotentReplay: false,
          settlementFile: { id: 10n },
          report: { id: 201n, discrepancyRecords: 0 },
          entries: [],
        };
      }),
    });

    await h.publisher.publishSettlementFileReceived({
      eventId: 'evt-retry-1',
      eventType: RECONCILIATION_EVENT_TYPES.SETTLEMENT_FILE_RECEIVED,
      occurredAt: '2026-12-17T02:00:00.000Z',
      billerId: '5',
      fileName: 'retry.csv',
      businessDate: '2026-12-17',
      storageKey: 'settlements/retry.csv',
      csvContent: 'payment_reference,amount,status\nPAY-1,100.00,PAID',
    });

    // Attempt 1 fails -> stays unacknowledged in broker
    const c1 = await h.relay.runWorkerCycle();
    expect(c1.failedBrokerMessages).toBe(1);
    expect(h.broker.getPendingCount()).toBe(1);

    // Attempt 2 fails -> stays unacknowledged in broker
    const c2 = await h.relay.runWorkerCycle();
    expect(c2.failedBrokerMessages).toBe(1);
    expect(h.broker.getPendingCount()).toBe(1);

    // Attempt 3 succeeds -> safely acknowledged!
    const c3 = await h.relay.runWorkerCycle();
    expect(c3.consumedBrokerMessages).toBe(1);
    expect(c3.failedBrokerMessages).toBe(0);
    expect(h.broker.getPendingCount()).toBe(0);

    // Non-retryable 400 validation error -> logged & safely ACKed immediately (no infinite retry)
    await h.broker.publish({
      eventId: 'evt-invalid-1',
      aggregateType: 'SettlementFile',
      aggregateId: '0',
      eventType: RECONCILIATION_EVENT_TYPES.SETTLEMENT_FILE_RECEIVED,
      occurredAt: '2026-12-17T02:00:00.000Z',
      payload: {
        eventId: 'evt-invalid-1',
        eventType: RECONCILIATION_EVENT_TYPES.SETTLEMENT_FILE_RECEIVED,
        occurredAt: '2026-12-17T02:00:00.000Z',
        billerId: 'not-a-valid-bigint',
        fileName: 'bad.csv',
        businessDate: '2026-12-17',
        storageKey: 'settlements/bad.csv',
      },
    });
    const c4 = await h.relay.runWorkerCycle();
    expect(c4.deadLetteredBrokerMessages).toBe(1);
    expect(h.broker.getPendingCount()).toBe(0);

    // Always-failing transient error exhausts maxConsumeRetries -> dead-lettered and ACKed
    h.ingestAndReconcile.mockRejectedValue(
      new DomainException(
        DomainErrorCode.INTERNAL_ERROR,
        'Persistent storage outage',
        HttpStatus.INTERNAL_SERVER_ERROR,
      ),
    );
    await h.publisher.publishSettlementFileReceived({
      eventId: 'evt-exhaust-1',
      eventType: RECONCILIATION_EVENT_TYPES.SETTLEMENT_FILE_RECEIVED,
      occurredAt: '2026-12-17T02:00:00.000Z',
      billerId: '5',
      fileName: 'exhaust.csv',
      businessDate: '2026-12-17',
      storageKey: 'settlements/exhaust.csv',
      csvContent: 'payment_reference,amount,status\nPAY-1,100.00,PAID',
    });

    await h.relay.runWorkerCycle(); // attempt 1 -> stays pending
    expect(h.broker.getPendingCount()).toBe(1);
    await h.relay.runWorkerCycle(); // attempt 2 -> stays pending
    expect(h.broker.getPendingCount()).toBe(1);
    const cExhaust = await h.relay.runWorkerCycle(); // attempt 3 (> maxConsumeRetries=2) -> dead-letter & ACK
    expect(cExhaust.deadLetteredBrokerMessages).toBe(1);
    expect(h.broker.getPendingCount()).toBe(0);
  });

  it('6. recovers pending broker messages and unpublished PostgreSQL outbox events after worker restart', async () => {
    let shouldFail = true;
    const h = createRelayHarness({
      ingestImpl: vi.fn(async () => {
        if (shouldFail) {
          throw new Error('Worker crashed before ACK');
        }
        return {
          idempotentReplay: false,
          settlementFile: { id: 10n },
          report: { id: 300n, discrepancyRecords: 0 },
          entries: [],
        };
      }),
    });

    // Pending outbound outbox row in DB + pending inbound broker message
    h.addOutboxRow(
      RECONCILIATION_EVENT_TYPES.REPORT_GENERATED,
      sampleReportEvent as unknown as Record<string, unknown>,
    );
    await h.publisher.publishSettlementFileReceived({
      eventId: 'evt-restart-1',
      eventType: RECONCILIATION_EVENT_TYPES.SETTLEMENT_FILE_RECEIVED,
      occurredAt: '2026-12-17T02:00:00.000Z',
      billerId: '5',
      fileName: 'restart.csv',
      businessDate: '2026-12-17',
      storageKey: 'settlements/restart.csv',
      csvContent: 'payment_reference,amount,status\nPAY-1,100.00,PAID',
    });

    // Worker 1 fails during broker publish and fails during consume -> crashes
    vi.spyOn(h.broker, 'publish').mockRejectedValueOnce(
      new Error('Redis briefly unavailable'),
    );
    await h.relay.runWorkerCycle(new Date('2026-12-17T02:00:00.000Z'));

    expect(h.outboxRows[0]?.status).toBe(OutboxEventStatus.PENDING);
    expect(h.broker.getPendingCount()).toBe(1);

    // Worker 2 restarts fresh against the same durable DB + broker
    shouldFail = false;
    const restartedConsumer = new ReconciliationEventConsumer(
      h.reconciliationServiceMock,
    );
    const restartedPublisher = new BrokerReconciliationEventPublisher(h.broker);
    const restartedRelay = new ReconciliationOutboxRelayService(
      h.prismaMock as unknown as PrismaService,
      h.broker,
      restartedPublisher,
      restartedConsumer,
    );

    const recovered = await restartedRelay.runWorkerCycle(
      new Date('2026-12-17T02:00:10.000Z'),
    );

    expect(recovered.publishedOutboxEvents).toBe(1);
    expect(recovered.consumedBrokerMessages).toBe(2); // reclaimed inbound + newly published outbound
    expect(h.outboxRows[0]?.status).toBe(OutboxEventStatus.PUBLISHED);
    expect(h.broker.getPendingCount()).toBe(0);
  });
});
