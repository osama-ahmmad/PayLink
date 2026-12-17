import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../../../src/app.module.js';
import { configureApp } from '../../../src/app.setup.js';
import {
  AccountStatus,
  BillerProtocol,
  DisputeStatus,
  FeeType,
  KycStatus,
  NotificationChannel,
  NotificationStatus,
  OutboxEventStatus,
  PaymentStatus,
  RefundStatus,
  UserRole,
  VerificationTier,
} from '../../../src/common/enums/domain.enums.js';
import { hashPassword } from '../../../src/modules/identity-administration/users/utils/password-hasher.util.js';
import {
  NOTIFICATION_ADAPTERS,
  type NotificationAdapter,
  type OutboundNotificationPayload,
} from '../../../src/modules/supporting/notifications/interfaces/notification-adapter.interface.js';
import {
  NOTIFICATION_EVENT_BROKER,
  NOTIFICATION_EVENT_TYPES,
  type NotificationEventBroker,
} from '../../../src/modules/supporting/notifications/interfaces/notification-events.interface.js';
import { NotificationsService } from '../../../src/modules/supporting/notifications/notifications.service.js';
import { PaymentNotificationObserver } from '../../../src/modules/supporting/notifications/observers/payment-notification.observer.js';
import { OutboxRelayService } from '../../../src/modules/supporting/notifications/outbox-relay.service.js';
import { PrismaService } from '../../../src/prisma/prisma.service.js';
import { createE2eTestIds } from '../../helpers/e2e-test-ids.js';

/**
 * Unmocked NotificationsModule PostgreSQL 17 Integration & Hard Case #5 E2E Suite
 * (FR-22, FR-23, BR-NOT-01, Hard Case #5, ADR-002).
 *
 * Uses real `AppModule`, real PostgreSQL 17, real `PaymentsService`, `LedgerService`,
 * `NotificationsService`, `OutboxRelayService`, and `PaymentNotificationObserver`,
 * injecting only controllable mock external SMS/Push/Email provider adapters.
 */
describe('NotificationsModule — Hard Case #5, Transactional Outbox & Worker Durability (PostgreSQL e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let notificationsService: NotificationsService;
  let outboxRelayService: OutboxRelayService;
  let paymentObserver: PaymentNotificationObserver;
  let broker: NotificationEventBroker;

  const previousJwtSecret = process.env.JWT_SECRET;
  const ids = createE2eTestIds('not');
  const password = 'PayLinkNotify!2026';

  let smsShouldFail = false;
  let smsSendCalls = 0;
  let pushSendCalls = 0;
  let emailSendCalls = 0;
  const smsCallsByPaymentId = new Map<string, number>();

  const mockSmsAdapter: NotificationAdapter = {
    providerName: 'ControllableMockSmsAdapter',
    supports: (ch) => ch === NotificationChannel.SMS,
    send: async (payload: OutboundNotificationPayload) => {
      smsSendCalls += 1;
      if (payload.paymentId !== null && payload.paymentId !== undefined) {
        const key = payload.paymentId.toString();
        smsCallsByPaymentId.set(key, (smsCallsByPaymentId.get(key) ?? 0) + 1);
      }
      if (smsShouldFail) {
        throw new Error('Mock SMS gateway 503 Service Unavailable');
      }
      return true;
    },
  };

  const mockPushAdapter: NotificationAdapter = {
    providerName: 'ControllableMockPushAdapter',
    supports: (ch) => ch === NotificationChannel.PUSH,
    send: async (_payload: OutboundNotificationPayload) => {
      pushSendCalls += 1;
      return true;
    },
  };

  const mockEmailAdapter: NotificationAdapter = {
    providerName: 'ControllableMockEmailAdapter',
    supports: (ch) => ch === NotificationChannel.EMAIL,
    send: async (_payload: OutboundNotificationPayload) => {
      emailSendCalls += 1;
      return true;
    },
  };

  const customerPhone = ids.phoneNumber();
  const customerEmail = ids.email('customer');
  let customerToken: string;
  let customerUserId: bigint;
  let billerId: bigint;

  beforeAll(async () => {
    process.env.JWT_SECRET =
      'paylink_notifications_e2e_jwt_secret_minimum_32_chars';

    const moduleFixture = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(NOTIFICATION_ADAPTERS)
      .useValue([mockSmsAdapter, mockPushAdapter, mockEmailAdapter])
      .compile();

    app = moduleFixture.createNestApplication();
    configureApp(app);
    prisma = app.get(PrismaService);
    notificationsService = app.get(NotificationsService);
    outboxRelayService = app.get(OutboxRelayService);
    paymentObserver = app.get(PaymentNotificationObserver);
    broker = app.get(NOTIFICATION_EVENT_BROKER);
    await app.init();

    // Register customer via API so wallet + ledger accounts are properly initialized
    const regRes = await request(app.getHttpServer())
      .post('/api/v1/users/register')
      .send({
        phoneNumber: customerPhone,
        email: customerEmail,
        fullName: 'Notifications E2E Customer',
        password,
      })
      .expect(201);

    customerUserId = BigInt(regRes.body.data.id as string);

    const loginRes = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({
        phoneNumber: customerPhone,
        password,
      })
      .expect(200);

    customerToken = loginRes.body.data.accessToken as string;

    // Top up wallet with 2000.00 EGP
    await request(app.getHttpServer())
      .post('/api/v1/wallets/me/top-ups/card')
      .set('Authorization', `Bearer ${customerToken}`)
      .set('Idempotency-Key', ids.idempotencyKey('topup-1'))
      .send({
        amount: '2000.00',
        cardPan: '4111111111111111',
        expiryMonth: 12,
        expiryYear: 2029,
        cvv: '123',
      })
      .expect(200);

    // Seed an active ElectroCo biller with fixed 2.50 EGP fee
    const biller = await prisma.biller.create({
      data: {
        code: ids.billerCode('ELECTRO'),
        name: 'ElectroCo Notifications Test',
        category: 'ELECTRICITY',
        protocol: BillerProtocol.REST_SYNC,
        endpointConfig: { mode: 'mock' },
        feeConfigurations: {
          create: {
            feeType: FeeType.FIXED,
            fixedAmount: '2.50',
          },
        },
      },
    });
    billerId = biller.id;

    // Drain any setup notifications (e.g., wallet top-up SMS/Push enqueued above)
    // and any stale pending outbox events from other E2E suites running against
    // the same persistent PostgreSQL database before starting Hard Case #5.
    smsShouldFail = false;
    const drainNow = new Date(Date.now() + 3_600_000);
    for (let i = 0; i < 20; i++) {
      const drained = await outboxRelayService.runWorkerCycle(drainNow);
      if (
        drained.publishedOutboxEvents === 0 &&
        drained.consumedBrokerMessages === 0 &&
        drained.processedRetries === 0
      ) {
        break;
      }
    }

    // Ensure admin user exists for any cleanup/reference if needed
    void hashPassword;
    void UserRole;
  });

  afterAll(async () => {
    if (previousJwtSecret === undefined) {
      delete process.env.JWT_SECRET;
    } else {
      process.env.JWT_SECRET = previousJwtSecret;
    }
    await app.close();
  });

  it('Hard Case #5: SMS provider down does not fail Completed payment, retries 3 times, and marks SMS UNDELIVERED while Push is SENT', async () => {
    smsShouldFail = true;
    const smsCallsBefore = smsSendCalls;
    const pushCallsBefore = pushSendCalls;

    // 1. Execute real payment through HTTP endpoint
    const payRes = await request(app.getHttpServer())
      .post('/api/v1/payments')
      .set('Authorization', `Bearer ${customerToken}`)
      .set('Idempotency-Key', ids.idempotencyKey('hc5-payment-1'))
      .send({
        billerId: billerId.toString(),
        billReference: 'MTR-HC5-001',
        billAmount: '100.00',
      })
      .expect(200);

    const paymentId = BigInt(payRes.body.data.id as string);
    expect(payRes.body.data.status).toBe(PaymentStatus.COMPLETED);

    // Provider was NOT called synchronously inside payment transaction
    expect(smsSendCalls).toBe(smsCallsBefore);
    expect(pushSendCalls).toBe(pushCallsBefore);

    // 2. Verify durable outbox events committed atomically with payment
    const outboxRows = await prisma.outboxEvent.findMany({
      where: {
        aggregateType: 'Payment',
        aggregateId: paymentId,
      },
      orderBy: { id: 'asc' },
    });
    expect(outboxRows.length).toBe(2);
    expect(outboxRows.every((e) => e.status === OutboxEventStatus.PENDING)).toBe(
      true,
    );
    expect(
      outboxRows.every(
        (e) => e.eventType === NOTIFICATION_EVENT_TYPES.PAYMENT_COMPLETED,
      ),
    ).toBe(true);

    // 3. Worker cycle 1 (initial attempt): Push -> SENT, SMS -> FAILED (retryCount = 1)
    const t0 = new Date('2026-12-13T12:00:00.000Z');
    await outboxRelayService.runWorkerCycle(t0);

    let notifs = await notificationsService.findByPaymentId(paymentId);
    const pushNotif = notifs.find((n) => n.channel === NotificationChannel.PUSH);
    let smsNotif = notifs.find((n) => n.channel === NotificationChannel.SMS);

    expect(pushNotif?.status).toBe(NotificationStatus.SENT);
    expect(smsNotif?.status).toBe(NotificationStatus.FAILED);
    expect(smsNotif?.retryCount).toBe(1);
    expect(smsNotif?.nextRetryAt).not.toBeNull();

    // 4. Retry #1 (+2s), Retry #2 (+5s), Retry #3 (+10s) -> UNDELIVERED
    await outboxRelayService.runWorkerCycle(
      new Date('2026-12-13T12:00:02.000Z'),
    );
    await outboxRelayService.runWorkerCycle(
      new Date('2026-12-13T12:00:10.000Z'),
    );
    await outboxRelayService.runWorkerCycle(
      new Date('2026-12-13T12:00:30.000Z'),
    );

    notifs = await notificationsService.findByPaymentId(paymentId);
    const paymentSmsNotifs = notifs.filter(
      (n) => n.channel === NotificationChannel.SMS,
    );
    expect(paymentSmsNotifs).toHaveLength(1);
    smsNotif = paymentSmsNotifs[0];

    expect(smsNotif?.status).toBe(NotificationStatus.UNDELIVERED);
    expect(smsNotif?.retryCount).toBe(3);
    expect(smsNotif?.nextRetryAt).toBeNull();
    expect(smsNotif?.lastError).toContain('503');
    // 1 initial attempt + 3 automatic retries = 4 total SMS attempts for this payment
    // (parallel E2E suites sharing the test DB may enqueue unrelated SMS rows in the same DB)
    expect(smsCallsByPaymentId.get(paymentId.toString())).toBe(4);
    expect(smsSendCalls - smsCallsBefore).toBeGreaterThanOrEqual(4);

    // 5. Payment remains COMPLETED and ledger settlement occurred exactly once
    const dbPayment = await prisma.payment.findUniqueOrThrow({
      where: { id: paymentId },
      include: { journalTransactions: true },
    });
    expect(dbPayment.status).toBe(PaymentStatus.COMPLETED);
    expect(dbPayment.journalTransactions.length).toBe(2); // PAYMENT_HOLD + PAYMENT_SETTLEMENT
  });

  it('rolls back outbox_events atomically when the enclosing database transaction rolls back', async () => {
    const beforeCount = await prisma.outboxEvent.count({
      where: { aggregateType: 'User', aggregateId: customerUserId },
    });

    await expect(
      prisma.runInTransaction(async (tx) => {
        await notificationsService.enqueueNotification(
          {
            recipientUserId: customerUserId,
            channel: NotificationChannel.SMS,
            destination: customerPhone,
            messageBody: 'Must roll back with tx',
          },
          tx,
        );
        throw new Error('Simulated payment DB failure');
      }),
    ).rejects.toThrow('Simulated payment DB failure');

    const afterCount = await prisma.outboxEvent.count({
      where: { aggregateType: 'User', aggregateId: customerUserId },
    });
    expect(afterCount).toBe(beforeCount);
  });

  it('survives worker restart for pending retries, supports EMAIL templates, and ignores duplicate broker delivery', async () => {
    smsShouldFail = true;
    const emailCallsBefore = emailSendCalls;

    await notificationsService.enqueueNotification({
      recipientUserId: customerUserId,
      channel: NotificationChannel.EMAIL,
      destination: customerEmail,
      messageBody: '',
      eventType: NOTIFICATION_EVENT_TYPES.PAYMENT_COMPLETED,
      templateKey: 'PAYMENT_COMPLETED',
      templateVariables: {
        paymentReference: 'PAY-EMAIL-E2E',
        billerName: 'ElectroCo',
        totalAmount: '102.50',
        timestamp: '2026-12-13T12:15:00Z',
      },
    });

    await notificationsService.enqueueNotification({
      recipientUserId: customerUserId,
      channel: NotificationChannel.SMS,
      destination: customerPhone,
      messageBody: 'Restart recovery SMS',
      eventType: NOTIFICATION_EVENT_TYPES.PAYMENT_COMPLETED,
    });

    // Cycle 1: Email -> SENT, SMS -> FAILED (retry 1)
    await outboxRelayService.runWorkerCycle(
      new Date('2026-12-13T12:15:00.000Z'),
    );
    expect(emailSendCalls).toBe(emailCallsBefore + 1);

    // Simulate worker restart by instantiating fresh services against same PostgreSQL DB
    smsShouldFail = false;
    const restartedService = new NotificationsService(prisma, [
      mockSmsAdapter,
      mockPushAdapter,
      mockEmailAdapter,
    ]);
    const restartedObserver = new PaymentNotificationObserver(restartedService);
    const restartedRelay = new OutboxRelayService(
      prisma,
      restartedService,
      broker,
      [restartedObserver],
    );

    await restartedRelay.runWorkerCycle(new Date('2026-12-13T12:15:05.000Z'));

    const latestSms = await prisma.notification.findFirstOrThrow({
      where: {
        userId: customerUserId,
        channel: NotificationChannel.SMS,
        messageBody: 'Restart recovery SMS',
      },
      orderBy: { id: 'desc' },
    });
    expect(latestSms.status).toBe(NotificationStatus.SENT);
    expect(latestSms.sentAt).toBeInstanceOf(Date);

    // Duplicate delivery of the already-SENT outbox event is idempotent
    const callsBeforeDup = smsSendCalls;
    await paymentObserver.handle({
      outboxEventId: latestSms.outboxEventId!.toString(),
      aggregateType: 'User',
      aggregateId: customerUserId.toString(),
      eventType: NOTIFICATION_EVENT_TYPES.PAYMENT_COMPLETED,
      payload: {
        recipientUserId: customerUserId.toString(),
        paymentId: null,
        channel: NotificationChannel.SMS,
        destination: customerPhone,
        messageBody: 'Restart recovery SMS',
        eventType: NOTIFICATION_EVENT_TYPES.PAYMENT_COMPLETED,
      },
      occurredAt: new Date().toISOString(),
    });
    expect(smsSendCalls).toBe(callsBeforeDup);
  });

  it('DEF-13: delivers refund and dispute-rejection SMS to customer phoneNumber (passing notification validation) and keeps refund COMPLETED if SMS provider is down', async () => {
    smsShouldFail = false;

    // Seed Support user for dispute approval/rejection and direct refund execution
    const supportPhone = ids.phoneNumber();
    const supportHash = await hashPassword(password);
    await prisma.user.create({
      data: {
        phoneNumber: supportPhone,
        email: ids.email('support'),
        fullName: 'Notifications E2E Support',
        passwordHash: supportHash,
        role: UserRole.SUPPORT,
        verificationTier: VerificationTier.VERIFIED,
        status: AccountStatus.ACTIVE,
        kycStatus: KycStatus.VERIFIED,
      },
    });

    const supportLogin = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ phoneNumber: supportPhone, password })
      .expect(200);
    const supportToken = supportLogin.body.data.accessToken as string;

    // 1. Create two COMPLETED payments for dispute-approval refund and dispute-rejection flows
    const payApproveRes = await request(app.getHttpServer())
      .post('/api/v1/payments')
      .set('Authorization', `Bearer ${customerToken}`)
      .set('Idempotency-Key', ids.idempotencyKey('def13-approve-pay'))
      .send({
        billerId: billerId.toString(),
        billReference: 'MTR-DEF13-APPROVE',
        billAmount: '50.00',
      })
      .expect(200);
    const approvePaymentId = BigInt(payApproveRes.body.data.id as string);

    const payRejectRes = await request(app.getHttpServer())
      .post('/api/v1/payments')
      .set('Authorization', `Bearer ${customerToken}`)
      .set('Idempotency-Key', ids.idempotencyKey('def13-reject-pay'))
      .send({
        billerId: billerId.toString(),
        billReference: 'MTR-DEF13-REJECT',
        billAmount: '50.00',
      })
      .expect(200);
    const rejectPaymentId = BigInt(payRejectRes.body.data.id as string);

    // Drain payment completion notifications first
    await outboxRelayService.runWorkerCycle(
      new Date('2026-12-13T12:20:00.000Z'),
    );

    // 2. Open & approve dispute -> triggers refund SMS to customerPhone
    const openApprove = await request(app.getHttpServer())
      .post('/api/v1/disputes')
      .set('Authorization', `Bearer ${customerToken}`)
      .send({
        paymentId: approvePaymentId.toString(),
        reason: 'DEF-13 refund SMS verification dispute',
      })
      .expect(201);

    const approved = await request(app.getHttpServer())
      .patch(`/api/v1/disputes/${openApprove.body.data.id}/approve`)
      .set('Authorization', `Bearer ${supportToken}`)
      .send({ notes: 'Approved refund for DEF-13 SMS destination test' })
      .expect(200);
    expect(approved.body.data.status).toBe(DisputeStatus.APPROVED);
    expect(approved.body.data.refundTransaction.status).toBe(
      RefundStatus.COMPLETED,
    );

    // 3. Open & reject dispute -> triggers dispute-rejection SMS to customerPhone
    const openReject = await request(app.getHttpServer())
      .post('/api/v1/disputes')
      .set('Authorization', `Bearer ${customerToken}`)
      .send({
        paymentId: rejectPaymentId.toString(),
        reason: 'DEF-13 dispute rejection SMS verification',
      })
      .expect(201);

    const rejected = await request(app.getHttpServer())
      .patch(`/api/v1/disputes/${openReject.body.data.id}/reject`)
      .set('Authorization', `Bearer ${supportToken}`)
      .send({ notes: 'Meter credited accurately per ElectroCo logs' })
      .expect(200);
    expect(rejected.body.data.status).toBe(DisputeStatus.REJECTED);

    // Run worker cycle to deliver both refund and dispute-rejection outbox events
    await outboxRelayService.runWorkerCycle(
      new Date('2026-12-13T12:25:00.000Z'),
    );

    const approveNotifs =
      await notificationsService.findByPaymentId(approvePaymentId);
    const refundSms = approveNotifs.find(
      (n) =>
        n.channel === NotificationChannel.SMS &&
        n.messageBody.includes('Refund of 50.00 EGP'),
    );
    expect(refundSms).toBeDefined();
    expect(refundSms?.destination).toBe(customerPhone);
    expect(refundSms?.destination).not.toBe(customerUserId.toString());
    expect(refundSms?.status).toBe(NotificationStatus.SENT);
    expect(refundSms?.lastError).toBeNull();

    const rejectNotifs =
      await notificationsService.findByPaymentId(rejectPaymentId);
    const rejectSms = rejectNotifs.find(
      (n) =>
        n.channel === NotificationChannel.SMS &&
        n.messageBody.includes('was reviewed and rejected'),
    );
    expect(rejectSms).toBeDefined();
    expect(rejectSms?.destination).toBe(customerPhone);
    expect(rejectSms?.destination).not.toBe(customerUserId.toString());
    expect(rejectSms?.status).toBe(NotificationStatus.SENT);
    expect(rejectSms?.lastError).toBeNull();

    // 4. Direct refund while SMS provider is down -> refund stays COMPLETED, SMS retries -> UNDELIVERED
    const payOutageRes = await request(app.getHttpServer())
      .post('/api/v1/payments')
      .set('Authorization', `Bearer ${customerToken}`)
      .set('Idempotency-Key', ids.idempotencyKey('def13-outage-pay'))
      .send({
        billerId: billerId.toString(),
        billReference: 'MTR-DEF13-OUTAGE',
        billAmount: '50.00',
      })
      .expect(200);
    const outagePaymentId = BigInt(payOutageRes.body.data.id as string);
    await outboxRelayService.runWorkerCycle(
      new Date('2026-12-13T12:30:00.000Z'),
    );

    smsShouldFail = true;
    const directRefund = await request(app.getHttpServer())
      .post('/api/v1/refunds')
      .set('Authorization', `Bearer ${supportToken}`)
      .send({
        paymentId: outagePaymentId.toString(),
        reason: 'DEF-13 refund during SMS provider outage',
      })
      .expect(201);
    expect(directRefund.body.data.status).toBe(RefundStatus.COMPLETED);

    // Initial + 3 retries -> UNDELIVERED while RefundTransaction remains COMPLETED
    await outboxRelayService.runWorkerCycle(
      new Date('2026-12-13T12:35:00.000Z'),
    );
    await outboxRelayService.runWorkerCycle(
      new Date('2026-12-13T12:35:02.000Z'),
    );
    await outboxRelayService.runWorkerCycle(
      new Date('2026-12-13T12:35:10.000Z'),
    );
    await outboxRelayService.runWorkerCycle(
      new Date('2026-12-13T12:35:30.000Z'),
    );

    const outageNotifs =
      await notificationsService.findByPaymentId(outagePaymentId);
    const outageRefundSms = outageNotifs.find(
      (n) =>
        n.channel === NotificationChannel.SMS &&
        n.messageBody.includes('Refund of 50.00 EGP'),
    );
    expect(outageRefundSms).toBeDefined();
    expect(outageRefundSms?.destination).toBe(customerPhone);
    expect(outageRefundSms?.status).toBe(NotificationStatus.UNDELIVERED);
    expect(outageRefundSms?.retryCount).toBe(3);

    const persistedRefund = await prisma.refundTransaction.findUniqueOrThrow({
      where: { id: BigInt(directRefund.body.data.id as string) },
    });
    expect(persistedRefund.status).toBe(RefundStatus.COMPLETED);
  });
});
