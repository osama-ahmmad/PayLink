import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../../../src/app.module.js';
import { configureApp } from '../../../src/app.setup.js';
import {
  AccountStatus,
  BillerProtocol,
  BillerStatus,
  FeeType,
  KycStatus,
  PaymentStatus,
  UserRole,
  VerificationTier,
} from '../../../src/common/enums/domain.enums.js';
import { Prisma } from '../../../src/generated/prisma/client.js';
import { hashPassword } from '../../../src/modules/identity-administration/users/utils/password-hasher.util.js';
import {
  PAYMENT_FINANCIAL_GATEWAY,
  type PaymentFinancialGateway,
} from '../../../src/modules/payment-processing/common/payment-financial.gateway.js';
import { FeesService } from '../../../src/modules/wallet-financial/fees/fees.service.js';
import { LedgerService } from '../../../src/modules/wallet-financial/ledger/ledger.service.js';
import { PrismaService } from '../../../src/prisma/prisma.service.js';

describe('PromotionsModule & FeesService Integration (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let feesService: FeesService;
  let ledgerService: LedgerService;
  let financialGateway: PaymentFinancialGateway;

  const previousJwtSecret = process.env.JWT_SECRET;
  const runSuffix = String(Date.now()).slice(-7);
  const password = 'PayLinkPromo!2026';

  const adminPhone = `017${runSuffix}1`;
  const supportPhone = `017${runSuffix}2`;
  const customerPhone = `017${runSuffix}3`;
  const agentPhone = `017${runSuffix}4`;

  let adminToken: string;
  let supportToken: string;
  let customerToken: string;
  let agentToken: string;

  let customerWalletId: bigint;
  let agentUserId: bigint;
  let agentWalletId: bigint;

  let activeBillerAId: bigint;
  let activeBillerBId: bigint;
  let disabledBillerId: bigint;
  let configuredPromoId: string;

  beforeAll(async () => {
    process.env.JWT_SECRET =
      'paylink_promotions_e2e_isolated_secret_min_32_characters';

    const moduleFixture = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleFixture.createNestApplication();
    configureApp(app);
    prisma = app.get(PrismaService);
    feesService = app.get(FeesService);
    ledgerService = app.get(LedgerService);
    financialGateway = app.get<PaymentFinancialGateway>(
      PAYMENT_FINANCIAL_GATEWAY,
    );
    await app.init();

    const passwordHash = await hashPassword(password);

    await prisma.user.create({
      data: {
        phoneNumber: adminPhone,
        email: `promo-admin.${runSuffix}@paylink.test`,
        fullName: 'Promo E2E Admin',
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
        email: `promo-support.${runSuffix}@paylink.test`,
        fullName: 'Promo E2E Support',
        passwordHash,
        role: UserRole.SUPPORT,
        verificationTier: VerificationTier.BASIC,
        status: AccountStatus.ACTIVE,
        kycStatus: KycStatus.UNVERIFIED,
      },
    });

    const adminLogin = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ phoneNumber: adminPhone, password })
      .expect(200);
    adminToken = adminLogin.body.data.accessToken;

    const supportLogin = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ phoneNumber: supportPhone, password })
      .expect(200);
    supportToken = supportLogin.body.data.accessToken;

    const regCust = await request(app.getHttpServer())
      .post('/api/v1/users/register')
      .send({
        phoneNumber: customerPhone,
        fullName: 'Promo E2E Customer',
        password,
        email: `promo-cust.${runSuffix}@paylink.test`,
      })
      .expect(201);
    customerWalletId = BigInt(regCust.body.data.walletId);

    const provAgent = await request(app.getHttpServer())
      .post('/api/v1/users')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        phoneNumber: agentPhone,
        fullName: 'Promo E2E Agent',
        password,
        role: UserRole.AGENT,
        email: `promo-agent.${runSuffix}@paylink.test`,
      })
      .expect(201);
    agentUserId = BigInt(provAgent.body.data.id);
    agentWalletId = BigInt(provAgent.body.data.walletId);

    const custLogin = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ phoneNumber: customerPhone, password })
      .expect(200);
    customerToken = custLogin.body.data.accessToken;

    const agentLogin = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ phoneNumber: agentPhone, password })
      .expect(200);
    agentToken = agentLogin.body.data.accessToken;

    // Seed active billers A (FIXED 2.50) and B (FIXED 2.50) + disabled biller
    const billerA = await prisma.biller.create({
      data: {
        code: `PROMO_ELEC_${runSuffix}`,
        name: 'Promo ElectroCo',
        category: 'ELECTRICITY',
        protocol: BillerProtocol.REST_SYNC,
        status: BillerStatus.ACTIVE,
        endpointConfig: { baseUrl: 'http://electroco.mock' },
      },
    });
    activeBillerAId = billerA.id;

    const billerB = await prisma.biller.create({
      data: {
        code: `PROMO_AQUA_${runSuffix}`,
        name: 'Promo AquaCo',
        category: 'WATER',
        protocol: BillerProtocol.SOAP_XML,
        status: BillerStatus.ACTIVE,
        endpointConfig: { baseUrl: 'http://aquaco.mock' },
      },
    });
    activeBillerBId = billerB.id;

    const billerDisabled = await prisma.biller.create({
      data: {
        code: `PROMO_DIS_${runSuffix}`,
        name: 'Disabled Biller',
        category: 'ELECTRICITY',
        protocol: BillerProtocol.REST_SYNC,
        status: BillerStatus.DISABLED,
        endpointConfig: { baseUrl: 'http://disabled.mock' },
      },
    });
    disabledBillerId = billerDisabled.id;

    // Configure normal fixed 2.50 EGP fees for both active billers via Admin API
    await request(app.getHttpServer())
      .put('/api/v1/fees')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        billerId: activeBillerAId.toString(),
        feeType: FeeType.FIXED,
        fixedAmount: '2.50',
      })
      .expect(200);

    await request(app.getHttpServer())
      .put('/api/v1/fees')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        billerId: activeBillerBId.toString(),
        feeType: FeeType.FIXED,
        fixedAmount: '2.50',
      })
      .expect(200);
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

  describe('Admin RBAC & Validation', () => {
    it('rejects unauthenticated (401) and non-ADMIN roles (403) from configuring or listing promotions', async () => {
      const payload = {
        billerId: activeBillerAId.toString(),
        isPromoActive: true,
        promoFeeOverride: '0.00',
        promoStartsAt: new Date(Date.now() - 60_000).toISOString(),
        promoEndsAt: new Date(Date.now() + 3_600_000).toISOString(),
      };

      await request(app.getHttpServer())
        .post('/api/v1/promotions')
        .send(payload)
        .expect(401);

      for (const token of [customerToken, agentToken, supportToken]) {
        await request(app.getHttpServer())
          .post('/api/v1/promotions')
          .set('Authorization', `Bearer ${token}`)
          .send(payload)
          .expect(403);

        await request(app.getHttpServer())
          .get('/api/v1/promotions')
          .set('Authorization', `Bearer ${token}`)
          .expect(403);
      }
    });

    it('rejects invalid date range (400), nonexistent biller (404), and disabled biller (422 BILLER_DISABLED)', async () => {
      const now = new Date();
      const earlier = new Date(now.getTime() - 60_000);

      await request(app.getHttpServer())
        .post('/api/v1/promotions')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          billerId: activeBillerAId.toString(),
          isPromoActive: true,
          promoFeeOverride: '0.00',
          promoStartsAt: now.toISOString(),
          promoEndsAt: earlier.toISOString(),
        })
        .expect(400);

      await request(app.getHttpServer())
        .post('/api/v1/promotions')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          billerId: '999999999',
          isPromoActive: true,
          promoFeeOverride: '0.00',
          promoStartsAt: earlier.toISOString(),
          promoEndsAt: new Date(now.getTime() + 60_000).toISOString(),
        })
        .expect(404);

      const disabledRes = await request(app.getHttpServer())
        .post('/api/v1/promotions')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          billerId: disabledBillerId.toString(),
          isPromoActive: true,
          promoFeeOverride: '0.00',
          promoStartsAt: earlier.toISOString(),
          promoEndsAt: new Date(now.getTime() + 60_000).toISOString(),
        })
        .expect(422);
      expect(disabledRes.body.error.code).toBe('BILLER_DISABLED');
    });
  });

  describe('Promotion Configuration, Active Window Selection & Fee Consistency', () => {
    it('configures zero-fee promotion for Biller A, applies zero fee + zero commission only to Biller A, and keeps normal fee + 40% commission for Biller B', async () => {
      const startsAt = new Date(Date.now() - 60_000).toISOString();
      const endsAt = new Date(Date.now() + 3_600_000).toISOString();

      const createRes = await request(app.getHttpServer())
        .post('/api/v1/promotions')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          billerId: activeBillerAId.toString(),
          isPromoActive: true,
          promoFeeOverride: '0.00',
          promoStartsAt: startsAt,
          promoEndsAt: endsAt,
        })
        .expect(201);

      expect(createRes.body.success).toBe(true);
      expect(createRes.body.data.billerId).toBe(activeBillerAId.toString());
      expect(createRes.body.data.promoFeeOverride).toBe('0.00');
      expect(createRes.body.data.isPromoActive).toBe(true);
      configuredPromoId = createRes.body.data.id;

      // Verify immutable AuditLog was persisted atomically (FR-25)
      const auditRow = await prisma.auditLog.findFirst({
        where: {
          entityType: 'Promotion',
          entityId: BigInt(configuredPromoId),
          action: 'PROMOTION_CONFIGURED',
        },
      });
      expect(auditRow).not.toBeNull();

      // Preview for Biller A (active promo) -> 0.00 fee, 0.00 agent commission
      const previewA = await request(app.getHttpServer())
        .post('/api/v1/fees/preview')
        .set('Authorization', `Bearer ${agentToken}`)
        .send({
          billerId: activeBillerAId.toString(),
          billAmount: '350.00',
          isAgentAssisted: true,
        })
        .expect(200);
      expect(previewA.body.data).toEqual({
        billAmount: '350.00',
        serviceFee: '0.00',
        agentCommission: '0.00',
        totalAmount: '350.00',
        promoApplied: true,
      });

      // PaymentFinancialGateway (used by PaymentsService) produces identical breakdown
      const gatewayBreakdownA = await financialGateway.calculateFeeBreakdown(
        activeBillerAId,
        '350.00',
        true,
      );
      expect(gatewayBreakdownA).toEqual(previewA.body.data);

      // Preview for Biller B (no promo) -> normal 2.50 fee, 1.00 (40%) agent commission
      const previewB = await request(app.getHttpServer())
        .post('/api/v1/fees/preview')
        .set('Authorization', `Bearer ${agentToken}`)
        .send({
          billerId: activeBillerBId.toString(),
          billAmount: '350.00',
          isAgentAssisted: true,
        })
        .expect(200);
      expect(previewB.body.data).toEqual({
        billAmount: '350.00',
        serviceFee: '2.50',
        agentCommission: '1.00',
        totalAmount: '352.50',
        promoApplied: false,
      });

      // Outside active window (past end date) -> falls back to normal 2.50 fee
      const afterEnd = new Date(Date.now() + 7_200_000);
      const expiredBreakdown = await feesService.calculateFeeBreakdown(
        activeBillerAId,
        '350.00',
        true,
        afterEnd,
      );
      expect(expiredBreakdown).toEqual({
        billAmount: '350.00',
        serviceFee: '2.50',
        agentCommission: '1.00',
        totalAmount: '352.50',
        promoApplied: false,
      });
    });

    it('persists configured promotion across application restart', async () => {
      const restartedFixture = await Test.createTestingModule({
        imports: [AppModule],
      }).compile();

      const restartedApp = restartedFixture.createNestApplication();
      configureApp(restartedApp);
      await restartedApp.init();

      try {
        const listRes = await request(restartedApp.getHttpServer())
          .get(`/api/v1/promotions/billers/${activeBillerAId.toString()}`)
          .set('Authorization', `Bearer ${adminToken}`)
          .expect(200);

        expect(
          listRes.body.data.some(
            (p: { id: string }) => p.id === configuredPromoId,
          ),
        ).toBe(true);

        const previewAfterRestart = await request(restartedApp.getHttpServer())
          .post('/api/v1/fees/preview')
          .set('Authorization', `Bearer ${customerToken}`)
          .send({
            billerId: activeBillerAId.toString(),
            billAmount: '100.00',
          })
          .expect(200);
        expect(previewAfterRestart.body.data.promoApplied).toBe(true);
        expect(previewAfterRestart.body.data.serviceFee).toBe('0.00');
      } finally {
        await restartedApp.close();
      }
    });
  });

  describe('Agent Commission Regression (40% of Service Fee, Credited Only on Completion)', () => {
    it('credits 40% agent commission only on settlement (not on hold or release) and credits 0.00 during active zero-fee promotion', async () => {
      // Fund customer wallet with 1,000.00 EGP
      await request(app.getHttpServer())
        .post('/api/v1/wallets/me/top-ups/card')
        .set('Authorization', `Bearer ${customerToken}`)
        .set('Idempotency-Key', `promo-reg-topup-${runSuffix}`)
        .send({
          amount: '1000.00',
          cardPan: '4111-1111-1111-1111',
          expiryMonth: 12,
          expiryYear: 2030,
          cvv: '123',
        })
        .expect(200);

      // 1. Non-promo biller B (fee 2.50, commission 1.00): hold -> verify agent balance is still 0.00 -> release -> still 0.00
      const failedPayment = await prisma.payment.create({
        data: {
          billerId: activeBillerBId,
          initiatedByUserId: agentUserId,
          payerWalletId: customerWalletId,
          agentWalletId,
          idempotencyKey: `promo-reg-fail-${runSuffix}`,
          paymentReference: `PAY-PROMO-FAIL-${runSuffix}`,
          billReference: 'AQ-001',
          billAmount: new Prisma.Decimal('100.00'),
          serviceFee: new Prisma.Decimal('2.50'),
          agentCommission: new Prisma.Decimal('1.00'),
          totalAmount: new Prisma.Decimal('102.50'),
          status: PaymentStatus.INITIATED,
        },
      });

      await ledgerService.holdFundsForPayment({
        paymentId: failedPayment.id,
        payerWalletId: customerWalletId,
        totalAmount: '102.50',
        referenceNumber: `HOLD-PROMO-FAIL-${runSuffix}`,
      });
      expect(
        (await ledgerService.computeWalletBalance(agentWalletId))
          .availableBalance,
      ).toBe('0.00');

      await ledgerService.releasePaymentHold({
        paymentId: failedPayment.id,
        payerWalletId: customerWalletId,
        totalAmount: '102.50',
        referenceNumber: `REL-PROMO-FAIL-${runSuffix}`,
      });
      expect(
        (await ledgerService.computeWalletBalance(agentWalletId))
          .availableBalance,
      ).toBe('0.00');

      // 2. Non-promo biller B completed payment -> agent credited 1.00 (40% of 2.50) exactly once
      const completedNormal = await prisma.payment.create({
        data: {
          billerId: activeBillerBId,
          initiatedByUserId: agentUserId,
          payerWalletId: customerWalletId,
          agentWalletId,
          idempotencyKey: `promo-reg-ok-${runSuffix}`,
          paymentReference: `PAY-PROMO-OK-${runSuffix}`,
          billReference: 'AQ-002',
          billAmount: new Prisma.Decimal('100.00'),
          serviceFee: new Prisma.Decimal('2.50'),
          agentCommission: new Prisma.Decimal('1.00'),
          totalAmount: new Prisma.Decimal('102.50'),
          status: PaymentStatus.COMPLETED,
          completedAt: new Date(),
        },
      });

      await ledgerService.holdFundsForPayment({
        paymentId: completedNormal.id,
        payerWalletId: customerWalletId,
        totalAmount: '102.50',
        referenceNumber: `HOLD-PROMO-OK-${runSuffix}`,
      });
      const settled = await ledgerService.settlePaymentHold({
        paymentId: completedNormal.id,
        payerWalletId: customerWalletId,
        billAmount: '100.00',
        serviceFee: '2.50',
        agentWalletId,
        agentCommission: '1.00',
        referenceNumber: `SETTLE-PROMO-OK-${runSuffix}`,
      });
      expect(settled.agentWalletBalance?.availableBalance).toBe('1.00');

      // 3. Promo biller A completed payment -> 0.00 fee, 0.00 commission, agent stays at 1.00
      const promoFee = await feesService.calculateFeeBreakdown(
        activeBillerAId,
        '200.00',
        true,
      );
      expect(promoFee.serviceFee).toBe('0.00');
      expect(promoFee.agentCommission).toBe('0.00');

      const completedPromo = await prisma.payment.create({
        data: {
          billerId: activeBillerAId,
          initiatedByUserId: agentUserId,
          payerWalletId: customerWalletId,
          agentWalletId,
          idempotencyKey: `promo-reg-zero-${runSuffix}`,
          paymentReference: `PAY-PROMO-ZERO-${runSuffix}`,
          billReference: 'EL-001',
          billAmount: new Prisma.Decimal(promoFee.billAmount),
          serviceFee: new Prisma.Decimal(promoFee.serviceFee),
          agentCommission: new Prisma.Decimal(promoFee.agentCommission),
          totalAmount: new Prisma.Decimal(promoFee.totalAmount),
          status: PaymentStatus.COMPLETED,
          completedAt: new Date(),
        },
      });

      await ledgerService.holdFundsForPayment({
        paymentId: completedPromo.id,
        payerWalletId: customerWalletId,
        totalAmount: promoFee.totalAmount,
        referenceNumber: `HOLD-PROMO-ZERO-${runSuffix}`,
      });
      const settledPromo = await ledgerService.settlePaymentHold({
        paymentId: completedPromo.id,
        payerWalletId: customerWalletId,
        billAmount: promoFee.billAmount,
        serviceFee: promoFee.serviceFee,
        agentWalletId,
        agentCommission: promoFee.agentCommission,
        referenceNumber: `SETTLE-PROMO-ZERO-${runSuffix}`,
      });
      expect(settledPromo.commissionJournal).toBeNull();
      expect(settledPromo.agentWalletBalance?.availableBalance).toBe('1.00');
    });
  });
});
