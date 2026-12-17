import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../../../src/app.module.js';
import { configureApp } from '../../../src/app.setup.js';
import {
  AccountStatus,
  BillerProtocol,
  BillerStatus,
  EntrySide,
  FeeType,
  JournalTransactionType,
  KycStatus,
  PaymentStatus,
  RefundStatus,
  UserRole,
  VerificationTier,
  WalletFundingStatus,
  WalletFundingType,
} from '../../../src/common/enums/domain.enums.js';
import { Prisma } from '../../../src/generated/prisma/client.js';
import { hashPassword } from '../../../src/modules/identity-administration/users/utils/password-hasher.util.js';
import { LedgerService } from '../../../src/modules/wallet-financial/ledger/ledger.service.js';
import { PrismaService } from '../../../src/prisma/prisma.service.js';
import { createE2eTestIds } from '../../helpers/e2e-test-ids.js';

describe('Wallet & Financial Management (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let ledgerService: LedgerService;

  const previousJwtSecret = process.env.JWT_SECRET;
  const ids = createE2eTestIds('wf');
  const password = 'PayLinkWallet!2026';

  const adminPhone = ids.phoneNumber();
  const supportPhone = ids.phoneNumber();
  const customerAPhone = ids.phoneNumber();
  const customerBPhone = ids.phoneNumber();
  const agentPhone = ids.phoneNumber();

  const createdBillerIds: bigint[] = [];
  const createdPromotionIds: bigint[] = [];

  let adminToken: string;
  let supportToken: string;
  let customerAToken: string;
  let customerBToken: string;
  let agentToken: string;

  let customerAUserId: bigint;
  let customerBUserId: bigint;
  let agentUserId: bigint;
  let customerAWalletId: bigint;
  let customerBWalletId: bigint;
  let agentWalletId: bigint;

  let electroBillerId: bigint;
  let topUpNetBillerId: bigint;
  let netCoBillerId: bigint;

  let postedJournalId: bigint;
  let postedLedgerEntryId: bigint;
  let completedFundingId: bigint;

  beforeAll(async () => {
    process.env.JWT_SECRET =
      'paylink_wallet_e2e_isolated_test_secret_minimum_32_chars';

    const moduleFixture = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleFixture.createNestApplication();
    configureApp(app);
    prisma = app.get(PrismaService);
    ledgerService = app.get(LedgerService);
    await app.init();

    const passwordHash = await hashPassword(password);

    // Seed isolated ADMIN & SUPPORT accounts
    await prisma.user.create({
      data: {
        phoneNumber: adminPhone,
        email: ids.email('admin'),
        fullName: 'WF E2E Admin',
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
        fullName: 'WF E2E Support',
        passwordHash,
        role: UserRole.SUPPORT,
        verificationTier: VerificationTier.BASIC,
        status: AccountStatus.ACTIVE,
        kycStatus: KycStatus.UNVERIFIED,
      },
    });

    // Authenticate ADMIN & SUPPORT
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

    // Register Customer A & Customer B via public API (initializes wallets + AVAILABLE/HELD LedgerAccounts)
    const regA = await request(app.getHttpServer())
      .post('/api/v1/users/register')
      .send({
        phoneNumber: customerAPhone,
        fullName: 'WF Customer Alpha',
        password,
        email: ids.email('alpha'),
      })
      .expect(201);
    customerAUserId = BigInt(regA.body.data.id);
    customerAWalletId = BigInt(regA.body.data.walletId);

    const regB = await request(app.getHttpServer())
      .post('/api/v1/users/register')
      .send({
        phoneNumber: customerBPhone,
        fullName: 'WF Customer Beta',
        password,
        email: ids.email('beta'),
      })
      .expect(201);
    customerBUserId = BigInt(regB.body.data.id);
    customerBWalletId = BigInt(regB.body.data.walletId);

    // Provision Retail Agent via Admin API (initializes agent wallet + AVAILABLE/HELD LedgerAccounts)
    const provAgent = await request(app.getHttpServer())
      .post('/api/v1/users')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        phoneNumber: agentPhone,
        fullName: 'WF Retail Agent',
        password,
        role: UserRole.AGENT,
        email: ids.email('agent'),
      })
      .expect(201);
    agentUserId = BigInt(provAgent.body.data.id);
    agentWalletId = BigInt(provAgent.body.data.walletId);

    // Authenticate Customer A, Customer B, Agent
    const loginA = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ phoneNumber: customerAPhone, password })
      .expect(200);
    customerAToken = loginA.body.data.accessToken;

    const loginB = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ phoneNumber: customerBPhone, password })
      .expect(200);
    customerBToken = loginB.body.data.accessToken;

    const loginAgent = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ phoneNumber: agentPhone, password })
      .expect(200);
    agentToken = loginAgent.body.data.accessToken;

    // Seed isolated Billers for fee calculation & payment contract tests
    const electro = await prisma.biller.create({
      data: {
        code: ids.billerCode('ELECTRO'),
        name: 'ElectroCo',
        category: 'ELECTRICITY',
        protocol: BillerProtocol.REST_SYNC,
        status: BillerStatus.ACTIVE,
        endpointConfig: { baseUrl: 'http://electroco.mock' },
      },
    });
    electroBillerId = electro.id;
    createdBillerIds.push(electroBillerId);

    const topUpNet = await prisma.biller.create({
      data: {
        code: ids.billerCode('TOPUP'),
        name: 'TopUpNet',
        category: 'MOBILE',
        protocol: BillerProtocol.REST_ASYNC,
        status: BillerStatus.ACTIVE,
        endpointConfig: { baseUrl: 'http://topupnet.mock' },
      },
    });
    topUpNetBillerId = topUpNet.id;
    createdBillerIds.push(topUpNetBillerId);

    const netCo = await prisma.biller.create({
      data: {
        code: ids.billerCode('NETCO'),
        name: 'NetCo',
        category: 'INTERNET',
        protocol: BillerProtocol.BATCH_CSV,
        status: BillerStatus.ACTIVE,
        endpointConfig: { batchDir: '/batches/netco' },
      },
    });
    netCoBillerId = netCo.id;
    createdBillerIds.push(netCoBillerId);
  });

  afterAll(async () => {
    // Clean up mutable configuration records scoped strictly to this suite.
    // Posted journal_transactions, ledger_entries, terminal wallet_funding_transactions,
    // and their FK-referenced wallets/users/payments/billers are intentionally preserved
    // to honor PostgreSQL immutability triggers and ON DELETE RESTRICT policies.
    if (prisma) {
      if (createdPromotionIds.length > 0) {
        await prisma.promotion.deleteMany({
          where: { id: { in: createdPromotionIds } },
        });
      }
      if (createdBillerIds.length > 0) {
        await prisma.feeConfiguration.deleteMany({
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
  });

  describe('Wallet Management, Authorization & IDOR Protection', () => {
    it('returns 401 when unauthenticated and returns exact 0.00 balances with independent LedgerAccounts for owner', async () => {
      await request(app.getHttpServer()).get('/api/v1/wallets/me').expect(401);

      const res = await request(app.getHttpServer())
        .get('/api/v1/wallets/me')
        .set('Authorization', `Bearer ${customerAToken}`)
        .expect(200);

      expect(res.body.success).toBe(true);
      expect(res.body.data.id).toBe(customerAWalletId.toString());
      expect(res.body.data.currency).toBe('EGP');
      expect(res.body.data.availableBalance).toBe('0.00');
      expect(res.body.data.heldBalance).toBe('0.00');
      expect(res.body.data.ledgerAccounts).toHaveLength(2);
      expect(
        res.body.data.ledgerAccounts
          .map((a: { balanceBucket: string }) => a.balanceBucket)
          .sort(),
      ).toEqual(['AVAILABLE', 'HELD']);
    });

    it('blocks cross-user wallet inspection (403 IDOR) while allowing SUPPORT and ADMIN', async () => {
      await request(app.getHttpServer())
        .get(`/api/v1/wallets/${customerAWalletId.toString()}`)
        .set('Authorization', `Bearer ${customerBToken}`)
        .expect(403);

      await request(app.getHttpServer())
        .get(`/api/v1/wallets/${customerAWalletId.toString()}/transactions`)
        .set('Authorization', `Bearer ${customerBToken}`)
        .expect(403);

      const supportRes = await request(app.getHttpServer())
        .get(`/api/v1/wallets/${customerAWalletId.toString()}`)
        .set('Authorization', `Bearer ${supportToken}`)
        .expect(200);

      expect(supportRes.body.data.id).toBe(customerAWalletId.toString());
    });
  });

  describe('Wallet Funding — Simulated Card Top-Up (UC-03, AMB-03, ASM-04)', () => {
    it('rejects missing Idempotency-Key, out-of-bounds amounts, invalid Luhn, and simulated card decline without posting ledger entries', async () => {
      await request(app.getHttpServer())
        .post('/api/v1/wallets/me/top-ups/card')
        .set('Authorization', `Bearer ${customerAToken}`)
        .send({
          amount: '100.00',
          cardPan: '4111-1111-1111-1111',
          expiryMonth: 12,
          expiryYear: 2030,
          cvv: '123',
        })
        .expect(400);

      await request(app.getHttpServer())
        .post('/api/v1/wallets/me/top-ups/card')
        .set('Authorization', `Bearer ${customerAToken}`)
        .set('Idempotency-Key', ids.idempotencyKey('card-low'))
        .send({
          amount: '4.99',
          cardPan: '4111-1111-1111-1111',
          expiryMonth: 12,
          expiryYear: 2030,
          cvv: '123',
        })
        .expect(422);

      await request(app.getHttpServer())
        .post('/api/v1/wallets/me/top-ups/card')
        .set('Authorization', `Bearer ${customerAToken}`)
        .set('Idempotency-Key', ids.idempotencyKey('card-badluhn'))
        .send({
          amount: '100.00',
          cardPan: '4111-1111-1111-1112',
          expiryMonth: 12,
          expiryYear: 2030,
          cvv: '123',
        })
        .expect(400);

      // Deterministic simulated card decline (4000-0000-0000-0002)
      const declineKey = ids.idempotencyKey('card-decline');
      await request(app.getHttpServer())
        .post('/api/v1/wallets/me/top-ups/card')
        .set('Authorization', `Bearer ${customerAToken}`)
        .set('Idempotency-Key', declineKey)
        .send({
          amount: '250.00',
          cardPan: '4000-0000-0000-0002',
          expiryMonth: 12,
          expiryYear: 2030,
          cvv: '123',
        })
        .expect(422);

      // Verify FAILED funding record persisted and wallet balance remained 0.00
      const failedRecord = await prisma.walletFundingTransaction.findUnique({
        where: { idempotencyKey: declineKey },
        include: { journalTransactions: true },
      });
      expect(failedRecord?.status).toBe(WalletFundingStatus.FAILED);
      expect(failedRecord?.journalTransactions).toHaveLength(0);

      const balRes = await request(app.getHttpServer())
        .get('/api/v1/wallets/me')
        .set('Authorization', `Bearer ${customerAToken}`)
        .expect(200);
      expect(balRes.body.data.availableBalance).toBe('0.00');
    });

    it('processes simulated card top-up atomically, supports idempotent replay, and rejects conflicting key reuse', async () => {
      const topUpKey = ids.idempotencyKey('card-ok');
      const res = await request(app.getHttpServer())
        .post('/api/v1/wallets/me/top-ups/card')
        .set('Authorization', `Bearer ${customerAToken}`)
        .set('Idempotency-Key', topUpKey)
        .send({
          amount: '1000.00',
          cardPan: '4111-1111-1111-1111',
          expiryMonth: 12,
          expiryYear: 2030,
          cvv: '123',
        })
        .expect(200);

      expect(res.body.success).toBe(true);
      expect(res.body.data.funding.status).toBe(WalletFundingStatus.COMPLETED);
      expect(res.body.data.funding.transactionType).toBe(
        WalletFundingType.SIMULATED_CARD,
      );
      expect(res.body.data.funding.amount).toBe('1000.00');
      expect(res.body.data.walletBalance.availableBalance).toBe('1000.00');
      expect(res.body.data.walletBalance.heldBalance).toBe('0.00');
      expect(res.body.data.idempotentReplay).toBe(false);

      completedFundingId = BigInt(res.body.data.funding.id);

      // Replay identical request -> must NOT credit a second time
      const replayRes = await request(app.getHttpServer())
        .post('/api/v1/wallets/me/top-ups/card')
        .set('Authorization', `Bearer ${customerAToken}`)
        .set('Idempotency-Key', topUpKey)
        .send({
          amount: '1000.00',
          cardPan: '4111-1111-1111-1111',
          expiryMonth: 12,
          expiryYear: 2030,
          cvv: '123',
        })
        .expect(200);

      expect(replayRes.body.data.idempotentReplay).toBe(true);
      expect(replayRes.body.data.walletBalance.availableBalance).toBe(
        '1000.00',
      );

      // Reuse same Idempotency-Key with different amount -> 409 CONFLICT
      await request(app.getHttpServer())
        .post('/api/v1/wallets/me/top-ups/card')
        .set('Authorization', `Bearer ${customerAToken}`)
        .set('Idempotency-Key', topUpKey)
        .send({
          amount: '500.00',
          cardPan: '4111-1111-1111-1111',
          expiryMonth: 12,
          expiryYear: 2030,
          cvv: '123',
        })
        .expect(409);

      // Verify wallet ledger history endpoint
      const txRes = await request(app.getHttpServer())
        .get('/api/v1/wallets/me/transactions')
        .set('Authorization', `Bearer ${customerAToken}`)
        .expect(200);

      expect(txRes.body.data.length).toBeGreaterThanOrEqual(1);
      expect(txRes.body.data[0].transactionType).toBe(
        JournalTransactionType.TOP_UP_CARD,
      );
      expect(txRes.body.data[0].entrySide).toBe(EntrySide.CREDIT);
      expect(txRes.body.data[0].amount).toBe('1000.00');

      postedJournalId = BigInt(txRes.body.data[0].journalTransactionId);
      postedLedgerEntryId = BigInt(txRes.body.data[0].entryId);
    });

    it('permits VELOCITY_BLOCKED customer to top up (BR-FRD-01) while rejecting MANUALLY_BLOCKED', async () => {
      // Mark Customer B as VELOCITY_BLOCKED
      await prisma.user.update({
        where: { id: customerBUserId },
        data: {
          status: AccountStatus.VELOCITY_BLOCKED,
          velocityBlockedUntil: new Date(Date.now() + 10 * 60 * 1000),
        },
      });

      const velRes = await request(app.getHttpServer())
        .post('/api/v1/wallets/me/top-ups/card')
        .set('Authorization', `Bearer ${customerBToken}`)
        .set('Idempotency-Key', ids.idempotencyKey('vel-topup'))
        .send({
          amount: '50.00',
          cardPan: '4111-1111-1111-1111',
          expiryMonth: 12,
          expiryYear: 2030,
          cvv: '123',
        })
        .expect(200);
      expect(velRes.body.data.walletBalance.availableBalance).toBe('50.00');

      // Manually block Customer B via Support API -> card top-up must be rejected with 403
      await request(app.getHttpServer())
        .patch(`/api/v1/users/${customerBUserId.toString()}/block`)
        .set('Authorization', `Bearer ${supportToken}`)
        .send({
          blocked: true,
          rationale: 'Suspected fraud during E2E test',
        })
        .expect(200);

      await request(app.getHttpServer())
        .post('/api/v1/wallets/me/top-ups/card')
        .set('Authorization', `Bearer ${customerBToken}`)
        .set('Idempotency-Key', ids.idempotencyKey('blocked-topup'))
        .send({
          amount: '50.00',
          cardPan: '4111-1111-1111-1111',
          expiryMonth: 12,
          expiryYear: 2030,
          cvv: '123',
        })
        .expect(403);

      // Unblock Customer B for subsequent agent cash top-up test
      await request(app.getHttpServer())
        .patch(`/api/v1/users/${customerBUserId.toString()}/block`)
        .set('Authorization', `Bearer ${supportToken}`)
        .send({
          blocked: false,
          rationale: 'Cleared after review',
        })
        .expect(200);
    });
  });

  describe('Agent Wallet Operations (UC-03, ASM-05, DEC-08)', () => {
    it('blocks CUSTOMER from calling agent endpoints (403) and rejects underfunded agent cash deposit (422)', async () => {
      await request(app.getHttpServer())
        .post('/api/v1/wallets/agent/cash-top-up')
        .set('Authorization', `Bearer ${customerAToken}`)
        .set('Idempotency-Key', ids.idempotencyKey('forb-agt'))
        .send({ customerPhoneNumber: customerBPhone, amount: '100.00' })
        .expect(403);

      await request(app.getHttpServer())
        .get('/api/v1/wallets/agent/summary')
        .set('Authorization', `Bearer ${customerAToken}`)
        .expect(403);

      // Agent currently has 0.00 EGP -> must fail with 422 INSUFFICIENT_FUNDS
      const lowRes = await request(app.getHttpServer())
        .post('/api/v1/wallets/agent/cash-top-up')
        .set('Authorization', `Bearer ${agentToken}`)
        .set('Idempotency-Key', ids.idempotencyKey('agt-low'))
        .send({ customerPhoneNumber: customerBPhone, amount: '200.00' })
        .expect(422);
      expect(lowRes.body.error.code).toBe('INSUFFICIENT_FUNDS');
    });

    it('executes closed-loop agent cash deposit and reflects totals in transaction-based Agent Wallet summary', async () => {
      // Fund Agent wallet first with 2,000.00 EGP via simulated card
      await request(app.getHttpServer())
        .post('/api/v1/wallets/me/top-ups/card')
        .set('Authorization', `Bearer ${agentToken}`)
        .set('Idempotency-Key', ids.idempotencyKey('agt-card'))
        .send({
          amount: '2000.00',
          cardPan: '4111-1111-1111-1111',
          expiryMonth: 12,
          expiryYear: 2030,
          cvv: '456',
        })
        .expect(200);

      // Agent transfers 500.00 EGP cash deposit to Customer B
      const cashKey = ids.idempotencyKey('agt-cash');
      const cashRes = await request(app.getHttpServer())
        .post('/api/v1/wallets/agent/cash-top-up')
        .set('Authorization', `Bearer ${agentToken}`)
        .set('Idempotency-Key', cashKey)
        .send({ customerPhoneNumber: customerBPhone, amount: '500.00' })
        .expect(200);

      expect(cashRes.body.data.funding.transactionType).toBe(
        WalletFundingType.AGENT_CASH,
      );
      expect(cashRes.body.data.funding.sourceWalletId).toBe(
        agentWalletId.toString(),
      );
      expect(cashRes.body.data.funding.walletId).toBe(
        customerBWalletId.toString(),
      );
      expect(cashRes.body.data.walletBalance.availableBalance).toBe('1500.00');

      // Customer B should now have 50.00 + 500.00 = 550.00 EGP
      const custBBal = await request(app.getHttpServer())
        .get('/api/v1/wallets/me')
        .set('Authorization', `Bearer ${customerBToken}`)
        .expect(200);
      expect(custBBal.body.data.availableBalance).toBe('550.00');

      // Agent summary reflects transaction-based cash top-up total
      const summaryRes = await request(app.getHttpServer())
        .get('/api/v1/wallets/agent/summary')
        .set('Authorization', `Bearer ${agentToken}`)
        .expect(200);

      expect(summaryRes.body.data.availableBalance).toBe('1500.00');
      expect(summaryRes.body.data.cashTopUpsFundedCount).toBe(1);
      expect(summaryRes.body.data.cashTopUpsFundedTotal).toBe('500.00');
    });
  });

  describe('Fees & Commissions (FR-16, FR-17, FR-24, BR-FEE-01..05, DEC-01)', () => {
    it('enforces ADMIN-only configuration, calculates FIXED / PERCENTAGE / TIERED fees, 40% agent commission, and active promotion override', async () => {
      // Customer cannot configure fees (403)
      await request(app.getHttpServer())
        .put('/api/v1/fees')
        .set('Authorization', `Bearer ${customerAToken}`)
        .send({
          billerId: electroBillerId.toString(),
          feeType: FeeType.FIXED,
          fixedAmount: '2.50',
        })
        .expect(403);

      // Admin configures ElectroCo FIXED 2.50 EGP (BR-FEE-01)
      await request(app.getHttpServer())
        .put('/api/v1/fees')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          billerId: electroBillerId.toString(),
          feeType: FeeType.FIXED,
          fixedAmount: '2.50',
        })
        .expect(200);

      // Admin configures TopUpNet PERCENTAGE 1.50% min 1.00 EGP (BR-FEE-02)
      await request(app.getHttpServer())
        .put('/api/v1/fees')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          billerId: topUpNetBillerId.toString(),
          feeType: FeeType.PERCENTAGE,
          percentageRate: '1.50',
          minFee: '1.00',
        })
        .expect(200);

      // Admin configures NetCo TIERED 2.00 / 4.00 at 200.00 EGP (BR-FEE-03)
      await request(app.getHttpServer())
        .put('/api/v1/fees')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          billerId: netCoBillerId.toString(),
          feeType: FeeType.TIERED,
          tierThreshold: '200.00',
          tierLowFee: '2.00',
          tierHighFee: '4.00',
        })
        .expect(200);

      // Preview ElectroCo as Agent -> 350.00 + 2.50 = 352.50, commission = 1.00 (40%)
      const electroPreview = await request(app.getHttpServer())
        .post('/api/v1/fees/preview')
        .set('Authorization', `Bearer ${agentToken}`)
        .send({
          billerId: electroBillerId.toString(),
          billAmount: '350.00',
          isAgentAssisted: true,
        })
        .expect(200);
      expect(electroPreview.body.data).toEqual({
        billAmount: '350.00',
        serviceFee: '2.50',
        agentCommission: '1.00',
        totalAmount: '352.50',
        promoApplied: false,
      });

      // Preview TopUpNet 50.00 (minFee floor 1.00) & 350.00 (5.25)
      const mobileLow = await request(app.getHttpServer())
        .post('/api/v1/fees/preview')
        .set('Authorization', `Bearer ${customerAToken}`)
        .send({
          billerId: topUpNetBillerId.toString(),
          billAmount: '50.00',
          isAgentAssisted: false,
        })
        .expect(200);
      expect(mobileLow.body.data.serviceFee).toBe('1.00');

      const mobileHigh = await request(app.getHttpServer())
        .post('/api/v1/fees/preview')
        .set('Authorization', `Bearer ${agentToken}`)
        .send({
          billerId: topUpNetBillerId.toString(),
          billAmount: '350.00',
          isAgentAssisted: true,
        })
        .expect(200);
      expect(mobileHigh.body.data.serviceFee).toBe('5.25');
      expect(mobileHigh.body.data.agentCommission).toBe('2.10');

      // Preview NetCo at 200.00 (2.00) and 200.01 (4.00)
      const netLow = await request(app.getHttpServer())
        .post('/api/v1/fees/preview')
        .set('Authorization', `Bearer ${customerAToken}`)
        .send({ billerId: netCoBillerId.toString(), billAmount: '200.00' })
        .expect(200);
      expect(netLow.body.data.serviceFee).toBe('2.00');

      const netHigh = await request(app.getHttpServer())
        .post('/api/v1/fees/preview')
        .set('Authorization', `Bearer ${customerAToken}`)
        .send({ billerId: netCoBillerId.toString(), billAmount: '200.01' })
        .expect(200);
      expect(netHigh.body.data.serviceFee).toBe('4.00');

      // Active zero-fee promotion overrides fee and agent commission to 0.00 (BR-FEE-04, BR-FEE-05)
      const promo = await prisma.promotion.create({
        data: {
          billerId: netCoBillerId,
          isPromoActive: true,
          promoFeeOverride: new Prisma.Decimal('0.00'),
          promoStartsAt: new Date(Date.now() - 60_000),
          promoEndsAt: new Date(Date.now() + 3_600_000),
        },
      });
      createdPromotionIds.push(promo.id);

      const promoPreview = await request(app.getHttpServer())
        .post('/api/v1/fees/preview')
        .set('Authorization', `Bearer ${agentToken}`)
        .send({
          billerId: netCoBillerId.toString(),
          billAmount: '250.00',
          isAgentAssisted: true,
        })
        .expect(200);
      expect(promoPreview.body.data).toEqual({
        billAmount: '250.00',
        serviceFee: '0.00',
        agentCommission: '0.00',
        totalAmount: '250.00',
        promoApplied: true,
      });
    });
  });

  describe('Double-Entry Ledger Contracts, Rollback Atomicity & Daily Totals', () => {
    it('rejects unbalanced journal posting with zero partial database records', async () => {
      const accounts =
        await ledgerService.getWalletLedgerAccounts(customerAWalletId);
      const ref = ids.reference('JRN-UNBAL');

      await expect(
        ledgerService.postBalancedJournal({
          referenceNumber: ref,
          transactionType: JournalTransactionType.PAYMENT_HOLD,
          entries: [
            {
              ledgerAccountId: accounts.availableAccount.id,
              entrySide: EntrySide.DEBIT,
              amount: '100.00',
            },
            {
              ledgerAccountId: accounts.heldAccount.id,
              entrySide: EntrySide.CREDIT,
              amount: '90.00',
            },
          ],
        }),
      ).rejects.toMatchObject({ code: 'UNBALANCED_JOURNAL' });

      const orphan = await prisma.journalTransaction.findUnique({
        where: { referenceNumber: ref },
      });
      expect(orphan).toBeNull();
    });

    it('executes full Payment Processing public contracts: hold -> release, hold -> settle + agent commission, and completed refund (bill only)', async () => {
      // Create a Payment row (simulating Payment Processing owning payment rows and delegating accounting to LedgerService)
      const payment1 = await prisma.payment.create({
        data: {
          billerId: electroBillerId,
          initiatedByUserId: customerAUserId,
          payerWalletId: customerAWalletId,
          agentWalletId: agentWalletId,
          idempotencyKey: ids.idempotencyKey('pay-1'),
          paymentReference: ids.reference('PAY-E2E-1'),
          billReference: 'MTR-10001',
          billAmount: new Prisma.Decimal('350.00'),
          serviceFee: new Prisma.Decimal('2.50'),
          agentCommission: new Prisma.Decimal('1.00'),
          totalAmount: new Prisma.Decimal('352.50'),
          status: PaymentStatus.INITIATED,
        },
      });

      // 1. Hold funds (1000.00 available -> 647.50 available, 352.50 held)
      const holdRef1 = ids.reference('HOLD-1');
      const holdRes = await ledgerService.holdFundsForPayment({
        paymentId: payment1.id,
        payerWalletId: customerAWalletId,
        totalAmount: '352.50',
        referenceNumber: holdRef1,
      });
      expect(holdRes.idempotentReplay).toBe(false);
      expect(holdRes.walletBalance.availableBalance).toBe('647.50');
      expect(holdRes.walletBalance.heldBalance).toBe('352.50');

      // Idempotent replay of hold
      const holdReplay = await ledgerService.holdFundsForPayment({
        paymentId: payment1.id,
        payerWalletId: customerAWalletId,
        totalAmount: '352.50',
        referenceNumber: holdRef1,
      });
      expect(holdReplay.idempotentReplay).toBe(true);
      expect(holdReplay.walletBalance.availableBalance).toBe('647.50');

      // 2. Release hold (647.50 -> 1000.00 available, 0.00 held)
      const releaseRes = await ledgerService.releasePaymentHold({
        paymentId: payment1.id,
        payerWalletId: customerAWalletId,
        totalAmount: '352.50',
        referenceNumber: ids.reference('REL-1'),
        reason: 'Simulated biller refusal',
      });
      expect(releaseRes.walletBalance.availableBalance).toBe('1000.00');
      expect(releaseRes.walletBalance.heldBalance).toBe('0.00');

      // 3. Second payment: hold + settle + credit 40% agent commission (1.00 EGP)
      const payment2 = await prisma.payment.create({
        data: {
          billerId: electroBillerId,
          initiatedByUserId: agentUserId,
          payerWalletId: customerAWalletId,
          agentWalletId: agentWalletId,
          idempotencyKey: ids.idempotencyKey('pay-2'),
          paymentReference: ids.reference('PAY-E2E-2'),
          billReference: 'MTR-10002',
          billAmount: new Prisma.Decimal('350.00'),
          serviceFee: new Prisma.Decimal('2.50'),
          agentCommission: new Prisma.Decimal('1.00'),
          totalAmount: new Prisma.Decimal('352.50'),
          status: PaymentStatus.COMPLETED,
          completedAt: new Date(),
        },
      });

      await ledgerService.holdFundsForPayment({
        paymentId: payment2.id,
        payerWalletId: customerAWalletId,
        totalAmount: '352.50',
        referenceNumber: ids.reference('HOLD-2'),
      });

      const settleRes = await ledgerService.settlePaymentHold({
        paymentId: payment2.id,
        payerWalletId: customerAWalletId,
        billAmount: '350.00',
        serviceFee: '2.50',
        agentWalletId: agentWalletId,
        agentCommission: '1.00',
        referenceNumber: ids.reference('SETTLE-2'),
      });
      expect(settleRes.payerWalletBalance.availableBalance).toBe('647.50');
      expect(settleRes.payerWalletBalance.heldBalance).toBe('0.00');
      expect(settleRes.commissionJournal).not.toBeNull();
      // Agent had 1500.00 + 1.00 commission = 1501.00
      expect(settleRes.agentWalletBalance?.availableBalance).toBe('1501.00');

      // Agent commissions endpoint reflects the 1.00 EGP commission
      const commRes = await request(app.getHttpServer())
        .get('/api/v1/wallets/agent/commissions')
        .set('Authorization', `Bearer ${agentToken}`)
        .expect(200);
      expect(commRes.body.data).toHaveLength(1);
      expect(commRes.body.data[0].amount).toBe('1.00');
      expect(commRes.body.data[0].transactionType).toBe(
        JournalTransactionType.AGENT_COMMISSION,
      );

      // 4. Completed payment dispute refund -> credits bill amount ONLY (350.00), retaining fee & agent commission
      const refundTx = await prisma.refundTransaction.create({
        data: {
          paymentId: payment2.id,
          refundAmount: new Prisma.Decimal('350.00'),
          status: RefundStatus.COMPLETED,
          reason: 'Approved wrong meter dispute',
        },
      });

      const refundRes = await ledgerService.postCompletedPaymentRefund({
        refundTransactionId: refundTx.id,
        recipientWalletId: customerAWalletId,
        refundAmount: '350.00',
        referenceNumber: ids.reference('REFUND-2'),
      });
      // Customer A: 647.50 + 350.00 = 997.50 (2.50 service fee retained!)
      expect(refundRes.walletBalance.availableBalance).toBe('997.50');

      // Agent retains 1501.00 commission (no clawback per BR-REF-01)
      const agentBalAfterRefund =
        await ledgerService.computeWalletBalance(agentWalletId);
      expect(agentBalAfterRefund.availableBalance).toBe('1501.00');

      // 5. Admin Daily Operational Totals endpoint (FR-28)
      await request(app.getHttpServer())
        .get('/api/v1/ledger/daily-totals')
        .set('Authorization', `Bearer ${customerAToken}`)
        .expect(403);

      const todayUtc = new Date().toISOString().slice(0, 10);
      const totalsRes = await request(app.getHttpServer())
        .get(`/api/v1/ledger/daily-totals?date=${todayUtc}`)
        .set('Authorization', `Bearer ${adminToken}`)
        .expect(200);

      expect(totalsRes.body.success).toBe(true);
      expect(totalsRes.body.data.date).toBe(todayUtc);
      expect(totalsRes.body.data.totals.ledgerIntegrity.balanced).toBe(true);
      expect(
        new Prisma.Decimal(totalsRes.body.data.totals.totalFeesEarned).gte(
          '2.50',
        ),
      ).toBe(true);
      expect(
        new Prisma.Decimal(
          totalsRes.body.data.totals.totalAgentCommissionsPaid,
        ).gte('1.00'),
      ).toBe(true);
    });
  });

  describe('User Deactivation Preserves Financial History & DB Immutability Triggers', () => {
    it('preserves wallet and immutable ledger history when a user is deactivated (APR-03, DEC-07)', async () => {
      await request(app.getHttpServer())
        .delete(`/api/v1/users/${customerBUserId.toString()}`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ rationale: 'E2E deactivation financial history preservation test' })
        .expect(200);

      const walletAfterDeactivation = await request(app.getHttpServer())
        .get(`/api/v1/wallets/${customerBWalletId.toString()}`)
        .set('Authorization', `Bearer ${adminToken}`)
        .expect(200);

      expect(walletAfterDeactivation.body.data.availableBalance).toBe('550.00');
    });

    it('blocks UPDATE and DELETE on immutable ledger_entries, posted journal_transactions, terminal funding records, and financial PKs via PostgreSQL triggers', async () => {
      // Attempt UPDATE on ledger_entries -> must be rejected by trg_ledger_entries_immutable
      await expect(
        prisma.$executeRaw(
          Prisma.sql`UPDATE "ledger_entries" SET "amount" = 9999.00 WHERE "id" = ${postedLedgerEntryId}`,
        ),
      ).rejects.toThrow(/Financial immutability violation/i);

      // Attempt DELETE on ledger_entries -> must be rejected by trg_ledger_entries_immutable
      await expect(
        prisma.$executeRaw(
          Prisma.sql`DELETE FROM "ledger_entries" WHERE "id" = ${postedLedgerEntryId}`,
        ),
      ).rejects.toThrow(/Financial immutability violation/i);

      // Attempt UPDATE on posted journal_transactions -> must be rejected by trg_journal_transactions_immutable
      await expect(
        prisma.$executeRaw(
          Prisma.sql`UPDATE "journal_transactions" SET "description" = 'tampered' WHERE "id" = ${postedJournalId}`,
        ),
      ).rejects.toThrow(/Financial immutability violation/i);

      // Attempt DELETE on journal_transactions -> must be rejected by trg_journal_transactions_immutable
      await expect(
        prisma.$executeRaw(
          Prisma.sql`DELETE FROM "journal_transactions" WHERE "id" = ${postedJournalId}`,
        ),
      ).rejects.toThrow(/Financial immutability violation/i);

      // Attempt UPDATE on completed wallet_funding_transactions -> must be rejected
      await expect(
        prisma.$executeRaw(
          Prisma.sql`UPDATE "wallet_funding_transactions" SET "amount" = 1.00 WHERE "id" = ${completedFundingId}`,
        ),
      ).rejects.toThrow(/Financial immutability violation/i);

      // Attempt DELETE on wallet_funding_transactions -> must be rejected
      await expect(
        prisma.$executeRaw(
          Prisma.sql`DELETE FROM "wallet_funding_transactions" WHERE "id" = ${completedFundingId}`,
        ),
      ).rejects.toThrow(/Financial immutability violation/i);

      // Attempt Primary-Key UPDATE on wallets -> must be rejected by trg_wallets_pk_immutable
      await expect(
        prisma.$executeRaw(
          Prisma.sql`UPDATE "wallets" SET "id" = ${customerAWalletId + 999999n} WHERE "id" = ${customerAWalletId}`,
        ),
      ).rejects.toThrow(/Primary-key update violation/i);
    });
  });
});
