import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../../../src/app.module.js';
import { configureApp } from '../../../src/app.setup.js';
import {
  AccountStatus,
  BillerProtocol,
  FeeType,
  KycStatus,
  PaymentStatus,
  UserRole,
  VerificationTier,
} from '../../../src/common/enums/domain.enums.js';
import { DomainErrorCode } from '../../../src/common/exceptions/domain.exception.js';
import { hashPassword } from '../../../src/modules/identity-administration/users/utils/password-hasher.util.js';
import { PrismaService } from '../../../src/prisma/prisma.service.js';
import { createE2eTestIds } from '../../helpers/e2e-test-ids.js';

/**
 * Unmocked FraudModule PostgreSQL 17 Integration & Concurrency E2E Suite
 * (FR-18, FR-19, FR-21, FR-24, UC-09, BR-PAY-01..02, BR-FRD-01).
 *
 * Uses the real production `AppModule` with zero service/gateway mocks:
 * real `FraudService` (Chain of Responsibility), real `LimitsService`,
 * real `UsersService`, real `AuditService`, real `PaymentsService`,
 * real `WalletsService`, real `LedgerService`, and real PostgreSQL 17 row locks.
 */
describe('FraudModule — Limits, Velocity Blocking, Expiry & Concurrency (PostgreSQL e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;

  const previousJwtSecret = process.env.JWT_SECRET;
  const ids = createE2eTestIds('frd');
  const password = 'PayLinkFraud!2026';

  const adminPhone = ids.phoneNumber();
  const supportPhone = ids.phoneNumber();
  const singleLimitCustomerPhone = ids.phoneNumber();
  const verifiedCustomerPhone = ids.phoneNumber();
  const dailyBasicCustomerPhone = ids.phoneNumber();
  const velocityCustomerPhone = ids.phoneNumber();
  const manualBlockCustomerPhone = ids.phoneNumber();
  const raceDailyCustomerPhone = ids.phoneNumber();
  const raceVelocityCustomerPhone = ids.phoneNumber();

  let adminToken: string;
  let supportToken: string;
  let singleLimitToken: string;
  let verifiedToken: string;
  let dailyBasicToken: string;
  let velocityToken: string;
  let manualBlockToken: string;
  let raceDailyToken: string;
  let raceVelocityToken: string;

  let singleLimitWalletId: bigint;
  let dailyBasicWalletId: bigint;
  let velocityUserId: bigint;
  let velocityWalletId: bigint;
  let manualBlockUserId: bigint;
  let manualBlockWalletId: bigint;
  let raceDailyWalletId: bigint;
  let raceVelocityUserId: bigint;
  let raceVelocityWalletId: bigint;

  let electroBillerId: bigint;
  const createdBillerIds: bigint[] = [];

  beforeAll(async () => {
    process.env.JWT_SECRET =
      'paylink_fraud_e2e_jwt_secret_minimum_32_characters_long';

    const moduleFixture = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleFixture.createNestApplication();
    configureApp(app);
    prisma = app.get(PrismaService);
    await app.init();

    const passwordHash = await hashPassword(password);

    await prisma.user.create({
      data: {
        phoneNumber: adminPhone,
        email: ids.email('admin'),
        fullName: 'Fraud E2E Admin',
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
        fullName: 'Fraud E2E Support',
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

    // Ensure baseline tier limits are set to approved Brief defaults before tests
    await request(app.getHttpServer())
      .put('/api/v1/limits')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        verificationTier: VerificationTier.BASIC,
        dailyPaymentLimit: '5000.00',
        minSinglePayment: '5.00',
        maxSinglePayment: '10000.00',
      })
      .expect(200);

    await request(app.getHttpServer())
      .put('/api/v1/limits')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        verificationTier: VerificationTier.VERIFIED,
        dailyPaymentLimit: '30000.00',
        minSinglePayment: '5.00',
        maxSinglePayment: '10000.00',
      })
      .expect(200);

    const registerAndLogin = async (
      phoneNumber: string,
      fullName: string,
    ): Promise<{ userId: bigint; walletId: bigint; token: string }> => {
      const reg = await request(app.getHttpServer())
        .post('/api/v1/users/register')
        .send({ phoneNumber, fullName, password })
        .expect(201);
      const token = await login(phoneNumber);
      return {
        userId: BigInt(reg.body.data.id),
        walletId: BigInt(reg.body.data.walletId),
        token,
      };
    };

    const topUp = async (token: string, amount: string, keyLabel: string) => {
      await request(app.getHttpServer())
        .post('/api/v1/wallets/me/top-ups/card')
        .set('Authorization', `Bearer ${token}`)
        .set('Idempotency-Key', ids.idempotencyKey(keyLabel))
        .send({
          amount,
          cardPan: '4111111111111111',
          expiryMonth: 12,
          expiryYear: 2029,
          cvv: '123',
        })
        .expect(200);
    };

    // Provision isolated customers for each scenario
    const singleCust = await registerAndLogin(
      singleLimitCustomerPhone,
      'Fraud Single Limit Cust',
    );
    singleLimitToken = singleCust.token;
    singleLimitWalletId = singleCust.walletId;
    await topUp(singleLimitToken, '1000.00', 'top-single');

    const verifiedCust = await registerAndLogin(
      verifiedCustomerPhone,
      'Fraud Verified Cust',
    );
    verifiedToken = verifiedCust.token;
    await prisma.user.update({
      where: { id: verifiedCust.userId },
      data: {
        verificationTier: VerificationTier.VERIFIED,
        kycStatus: KycStatus.VERIFIED,
      },
    });
    // Fund verified customer with 32,000 EGP across 4 top-ups (max 10,000 per top-up)
    await topUp(verifiedToken, '10000.00', 'top-ver-1');
    await topUp(verifiedToken, '10000.00', 'top-ver-2');
    await topUp(verifiedToken, '10000.00', 'top-ver-3');
    await topUp(verifiedToken, '2000.00', 'top-ver-4');

    const dailyCust = await registerAndLogin(
      dailyBasicCustomerPhone,
      'Fraud Daily Basic Cust',
    );
    dailyBasicToken = dailyCust.token;
    dailyBasicWalletId = dailyCust.walletId;
    await topUp(dailyBasicToken, '8000.00', 'top-daily');

    const velCust = await registerAndLogin(
      velocityCustomerPhone,
      'Fraud Velocity Cust',
    );
    velocityUserId = velCust.userId;
    velocityWalletId = velCust.walletId;
    velocityToken = velCust.token;
    await topUp(velocityToken, '3000.00', 'top-vel');

    const manCust = await registerAndLogin(
      manualBlockCustomerPhone,
      'Fraud Manual Block Cust',
    );
    manualBlockUserId = manCust.userId;
    manualBlockWalletId = manCust.walletId;
    manualBlockToken = manCust.token;
    await topUp(manualBlockToken, '1000.00', 'top-man');

    const raceDailyCust = await registerAndLogin(
      raceDailyCustomerPhone,
      'Fraud Race Daily Cust',
    );
    raceDailyWalletId = raceDailyCust.walletId;
    raceDailyToken = raceDailyCust.token;
    await topUp(raceDailyToken, '9000.00', 'top-race-daily');

    const raceVelCust = await registerAndLogin(
      raceVelocityCustomerPhone,
      'Fraud Race Velocity Cust',
    );
    raceVelocityUserId = raceVelCust.userId;
    raceVelocityWalletId = raceVelCust.walletId;
    raceVelocityToken = raceVelCust.token;
    await topUp(raceVelocityToken, '3000.00', 'top-race-vel');

    // Create deterministic mock ElectroCo biller with 2.50 EGP fixed fee
    const billerRes = await request(app.getHttpServer())
      .post('/api/v1/billers')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        code: ids.billerCode('FRD_ELEC'),
        name: 'ElectroCo Fraud E2E',
        category: 'ELECTRICITY',
        protocol: BillerProtocol.REST_SYNC,
        endpointConfig: {
          mode: 'MOCK',
          mockBehavior: 'SUCCESS',
          mockOutstandingAmount: '100.00',
        },
        serviceSchemas: [
          {
            fieldName: 'meter_number',
            fieldLabel: 'Meter Number',
            fieldType: 'string',
            isRequired: true,
          },
        ],
      })
      .expect(201);
    electroBillerId = BigInt(billerRes.body.data.id);
    createdBillerIds.push(electroBillerId);

    await request(app.getHttpServer())
      .put('/api/v1/fees')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        billerId: electroBillerId.toString(),
        feeType: FeeType.FIXED,
        fixedAmount: '2.50',
      })
      .expect(200);
  });

  afterAll(async () => {
    if (prisma && createdBillerIds.length > 0) {
      await prisma.feeConfiguration.deleteMany({
        where: { billerId: { in: createdBillerIds } },
      });
      await prisma.billerServiceSchema.deleteMany({
        where: { billerId: { in: createdBillerIds } },
      });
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

  it('enforces single-payment bounds (5.00..10,000.00 EGP) before wallet hold with zero INITIATED remnants', async () => {
    // Below minimum (4.99 EGP) -> 422 LIMIT_EXCEEDED, no hold, payment REJECTED
    const belowMin = await request(app.getHttpServer())
      .post('/api/v1/payments')
      .set('Authorization', `Bearer ${singleLimitToken}`)
      .set('Idempotency-Key', ids.idempotencyKey('below-min'))
      .send({
        billerId: electroBillerId.toString(),
        billReference: 'MTR-MIN-1',
        billAmount: '4.99',
      })
      .expect(422);
    expect(belowMin.body.error.code).toBe(DomainErrorCode.LIMIT_EXCEEDED);

    const walletAfterReject = await request(app.getHttpServer())
      .get('/api/v1/wallets/me')
      .set('Authorization', `Bearer ${singleLimitToken}`)
      .expect(200);
    expect(walletAfterReject.body.data.availableBalance).toBe('1000.00');
    expect(walletAfterReject.body.data.heldBalance).toBe('0.00');

    const rejectedPayments = await prisma.payment.findMany({
      where: { payerWalletId: singleLimitWalletId },
    });
    expect(rejectedPayments).toHaveLength(1);
    expect(rejectedPayments[0]?.status).toBe(PaymentStatus.REJECTED);

    // Exact minimum boundary (5.00 EGP) -> 200 COMPLETED
    const exactMin = await request(app.getHttpServer())
      .post('/api/v1/payments')
      .set('Authorization', `Bearer ${singleLimitToken}`)
      .set('Idempotency-Key', ids.idempotencyKey('exact-min'))
      .send({
        billerId: electroBillerId.toString(),
        billReference: 'MTR-MIN-2',
        billAmount: '5.00',
      })
      .expect(200);
    expect(exactMin.body.data.status).toBe(PaymentStatus.COMPLETED);

    // Above maximum (10,000.01 EGP) even for VERIFIED account -> 422 LIMIT_EXCEEDED
    const aboveMax = await request(app.getHttpServer())
      .post('/api/v1/payments')
      .set('Authorization', `Bearer ${verifiedToken}`)
      .set('Idempotency-Key', ids.idempotencyKey('above-max'))
      .send({
        billerId: electroBillerId.toString(),
        billReference: 'MTR-MAX-1',
        billAmount: '10000.01',
      })
      .expect(422);
    expect(aboveMax.body.error.code).toBe(DomainErrorCode.LIMIT_EXCEEDED);

    // Exact maximum boundary (10,000.00 EGP) for VERIFIED account -> 200 COMPLETED
    const exactMax = await request(app.getHttpServer())
      .post('/api/v1/payments')
      .set('Authorization', `Bearer ${verifiedToken}`)
      .set('Idempotency-Key', ids.idempotencyKey('exact-max'))
      .send({
        billerId: electroBillerId.toString(),
        billReference: 'MTR-MAX-2',
        billAmount: '10000.00',
      })
      .expect(200);
    expect(exactMax.body.data.status).toBe(PaymentStatus.COMPLETED);
  });

  it('enforces rolling 24h BASIC 5,000 EGP tier limit and creates no wallet hold on rejection', async () => {
    // 1st payment: 4,800.00 EGP -> succeeds
    await request(app.getHttpServer())
      .post('/api/v1/payments')
      .set('Authorization', `Bearer ${dailyBasicToken}`)
      .set('Idempotency-Key', ids.idempotencyKey('daily-1'))
      .send({
        billerId: electroBillerId.toString(),
        billReference: 'MTR-DAILY-1',
        billAmount: '4800.00',
      })
      .expect(200);

    // 2nd payment: 200.01 EGP (4,800 + 200.01 = 5,000.01 > 5,000.00) -> 422 LIMIT_EXCEEDED, no hold
    const exceeded = await request(app.getHttpServer())
      .post('/api/v1/payments')
      .set('Authorization', `Bearer ${dailyBasicToken}`)
      .set('Idempotency-Key', ids.idempotencyKey('daily-2'))
      .send({
        billerId: electroBillerId.toString(),
        billReference: 'MTR-DAILY-2',
        billAmount: '200.01',
      })
      .expect(422);
    expect(exceeded.body.error.code).toBe(DomainErrorCode.LIMIT_EXCEEDED);

    // 3rd payment: exact remaining 200.00 EGP (4,800 + 200 = 5,000.00) -> succeeds
    const exact = await request(app.getHttpServer())
      .post('/api/v1/payments')
      .set('Authorization', `Bearer ${dailyBasicToken}`)
      .set('Idempotency-Key', ids.idempotencyKey('daily-3'))
      .send({
        billerId: electroBillerId.toString(),
        billReference: 'MTR-DAILY-3',
        billAmount: '200.00',
      })
      .expect(200);
    expect(exact.body.data.status).toBe(PaymentStatus.COMPLETED);

    // Wallet balance: 8000 - (4802.50 + 202.50) = 2995.00, held = 0.00
    const wallet = await request(app.getHttpServer())
      .get('/api/v1/wallets/me')
      .set('Authorization', `Bearer ${dailyBasicToken}`)
      .expect(200);
    expect(wallet.body.data.availableBalance).toBe('2995.00');
    expect(wallet.body.data.heldBalance).toBe('0.00');

    const payments = await prisma.payment.findMany({
      where: { payerWalletId: dailyBasicWalletId },
    });
    expect(payments.some((p) => p.status === PaymentStatus.INITIATED)).toBe(
      false,
    );
  });

  it('triggers VELOCITY_BLOCKED on the 6th payment in 60s, allows login/balance/top-up while blocked, and auto-unblocks after 10m expiry', async () => {
    // 5 payments within 60s -> all 5 succeed and user remains ACTIVE
    for (let i = 1; i <= 5; i += 1) {
      const res = await request(app.getHttpServer())
        .post('/api/v1/payments')
        .set('Authorization', `Bearer ${velocityToken}`)
        .set('Idempotency-Key', ids.idempotencyKey(`vel-${i}`))
        .send({
          billerId: electroBillerId.toString(),
          billReference: `MTR-VEL-${i}`,
          billAmount: '20.00',
        })
        .expect(200);
      expect(res.body.data.status).toBe(PaymentStatus.COMPLETED);
    }

    const userAfterFive = await prisma.user.findUniqueOrThrow({
      where: { id: velocityUserId },
    });
    expect(userAfterFive.status).toBe(AccountStatus.ACTIVE);
    expect(userAfterFive.velocityBlockedUntil).toBeNull();

    // 6th payment within 60s -> 422 VELOCITY_BLOCKED, payment REJECTED, zero hold, user VELOCITY_BLOCKED for 10m
    const beforeSixth = Date.now();
    const sixth = await request(app.getHttpServer())
      .post('/api/v1/payments')
      .set('Authorization', `Bearer ${velocityToken}`)
      .set('Idempotency-Key', ids.idempotencyKey('vel-6'))
      .send({
        billerId: electroBillerId.toString(),
        billReference: 'MTR-VEL-6',
        billAmount: '20.00',
      })
      .expect(422);
    expect(sixth.body.error.code).toBe(DomainErrorCode.VELOCITY_BLOCKED);

    const userAfterSixth = await prisma.user.findUniqueOrThrow({
      where: { id: velocityUserId },
    });
    expect(userAfterSixth.status).toBe(AccountStatus.VELOCITY_BLOCKED);
    expect(userAfterSixth.velocityBlockedUntil).not.toBeNull();
    const blockDeltaMs =
      userAfterSixth.velocityBlockedUntil!.getTime() - beforeSixth;
    expect(blockDeltaMs).toBeGreaterThanOrEqual(9 * 60_000);
    expect(blockDeltaMs).toBeLessThanOrEqual(11 * 60_000);

    // Immutable audit log recorded USER_VELOCITY_BLOCKED
    const velocityAudits = await prisma.auditLog.findMany({
      where: {
        entityType: 'User',
        entityId: velocityUserId,
        action: 'USER_VELOCITY_BLOCKED',
      },
    });
    expect(velocityAudits.length).toBeGreaterThanOrEqual(1);

    // Wallet balance reflects ONLY the 5 completed payments: 3000 - 5*(22.50) = 2887.50, held = 0.00
    const walletDuringBlock = await request(app.getHttpServer())
      .get('/api/v1/wallets/me')
      .set('Authorization', `Bearer ${velocityToken}`)
      .expect(200);
    expect(walletDuringBlock.body.data.availableBalance).toBe('2887.50');
    expect(walletDuringBlock.body.data.heldBalance).toBe('0.00');

    // During active VELOCITY_BLOCKED: login & top-up MUST still work (FR-19, BR-FRD-01)
    await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ phoneNumber: velocityCustomerPhone, password })
      .expect(200);

    await request(app.getHttpServer())
      .post('/api/v1/wallets/me/top-ups/card')
      .set('Authorization', `Bearer ${velocityToken}`)
      .set('Idempotency-Key', ids.idempotencyKey('top-while-vel-blocked'))
      .send({
        amount: '100.00',
        cardPan: '4111111111111111',
        expiryMonth: 12,
        expiryYear: 2029,
        cvv: '123',
      })
      .expect(200);

    // 7th payment while actively blocked -> 422 VELOCITY_BLOCKED
    const seventh = await request(app.getHttpServer())
      .post('/api/v1/payments')
      .set('Authorization', `Bearer ${velocityToken}`)
      .set('Idempotency-Key', ids.idempotencyKey('vel-7'))
      .send({
        billerId: electroBillerId.toString(),
        billReference: 'MTR-VEL-7',
        billAmount: '20.00',
      })
      .expect(422);
    expect(seventh.body.error.code).toBe(DomainErrorCode.VELOCITY_BLOCKED);

    // Simulate 10-minute expiry & aging prior payments outside the 60s window
    const expiredTime = new Date(Date.now() - 2 * 60_000);
    await prisma.payment.updateMany({
      where: { payerWalletId: velocityWalletId },
      data: { createdAt: expiredTime },
    });
    await prisma.user.update({
      where: { id: velocityUserId },
      data: { velocityBlockedUntil: expiredTime },
    });

    // Next payment auto-unblocks user to ACTIVE and completes cleanly
    const afterExpiry = await request(app.getHttpServer())
      .post('/api/v1/payments')
      .set('Authorization', `Bearer ${velocityToken}`)
      .set('Idempotency-Key', ids.idempotencyKey('vel-after-expiry'))
      .send({
        billerId: electroBillerId.toString(),
        billReference: 'MTR-VEL-AFTER',
        billAmount: '20.00',
      })
      .expect(200);
    expect(afterExpiry.body.data.status).toBe(PaymentStatus.COMPLETED);

    const userAfterExpiry = await prisma.user.findUniqueOrThrow({
      where: { id: velocityUserId },
    });
    expect(userAfterExpiry.status).toBe(AccountStatus.ACTIVE);
    expect(userAfterExpiry.velocityBlockedUntil).toBeNull();

    const expiryAudits = await prisma.auditLog.findMany({
      where: {
        entityType: 'User',
        entityId: velocityUserId,
        action: 'USER_VELOCITY_BLOCK_EXPIRED',
      },
    });
    expect(expiryAudits.length).toBeGreaterThanOrEqual(1);
  });

  it('rejects MANUALLY_BLOCKED account and NEVER clears manual block when an old velocityBlockedUntil expires', async () => {
    // Seed an expired velocityBlockedUntil, then apply independent Support manual block
    await prisma.user.update({
      where: { id: manualBlockUserId },
      data: {
        status: AccountStatus.VELOCITY_BLOCKED,
        velocityBlockedUntil: new Date(Date.now() - 60_000),
      },
    });

    await request(app.getHttpServer())
      .patch(`/api/v1/users/${manualBlockUserId.toString()}/block`)
      .set('Authorization', `Bearer ${supportToken}`)
      .send({
        blocked: true,
        rationale: 'Compliance investigation hold on suspicious account',
      })
      .expect(200);

    const rejected = await request(app.getHttpServer())
      .post('/api/v1/payments')
      .set('Authorization', `Bearer ${manualBlockToken}`)
      .set('Idempotency-Key', ids.idempotencyKey('man-block-pay'))
      .send({
        billerId: electroBillerId.toString(),
        billReference: 'MTR-MAN-1',
        billAmount: '50.00',
      })
      .expect(403);
    expect(rejected.body.error.code).toBe(DomainErrorCode.ACCOUNT_BLOCKED);

    // User MUST still be MANUALLY_BLOCKED and zero holds/payments created
    const userAfter = await prisma.user.findUniqueOrThrow({
      where: { id: manualBlockUserId },
    });
    expect(userAfter.status).toBe(AccountStatus.MANUALLY_BLOCKED);

    const payments = await prisma.payment.findMany({
      where: { payerWalletId: manualBlockWalletId },
    });
    expect(payments).toHaveLength(0);
  });

  it('prevents concurrent requests from bypassing the rolling 24h daily limit or leaving INITIATED payments', async () => {
    const [r1, r2] = await Promise.all([
      request(app.getHttpServer())
        .post('/api/v1/payments')
        .set('Authorization', `Bearer ${raceDailyToken}`)
        .set('Idempotency-Key', ids.idempotencyKey('conc-daily-1'))
        .send({
          billerId: electroBillerId.toString(),
          billReference: 'MTR-CONC-D1',
          billAmount: '4000.00',
        }),
      request(app.getHttpServer())
        .post('/api/v1/payments')
        .set('Authorization', `Bearer ${raceDailyToken}`)
        .set('Idempotency-Key', ids.idempotencyKey('conc-daily-2'))
        .send({
          billerId: electroBillerId.toString(),
          billReference: 'MTR-CONC-D2',
          billAmount: '4000.00',
        }),
    ]);

    expect([r1.status, r2.status].sort((a, b) => a - b)).toEqual([200, 422]);
    const rejectedRes = r1.status === 422 ? r1 : r2;
    expect(rejectedRes.body.error.code).toBe(DomainErrorCode.LIMIT_EXCEEDED);

    const wallet = await request(app.getHttpServer())
      .get('/api/v1/wallets/me')
      .set('Authorization', `Bearer ${raceDailyToken}`)
      .expect(200);
    // 9000.00 - 4002.50 = 4997.50, held = 0.00
    expect(wallet.body.data.availableBalance).toBe('4997.50');
    expect(wallet.body.data.heldBalance).toBe('0.00');

    const dbPayments = await prisma.payment.findMany({
      where: { payerWalletId: raceDailyWalletId },
    });
    expect(dbPayments.map((p) => p.status).sort()).toEqual([
      PaymentStatus.COMPLETED,
      PaymentStatus.REJECTED,
    ]);
  });

  it('prevents 7 concurrent requests from bypassing the 5-in-60s velocity threshold and leaves zero INITIATED payments', async () => {
    const responses = await Promise.all(
      Array.from({ length: 7 }, (_, idx) =>
        request(app.getHttpServer())
          .post('/api/v1/payments')
          .set('Authorization', `Bearer ${raceVelocityToken}`)
          .set('Idempotency-Key', ids.idempotencyKey(`conc-vel-${idx + 1}`))
          .send({
            billerId: electroBillerId.toString(),
            billReference: `MTR-CONC-V${idx + 1}`,
            billAmount: '50.00',
          }),
      ),
    );

    const succeeded = responses.filter((r) => r.status === 200);
    const velocityRejected = responses.filter(
      (r) =>
        r.status === 422 &&
        r.body?.error?.code === DomainErrorCode.VELOCITY_BLOCKED,
    );

    expect(succeeded).toHaveLength(5);
    expect(velocityRejected).toHaveLength(2);

    // User MUST be durably marked VELOCITY_BLOCKED for 10 minutes
    const user = await prisma.user.findUniqueOrThrow({
      where: { id: raceVelocityUserId },
    });
    expect(user.status).toBe(AccountStatus.VELOCITY_BLOCKED);
    expect(user.velocityBlockedUntil).not.toBeNull();
    expect(user.velocityBlockedUntil!.getTime()).toBeGreaterThan(Date.now());

    // Zero payments stuck in INITIATED; all DB payments are either COMPLETED (5) or REJECTED
    const dbPayments = await prisma.payment.findMany({
      where: { payerWalletId: raceVelocityWalletId },
    });
    expect(dbPayments.some((p) => p.status === PaymentStatus.INITIATED)).toBe(
      false,
    );
    expect(
      dbPayments.filter((p) => p.status === PaymentStatus.COMPLETED),
    ).toHaveLength(5);

    // Wallet balance reflects ONLY 5 completed payments: 3000 - 5*(52.50) = 2737.50, held = 0.00
    const wallet = await request(app.getHttpServer())
      .get('/api/v1/wallets/me')
      .set('Authorization', `Bearer ${raceVelocityToken}`)
      .expect(200);
    expect(wallet.body.data.availableBalance).toBe('2737.50');
    expect(wallet.body.data.heldBalance).toBe('0.00');
  });
});
