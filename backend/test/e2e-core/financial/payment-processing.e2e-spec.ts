import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../../../src/app.module.js';
import { configureApp } from '../../../src/app.setup.js';
import {
  AccountStatus,
  BillerCancellationStatus,
  BillerProtocol,
  BillerStatus,
  BillInquiryStatus,
  CallbackProcessingStatus,
  DisputeStatus,
  KycStatus,
  NotificationChannel,
  PaymentStatus,
  RefundStatus,
  UserRole,
  VerificationTier,
} from '../../../src/common/enums/domain.enums.js';
import { DomainErrorCode } from '../../../src/common/exceptions/domain.exception.js';
import { Prisma } from '../../../src/generated/prisma/client.js';
import { BillerAdapterFactory } from '../../../src/modules/biller-management/billers/adapters/biller-adapter.factory.js';
import type {
  BillerAdapter,
  BillerPaymentExecutionRequest,
  BillerPaymentResponse,
} from '../../../src/modules/biller-management/billers/interfaces/biller-adapter.interface.js';
import { hashPassword } from '../../../src/modules/identity-administration/users/utils/password-hasher.util.js';
import {
  BILLER_CALLBACK_SIGNATURE_HEADER,
  computeBillerCallbackSignature,
} from '../../../src/modules/payment-processing/common/payment-callback-signature.verifier.js';
import {
  PAYMENT_FINANCIAL_GATEWAY,
  type PaymentFinancialGateway,
} from '../../../src/modules/payment-processing/common/payment-financial.gateway.js';
import { PAYMENT_BILLER_TIMEOUT_MS } from '../../../src/modules/payment-processing/payments/policies/payment-retry.policy.js';
import { NotificationsService } from '../../../src/modules/supporting/notifications/notifications.service.js';
import { PrismaService } from '../../../src/prisma/prisma.service.js';
import { createE2eTestIds } from '../../helpers/e2e-test-ids.js';

describe('Payment Processing — Payments, Callbacks, Retries, Disputes & Refunds (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;

  const previousJwtSecret = process.env.JWT_SECRET;
  const previousCallbackSecret = process.env.BILLER_CALLBACK_SECRET;
  const callbackHmacSecret =
    process.env.BILLER_CALLBACK_SECRET?.trim() ||
    'paylink_payment_e2e_callback_hmac_secret_2026';
  const ids = createE2eTestIds('pp');
  const password = 'PayLinkTest!2026';

  const customerAPhone = ids.phoneNumber();
  const customerBPhone = ids.phoneNumber();
  const agentPhone = ids.phoneNumber();
  const supportPhone = ids.phoneNumber();

  const createdUserIds: bigint[] = [];
  const createdBillerIds: bigint[] = [];
  const createdInquiryIds: bigint[] = [];

  let customerAId: bigint;
  let customerAWalletId: bigint;
  let customerBId: bigint;
  let agentId: bigint;
  let agentWalletId: bigint;
  let supportId: bigint;

  let customerAToken: string;
  let customerBToken: string;
  let agentToken: string;
  let supportToken: string;

  let electroBillerId: bigint;
  let aquaBillerId: bigint;
  let topupBillerId: bigint;
  let disabledBillerId: bigint;
  let aquaInquiryId: bigint;

  const electroCode = ids.billerCode('ELECTRO');
  const aquaCode = ids.billerCode('AQUA');
  const topupCode = ids.billerCode('TOPUP');
  const disabledCode = ids.billerCode('DIS');

  // Deterministic in-memory wallet balance & ledger tracking test double
  const walletBalances = new Map<
    string,
    { available: Prisma.Decimal; held: Prisma.Decimal }
  >();
  let holdCalls = 0;
  let settleCalls = 0;
  let releaseCalls = 0;
  let refundCalls = 0;
  let failNextSettleOnce = false;
  let failNextReleaseOnce = false;

  const capturedSmsMessages: string[] = [];
  const capturedNotifications: Array<{
    recipientUserId: bigint;
    paymentId?: bigint | null;
    channel: NotificationChannel;
    destination: string;
    messageBody: string;
    eventType?: string;
  }> = [];

  // Deterministic biller behavior controls
  let nextElectroExecute: (() => Promise<BillerPaymentResponse>) | null = null;
  let nextElectroQuery: (() => Promise<BillerPaymentResponse>) | null = null;
  const nextCancellationResult = true;

  const mockFinancialGateway: PaymentFinancialGateway = {
    async calculateFeeBreakdown(_billerId, billAmount, isAgentAssisted) {
      const fee = new Prisma.Decimal('2.50');
      const commission = isAgentAssisted
        ? new Prisma.Decimal('1.00')
        : new Prisma.Decimal('0.00');
      const total = new Prisma.Decimal(billAmount).plus(fee);
      return {
        billAmount,
        serviceFee: fee.toFixed(2),
        agentCommission: commission.toFixed(2),
        totalAmount: total.toFixed(2),
        promoApplied: false,
      };
    },
    async computeWalletBalance(walletId) {
      const state = walletBalances.get(walletId.toString()) ?? {
        available: new Prisma.Decimal('0.00'),
        held: new Prisma.Decimal('0.00'),
      };
      return {
        walletId,
        currency: 'EGP',
        availableBalance: state.available.toFixed(2),
        heldBalance: state.held.toFixed(2),
      };
    },
    async holdFunds(input) {
      holdCalls += 1;
      const state = walletBalances.get(input.payerWalletId.toString())!;
      const amount = new Prisma.Decimal(input.totalAmount);
      state.available = state.available.minus(amount);
      state.held = state.held.plus(amount);
      return { journalReference: `JRN-HOLD-${input.paymentReference}` };
    },
    async settleHold(input) {
      if (failNextSettleOnce) {
        failNextSettleOnce = false;
        throw new Error('Simulated ledger settlement failure');
      }
      settleCalls += 1;
      const state = walletBalances.get(input.payerWalletId.toString())!;
      const amount = new Prisma.Decimal(input.totalAmount);
      state.held = state.held.minus(amount);
      if (input.agentWalletId && new Prisma.Decimal(input.agentCommission).gt(0)) {
        const agentState = walletBalances.get(input.agentWalletId.toString())!;
        agentState.available = agentState.available.plus(input.agentCommission);
      }
      return { journalReference: `JRN-SETTLE-${input.paymentReference}` };
    },
    async releaseHold(input) {
      if (failNextReleaseOnce) {
        failNextReleaseOnce = false;
        throw new Error('Simulated ledger hold release failure');
      }
      releaseCalls += 1;
      const state = walletBalances.get(input.payerWalletId.toString())!;
      const amount = new Prisma.Decimal(input.totalAmount);
      state.held = state.held.minus(amount);
      state.available = state.available.plus(amount);
      return { journalReference: `JRN-RELEASE-${input.paymentReference}` };
    },
    async postCompletedPaymentRefund(input) {
      refundCalls += 1;
      const state = walletBalances.get(input.payerWalletId.toString())!;
      state.available = state.available.plus(input.refundAmount);
      return { journalReference: `JRN-REFUND-${input.refundTransactionId.toString()}` };
    },
  };

  const electroAdapter: BillerAdapter = {
    supports: (code) => code === electroCode,
    inquireBill: async (accountRef) => ({
      billReference: accountRef,
      outstandingAmount: '350.00',
      rawData: {},
    }),
    executePayment: async (req: BillerPaymentExecutionRequest) => {
      if (nextElectroExecute) {
        const fn = nextElectroExecute;
        nextElectroExecute = null;
        return fn();
      }
      return {
        outcome: 'PAID',
        externalTransactionReference: `EXT-${req.paymentReference}`,
      };
    },
    queryPaymentStatus: async (paymentRef) => {
      if (nextElectroQuery) {
        const fn = nextElectroQuery;
        nextElectroQuery = null;
        return fn();
      }
      return {
        outcome: 'PAID',
        externalTransactionReference: `EXT-Q-${paymentRef}`,
      };
    },
    notifyCancellation: async () => nextCancellationResult,
  };

  const aquaAdapter: BillerAdapter = {
    supports: (code) => code === aquaCode,
    inquireBill: async (accountRef) => ({
      billReference: accountRef,
      outstandingAmount: '120.00',
      rawData: {},
    }),
    executePayment: async () => ({
      outcome: 'REJECTED',
      reason: 'AquaCo rejected water meter reference',
    }),
    queryPaymentStatus: async () => ({
      outcome: 'REJECTED',
      reason: 'Payment not found at AquaCo',
    }),
    notifyCancellation: async () => true,
  };

  const topupAdapter: BillerAdapter = {
    supports: (code) => code === topupCode,
    inquireBill: async (accountRef) => ({
      billReference: accountRef,
      outstandingAmount: '100.00',
      rawData: {},
    }),
    executePayment: async (req) => ({
      outcome: 'ACCEPTED_ASYNC',
      externalTransactionReference: `TOPUP-${req.paymentReference}`,
    }),
    queryPaymentStatus: async () => ({
      outcome: 'ACCEPTED_ASYNC',
    }),
    notifyCancellation: async () => true,
  };

  const mockNotificationsService = {
    enqueueNotification: async (payload: {
      recipientUserId: bigint;
      paymentId?: bigint | null;
      channel: NotificationChannel;
      destination: string;
      messageBody: string;
      eventType?: string;
    }) => {
      capturedNotifications.push(payload);
      capturedSmsMessages.push(payload.messageBody);
    },
    processPendingRetries: async () => undefined,
  };

  beforeAll(async () => {
    process.env.JWT_SECRET =
      'paylink_payment_e2e_secret_minimum_32_characters_long';
    process.env.BILLER_CALLBACK_SECRET = callbackHmacSecret;

    const testAdapters = [electroAdapter, aquaAdapter, topupAdapter];
    const mockAdapterFactory = {
      resolveAdapter: (target: { code: string }) => {
        const match = testAdapters.find((a) => a.supports(target.code));
        if (!match) {
          throw new Error(`No test adapter for ${target.code}`);
        }
        return match;
      },
      listRegisteredAdapters: () => testAdapters,
    };

    const moduleFixture = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(PAYMENT_FINANCIAL_GATEWAY)
      .useValue(mockFinancialGateway)
      .overrideProvider(BillerAdapterFactory)
      .useValue(mockAdapterFactory)
      .overrideProvider(PAYMENT_BILLER_TIMEOUT_MS)
      .useValue(60)
      .overrideProvider(NotificationsService)
      .useValue(mockNotificationsService)
      .compile();

    app = moduleFixture.createNestApplication();
    configureApp(app);
    prisma = app.get(PrismaService);
    await app.init();

    // Register Customers via real Identity endpoint
    const regA = await request(app.getHttpServer())
      .post('/api/v1/users/register')
      .send({
        phoneNumber: customerAPhone,
        fullName: 'Payment E2E Customer A',
        email: ids.email('cust-a'),
        password,
      })
      .expect(201);
    customerAId = BigInt(regA.body.data.id);
    customerAWalletId = BigInt(regA.body.data.walletId);
    createdUserIds.push(customerAId);

    const regB = await request(app.getHttpServer())
      .post('/api/v1/users/register')
      .send({
        phoneNumber: customerBPhone,
        fullName: 'Payment E2E Customer B',
        email: ids.email('cust-b'),
        password,
      })
      .expect(201);
    customerBId = BigInt(regB.body.data.id);
    createdUserIds.push(customerBId);

    // Seed Agent + Wallet and Support user directly in isolated fixtures
    const passwordHash = await hashPassword(password);
    const agentUser = await prisma.user.create({
      data: {
        phoneNumber: agentPhone,
        email: ids.email('agent'),
        fullName: 'Payment E2E Agent',
        passwordHash,
        role: UserRole.AGENT,
        verificationTier: VerificationTier.VERIFIED,
        status: AccountStatus.ACTIVE,
        kycStatus: KycStatus.VERIFIED,
      },
    });
    agentId = agentUser.id;
    createdUserIds.push(agentId);

    const agentWallet = await prisma.wallet.create({
      data: { userId: agentId, currency: 'EGP' },
    });
    agentWalletId = agentWallet.id;

    const supportUser = await prisma.user.create({
      data: {
        phoneNumber: supportPhone,
        email: ids.email('support'),
        fullName: 'Payment E2E Support',
        passwordHash,
        role: UserRole.SUPPORT,
        verificationTier: VerificationTier.VERIFIED,
        status: AccountStatus.ACTIVE,
        kycStatus: KycStatus.VERIFIED,
      },
    });
    supportId = supportUser.id;
    createdUserIds.push(supportId);

    // Seed initial simulated balances
    walletBalances.set(customerAWalletId.toString(), {
      available: new Prisma.Decimal('4500.00'),
      held: new Prisma.Decimal('0.00'),
    });
    walletBalances.set(agentWalletId.toString(), {
      available: new Prisma.Decimal('5000.00'),
      held: new Prisma.Decimal('0.00'),
    });

    // Seed Billers & BillInquiry fixtures
    const electro = await prisma.biller.create({
      data: {
        code: electroCode,
        name: 'ElectroCo E2E',
        category: 'ELECTRICITY',
        protocol: BillerProtocol.REST_SYNC,
        status: BillerStatus.ACTIVE,
        endpointConfig: { baseUrl: 'http://mock-electroco' },
      },
    });
    electroBillerId = electro.id;
    createdBillerIds.push(electroBillerId);

    const aqua = await prisma.biller.create({
      data: {
        code: aquaCode,
        name: 'AquaCo E2E',
        category: 'WATER',
        protocol: BillerProtocol.SOAP_XML,
        status: BillerStatus.ACTIVE,
        endpointConfig: { baseUrl: 'http://mock-aquaco' },
      },
    });
    aquaBillerId = aqua.id;
    createdBillerIds.push(aquaBillerId);

    const topup = await prisma.biller.create({
      data: {
        code: topupCode,
        name: 'TopUpNet E2E',
        category: 'TELECOM',
        protocol: BillerProtocol.REST_ASYNC,
        status: BillerStatus.ACTIVE,
        endpointConfig: { baseUrl: 'http://mock-topupnet' },
      },
    });
    topupBillerId = topup.id;
    createdBillerIds.push(topupBillerId);

    const disabled = await prisma.biller.create({
      data: {
        code: disabledCode,
        name: 'Disabled Biller E2E',
        category: 'ELECTRICITY',
        protocol: BillerProtocol.REST_SYNC,
        status: BillerStatus.DISABLED,
        endpointConfig: {},
      },
    });
    disabledBillerId = disabled.id;
    createdBillerIds.push(disabledBillerId);

    const inquiry = await prisma.billInquiry.create({
      data: {
        billerId: aquaBillerId,
        requestedByUserId: customerAId,
        inquiryReference: ids.reference('INQ-AQUA'),
        billReference: 'WATER-MTR-100',
        inquiryData: { meter: 'WATER-MTR-100' },
        outstandingAmount: new Prisma.Decimal('120.00'),
        feeAmount: new Prisma.Decimal('2.50'),
        totalDue: new Prisma.Decimal('122.50'),
        status: BillInquiryStatus.ACTIVE,
        expiresAt: new Date(Date.now() + 600_000),
      },
    });
    aquaInquiryId = inquiry.id;
    createdInquiryIds.push(aquaInquiryId);

    // Authenticate all actors via real AuthController
    const login = async (phoneNumber: string) => {
      const res = await request(app.getHttpServer())
        .post('/api/v1/auth/login')
        .send({ phoneNumber, password })
        .expect(200);
      return res.body.data.accessToken as string;
    };

    customerAToken = await login(customerAPhone);
    customerBToken = await login(customerBPhone);
    agentToken = await login(agentPhone);
    supportToken = await login(supportPhone);
  });

  afterAll(async () => {
    if (prisma) {
      const payments = await prisma.payment.findMany({
        where: { initiatedByUserId: { in: createdUserIds } },
        select: { id: true },
      });
      const paymentIds = payments.map((p) => p.id);

      if (paymentIds.length > 0) {
        await prisma.paymentCallback.deleteMany({
          where: { paymentId: { in: paymentIds } },
        });
        await prisma.paymentStateHistory.deleteMany({
          where: { paymentId: { in: paymentIds } },
        });
        await prisma.agentPaymentApproval.deleteMany({
          where: { paymentId: { in: paymentIds } },
        });
        await prisma.refundTransaction.deleteMany({
          where: { paymentId: { in: paymentIds } },
        });
        await prisma.disputeTicket.deleteMany({
          where: { paymentId: { in: paymentIds } },
        });
        await prisma.payment.deleteMany({
          where: { id: { in: paymentIds } },
        });
      }

      if (createdInquiryIds.length > 0) {
        await prisma.billInquiry.deleteMany({
          where: { id: { in: createdInquiryIds } },
        });
      }

      if (createdBillerIds.length > 0) {
        await prisma.biller.deleteMany({
          where: { id: { in: createdBillerIds } },
        });
      }
      // Immutable audit_logs and their FK-referenced users/wallets are
      // intentionally preserved to honor trg_audit_logs_immutable and ON DELETE RESTRICT.
    }

    await app?.close();

    if (previousJwtSecret === undefined) {
      delete process.env.JWT_SECRET;
    } else {
      process.env.JWT_SECRET = previousJwtSecret;
    }
    if (previousCallbackSecret === undefined) {
      delete process.env.BILLER_CALLBACK_SECRET;
    } else {
      process.env.BILLER_CALLBACK_SECRET = previousCallbackSecret;
    }
  });

  let completedPaymentId: string;
  let completedPaymentReference: string;
  let secondCompletedPaymentId: string;

  it('rejects unauthenticated requests (401), forbidden roles (403), and missing Idempotency-Key (400)', async () => {
    await request(app.getHttpServer())
      .post('/api/v1/payments')
      .send({
        billerId: electroBillerId.toString(),
        billReference: 'MTR-UNAUTH',
        billAmount: '50.00',
      })
      .expect(401);

    await request(app.getHttpServer())
      .post('/api/v1/payments')
      .set('Authorization', `Bearer ${supportToken}`)
      .set('Idempotency-Key', ids.idempotencyKey('forbid'))
      .send({
        billerId: electroBillerId.toString(),
        billReference: 'MTR-SUP',
        billAmount: '50.00',
      })
      .expect(403);

    const missingKey = await request(app.getHttpServer())
      .post('/api/v1/payments')
      .set('Authorization', `Bearer ${customerAToken}`)
      .send({
        billerId: electroBillerId.toString(),
        billReference: 'MTR-NOKEY',
        billAmount: '50.00',
      })
      .expect(400);
    expect(missingKey.body.error.code).toBe(DomainErrorCode.VALIDATION_ERROR);
  });

  it('executes personal bill payment end-to-end (200 OK), supports idempotent replay without double charge, and enforces ownership on reads', async () => {
    const idemKey = ids.idempotencyKey('happy');
    const holdsBefore = holdCalls;
    const settlesBefore = settleCalls;

    const created = await request(app.getHttpServer())
      .post('/api/v1/payments')
      .set('Authorization', `Bearer ${customerAToken}`)
      .set('Idempotency-Key', idemKey)
      .send({
        billerId: electroBillerId.toString(),
        billReference: 'MTR-350-E2E',
        billAmount: '350.00',
      })
      .expect(200);

    expect(created.body.success).toBe(true);
    expect(created.body.data.status).toBe(PaymentStatus.COMPLETED);
    expect(created.body.data.billAmount).toBe('350.00');
    expect(created.body.data.serviceFee).toBe('2.50');
    expect(created.body.data.totalAmount).toBe('352.50');
    expect(
      created.body.data.stateHistory.map(
        (h: { toStatus: string }) => h.toStatus,
      ),
    ).toEqual([
      PaymentStatus.INITIATED,
      PaymentStatus.FUNDS_HELD,
      PaymentStatus.SENT_TO_BILLER,
      PaymentStatus.COMPLETED,
    ]);
    expect(holdCalls).toBe(holdsBefore + 1);
    expect(settleCalls).toBe(settlesBefore + 1);

    completedPaymentId = created.body.data.id;
    completedPaymentReference = created.body.data.paymentReference;

    // Idempotent replay returns cached payment without calling hold/settle again
    const replay = await request(app.getHttpServer())
      .post('/api/v1/payments')
      .set('Authorization', `Bearer ${customerAToken}`)
      .set('Idempotency-Key', idemKey)
      .send({
        billerId: electroBillerId.toString(),
        billReference: 'MTR-350-E2E',
        billAmount: '350.00',
      })
      .expect(200);
    expect(replay.body.data.id).toBe(completedPaymentId);
    expect(replay.body.data.idempotentReplay).toBe(true);
    expect(holdCalls).toBe(holdsBefore + 1);
    expect(settleCalls).toBe(settlesBefore + 1);

    // Owner and Support can read payment, reference, and history; Customer B is forbidden (IDOR protection)
    await request(app.getHttpServer())
      .get(`/api/v1/payments/${completedPaymentId}`)
      .set('Authorization', `Bearer ${customerAToken}`)
      .expect(200);

    await request(app.getHttpServer())
      .get(`/api/v1/payments/reference/${completedPaymentReference}`)
      .set('Authorization', `Bearer ${supportToken}`)
      .expect(200);

    const historyRes = await request(app.getHttpServer())
      .get(`/api/v1/payments/${completedPaymentId}/history`)
      .set('Authorization', `Bearer ${customerAToken}`)
      .expect(200);
    expect(historyRes.body.data).toHaveLength(4);

    await request(app.getHttpServer())
      .get(`/api/v1/payments/${completedPaymentId}`)
      .set('Authorization', `Bearer ${customerBToken}`)
      .expect(403);
  });

  it('rejects disabled biller (422), AquaCo overpayment against BillInquiry (422), and single-payment limit violation (422)', async () => {
    const disRes = await request(app.getHttpServer())
      .post('/api/v1/payments')
      .set('Authorization', `Bearer ${customerAToken}`)
      .set('Idempotency-Key', ids.idempotencyKey('dis'))
      .send({
        billerId: disabledBillerId.toString(),
        billReference: 'MTR-DIS',
        billAmount: '50.00',
      })
      .expect(422);
    expect(disRes.body.error.code).toBe(DomainErrorCode.BILLER_DISABLED);

    await request(app.getHttpServer())
      .post('/api/v1/payments')
      .set('Authorization', `Bearer ${customerAToken}`)
      .set('Idempotency-Key', ids.idempotencyKey('aqua-over'))
      .send({
        billerId: aquaBillerId.toString(),
        billInquiryId: aquaInquiryId.toString(),
        billReference: 'WATER-MTR-100',
        billAmount: '150.00',
      })
      .expect(422);

    // Below 5.00 EGP minimum single payment (enforced by Shimaa's live LimitsService)
    const minLimitRes = await request(app.getHttpServer())
      .post('/api/v1/payments')
      .set('Authorization', `Bearer ${customerAToken}`)
      .set('Idempotency-Key', ids.idempotencyKey('min-lim'))
      .send({
        billerId: electroBillerId.toString(),
        billReference: 'MTR-SMALL',
        billAmount: '2.00',
      })
      .expect(422);
    expect(minLimitRes.body.error.code).toBe(DomainErrorCode.LIMIT_EXCEEDED);
  });

  it('handles explicit biller refusal with automatic hold release (SENT_TO_BILLER -> FAILED -> REFUNDED) and recovers FAILED hold release', async () => {
    const balBefore = walletBalances
      .get(customerAWalletId.toString())!
      .available.toFixed(2);

    const refused = await request(app.getHttpServer())
      .post('/api/v1/payments')
      .set('Authorization', `Bearer ${customerAToken}`)
      .set('Idempotency-Key', ids.idempotencyKey('aqua-refuse'))
      .send({
        billerId: aquaBillerId.toString(),
        billReference: 'WATER-BAD',
        billAmount: '100.00',
      })
      .expect(200);

    expect(refused.body.data.status).toBe(PaymentStatus.REFUNDED);
    expect(releaseCalls).toBeGreaterThanOrEqual(1);
    expect(
      walletBalances.get(customerAWalletId.toString())!.available.toFixed(2),
    ).toBe(balBefore);

    // Simulate transient hold release failure -> stays FAILED -> recovered via /release-hold
    failNextReleaseOnce = true;
    const stuck = await request(app.getHttpServer())
      .post('/api/v1/payments')
      .set('Authorization', `Bearer ${customerAToken}`)
      .set('Idempotency-Key', ids.idempotencyKey('aqua-stuck'))
      .send({
        billerId: aquaBillerId.toString(),
        billReference: 'WATER-STUCK',
        billAmount: '50.00',
      })
      .expect(200);

    expect(stuck.body.data.status).toBe(PaymentStatus.FAILED);

    const recovered = await request(app.getHttpServer())
      .post(`/api/v1/payments/${stuck.body.data.id}/release-hold`)
      .set('Authorization', `Bearer ${supportToken}`)
      .expect(200);
    expect(recovered.body.data.status).toBe(PaymentStatus.REFUNDED);
  });

  it('preserves consistent Payment and history state when financial settlement transaction rolls back', async () => {
    failNextSettleOnce = true;

    const idemKey = ids.idempotencyKey('settle-fail');
    await request(app.getHttpServer())
      .post('/api/v1/payments')
      .set('Authorization', `Bearer ${agentToken}`)
      .set('Idempotency-Key', idemKey)
      .send({
        billerId: electroBillerId.toString(),
        billReference: 'MTR-ROLLBACK',
        billAmount: '100.00',
      })
      .expect(500);

    const dbPayment = await prisma.payment.findUniqueOrThrow({
      where: { idempotencyKey: idemKey },
      include: { stateHistory: true },
    });
    expect(dbPayment.status).toBe(PaymentStatus.SENT_TO_BILLER);
    expect(
      dbPayment.stateHistory.some((h) => h.toStatus === PaymentStatus.COMPLETED),
    ).toBe(false);
  });

  it('handles biller timeout -> UNKNOWN (202), schedules retries, and resolves via /refund-check and /retries/process-due', async () => {
    nextElectroExecute = () =>
      new Promise((resolve) =>
        setTimeout(() => resolve({ outcome: 'PAID' }), 200),
      );

    const timedOut = await request(app.getHttpServer())
      .post('/api/v1/payments')
      .set('Authorization', `Bearer ${agentToken}`)
      .set('Idempotency-Key', ids.idempotencyKey('timeout'))
      .send({
        billerId: electroBillerId.toString(),
        billReference: 'MTR-TIMEOUT',
        billAmount: '150.00',
      })
      .expect(202);

    expect(timedOut.body.data.status).toBe(PaymentStatus.UNKNOWN);
    expect(timedOut.body.data.retryCount).toBe(0);
    expect(timedOut.body.data.nextRetryAt).not.toBeNull();

    // First requery still times out -> retryCount=1, remains UNKNOWN
    nextElectroQuery = async () => ({ outcome: 'TIMEOUT' });
    const check1 = await request(app.getHttpServer())
      .post(`/api/v1/payments/${timedOut.body.data.id}/refund-check`)
      .set('Authorization', `Bearer ${supportToken}`)
      .expect(200);
    expect(check1.body.data.status).toBe(PaymentStatus.UNKNOWN);
    expect(check1.body.data.retryCount).toBe(1);

    // Move nextRetryAt to past and run batch processor -> resolves COMPLETED
    await prisma.payment.update({
      where: { id: BigInt(timedOut.body.data.id) },
      data: { nextRetryAt: new Date(Date.now() - 10_000) },
    });
    nextElectroQuery = async () => ({
      outcome: 'PAID',
      externalTransactionReference: 'EXT-RETRY-RESOLVED',
    });

    const batch = await request(app.getHttpServer())
      .post('/api/v1/payments/retries/process-due')
      .set('Authorization', `Bearer ${supportToken}`)
      .expect(200);
    expect(batch.body.data.completed).toBeGreaterThanOrEqual(1);

    const refreshed = await request(app.getHttpServer())
      .get(`/api/v1/payments/${timedOut.body.data.id}`)
      .set('Authorization', `Bearer ${supportToken}`)
      .expect(200);
    expect(refreshed.body.data.status).toBe(PaymentStatus.COMPLETED);
  });

  it('processes TopUpNet async callbacks with signature enforcement and duplicate deduplication (FR-14, BR-BIL-04)', async () => {
    const asyncRes = await request(app.getHttpServer())
      .post('/api/v1/payments')
      .set('Authorization', `Bearer ${agentToken}`)
      .set('Idempotency-Key', ids.idempotencyKey('topup'))
      .send({
        billerId: topupBillerId.toString(),
        billReference: '01099887766',
        billAmount: '75.00',
      })
      .expect(202);

    expect(asyncRes.body.data.status).toBe(PaymentStatus.SENT_TO_BILLER);
    const extRef = asyncRes.body.data.externalTransactionReference as string;

    // Invalid/missing HMAC signature (even with signatureValid: true) -> 401
    await request(app.getHttpServer())
      .post(`/api/v1/payments/callbacks/${topupCode}`)
      .send({
        externalEventId: ids.reference('EVT-INVALID'),
        externalTransactionReference: extRef,
        eventType: 'success',
        payload: { billAmount: '75.00' },
        signatureValid: true,
      })
      .expect(401);

    // Valid HMAC-signed callback -> 200 PROCESSED & payment COMPLETED
    const settlesBefore = settleCalls;
    const validCbBody = {
      externalEventId: ids.reference('EVT-VALID'),
      externalTransactionReference: extRef,
      eventType: 'success',
      payload: { billAmount: '75.00' },
    };
    const validCbSig = computeBillerCallbackSignature(
      { billerCode: topupCode, ...validCbBody },
      callbackHmacSecret,
    );
    const okCb = await request(app.getHttpServer())
      .post(`/api/v1/payments/callbacks/${topupCode}`)
      .set(BILLER_CALLBACK_SIGNATURE_HEADER, validCbSig)
      .send(validCbBody)
      .expect(200);

    expect(okCb.body.data.acknowledged).toBe(true);
    expect(okCb.body.data.duplicate).toBe(false);
    expect(okCb.body.data.processingStatus).toBe(
      CallbackProcessingStatus.PROCESSED,
    );
    expect(okCb.body.data.paymentStatus).toBe(PaymentStatus.COMPLETED);
    expect(settleCalls).toBe(settlesBefore + 1);

    // Duplicate callback -> 200 DUPLICATE_IGNORED & zero extra settlement
    const dupCb = await request(app.getHttpServer())
      .post(`/api/v1/payments/callbacks/${topupCode}`)
      .set(BILLER_CALLBACK_SIGNATURE_HEADER, validCbSig)
      .send(validCbBody)
      .expect(200);
    expect(dupCb.body.data.duplicate).toBe(true);
    expect(dupCb.body.data.processingStatus).toBe(
      CallbackProcessingStatus.DUPLICATE_IGNORED,
    );
    expect(settleCalls).toBe(settlesBefore + 1);
  });

  it('completes UC-02 Mode 2 agent-assisted customer payment via OTP approval endpoint', async () => {
    const smsCountBefore = capturedSmsMessages.length;

    const pending = await request(app.getHttpServer())
      .post('/api/v1/payments')
      .set('Authorization', `Bearer ${agentToken}`)
      .set('Idempotency-Key', ids.idempotencyKey('agent-otp'))
      .send({
        billerId: electroBillerId.toString(),
        billReference: 'MTR-AGENT-OTP',
        billAmount: '200.00',
        assistedCustomerPhone: customerAPhone,
      })
      .expect(202);

    expect(pending.body.data.status).toBe(PaymentStatus.INITIATED);
    expect(pending.body.data.approvalRequired).toBe(true);

    const otpSms = capturedSmsMessages.slice(smsCountBefore).join(' ');
    const otp = otpSms.match(/\b(\d{6})\b/)?.[1];
    expect(otp).toBeDefined();

    const approved = await request(app.getHttpServer())
      .post(`/api/v1/payments/${pending.body.data.id}/approve-otp`)
      .set('Authorization', `Bearer ${agentToken}`)
      .send({ otp })
      .expect(200);

    expect(approved.body.data.status).toBe(PaymentStatus.COMPLETED);
    expect(approved.body.data.agentCommission).toBe('1.00');
    secondCompletedPaymentId = approved.body.data.id;
  });

  it('executes independent DisputeTicket lifecycle (open -> approve -> bill-only RefundTransaction, and open -> reject with zero refund)', async () => {
    // 1. Customer opens dispute on first COMPLETED payment
    const opened = await request(app.getHttpServer())
      .post('/api/v1/disputes')
      .set('Authorization', `Bearer ${customerAToken}`)
      .send({
        paymentId: completedPaymentId,
        reason: 'Entered wrong electricity meter number by mistake',
      })
      .expect(201);

    expect(opened.body.data.status).toBe(DisputeStatus.PENDING_SUPPORT_REVIEW);
    const disputeId = opened.body.data.id as string;

    // Duplicate dispute on same payment is rejected (409)
    await request(app.getHttpServer())
      .post('/api/v1/disputes')
      .set('Authorization', `Bearer ${customerAToken}`)
      .send({
        paymentId: completedPaymentId,
        reason: 'Duplicate dispute attempt on same payment',
      })
      .expect(409);

    // Support approves dispute -> creates bill-only RefundTransaction (350.00 EGP, retaining 2.50 fee)
    const refundsBefore = refundCalls;
    const notificationsBeforeApprove = capturedNotifications.length;
    const approved = await request(app.getHttpServer())
      .patch(`/api/v1/disputes/${disputeId}/approve`)
      .set('Authorization', `Bearer ${supportToken}`)
      .send({
        notes: 'Confirmed meter mismatch with ElectroCo support team',
      })
      .expect(200);

    expect(approved.body.data.status).toBe(DisputeStatus.APPROVED);
    expect(approved.body.data.refundTransaction.refundAmount).toBe('350.00');
    expect(approved.body.data.refundTransaction.retainedServiceFee).toBe(
      '2.50',
    );
    expect(approved.body.data.refundTransaction.status).toBe(
      RefundStatus.COMPLETED,
    );
    expect(
      approved.body.data.refundTransaction.billerCancellationStatus,
    ).toBe(BillerCancellationStatus.CONFIRMED);
    expect(refundCalls).toBe(refundsBefore + 1);

    // DEF-13: Refund SMS must target customer's real phone number, never userId
    const refundSms = capturedNotifications
      .slice(notificationsBeforeApprove)
      .find(
        (n) =>
          n.channel === NotificationChannel.SMS &&
          n.paymentId === BigInt(completedPaymentId),
      );
    expect(refundSms).toBeDefined();
    expect(refundSms?.recipientUserId).toBe(customerAId);
    expect(refundSms?.destination).toBe(customerAPhone);
    expect(refundSms?.destination).not.toBe(customerAId.toString());

    // Original payment MUST remain COMPLETED (AMB-01 / BR-PAY-05)
    const origPayment = await request(app.getHttpServer())
      .get(`/api/v1/payments/${completedPaymentId}`)
      .set('Authorization', `Bearer ${supportToken}`)
      .expect(200);
    expect(origPayment.body.data.status).toBe(PaymentStatus.COMPLETED);

    // Duplicate direct refund on already-refunded payment is rejected (409)
    await request(app.getHttpServer())
      .post('/api/v1/refunds')
      .set('Authorization', `Bearer ${supportToken}`)
      .send({
        paymentId: completedPaymentId,
        reason: 'Attempting duplicate refund on same completed payment',
      })
      .expect(409);

    // 2. Customer opens dispute on second COMPLETED payment -> Support rejects (zero refund)
    const opened2 = await request(app.getHttpServer())
      .post('/api/v1/disputes')
      .set('Authorization', `Bearer ${customerAToken}`)
      .send({
        paymentId: secondCompletedPaymentId,
        reason: 'Questioning electricity charge on meter',
      })
      .expect(201);

    const notificationsBeforeReject = capturedNotifications.length;
    const rejected = await request(app.getHttpServer())
      .patch(`/api/v1/disputes/${opened2.body.data.id}/reject`)
      .set('Authorization', `Bearer ${supportToken}`)
      .send({
        notes: 'Verified electricity meter matches customer account',
      })
      .expect(200);

    expect(rejected.body.data.status).toBe(DisputeStatus.REJECTED);
    expect(rejected.body.data.refundTransaction).toBeNull();
    expect(refundCalls).toBe(refundsBefore + 1);

    // DEF-13: Dispute rejection SMS must target customer's real phone number, never userId
    const rejectSms = capturedNotifications
      .slice(notificationsBeforeReject)
      .find(
        (n) =>
          n.channel === NotificationChannel.SMS &&
          n.paymentId === BigInt(secondCompletedPaymentId),
      );
    expect(rejectSms).toBeDefined();
    expect(rejectSms?.recipientUserId).toBe(customerAId);
    expect(rejectSms?.destination).toBe(customerAPhone);
    expect(rejectSms?.destination).not.toBe(customerAId.toString());

    // Verify list & get endpoints for refunds and disputes
    const listRefunds = await request(app.getHttpServer())
      .get('/api/v1/refunds')
      .set('Authorization', `Bearer ${supportToken}`)
      .expect(200);
    expect(listRefunds.body.data.length).toBeGreaterThanOrEqual(1);

    await request(app.getHttpServer())
      .get(`/api/v1/refunds/${approved.body.data.refundTransaction.id}`)
      .set('Authorization', `Bearer ${customerAToken}`)
      .expect(200);

    const myDisputes = await request(app.getHttpServer())
      .get('/api/v1/disputes/me')
      .set('Authorization', `Bearer ${customerAToken}`)
      .expect(200);
    expect(myDisputes.body.data.length).toBeGreaterThanOrEqual(2);
  });
});
