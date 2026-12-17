import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../../../src/app.module.js';
import { configureApp } from '../../../src/app.setup.js';
import {
  AccountStatus,
  BillerProtocol,
  BillInquiryStatus,
  CallbackProcessingStatus,
  DisputeStatus,
  FeeType,
  JournalTransactionType,
  KycStatus,
  PaymentStatus,
  RefundStatus,
  UserRole,
  VerificationTier,
} from '../../../src/common/enums/domain.enums.js';
import { DomainErrorCode } from '../../../src/common/exceptions/domain.exception.js';
import { Prisma } from '../../../src/generated/prisma/client.js';
import { hashPassword } from '../../../src/modules/identity-administration/users/utils/password-hasher.util.js';
import {
  BILLER_CALLBACK_SIGNATURE_HEADER,
  computeBillerCallbackSignature,
} from '../../../src/modules/payment-processing/common/payment-callback-signature.verifier.js';
import { PrismaService } from '../../../src/prisma/prisma.service.js';
import { createE2eTestIds } from '../../helpers/e2e-test-ids.js';

/**
 * Unmocked Cross-Module Core Integration & Concurrency E2E Suite (DEF-01..DEF-08).
 *
 * ZERO gateway/service mocks: compiles the production `AppModule` with real
 * `DefaultPaymentFinancialGateway`, real `LedgerService`, real `WalletsService`,
 * real `FeesService`, real `DefaultPaymentBillerGateway`, real `BillersService`,
 * real `BillInquiriesService`, real `BillerAdapterFactory` (with DB-persisted
 * `endpointConfig: { mode: 'MOCK' }`), real `PaymentsService`, real `RefundsService`,
 * real `DisputesService`, and real `DefaultPaymentCallbackSignatureVerifier`.
 */
describe('Core Cross-Module Integration & Concurrency (Unmocked AppModule + PostgreSQL e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;

  const previousJwtSecret = process.env.JWT_SECRET;
  const previousCallbackSecret = process.env.BILLER_CALLBACK_SECRET;
  const callbackSecret =
    process.env.BILLER_CALLBACK_SECRET?.trim() ||
    'paylink_core_integration_hmac_secret_2026_test';
  const ids = createE2eTestIds('ci');
  const password = 'PayLinkInt!2026';

  const adminPhone = ids.phoneNumber();
  const supportPhone = ids.phoneNumber();
  const customerPhone = ids.phoneNumber();
  const raceCustomerPhone = ids.phoneNumber();
  const limitCustomerPhone = ids.phoneNumber();
  const agentPhone = ids.phoneNumber();

  const createdBillerIds: bigint[] = [];
  let unknownPaymentId: bigint | null = null;

  let adminToken: string;
  let supportToken: string;
  let customerToken: string;
  let raceCustomerToken: string;
  let limitCustomerToken: string;
  let agentToken: string;

  let customerWalletId: bigint;
  let raceWalletId: bigint;
  let limitWalletId: bigint;
  let agentWalletId: bigint;

  let electroBillerId: bigint;
  let aquaRejectBillerId: bigint;
  let aquaUnavailBillerId: bigint;
  let topupBillerId: bigint;
  let topupCode: string;

  beforeAll(async () => {
    process.env.JWT_SECRET =
      'paylink_core_integration_jwt_secret_minimum_32_characters';
    process.env.BILLER_CALLBACK_SECRET = callbackSecret;

    const moduleFixture = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleFixture.createNestApplication();
    configureApp(app);
    prisma = app.get(PrismaService);
    await app.init();

    const passwordHash = await hashPassword(password);

    // Seed ADMIN & SUPPORT
    await prisma.user.create({
      data: {
        phoneNumber: adminPhone,
        email: ids.email('admin'),
        fullName: 'Core Int Admin',
        passwordHash,
        role: UserRole.ADMIN,
        verificationTier: VerificationTier.VERIFIED,
        status: AccountStatus.ACTIVE,
        kycStatus: KycStatus.VERIFIED,
      },
    });
    await prisma.user.create({
      data: {
        phoneNumber: supportPhone,
        email: ids.email('support'),
        fullName: 'Core Int Support',
        passwordHash,
        role: UserRole.SUPPORT,
        verificationTier: VerificationTier.BASIC,
        status: AccountStatus.ACTIVE,
        kycStatus: KycStatus.UNVERIFIED,
      },
    });

    const login = async (phoneNumber: string): Promise<string> => {
      const res = await request(app.getHttpServer())
        .post('/api/v1/auth/login')
        .send({ phoneNumber, password })
        .expect(200);
      return res.body.data.accessToken as string;
    };

    adminToken = await login(adminPhone);
    supportToken = await login(supportPhone);

    const registerAndLogin = async (
      phoneNumber: string,
      fullName: string,
    ): Promise<{ token: string; walletId: bigint }> => {
      const reg = await request(app.getHttpServer())
        .post('/api/v1/users/register')
        .send({ phoneNumber, fullName, password })
        .expect(201);
      const token = await login(phoneNumber);
      return { token, walletId: BigInt(reg.body.data.walletId) };
    };

    const cust = await registerAndLogin(customerPhone, 'Core Int Customer');
    customerToken = cust.token;
    customerWalletId = cust.walletId;

    const raceCust = await registerAndLogin(
      raceCustomerPhone,
      'Core Int Race Customer',
    );
    raceCustomerToken = raceCust.token;
    raceWalletId = raceCust.walletId;

    const limitCust = await registerAndLogin(
      limitCustomerPhone,
      'Core Int Limit Customer',
    );
    limitCustomerToken = limitCust.token;
    limitWalletId = limitCust.walletId;

    const agentProv = await request(app.getHttpServer())
      .post('/api/v1/users')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        phoneNumber: agentPhone,
        fullName: 'Core Int Agent',
        password,
        role: UserRole.AGENT,
      })
      .expect(201);
    agentWalletId = BigInt(agentProv.body.data.walletId);
    agentToken = await login(agentPhone);

    // Fund wallets via real simulated card top-up endpoint (real LedgerService journals)
    const topUp = async (token: string, amount: string, key: string) => {
      await request(app.getHttpServer())
        .post('/api/v1/wallets/me/top-ups/card')
        .set('Authorization', `Bearer ${token}`)
        .set('Idempotency-Key', key)
        .send({
          amount,
          cardPan: '4111111111111111',
          expiryMonth: 12,
          expiryYear: 2029,
          cvv: '123',
        })
        .expect(200);
    };

    await topUp(customerToken, '2000.00', ids.idempotencyKey('topup-cust'));
    await topUp(raceCustomerToken, '500.00', ids.idempotencyKey('topup-race'));
    await topUp(
      limitCustomerToken,
      '9000.00',
      ids.idempotencyKey('topup-limit'),
    );
    await topUp(agentToken, '2000.00', ids.idempotencyKey('topup-agent'));

    // Create billers via real BillersController with persisted MOCK endpointConfigs
    const createBiller = async (
      code: string,
      name: string,
      category: string,
      protocol: BillerProtocol,
      endpointConfig: Record<string, unknown>,
    ): Promise<bigint> => {
      const res = await request(app.getHttpServer())
        .post('/api/v1/billers')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          code,
          name,
          category,
          protocol,
          endpointConfig,
          serviceSchemas: [
            {
              fieldName: 'account_ref',
              fieldLabel: 'Account Reference',
              fieldType: 'string',
              isRequired: true,
            },
          ],
        })
        .expect(201);
      const id = BigInt(res.body.data.id);
      createdBillerIds.push(id);
      return id;
    };

    electroBillerId = await createBiller(
      ids.billerCode('ELEC'),
      'ElectroCo CI',
      'ELECTRICITY',
      BillerProtocol.REST_SYNC,
      { mode: 'MOCK', mockBehavior: 'SUCCESS', mockOutstandingAmount: '350.00' },
    );

    aquaRejectBillerId = await createBiller(
      ids.billerCode('AQUA_R'),
      'AquaCo Reject CI',
      'WATER',
      BillerProtocol.SOAP_XML,
      { mode: 'MOCK', mockBehavior: 'REJECT', mockOutstandingAmount: '200.00' },
    );

    aquaUnavailBillerId = await createBiller(
      ids.billerCode('AQUA_U'),
      'AquaCo Unavailable CI',
      'WATER',
      BillerProtocol.SOAP_XML,
      {
        mode: 'MOCK',
        mockBehavior: 'UNAVAILABLE',
        mockOutstandingAmount: '150.00',
      },
    );

    topupCode = ids.billerCode('TOPUP');
    topupBillerId = await createBiller(
      topupCode,
      'TopUpNet CI',
      'MOBILE',
      BillerProtocol.REST_ASYNC,
      { mode: 'MOCK', mockBehavior: 'SUCCESS', mockOutstandingAmount: '100.00' },
    );

    // Configure real fees via FeesController
    for (const billerId of [
      electroBillerId,
      aquaRejectBillerId,
      aquaUnavailBillerId,
    ]) {
      await request(app.getHttpServer())
        .put('/api/v1/fees')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          billerId: billerId.toString(),
          feeType: FeeType.FIXED,
          fixedAmount: '2.50',
        })
        .expect(200);
    }

    await request(app.getHttpServer())
      .put('/api/v1/fees')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        billerId: topupBillerId.toString(),
        feeType: FeeType.PERCENTAGE,
        percentageRate: '1.50',
        minFee: '1.00',
      })
      .expect(200);
  });

  afterAll(async () => {
    // Clean up suite-scoped mutable configuration rows and unschedule our
    // intentional UNKNOWN payment so it never pollutes future retry batches,
    // while honoring PostgreSQL financial immutability triggers and ON DELETE RESTRICT.
    if (prisma) {
      if (unknownPaymentId !== null) {
        await prisma.payment.update({
          where: { id: unknownPaymentId },
          data: { nextRetryAt: null },
        });
      }
      if (createdBillerIds.length > 0) {
        await prisma.feeConfiguration.deleteMany({
          where: { billerId: { in: createdBillerIds } },
        });
        await prisma.billerServiceSchema.deleteMany({
          where: { billerId: { in: createdBillerIds } },
        });
      }
    }

    if (app) {
      await app.close();
    }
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

  it('DEF-01/02/03: runs unmocked BillInquiry -> Payment -> real Ledger hold+settle, consumes BillInquiry, and rejects inquiry reuse', async () => {
    // 1. Live BillInquiry through real FeesService
    const inqRes = await request(app.getHttpServer())
      .post('/api/v1/bill-inquiries')
      .set('Authorization', `Bearer ${customerToken}`)
      .send({
        billerId: electroBillerId.toString(),
        billReference: 'MTR-CI-1001',
        parameters: { account_ref: 'MTR-CI-1001' },
      })
      .expect(201);

    expect(inqRes.body.data.outstandingAmount).toBe('350.00');
    expect(inqRes.body.data.feeAmount).toBe('2.50');
    expect(inqRes.body.data.totalDue).toBe('352.50');
    expect(inqRes.body.data.status).toBe(BillInquiryStatus.ACTIVE);
    const inquiryId = inqRes.body.data.id as string;

    // 2. Payment through real DefaultPaymentFinancialGateway + DefaultPaymentBillerGateway
    const payRes = await request(app.getHttpServer())
      .post('/api/v1/payments')
      .set('Authorization', `Bearer ${customerToken}`)
      .set('Idempotency-Key', ids.idempotencyKey('happy-pay'))
      .send({
        billInquiryId: inquiryId,
        billerId: electroBillerId.toString(),
        billReference: 'MTR-CI-1001',
        billAmount: '350.00',
      })
      .expect(200);

    expect(payRes.body.data.status).toBe(PaymentStatus.COMPLETED);
    expect(payRes.body.data.totalAmount).toBe('352.50');
    const paymentId = BigInt(payRes.body.data.id);

    // 3. Verify BillInquiry was atomically marked CONSUMED in DB
    const dbInquiry = await prisma.billInquiry.findUniqueOrThrow({
      where: { id: BigInt(inquiryId) },
    });
    expect(dbInquiry.status).toBe(BillInquiryStatus.CONSUMED);

    // 4. Attempting to reuse the consumed BillInquiry fails cleanly with 409
    await request(app.getHttpServer())
      .post('/api/v1/payments')
      .set('Authorization', `Bearer ${customerToken}`)
      .set('Idempotency-Key', ids.idempotencyKey('reuse-inq'))
      .send({
        billInquiryId: inquiryId,
        billerId: electroBillerId.toString(),
        billReference: 'MTR-CI-1001',
        billAmount: '350.00',
      })
      .expect(409);

    // 5. Verify real Ledger journals (PAYMENT_HOLD + PAYMENT_SETTLEMENT) & exact wallet balance (2000 - 352.50 = 1647.50)
    const journals = await prisma.journalTransaction.findMany({
      where: { paymentId },
      orderBy: { id: 'asc' },
    });
    expect(journals.map((j) => j.transactionType)).toEqual([
      JournalTransactionType.PAYMENT_HOLD,
      JournalTransactionType.PAYMENT_SETTLEMENT,
    ]);

    const walletRes = await request(app.getHttpServer())
      .get('/api/v1/wallets/me')
      .set('Authorization', `Bearer ${customerToken}`)
      .expect(200);
    expect(walletRes.body.data.availableBalance).toBe('1647.50');
    expect(walletRes.body.data.heldBalance).toBe('0.00');
    expect(BigInt(walletRes.body.data.id)).toBe(customerWalletId);
  });

  it('DEF-01/02/08: releases real ledger hold on definitive refusal and retains hold in UNKNOWN on transient unavailability', async () => {
    // Definitive refusal (AquaCo REJECT) -> FAILED -> REFUNDED, balance unchanged at 1647.50
    const refused = await request(app.getHttpServer())
      .post('/api/v1/payments')
      .set('Authorization', `Bearer ${customerToken}`)
      .set('Idempotency-Key', ids.idempotencyKey('refused'))
      .send({
        billerId: aquaRejectBillerId.toString(),
        billReference: 'WTR-REFUSE-1',
        billAmount: '200.00',
      })
      .expect(200);

    expect(refused.body.data.status).toBe(PaymentStatus.REFUNDED);

    const walletAfterRefusal = await request(app.getHttpServer())
      .get('/api/v1/wallets/me')
      .set('Authorization', `Bearer ${customerToken}`)
      .expect(200);
    expect(walletAfterRefusal.body.data.availableBalance).toBe('1647.50');
    expect(walletAfterRefusal.body.data.heldBalance).toBe('0.00');

    // Transient unavailability (AquaCo UNAVAILABLE) -> UNKNOWN (202), funds stay held (152.50)
    const unavailable = await request(app.getHttpServer())
      .post('/api/v1/payments')
      .set('Authorization', `Bearer ${customerToken}`)
      .set('Idempotency-Key', ids.idempotencyKey('unavail'))
      .send({
        billerId: aquaUnavailBillerId.toString(),
        billReference: 'WTR-UNAVAIL-1',
        billAmount: '150.00',
      })
      .expect(202);

    expect(unavailable.body.data.status).toBe(PaymentStatus.UNKNOWN);
    unknownPaymentId = BigInt(unavailable.body.data.id);

    const walletAfterUnavail = await request(app.getHttpServer())
      .get('/api/v1/wallets/me')
      .set('Authorization', `Bearer ${customerToken}`)
      .expect(200);
    expect(walletAfterUnavail.body.data.availableBalance).toBe('1495.00');
    expect(walletAfterUnavail.body.data.heldBalance).toBe('152.50');
  });

  it('DEF-04: enforces atomic concurrency on insufficient balance and BASIC 5,000 EGP rolling 24h limit with zero stuck INITIATED payments', async () => {
    // 1. Insufficient balance race: wallet has 500.00 EGP; two concurrent 350.00 (+2.50 fee = 352.50) payments
    const [r1, r2] = await Promise.all([
      request(app.getHttpServer())
        .post('/api/v1/payments')
        .set('Authorization', `Bearer ${raceCustomerToken}`)
        .set('Idempotency-Key', ids.idempotencyKey('race-bal-1'))
        .send({
          billerId: electroBillerId.toString(),
          billReference: 'MTR-RACE-1',
          billAmount: '350.00',
        }),
      request(app.getHttpServer())
        .post('/api/v1/payments')
        .set('Authorization', `Bearer ${raceCustomerToken}`)
        .set('Idempotency-Key', ids.idempotencyKey('race-bal-2'))
        .send({
          billerId: electroBillerId.toString(),
          billReference: 'MTR-RACE-2',
          billAmount: '350.00',
        }),
    ]);

    const statuses = [r1.status, r2.status].sort((a, b) => a - b);
    expect(statuses).toEqual([200, 422]);

    const raceWallet = await request(app.getHttpServer())
      .get('/api/v1/wallets/me')
      .set('Authorization', `Bearer ${raceCustomerToken}`)
      .expect(200);
    expect(raceWallet.body.data.availableBalance).toBe('147.50');
    expect(raceWallet.body.data.heldBalance).toBe('0.00');

    const racePayments = await prisma.payment.findMany({
      where: { payerWalletId: raceWalletId },
    });
    expect(racePayments.map((p) => p.status).sort()).toEqual([
      PaymentStatus.COMPLETED,
      PaymentStatus.REJECTED,
    ]);

    // 2. Daily limit race: BASIC customer has 9,000 EGP balance; two concurrent 4,000 EGP payments (combined 8,000 > 5,000 daily limit)
    const [l1, l2] = await Promise.all([
      request(app.getHttpServer())
        .post('/api/v1/payments')
        .set('Authorization', `Bearer ${limitCustomerToken}`)
        .set('Idempotency-Key', ids.idempotencyKey('race-lim-1'))
        .send({
          billerId: electroBillerId.toString(),
          billReference: 'MTR-LIM-1',
          billAmount: '4000.00',
        }),
      request(app.getHttpServer())
        .post('/api/v1/payments')
        .set('Authorization', `Bearer ${limitCustomerToken}`)
        .set('Idempotency-Key', ids.idempotencyKey('race-lim-2'))
        .send({
          billerId: electroBillerId.toString(),
          billReference: 'MTR-LIM-2',
          billAmount: '4000.00',
        }),
    ]);

    const limitStatuses = [l1.status, l2.status].sort((a, b) => a - b);
    expect(limitStatuses).toEqual([200, 422]);

    const limitPayments = await prisma.payment.findMany({
      where: { payerWalletId: limitWalletId },
    });
    expect(limitPayments.map((p) => p.status).sort()).toEqual([
      PaymentStatus.COMPLETED,
      PaymentStatus.REJECTED,
    ]);
  });

  it('DEF-05/06: prevents concurrent double-refunds on a COMPLETED payment and credits bill amount only while retaining fee & agent commission', async () => {
    // Agent Mode 1 payment (400.00 + 2.50 fee, 1.00 commission)
    const agentPay = await request(app.getHttpServer())
      .post('/api/v1/payments')
      .set('Authorization', `Bearer ${agentToken}`)
      .set('Idempotency-Key', ids.idempotencyKey('agent-pay'))
      .send({
        billerId: electroBillerId.toString(),
        billReference: 'MTR-AGENT-1',
        billAmount: '400.00',
      })
      .expect(200);

    expect(agentPay.body.data.status).toBe(PaymentStatus.COMPLETED);
    expect(agentPay.body.data.agentCommission).toBe('1.00');
    const paymentId = agentPay.body.data.id as string;

    // Agent balance after payment: 2000.00 - 402.50 + 1.00 commission = 1598.50
    const beforeRefund = await request(app.getHttpServer())
      .get('/api/v1/wallets/me')
      .set('Authorization', `Bearer ${agentToken}`)
      .expect(200);
    expect(beforeRefund.body.data.availableBalance).toBe('1598.50');

    // Concurrent direct refund attempts for same paymentId -> exactly 1 succeeds (201), 1 conflicts (409)
    const [ref1, ref2] = await Promise.all([
      request(app.getHttpServer())
        .post('/api/v1/refunds')
        .set('Authorization', `Bearer ${supportToken}`)
        .send({ paymentId, reason: 'Concurrent refund attempt 1' }),
      request(app.getHttpServer())
        .post('/api/v1/refunds')
        .set('Authorization', `Bearer ${supportToken}`)
        .send({ paymentId, reason: 'Concurrent refund attempt 2' }),
    ]);

    const refStatuses = [ref1.status, ref2.status].sort((a, b) => a - b);
    expect(refStatuses).toEqual([201, 409]);

    const dbRefunds = await prisma.refundTransaction.findMany({
      where: { paymentId: BigInt(paymentId) },
    });
    expect(dbRefunds).toHaveLength(1);
    expect(dbRefunds[0]?.status).toBe(RefundStatus.COMPLETED);
    expect(new Prisma.Decimal(dbRefunds[0]!.refundAmount).toFixed(2)).toBe(
      '400.00',
    );

    // Agent balance after bill-only refund: 1598.50 + 400.00 = 1998.50 (2.50 fee retained, 1.00 commission retained)
    const afterRefund = await request(app.getHttpServer())
      .get('/api/v1/wallets/me')
      .set('Authorization', `Bearer ${agentToken}`)
      .expect(200);
    expect(afterRefund.body.data.availableBalance).toBe('1998.50');
    expect(BigInt(afterRefund.body.data.id)).toBe(agentWalletId);

    // DEF-06: Customer dispute -> support approval -> real refund completes cleanly
    const custPay = await request(app.getHttpServer())
      .post('/api/v1/payments')
      .set('Authorization', `Bearer ${customerToken}`)
      .set('Idempotency-Key', ids.idempotencyKey('disp-pay'))
      .send({
        billerId: electroBillerId.toString(),
        billReference: 'MTR-DISP-1',
        billAmount: '100.00',
      })
      .expect(200);

    const dispute = await request(app.getHttpServer())
      .post('/api/v1/disputes')
      .set('Authorization', `Bearer ${customerToken}`)
      .send({
        paymentId: custPay.body.data.id,
        reason: 'Wrong meter number entered',
      })
      .expect(201);

    const approved = await request(app.getHttpServer())
      .patch(`/api/v1/disputes/${dispute.body.data.id}/approve`)
      .set('Authorization', `Bearer ${supportToken}`)
      .send({ notes: 'Verified meter mismatch and approved bill-only refund' })
      .expect(200);

    expect(approved.body.data.status).toBe(DisputeStatus.APPROVED);
    expect(approved.body.data.refundTransaction.status).toBe(
      RefundStatus.COMPLETED,
    );
    expect(approved.body.data.refundTransaction.refundAmount).toBe('100.00');
  });

  it('DEF-07: verifies server-side HMAC-SHA256 on TopUpNet async callbacks, rejects forged/tampered payloads, and deduplicates events', async () => {
    const asyncPay = await request(app.getHttpServer())
      .post('/api/v1/payments')
      .set('Authorization', `Bearer ${customerToken}`)
      .set('Idempotency-Key', ids.idempotencyKey('topup-hmac'))
      .send({
        billerId: topupBillerId.toString(),
        billReference: '01055556666',
        billAmount: '100.00',
      })
      .expect(202);

    expect(asyncPay.body.data.status).toBe(PaymentStatus.SENT_TO_BILLER);
    const extRef = asyncPay.body.data.externalTransactionReference as string;

    // 1. Forged body with signatureValid: true and no HMAC header -> 401
    const forged = await request(app.getHttpServer())
      .post(`/api/v1/payments/callbacks/${topupCode}`)
      .send({
        externalEventId: ids.reference('EVT-FORGED'),
        externalTransactionReference: extRef,
        eventType: 'success',
        payload: { billAmount: '100.00' },
        signatureValid: true,
      })
      .expect(401);
    expect(forged.body.error.code).toBe(DomainErrorCode.UNAUTHORIZED);

    // 2. Altered payload with valid signature computed for a different payload -> 401
    const validBody = {
      externalEventId: ids.reference('EVT-OK'),
      externalTransactionReference: extRef,
      eventType: 'success',
      payload: { billAmount: '100.00' },
    };
    const validSig = computeBillerCallbackSignature(
      { billerCode: topupCode, ...validBody },
      callbackSecret,
    );

    await request(app.getHttpServer())
      .post(`/api/v1/payments/callbacks/${topupCode}`)
      .set(BILLER_CALLBACK_SIGNATURE_HEADER, validSig)
      .send({
        ...validBody,
        externalEventId: ids.reference('EVT-TAMPERED'),
      })
      .expect(401);

    // 3. Valid HMAC-signed callback -> 200 PROCESSED & settles real ledger hold
    const okCb = await request(app.getHttpServer())
      .post(`/api/v1/payments/callbacks/${topupCode}`)
      .set(BILLER_CALLBACK_SIGNATURE_HEADER, validSig)
      .send(validBody)
      .expect(200);
    expect(okCb.body.data.processingStatus).toBe(
      CallbackProcessingStatus.PROCESSED,
    );
    expect(okCb.body.data.paymentStatus).toBe(PaymentStatus.COMPLETED);

    // 4. Duplicate event -> 200 DUPLICATE_IGNORED
    const dupCb = await request(app.getHttpServer())
      .post(`/api/v1/payments/callbacks/${topupCode}`)
      .set(BILLER_CALLBACK_SIGNATURE_HEADER, validSig)
      .send(validBody)
      .expect(200);
    expect(dupCb.body.data.duplicate).toBe(true);
    expect(dupCb.body.data.processingStatus).toBe(
      CallbackProcessingStatus.DUPLICATE_IGNORED,
    );
  });
});
