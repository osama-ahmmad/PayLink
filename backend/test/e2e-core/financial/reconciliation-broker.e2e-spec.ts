import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { AppModule } from '../../../src/app.module.js';
import { configureApp } from '../../../src/app.setup.js';
import { RedisStreamsClient } from '../../../src/common/broker/redis-streams.client.js';
import {
  BillerProtocol,
  FeeType,
  OutboxEventStatus,
  ReconciliationReportStatus,
  SettlementFileStatus,
} from '../../../src/common/enums/domain.enums.js';
import { InMemoryReconciliationBroker } from '../../../src/modules/wallet-financial/reconciliation/broker/in-memory-reconciliation.broker.js';
import { RedisStreamsReconciliationBroker } from '../../../src/modules/wallet-financial/reconciliation/broker/redis-streams-reconciliation.broker.js';
import { BrokerReconciliationEventPublisher } from '../../../src/modules/wallet-financial/reconciliation/events/broker-reconciliation-event.publisher.js';
import { ReconciliationEventConsumer } from '../../../src/modules/wallet-financial/reconciliation/events/reconciliation-event.consumer.js';
import { ReconciliationOutboxRelayService } from '../../../src/modules/wallet-financial/reconciliation/events/reconciliation-outbox-relay.service.js';
import {
  RECONCILIATION_EVENT_BROKER,
  RECONCILIATION_EVENT_PUBLISHER,
  RECONCILIATION_EVENT_TYPES,
  type ReconciliationEventBroker,
  type SettlementFileReceivedEvent,
} from '../../../src/modules/wallet-financial/reconciliation/interfaces/reconciliation-events.interface.js';
import { ReconciliationService } from '../../../src/modules/wallet-financial/reconciliation/reconciliation.service.js';
import { PrismaService } from '../../../src/prisma/prisma.service.js';
import { createE2eTestIds } from '../../helpers/e2e-test-ids.js';

function utcTodayDateString(): string {
  return new Date().toISOString().slice(0, 10);
}

describe('Reconciliation Broker Evolution (PostgreSQL 17 + Redis Streams E2E)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let reconciliationService: ReconciliationService;
  let relayService: ReconciliationOutboxRelayService;
  let publisher: BrokerReconciliationEventPublisher;
  let broker: ReconciliationEventBroker;

  const previousJwtSecret = process.env.JWT_SECRET;
  const ids = createE2eTestIds('recbrk');
  const todayUtc = utcTodayDateString();
  let billerId: bigint;

  beforeAll(async () => {
    process.env.JWT_SECRET =
      'paylink_reconciliation_broker_e2e_secret_min_32_chars';

    const inMemoryBroker = new InMemoryReconciliationBroker();
    const moduleFixture = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(RECONCILIATION_EVENT_BROKER)
      .useValue(inMemoryBroker)
      .compile();

    app = moduleFixture.createNestApplication();
    configureApp(app);
    prisma = app.get(PrismaService);
    reconciliationService = app.get(ReconciliationService);
    relayService = app.get(ReconciliationOutboxRelayService);
    publisher = app.get<BrokerReconciliationEventPublisher>(
      RECONCILIATION_EVENT_PUBLISHER,
    );
    broker = app.get<ReconciliationEventBroker>(RECONCILIATION_EVENT_BROKER);
    await app.init();

    const biller = await prisma.biller.create({
      data: {
        code: ids.billerCode('RBRK'),
        name: 'Reconciliation Broker E2E Biller',
        category: 'ELECTRICITY',
        protocol: BillerProtocol.REST_SYNC,
        endpointConfig: { mode: 'MOCK', mockBehavior: 'SUCCESS' },
        feeConfigurations: {
          create: {
            feeType: FeeType.FIXED,
            fixedAmount: '2.50',
          },
        },
      },
    });
    billerId = biller.id;

    // Drain any stale reconciliation outbox rows left by earlier E2E suites
    const drainNow = new Date(Date.now() + 3_600_000);
    for (let i = 0; i < 10; i++) {
      const drained = await relayService.runWorkerCycle(drainNow);
      if (
        drained.publishedOutboxEvents === 0 &&
        drained.consumedBrokerMessages === 0
      ) {
        break;
      }
    }
  });

  afterAll(async () => {
    if (app) {
      await app.close();
    }
    if (previousJwtSecret === undefined) {
      delete process.env.JWT_SECRET;
    } else {
      process.env.JWT_SECRET = previousJwtSecret;
    }
  });

  describe('PostgreSQL 17 Transactional Outbox & Broker Relay', () => {
    it('persists outbox_events as PENDING in PostgreSQL and marks them PUBLISHED only after broker publish succeeds', async () => {
      const csv = [
        'payment_reference,external_transaction_reference,amount,currency,status',
        `${ids.reference('PAY-PG1')},EXT-PG1,120.00,EGP,PAID`,
      ].join('\n');

      const ingested = await reconciliationService.ingestAndReconcile({
        billerId: billerId.toString(),
        fileName: `pg-outbox-${ids.reference('F1')}.csv`,
        businessDate: todayUtc,
        storageKey: `settlements/e2e/${ids.reference('PG1')}.csv`,
        csvContent: csv,
      });

      const reportId = ingested.report.id;

      // Immediately after commit, outbox_events MUST exist in PostgreSQL as PENDING
      const pendingRows = await prisma.outboxEvent.findMany({
        where: {
          aggregateType: 'ReconciliationReport',
          aggregateId: reportId,
        },
        orderBy: { id: 'asc' },
      });
      expect(pendingRows).toHaveLength(2);
      expect(
        pendingRows.every((r) => r.status === OutboxEventStatus.PENDING),
      ).toBe(true);
      expect(pendingRows.map((r) => r.eventType)).toEqual([
        RECONCILIATION_EVENT_TYPES.REPORT_GENERATED,
        RECONCILIATION_EVENT_TYPES.DISCREPANCY_DETECTED,
      ]);

      // Run worker cycle -> publishes both to broker, marks PUBLISHED, consumes & ACKs
      const cycle = await relayService.runWorkerCycle(
        new Date(Date.now() + 1_000),
      );
      expect(cycle.publishedOutboxEvents).toBeGreaterThanOrEqual(2);
      expect(cycle.consumedBrokerMessages).toBeGreaterThanOrEqual(2);

      const publishedRows = await prisma.outboxEvent.findMany({
        where: {
          aggregateType: 'ReconciliationReport',
          aggregateId: reportId,
        },
      });
      expect(
        publishedRows.every(
          (r) =>
            r.status === OutboxEventStatus.PUBLISHED &&
            r.publishedAt instanceof Date,
        ),
      ).toBe(true);
    });

    it('preserves PostgreSQL outbox_events in PENDING with retry scheduling on broker failure and recovers cleanly', async () => {
      const csv = [
        'payment_reference,external_transaction_reference,amount,currency,status',
        `${ids.reference('PAY-PG2')},EXT-PG2,80.00,EGP,PAID`,
      ].join('\n');

      const ingested = await reconciliationService.ingestAndReconcile({
        billerId: billerId.toString(),
        fileName: `pg-fail-${ids.reference('F2')}.csv`,
        businessDate: todayUtc,
        storageKey: `settlements/e2e/${ids.reference('PG2')}.csv`,
        csvContent: csv,
      });
      const reportId = ingested.report.id;

      // Simulate broker failure via failing broker wrapper against the SAME real PostgreSQL DB
      const failingBroker: ReconciliationEventBroker = {
        name: 'failing-test-broker',
        publish: async () => {
          throw new Error('Simulated Redis broker outage');
        },
        consume: async () => 0,
        isReady: async () => false,
        close: async () => {},
      };
      const failingRelay = new ReconciliationOutboxRelayService(
        prisma,
        failingBroker,
        new BrokerReconciliationEventPublisher(failingBroker),
        new ReconciliationEventConsumer(reconciliationService),
        undefined,
        { maxPublishRetries: 3, publishRetryBaseDelayMs: 500 },
      );

      const t0 = new Date();
      await failingRelay.publishPendingOutboxEvents(100, t0);

      const afterFailure = await prisma.outboxEvent.findMany({
        where: {
          aggregateType: 'ReconciliationReport',
          aggregateId: reportId,
        },
      });
      expect(afterFailure).toHaveLength(2);
      expect(
        afterFailure.every(
          (r) =>
            r.status === OutboxEventStatus.PENDING &&
            r.retryCount === 1 &&
            r.publishedAt === null &&
            r.nextAttemptAt instanceof Date,
        ),
      ).toBe(true);

      // Once broker recovers and backoff elapses, healthy relay publishes and marks PUBLISHED
      const tRecovered = new Date(t0.getTime() + 5_000);
      const published = await relayService.publishPendingOutboxEvents(
        100,
        tRecovered,
      );
      expect(published).toBeGreaterThanOrEqual(2);

      const afterRecovery = await prisma.outboxEvent.findMany({
        where: {
          aggregateType: 'ReconciliationReport',
          aggregateId: reportId,
        },
      });
      expect(
        afterRecovery.every((r) => r.status === OutboxEventStatus.PUBLISHED),
      ).toBe(true);

      // Consume them so broker queue stays clean
      await relayService.consumeBrokerEvents(100);
    });

    it('processes inbound settlement_file.received via broker and deduplicates duplicate delivery in PostgreSQL', async () => {
      expect(broker).toBeInstanceOf(InMemoryReconciliationBroker);
      const csv = [
        'payment_reference,external_transaction_reference,amount,currency,status',
        `${ids.reference('PAY-PG3')},EXT-PG3,95.00,EGP,PAID`,
      ].join('\n');

      const event: SettlementFileReceivedEvent = {
        eventId: ids.reference('EVT-IN'),
        eventType: RECONCILIATION_EVENT_TYPES.SETTLEMENT_FILE_RECEIVED,
        occurredAt: new Date().toISOString(),
        billerId: billerId.toString(),
        fileName: `broker-inbound-${ids.reference('F3')}.csv`,
        businessDate: todayUtc,
        storageKey: `settlements/e2e/${ids.reference('PG3')}.csv`,
        csvContent: csv,
      };

      const filesBefore = await prisma.settlementFile.count({
        where: { billerId },
      });

      // Publish twice to simulate at-least-once duplicate broker delivery
      await publisher.publishSettlementFileReceived(event);
      await publisher.publishSettlementFileReceived({
        ...event,
        eventId: ids.reference('EVT-IN-DUP-CHECKSUM'),
      });

      const cycle1 = await relayService.runWorkerCycle();
      expect(cycle1.consumedBrokerMessages).toBe(2);
      expect(cycle1.duplicateBrokerMessages).toBe(1);

      const filesAfter = await prisma.settlementFile.count({
        where: { billerId },
      });
      expect(filesAfter).toBe(filesBefore + 1);

      // Next cycle relays and consumes the outbound report & discrepancy events
      const cycle2 = await relayService.runWorkerCycle();
      expect(cycle2.publishedOutboxEvents).toBeGreaterThanOrEqual(2);
      expect(cycle2.consumedBrokerMessages).toBeGreaterThanOrEqual(2);
    });
  });

  describe('Live Redis 7 Streams End-to-End Reconciliation Flow', () => {
    const liveRedisUrl = process.env.REDIS_URL || 'redis://127.0.0.1:6379';
    const requireLiveRedis = process.env.REQUIRE_LIVE_REDIS === 'true';
    const streamKey = `paylink:reconciliation:e2e:${Date.now()}`;
    const consumerGroup = `paylink-recon-e2e-group-${Date.now()}`;
    let redisReachable = false;
    let adminRedisClient: RedisStreamsClient;

    beforeAll(async () => {
      adminRedisClient = new RedisStreamsClient({
        redisUrl: liveRedisUrl,
        streamKey,
        consumerGroup,
        consumerName: 'admin-probe',
        connectTimeoutMs: 1_500,
      });
      redisReachable = await adminRedisClient.isReady();
      if (!redisReachable && requireLiveRedis) {
        throw new Error(
          `REQUIRE_LIVE_REDIS=true but Redis is not reachable at ${liveRedisUrl}`,
        );
      }
    });

    afterAll(async () => {
      if (redisReachable) {
        await adminRedisClient.sendCommand(['DEL', streamKey]);
      }
      await adminRedisClient.close();
    });

    it('runs full end-to-end Reconciliation flow through real Redis 7 Streams + PostgreSQL 17 (inbound -> outbox -> Redis -> consume -> XACK)', async () => {
      if (!redisReachable) {
        return;
      }

      const redisBroker = new RedisStreamsReconciliationBroker({
        redisUrl: liveRedisUrl,
        streamKey,
        consumerGroup,
        consumerName: 'e2e-worker-1',
        claimIdleTimeMs: 0,
      });
      const redisPublisher = new BrokerReconciliationEventPublisher(
        redisBroker,
      );
      const redisConsumer = new ReconciliationEventConsumer(
        reconciliationService,
      );
      const redisRelay = new ReconciliationOutboxRelayService(
        prisma,
        redisBroker,
        redisPublisher,
        redisConsumer,
      );

      const csv = [
        'payment_reference,external_transaction_reference,amount,currency,status',
        `${ids.reference('PAY-REDIS-E2E')},EXT-REDIS-1,210.00,EGP,PAID`,
      ].join('\n');

      const inboundEvent: SettlementFileReceivedEvent = {
        eventId: ids.reference('EVT-REDIS'),
        eventType: RECONCILIATION_EVENT_TYPES.SETTLEMENT_FILE_RECEIVED,
        occurredAt: new Date().toISOString(),
        billerId: billerId.toString(),
        fileName: `redis-e2e-${ids.reference('F')}.csv`,
        businessDate: todayUtc,
        storageKey: `settlements/redis/${ids.reference('R1')}.csv`,
        csvContent: csv,
      };

      // 1. Publish inbound settlement event to REAL Redis Stream
      const inboundMsgId =
        await redisPublisher.publishSettlementFileReceived(inboundEvent);
      expect(inboundMsgId).toMatch(/^\d+-\d+$/);

      // 2. Worker Cycle 1: consumes inbound event from Redis, persists SettlementFile + Report + PENDING OutboxEvents in PostgreSQL, sends XACK
      const cycle1 = await redisRelay.runWorkerCycle();
      expect(cycle1.consumedBrokerMessages).toBe(1);
      expect(cycle1.failedBrokerMessages).toBe(0);

      const createdFile = await prisma.settlementFile.findFirstOrThrow({
        where: { billerId, fileName: inboundEvent.fileName },
        include: { reconciliationReport: true },
      });
      expect(createdFile.status).toBe(SettlementFileStatus.PROCESSED);
      const report = createdFile.reconciliationReport!;
      expect(report.status).toBe(ReconciliationReportStatus.GENERATED);
      expect(report.discrepancyRecords).toBe(1);

      const pendingOutbox = await prisma.outboxEvent.findMany({
        where: {
          aggregateType: 'ReconciliationReport',
          aggregateId: report.id,
        },
      });
      expect(pendingOutbox).toHaveLength(2);
      expect(
        pendingOutbox.every((row) => row.status === OutboxEventStatus.PENDING),
      ).toBe(true);

      // 3. Worker Cycle 2: relays PENDING outbox events to REAL Redis Stream, marks PUBLISHED, consumes & XACKs both
      const cycle2 = await redisRelay.runWorkerCycle();
      expect(cycle2.publishedOutboxEvents).toBeGreaterThanOrEqual(2);
      expect(cycle2.consumedBrokerMessages).toBe(2);
      expect(cycle2.failedBrokerMessages).toBe(0);

      const publishedOutbox = await prisma.outboxEvent.findMany({
        where: {
          aggregateType: 'ReconciliationReport',
          aggregateId: report.id,
        },
      });
      expect(
        publishedOutbox.every(
          (row) =>
            row.status === OutboxEventStatus.PUBLISHED &&
            row.publishedAt instanceof Date,
        ),
      ).toBe(true);

      // 4. Verify Redis Streams XPENDING count is 0 (all messages safely XACKed)
      const pendingSummary = (await adminRedisClient.sendCommand([
        'XPENDING',
        streamKey,
        consumerGroup,
      ])) as unknown[];
      expect(pendingSummary[0]).toBe(0);

      // 5. Duplicate delivery on REAL Redis Stream produces idempotent replay with zero duplicate rows
      const reportCountBeforeDup = await prisma.reconciliationReport.count({
        where: { settlementFile: { billerId } },
      });
      await redisPublisher.publishSettlementFileReceived({
        ...inboundEvent,
        eventId: ids.reference('EVT-REDIS-DUP'),
      });
      const dupCycle = await redisRelay.runWorkerCycle();
      expect(dupCycle.consumedBrokerMessages).toBe(1);
      expect(dupCycle.duplicateBrokerMessages).toBe(1);
      expect(
        await prisma.reconciliationReport.count({
          where: { settlementFile: { billerId } },
        }),
      ).toBe(reportCountBeforeDup);

      await redisBroker.close();
    });

    it('recovers unacknowledged Redis Streams PEL messages after worker crash/restart (same consumer 0 and new consumer XAUTOCLAIM)', async () => {
      if (!redisReachable) {
        return;
      }

      const recoveryStream = `${streamKey}:recovery`;
      const recoveryGroup = `${consumerGroup}-recovery`;
      const cleanupClient = new RedisStreamsClient({
        redisUrl: liveRedisUrl,
        streamKey: recoveryStream,
        consumerGroup: recoveryGroup,
        consumerName: 'recovery-inspector',
      });

      try {
        const worker1Broker = new RedisStreamsReconciliationBroker({
          redisUrl: liveRedisUrl,
          streamKey: recoveryStream,
          consumerGroup: recoveryGroup,
          consumerName: 'crash-worker-1',
        });
        const recoveryPublisher = new BrokerReconciliationEventPublisher(
          worker1Broker,
        );

        const csv1 = [
          'payment_reference,external_transaction_reference,amount,currency,status',
          `${ids.reference('PAY-REC-1')},EXT-REC-1,45.00,EGP,PAID`,
        ].join('\n');
        const csv2 = [
          'payment_reference,external_transaction_reference,amount,currency,status',
          `${ids.reference('PAY-REC-2')},EXT-REC-2,65.00,EGP,PAID`,
        ].join('\n');

        const evt1: SettlementFileReceivedEvent = {
          eventId: ids.reference('EVT-REC1'),
          eventType: RECONCILIATION_EVENT_TYPES.SETTLEMENT_FILE_RECEIVED,
          occurredAt: new Date().toISOString(),
          billerId: billerId.toString(),
          fileName: `recovery-1-${ids.reference('F')}.csv`,
          businessDate: todayUtc,
          storageKey: `settlements/recovery/${ids.reference('R1')}.csv`,
          csvContent: csv1,
        };
        const evt2: SettlementFileReceivedEvent = {
          eventId: ids.reference('EVT-REC2'),
          eventType: RECONCILIATION_EVENT_TYPES.SETTLEMENT_FILE_RECEIVED,
          occurredAt: new Date().toISOString(),
          billerId: billerId.toString(),
          fileName: `recovery-2-${ids.reference('F')}.csv`,
          businessDate: todayUtc,
          storageKey: `settlements/recovery/${ids.reference('R2')}.csv`,
          csvContent: csv2,
        };

        await recoveryPublisher.publishSettlementFileReceived(evt1);

        // Worker 1 crashes before XACK
        await expect(
          worker1Broker.consume(
            async () => {
              throw new Error('Simulated worker-1 crash before ACK');
            },
            { maxMessages: 1 },
          ),
        ).rejects.toThrow('Simulated worker-1 crash before ACK');

        // Confirm message is still pending in REAL Redis PEL (XPENDING count === 1)
        const pendingAfterCrash1 = (await cleanupClient.sendCommand([
          'XPENDING',
          recoveryStream,
          recoveryGroup,
        ])) as unknown[];
        expect(pendingAfterCrash1[0]).toBe(1);

        // Restarted Worker 1 (same consumerName) reclaims via XREADGROUP ... 0 and processes evt1
        const restartedWorker1Broker = new RedisStreamsReconciliationBroker({
          redisUrl: liveRedisUrl,
          streamKey: recoveryStream,
          consumerGroup: recoveryGroup,
          consumerName: 'crash-worker-1',
        });
        const restartedRelay1 = new ReconciliationOutboxRelayService(
          prisma,
          restartedWorker1Broker,
          new BrokerReconciliationEventPublisher(restartedWorker1Broker),
          new ReconciliationEventConsumer(reconciliationService),
        );
        const rec1 = await restartedRelay1.consumeBrokerEvents(10);
        expect(rec1.consumedBrokerMessages).toBe(1);
        expect(rec1.failedBrokerMessages).toBe(0);

        const pendingAfterRec1 = (await cleanupClient.sendCommand([
          'XPENDING',
          recoveryStream,
          recoveryGroup,
        ])) as unknown[];
        expect(pendingAfterRec1[0]).toBe(0);

        // Now publish evt2; Worker 1 reads it and crashes permanently before ACK
        await recoveryPublisher.publishSettlementFileReceived(evt2);
        await expect(
          worker1Broker.consume(
            async () => {
              throw new Error('Simulated permanent worker-1 crash');
            },
            { maxMessages: 1 },
          ),
        ).rejects.toThrow('Simulated permanent worker-1 crash');

        // Worker 2 (brand-new consumerName) reclaims evt2 via REAL Redis 7 XAUTOCLAIM
        await new Promise((res) => setTimeout(res, 25));
        const worker2Broker = new RedisStreamsReconciliationBroker({
          redisUrl: liveRedisUrl,
          streamKey: recoveryStream,
          consumerGroup: recoveryGroup,
          consumerName: 'replacement-worker-2',
          claimIdleTimeMs: 10,
        });
        const worker2Relay = new ReconciliationOutboxRelayService(
          prisma,
          worker2Broker,
          new BrokerReconciliationEventPublisher(worker2Broker),
          new ReconciliationEventConsumer(reconciliationService),
        );
        const rec2 = await worker2Relay.consumeBrokerEvents(10);
        expect(rec2.consumedBrokerMessages).toBe(1);
        expect(rec2.failedBrokerMessages).toBe(0);

        const pendingAfterRec2 = (await cleanupClient.sendCommand([
          'XPENDING',
          recoveryStream,
          recoveryGroup,
        ])) as unknown[];
        expect(pendingAfterRec2[0]).toBe(0);

        // Confirm BOTH files were durably persisted to PostgreSQL
        const f1 = await prisma.settlementFile.findFirst({
          where: { billerId, fileName: evt1.fileName },
        });
        const f2 = await prisma.settlementFile.findFirst({
          where: { billerId, fileName: evt2.fileName },
        });
        expect(f1?.status).toBe(SettlementFileStatus.PROCESSED);
        expect(f2?.status).toBe(SettlementFileStatus.PROCESSED);

        await worker1Broker.close();
        await restartedWorker1Broker.close();
        await worker2Broker.close();
      } finally {
        await cleanupClient.sendCommand(['DEL', recoveryStream]);
        await cleanupClient.close();
      }
    });

    it('leaves PostgreSQL outbox_events PENDING when Redis broker is unreachable and publishes once Redis recovers', async () => {
      if (!redisReachable) {
        return;
      }

      const csv = [
        'payment_reference,external_transaction_reference,amount,currency,status',
        `${ids.reference('PAY-RFAIL')},EXT-RFAIL,75.00,EGP,PAID`,
      ].join('\n');

      const ingested = await reconciliationService.ingestAndReconcile({
        billerId: billerId.toString(),
        fileName: `redis-outage-${ids.reference('F')}.csv`,
        businessDate: todayUtc,
        storageKey: `settlements/redis/${ids.reference('RF')}.csv`,
        csvContent: csv,
      });
      const reportId = ingested.report.id;

      // Point Redis broker to an unreachable local port (real TCP ECONNREFUSED)
      const unreachableBroker = new RedisStreamsReconciliationBroker({
        redisUrl: 'redis://127.0.0.1:16399',
        streamKey,
        consumerGroup,
        consumerName: 'outage-worker',
        connectTimeoutMs: 500,
      });
      const outageRelay = new ReconciliationOutboxRelayService(
        prisma,
        unreachableBroker,
        new BrokerReconciliationEventPublisher(unreachableBroker),
        new ReconciliationEventConsumer(reconciliationService),
        undefined,
        { maxPublishRetries: 3, publishRetryBaseDelayMs: 100 },
      );

      const t0 = new Date();
      await outageRelay.publishPendingOutboxEvents(100, t0);

      const rowsAfterOutage = await prisma.outboxEvent.findMany({
        where: {
          aggregateType: 'ReconciliationReport',
          aggregateId: reportId,
        },
      });
      expect(rowsAfterOutage).toHaveLength(2);
      expect(
        rowsAfterOutage.every(
          (row) =>
            row.status === OutboxEventStatus.PENDING &&
            row.retryCount === 1 &&
            row.publishedAt === null &&
            row.nextAttemptAt instanceof Date,
        ),
      ).toBe(true);

      // Now publish using the LIVE Redis 7 broker after backoff window
      const healthyBroker = new RedisStreamsReconciliationBroker({
        redisUrl: liveRedisUrl,
        streamKey,
        consumerGroup,
        consumerName: 'recovery-worker',
      });
      const healthyRelay = new ReconciliationOutboxRelayService(
        prisma,
        healthyBroker,
        new BrokerReconciliationEventPublisher(healthyBroker),
        new ReconciliationEventConsumer(reconciliationService),
      );

      const published = await healthyRelay.publishPendingOutboxEvents(
        100,
        new Date(t0.getTime() + 1_000),
      );
      expect(published).toBeGreaterThanOrEqual(2);

      const rowsAfterRecovery = await prisma.outboxEvent.findMany({
        where: {
          aggregateType: 'ReconciliationReport',
          aggregateId: reportId,
        },
      });
      expect(
        rowsAfterRecovery.every(
          (row) =>
            row.status === OutboxEventStatus.PUBLISHED &&
            row.publishedAt instanceof Date,
        ),
      ).toBe(true);

      await healthyRelay.consumeBrokerEvents(100);
      await unreachableBroker.close();
      await healthyBroker.close();
    });
  });
});
