import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { configureApp } from '../src/app.setup.js';
import {
  AccountStatus,
  KycStatus,
  KycSubmissionStatus,
  UserRole,
  VerificationTier,
} from '../src/common/enums/domain.enums.js';
import { hashPassword } from '../src/modules/identity-administration/users/utils/password-hasher.util.js';
import { PrismaService } from '../src/prisma/prisma.service.js';

describe('Identity & Administration (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;

  const previousJwtSecret = process.env.JWT_SECRET;
  const runSuffix = String(Date.now()).slice(-7);
  const createdUserIds: bigint[] = [];
  const createdKycIds: bigint[] = [];

  const adminPhone = `019${runSuffix}1`;
  const supportPhone = `019${runSuffix}2`;
  const customerAPhone = `019${runSuffix}3`;
  const customerBPhone = `019${runSuffix}4`;
  const customerCPhone = `019${runSuffix}5`;
  const agentPhone = `019${runSuffix}6`;
  const provisionedSupportPhone = `019${runSuffix}7`;
  const password = 'PayLinkTest!2026';

  let adminId: bigint;
  let supportId: bigint;
  let adminToken: string;
  let supportToken: string;
  let customerAId: string;
  let customerAToken: string;
  let customerBId: string;
  let customerBToken: string;

  beforeAll(async () => {
    process.env.JWT_SECRET =
      'paylink_e2e_isolated_test_secret_minimum_32_characters_long';

    const moduleFixture = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleFixture.createNestApplication();
    configureApp(app);
    prisma = app.get(PrismaService);
    await app.init();

    const passwordHash = await hashPassword(password);

    const adminUser = await prisma.user.create({
      data: {
        phoneNumber: adminPhone,
        email: `admin.${runSuffix}@paylink.test`,
        fullName: 'E2E System Admin',
        passwordHash,
        role: UserRole.ADMIN,
        verificationTier: VerificationTier.VERIFIED,
        status: AccountStatus.ACTIVE,
        kycStatus: KycStatus.VERIFIED,
      },
    });
    adminId = adminUser.id;
    createdUserIds.push(adminId);

    const supportUser = await prisma.user.create({
      data: {
        phoneNumber: supportPhone,
        email: `support.${runSuffix}@paylink.test`,
        fullName: 'E2E Support Staff',
        passwordHash,
        role: UserRole.SUPPORT,
        verificationTier: VerificationTier.BASIC,
        status: AccountStatus.ACTIVE,
        kycStatus: KycStatus.UNVERIFIED,
      },
    });
    supportId = supportUser.id;
    createdUserIds.push(supportId);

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
  });

  afterAll(async () => {
    if (prisma) {
      if (createdKycIds.length > 0) {
        await prisma.kycSubmission.deleteMany({
          where: { id: { in: createdKycIds } },
        });
      }
      if (createdUserIds.length > 0) {
        const wallets = await prisma.wallet.findMany({
          where: { userId: { in: createdUserIds } },
          select: { id: true },
        });
        const walletIds = wallets.map((w) => w.id);
        if (walletIds.length > 0) {
          await prisma.ledgerAccount.deleteMany({
            where: { walletId: { in: walletIds } },
          });
          await prisma.wallet.deleteMany({
            where: { id: { in: walletIds } },
          });
        }
        await prisma.auditLog.deleteMany({
          where: { actorUserId: { in: createdUserIds } },
        });
        await prisma.user.deleteMany({
          where: { id: { in: createdUserIds } },
        });
      }
      // Restore baseline BASIC/VERIFIED limits if modified during test
      await prisma.limitConfiguration.deleteMany({
        where: {
          verificationTier: {
            in: [VerificationTier.BASIC, VerificationTier.VERIFIED],
          },
        },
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

  describe('Auth & Customer Registration', () => {
    it('registers a customer with BASIC tier, EGP wallet, and AVAILABLE/HELD ledger accounts without exposing passwordHash', async () => {
      const res = await request(app.getHttpServer())
        .post('/api/v1/users/register')
        .send({
          phoneNumber: customerAPhone,
          fullName: 'Customer Alpha',
          password,
          email: `alpha.${runSuffix}@paylink.test`,
        })
        .expect(201);

      expect(res.body.success).toBe(true);
      expect(typeof res.body.data.id).toBe('string');
      expect(res.body.data.role).toBe(UserRole.CUSTOMER);
      expect(res.body.data.verificationTier).toBe(VerificationTier.BASIC);
      expect(res.body.data.status).toBe(AccountStatus.ACTIVE);
      expect(res.body.data.kycStatus).toBe(KycStatus.UNVERIFIED);
      expect(typeof res.body.data.walletId).toBe('string');
      expect(res.body.data.passwordHash).toBeUndefined();
      expect(Date.parse(res.body.data.createdAt)).not.toBeNaN();

      customerAId = res.body.data.id;
      createdUserIds.push(BigInt(customerAId));

      const ledgerAccounts = await prisma.ledgerAccount.findMany({
        where: { walletId: BigInt(res.body.data.walletId) },
      });
      expect(ledgerAccounts).toHaveLength(2);
      expect(ledgerAccounts.map((a) => a.balanceBucket).sort()).toEqual([
        'AVAILABLE',
        'HELD',
      ]);
    });

    it('rejects privilege escalation fields and duplicate phone on registration', async () => {
      const escalationRes = await request(app.getHttpServer())
        .post('/api/v1/users/register')
        .send({
          phoneNumber: customerBPhone,
          fullName: 'Evil Escalator',
          password,
          role: UserRole.ADMIN,
        })
        .expect(400);

      expect(escalationRes.body.success).toBe(false);
      expect(escalationRes.body.error.code).toBe('VALIDATION_ERROR');

      const duplicateRes = await request(app.getHttpServer())
        .post('/api/v1/users/register')
        .send({
          phoneNumber: customerAPhone,
          fullName: 'Duplicate Alpha',
          password,
        })
        .expect(409);

      expect(duplicateRes.body.success).toBe(false);
      expect(duplicateRes.body.error.code).toBe('CONFLICT');
    });

    it('authenticates valid credentials, rejects invalid credentials, and enforces Bearer auth on /auth/me', async () => {
      await request(app.getHttpServer())
        .get('/api/v1/auth/me')
        .expect(401);

      await request(app.getHttpServer())
        .post('/api/v1/auth/login')
        .send({ phoneNumber: customerAPhone, password: 'WrongPassword123!' })
        .expect(401);

      const loginRes = await request(app.getHttpServer())
        .post('/api/v1/auth/login')
        .send({ phoneNumber: customerAPhone, password })
        .expect(200);

      expect(loginRes.body.success).toBe(true);
      expect(loginRes.body.data.tokenType).toBe('Bearer');
      expect(typeof loginRes.body.data.accessToken).toBe('string');
      expect(loginRes.body.data.user.passwordHash).toBeUndefined();
      customerAToken = loginRes.body.data.accessToken;

      const meRes = await request(app.getHttpServer())
        .get('/api/v1/auth/me')
        .set('Authorization', `Bearer ${customerAToken}`)
        .expect(200);

      expect(meRes.body.data.id).toBe(customerAId);
      expect(meRes.body.data.phoneNumber).toBe(customerAPhone);
    });
  });

  describe('Users, Ownership (IDOR), Block/Unblock, and Admin Management', () => {
    beforeAll(async () => {
      const regB = await request(app.getHttpServer())
        .post('/api/v1/users/register')
        .send({
          phoneNumber: customerBPhone,
          fullName: 'Customer Beta',
          password,
          email: `beta.${runSuffix}@paylink.test`,
        })
        .expect(201);
      customerBId = regB.body.data.id;
      createdUserIds.push(BigInt(customerBId));

      const loginB = await request(app.getHttpServer())
        .post('/api/v1/auth/login')
        .send({ phoneNumber: customerBPhone, password })
        .expect(200);
      customerBToken = loginB.body.data.accessToken;
    });

    it('allows own profile read/update and prevents IDOR and self-privilege escalation', async () => {
      await request(app.getHttpServer())
        .get(`/api/v1/users/${customerAId}`)
        .set('Authorization', `Bearer ${customerAToken}`)
        .expect(200);

      const idorRes = await request(app.getHttpServer())
        .get(`/api/v1/users/${customerBId}`)
        .set('Authorization', `Bearer ${customerAToken}`)
        .expect(403);
      expect(idorRes.body.error.code).toBe('FORBIDDEN');

      await request(app.getHttpServer())
        .get('/api/v1/users/not-a-bigint')
        .set('Authorization', `Bearer ${customerAToken}`)
        .expect(400);

      await request(app.getHttpServer())
        .patch('/api/v1/users/me')
        .set('Authorization', `Bearer ${customerAToken}`)
        .send({ fullName: 'Customer Alpha Updated' })
        .expect(200);

      await request(app.getHttpServer())
        .patch('/api/v1/users/me')
        .set('Authorization', `Bearer ${customerAToken}`)
        .send({ role: UserRole.ADMIN })
        .expect(400);
    });

    it('restricts admin user provisioning, listing, and role updates to authorized roles', async () => {
      await request(app.getHttpServer())
        .get('/api/v1/users')
        .set('Authorization', `Bearer ${customerAToken}`)
        .expect(403);

      await request(app.getHttpServer())
        .post('/api/v1/users')
        .set('Authorization', `Bearer ${supportToken}`)
        .send({
          phoneNumber: agentPhone,
          fullName: 'Forbidden Agent',
          password,
          role: UserRole.AGENT,
        })
        .expect(403);

      const createdAgent = await request(app.getHttpServer())
        .post('/api/v1/users')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          phoneNumber: agentPhone,
          fullName: 'Retail Agent One',
          password,
          role: UserRole.AGENT,
        })
        .expect(201);
      createdUserIds.push(BigInt(createdAgent.body.data.id));
      expect(createdAgent.body.data.role).toBe(UserRole.AGENT);
      expect(typeof createdAgent.body.data.walletId).toBe('string');

      const createdSupport = await request(app.getHttpServer())
        .post('/api/v1/users')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          phoneNumber: provisionedSupportPhone,
          fullName: 'Provisioned Support',
          password,
          role: UserRole.SUPPORT,
        })
        .expect(201);
      createdUserIds.push(BigInt(createdSupport.body.data.id));
      expect(createdSupport.body.data.role).toBe(UserRole.SUPPORT);
      expect(createdSupport.body.data.walletId).toBeNull();

      const listRes = await request(app.getHttpServer())
        .get('/api/v1/users?page=1&limit=10')
        .set('Authorization', `Bearer ${supportToken}`)
        .expect(200);
      expect(listRes.body.success).toBe(true);
      expect(Array.isArray(listRes.body.data)).toBe(true);
      expect(listRes.body.meta.page).toBe(1);
      expect(listRes.body.meta.limit).toBe(10);

      // Admin cannot change own role
      await request(app.getHttpServer())
        .patch(`/api/v1/users/${adminId.toString()}/role`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ role: UserRole.SUPPORT, rationale: 'Self downgrade forbidden' })
        .expect(403);

      // Admin updates provisioned support user to AGENT (auto-initializes wallet)
      const promoted = await request(app.getHttpServer())
        .patch(`/api/v1/users/${createdSupport.body.data.id}/role`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ role: UserRole.AGENT, rationale: 'Reassigned to agent network' })
        .expect(200);
      expect(promoted.body.data.role).toBe(UserRole.AGENT);
      expect(typeof promoted.body.data.walletId).toBe('string');
    });

    it('supports manual block/unblock by SUPPORT/ADMIN and enforces soft deactivation policy', async () => {
      // SUPPORT cannot block ADMIN
      await request(app.getHttpServer())
        .patch(`/api/v1/users/${adminId.toString()}/block`)
        .set('Authorization', `Bearer ${supportToken}`)
        .send({ blocked: true, rationale: 'Unauthorized attempt to block admin' })
        .expect(403);

      // SUPPORT blocks Customer B
      const blockRes = await request(app.getHttpServer())
        .patch(`/api/v1/users/${customerBId}/block`)
        .set('Authorization', `Bearer ${supportToken}`)
        .send({ blocked: true, rationale: 'Suspected suspicious activity' })
        .expect(200);
      expect(blockRes.body.data.status).toBe(AccountStatus.MANUALLY_BLOCKED);

      // SUPPORT unblocks Customer B
      const unblockRes = await request(app.getHttpServer())
        .patch(`/api/v1/users/${customerBId}/block`)
        .set('Authorization', `Bearer ${supportToken}`)
        .send({ blocked: false, rationale: 'Verification completed safely' })
        .expect(200);
      expect(unblockRes.body.data.status).toBe(AccountStatus.ACTIVE);

      // Register Customer C, obtain JWT, then deactivate via ADMIN
      const regC = await request(app.getHttpServer())
        .post('/api/v1/users/register')
        .send({
          phoneNumber: customerCPhone,
          fullName: 'Customer Gamma',
          password,
        })
        .expect(201);
      const customerCId = regC.body.data.id;
      createdUserIds.push(BigInt(customerCId));

      const loginC = await request(app.getHttpServer())
        .post('/api/v1/auth/login')
        .send({ phoneNumber: customerCPhone, password })
        .expect(200);
      const customerCToken = loginC.body.data.accessToken;

      const deactivatedRes = await request(app.getHttpServer())
        .delete(`/api/v1/users/${customerCId}`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ rationale: 'Customer requested permanent closure' })
        .expect(200);
      expect(deactivatedRes.body.data.status).toBe(AccountStatus.DEACTIVATED);
      expect(deactivatedRes.body.data.deletedAt).not.toBeNull();

      // Historical user and wallet rows remain preserved in DB (APR-03, DEC-07)
      const persisted = await prisma.user.findUnique({
        where: { id: BigInt(customerCId) },
        include: { wallet: true },
      });
      expect(persisted).not.toBeNull();
      expect(persisted?.wallet).not.toBeNull();

      // Previously issued JWT is immediately rejected (401) and login is rejected (403)
      await request(app.getHttpServer())
        .get('/api/v1/users/me')
        .set('Authorization', `Bearer ${customerCToken}`)
        .expect(401);

      await request(app.getHttpServer())
        .post('/api/v1/auth/login')
        .send({ phoneNumber: customerCPhone, password })
        .expect(403);
    });
  });

  describe('KYC Lifecycle & APR-09 Reviewer Invariant', () => {
    let submissionAId: string;
    let submissionBId: string;

    it('submits PENDING KYC with null reviewer, rejects forged reviewerId, and enforces ownership', async () => {
      // Forged reviewedByUserId rejected by forbidNonWhitelisted
      await request(app.getHttpServer())
        .post('/api/v1/kyc-submissions')
        .set('Authorization', `Bearer ${customerAToken}`)
        .send({
          documentType: 'NATIONAL_ID',
          documentReference: 'kyc/e2e/forged',
          reviewedByUserId: adminId.toString(),
        })
        .expect(400);

      const submitRes = await request(app.getHttpServer())
        .post('/api/v1/kyc-submissions')
        .set('Authorization', `Bearer ${customerAToken}`)
        .send({
          documentType: 'NATIONAL_ID',
          documentReference: `kyc/e2e/alpha/${runSuffix}`,
        })
        .expect(201);

      expect(submitRes.body.data.status).toBe(KycSubmissionStatus.PENDING);
      expect(submitRes.body.data.reviewedByUserId).toBeNull();
      expect(submitRes.body.data.reviewedAt).toBeNull();
      submissionAId = submitRes.body.data.id;
      createdKycIds.push(BigInt(submissionAId));

      // Duplicate pending submission rejected
      await request(app.getHttpServer())
        .post('/api/v1/kyc-submissions')
        .set('Authorization', `Bearer ${customerAToken}`)
        .send({
          documentType: 'PASSPORT',
          documentReference: `kyc/e2e/alpha-dup/${runSuffix}`,
        })
        .expect(409);

      // Customer A can list and view own submission; Customer B is forbidden
      const myList = await request(app.getHttpServer())
        .get('/api/v1/kyc-submissions/me')
        .set('Authorization', `Bearer ${customerAToken}`)
        .expect(200);
      expect(myList.body.data).toHaveLength(1);

      await request(app.getHttpServer())
        .get(`/api/v1/kyc-submissions/${submissionAId}`)
        .set('Authorization', `Bearer ${customerBToken}`)
        .expect(403);
    });

    it('enforces ADMIN-only review, records reviewer ID, updates user tier on approval, and rejects repeat review', async () => {
      // Customer and Support cannot review under APR-09
      await request(app.getHttpServer())
        .patch(`/api/v1/kyc-submissions/${submissionAId}/review`)
        .set('Authorization', `Bearer ${customerAToken}`)
        .send({ decision: KycSubmissionStatus.APPROVED })
        .expect(403);

      await request(app.getHttpServer())
        .patch(`/api/v1/kyc-submissions/${submissionAId}/review`)
        .set('Authorization', `Bearer ${supportToken}`)
        .send({ decision: KycSubmissionStatus.APPROVED })
        .expect(403);

      // Admin approves Customer A
      const approveRes = await request(app.getHttpServer())
        .patch(`/api/v1/kyc-submissions/${submissionAId}/review`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          decision: KycSubmissionStatus.APPROVED,
          reviewNote: 'Egyptian National ID verified',
        })
        .expect(200);

      expect(approveRes.body.data.status).toBe(KycSubmissionStatus.APPROVED);
      expect(approveRes.body.data.reviewedByUserId).toBe(adminId.toString());
      expect(approveRes.body.data.reviewedAt).not.toBeNull();

      // Customer A user profile is upgraded to VERIFIED
      const profileA = await request(app.getHttpServer())
        .get('/api/v1/users/me')
        .set('Authorization', `Bearer ${customerAToken}`)
        .expect(200);
      expect(profileA.body.data.verificationTier).toBe(
        VerificationTier.VERIFIED,
      );
      expect(profileA.body.data.kycStatus).toBe(KycStatus.VERIFIED);

      // Re-reviewing an APPROVED submission fails with 409 INVALID_STATE_TRANSITION
      const repeatRes = await request(app.getHttpServer())
        .patch(`/api/v1/kyc-submissions/${submissionAId}/review`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ decision: KycSubmissionStatus.REJECTED })
        .expect(409);
      expect(repeatRes.body.error.code).toBe('INVALID_STATE_TRANSITION');

      // Customer B submits and Admin rejects -> stays BASIC with kycStatus REJECTED
      const submitB = await request(app.getHttpServer())
        .post('/api/v1/kyc-submissions')
        .set('Authorization', `Bearer ${customerBToken}`)
        .send({
          documentType: 'NATIONAL_ID',
          documentReference: `kyc/e2e/beta/${runSuffix}`,
        })
        .expect(201);
      submissionBId = submitB.body.data.id;
      createdKycIds.push(BigInt(submissionBId));

      const rejectRes = await request(app.getHttpServer())
        .patch(`/api/v1/kyc-submissions/${submissionBId}/review`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          decision: KycSubmissionStatus.REJECTED,
          reviewNote: 'Expired document',
        })
        .expect(200);
      expect(rejectRes.body.data.status).toBe(KycSubmissionStatus.REJECTED);
      expect(rejectRes.body.data.reviewedByUserId).toBe(adminId.toString());

      const profileB = await request(app.getHttpServer())
        .get('/api/v1/users/me')
        .set('Authorization', `Bearer ${customerBToken}`)
        .expect(200);
      expect(profileB.body.data.verificationTier).toBe(VerificationTier.BASIC);
      expect(profileB.body.data.kycStatus).toBe(KycStatus.REJECTED);
    });
  });

  describe('Limits & Configurations', () => {
    it('restricts limit configuration endpoints to ADMIN and enforces Decimal bounds', async () => {
      await request(app.getHttpServer())
        .get('/api/v1/limits')
        .set('Authorization', `Bearer ${customerAToken}`)
        .expect(403);

      await request(app.getHttpServer())
        .put('/api/v1/limits')
        .set('Authorization', `Bearer ${supportToken}`)
        .send({
          verificationTier: VerificationTier.BASIC,
          dailyPaymentLimit: '6000.00',
        })
        .expect(403);

      const listRes = await request(app.getHttpServer())
        .get('/api/v1/limits')
        .set('Authorization', `Bearer ${adminToken}`)
        .expect(200);
      expect(listRes.body.data).toHaveLength(2);
      expect(listRes.body.data[0].dailyPaymentLimit).toBe('5000.00');
      expect(listRes.body.data[1].dailyPaymentLimit).toBe('30000.00');

      await request(app.getHttpServer())
        .get('/api/v1/limits/INVALID_TIER')
        .set('Authorization', `Bearer ${adminToken}`)
        .expect(400);

      // Invalid bounds rejected
      await request(app.getHttpServer())
        .put('/api/v1/limits')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          verificationTier: VerificationTier.BASIC,
          dailyPaymentLimit: '0.00',
        })
        .expect(400);

      await request(app.getHttpServer())
        .put('/api/v1/limits')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          verificationTier: VerificationTier.BASIC,
          dailyPaymentLimit: '5000.00',
          minSinglePayment: '500.00',
          maxSinglePayment: '100.00',
        })
        .expect(400);

      // Valid update persisted and immediately reflected
      const updateRes = await request(app.getHttpServer())
        .put('/api/v1/limits')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          verificationTier: VerificationTier.BASIC,
          dailyPaymentLimit: '6500.50',
          minSinglePayment: '10.00',
          maxSinglePayment: '6500.50',
        })
        .expect(200);

      expect(updateRes.body.data).toEqual({
        verificationTier: VerificationTier.BASIC,
        dailyPaymentLimit: '6500.50',
        minSinglePayment: '10.00',
        maxSinglePayment: '6500.50',
      });

      const getBasicRes = await request(app.getHttpServer())
        .get('/api/v1/limits/BASIC')
        .set('Authorization', `Bearer ${adminToken}`)
        .expect(200);
      expect(getBasicRes.body.data.dailyPaymentLimit).toBe('6500.50');
    });
  });
});
