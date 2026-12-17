import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../../../src/app.module.js';
import { configureApp } from '../../../src/app.setup.js';
import {
  AccountStatus,
  ActorType,
  KycStatus,
  UserRole,
  VerificationTier,
} from '../../../src/common/enums/domain.enums.js';
import { serializeApiValue } from '../../../src/common/utils/serialization.util.js';
import { Prisma } from '../../../src/generated/prisma/client.js';
import { hashPassword } from '../../../src/modules/identity-administration/users/utils/password-hasher.util.js';
import { AuditService } from '../../../src/modules/supporting/audit/audit.service.js';
import { PrismaService } from '../../../src/prisma/prisma.service.js';
import { createE2eTestIds } from '../../helpers/e2e-test-ids.js';

describe('AuditModule (PostgreSQL Integration & E2E)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let auditService: AuditService;

  const previousJwtSecret = process.env.JWT_SECRET;
  const ids = createE2eTestIds('aud');
  const password = 'PayLinkAudit!2026';

  const adminPhone = ids.phoneNumber();
  const supportPhone = ids.phoneNumber();
  const customerPhone = ids.phoneNumber();
  const agentPhone = ids.phoneNumber();

  let adminId: bigint;
  let supportId: bigint;
  let customerId: bigint;
  let agentId: bigint;

  let adminToken: string;
  let supportToken: string;
  let customerToken: string;
  let agentToken: string;

  let persistedAuditId: bigint;
  let persistedLedgerEntryId: bigint;

  beforeAll(async () => {
    process.env.JWT_SECRET =
      'paylink_audit_e2e_isolated_test_secret_minimum_32_chars';

    const moduleFixture = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleFixture.createNestApplication();
    configureApp(app);
    prisma = app.get(PrismaService);
    auditService = app.get(AuditService);
    await app.init();

    const passwordHash = await hashPassword(password);

    const adminUser = await prisma.user.create({
      data: {
        phoneNumber: adminPhone,
        email: ids.email('admin'),
        fullName: 'Audit E2E Admin',
        passwordHash,
        role: UserRole.ADMIN,
        verificationTier: VerificationTier.VERIFIED,
        status: AccountStatus.ACTIVE,
        kycStatus: KycStatus.VERIFIED,
      },
    });
    adminId = adminUser.id;

    const supportUser = await prisma.user.create({
      data: {
        phoneNumber: supportPhone,
        email: ids.email('support'),
        fullName: 'Audit E2E Support',
        passwordHash,
        role: UserRole.SUPPORT,
        verificationTier: VerificationTier.BASIC,
        status: AccountStatus.ACTIVE,
        kycStatus: KycStatus.UNVERIFIED,
      },
    });
    supportId = supportUser.id;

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

    // Register a customer via API (must atomically persist CUSTOMER_REGISTERED audit row)
    const regRes = await request(app.getHttpServer())
      .post('/api/v1/users/register')
      .send({
        phoneNumber: customerPhone,
        fullName: 'Audit E2E Customer',
        password,
        email: ids.email('customer'),
      })
      .expect(201);
    customerId = BigInt(regRes.body.data.id);

    const customerLogin = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ phoneNumber: customerPhone, password })
      .expect(200);
    customerToken = customerLogin.body.data.accessToken;

    // Provision an agent via Admin API (must atomically persist ADMIN_USER_CREATED audit row)
    const agentRes = await request(app.getHttpServer())
      .post('/api/v1/users')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        phoneNumber: agentPhone,
        fullName: 'Audit E2E Agent',
        password,
        role: UserRole.AGENT,
        email: ids.email('agent'),
      })
      .expect(201);
    agentId = BigInt(agentRes.body.data.id);

    const agentLogin = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ phoneNumber: agentPhone, password })
      .expect(200);
    agentToken = agentLogin.body.data.accessToken;
  });

  afterAll(async () => {
    // Immutable audit_logs, ledger_entries, and their FK-referenced users are
    // intentionally preserved to honor PostgreSQL triggers and ON DELETE RESTRICT.
    if (app) {
      await app.close();
    }

    if (previousJwtSecret === undefined) {
      delete process.env.JWT_SECRET;
    } else {
      process.env.JWT_SECRET = previousJwtSecret;
    }
  });

  describe('Atomic Persistence, Commit, Rollback & Caller Integration', () => {
    it('commits audit records atomically with Identity workflows (registration, admin provisioning, KYC)', async () => {
      const customerAuditRows = await auditService.findByEntity(
        'User',
        customerId,
      );
      expect(customerAuditRows.length).toBeGreaterThanOrEqual(1);
      expect(customerAuditRows[0]).toMatchObject({
        actorUserId: customerId,
        actorType: ActorType.CUSTOMER,
        action: 'CUSTOMER_REGISTERED',
        entityType: 'User',
        entityId: customerId,
      });
      persistedAuditId = customerAuditRows[0].id;

      const agentAuditRows = await auditService.findByEntity('User', agentId);
      expect(agentAuditRows.length).toBeGreaterThanOrEqual(1);
      expect(agentAuditRows[0]).toMatchObject({
        actorUserId: adminId,
        actorType: ActorType.ADMIN,
        action: 'ADMIN_USER_CREATED',
        entityType: 'User',
        entityId: agentId,
      });

      // KYC submission must persist audit without storing raw documentReference
      const secretDocRef = `s3://private-kyc/${ids.reference('DOC')}-nid.jpg`;
      const kycRes = await request(app.getHttpServer())
        .post('/api/v1/kyc-submissions')
        .set('Authorization', `Bearer ${customerToken}`)
        .send({
          documentType: 'NATIONAL_ID',
          documentReference: secretDocRef,
        })
        .expect(201);

      const kycId = BigInt(kycRes.body.data.id);
      const kycAuditRows = await auditService.findByEntity(
        'KycSubmission',
        kycId,
      );
      expect(kycAuditRows).toHaveLength(1);
      expect(kycAuditRows[0].action).toBe('KYC_SUBMITTED');
      expect(JSON.stringify(serializeApiValue(kycAuditRows[0]))).not.toContain(
        secretDocRef,
      );
    });

    it('commits ledger_entry_id 1:1 and wallet funding audit rows atomically during real money movement (NFR-AUD-01)', async () => {
      const topUpKey = ids.idempotencyKey('audit-card-topup');
      const topUpRes = await request(app.getHttpServer())
        .post('/api/v1/wallets/me/top-ups/card')
        .set('Authorization', `Bearer ${customerToken}`)
        .set('Idempotency-Key', topUpKey)
        .send({
          amount: '250.00',
          cardPan: '4111-1111-1111-1111',
          expiryMonth: 12,
          expiryYear: 2030,
          cvv: '123',
        })
        .expect(200);

      const fundingId = BigInt(topUpRes.body.data.funding.id);
      const fundingAudits = await auditService.findByEntity(
        'WalletFundingTransaction',
        fundingId,
      );
      expect(fundingAudits).toHaveLength(1);
      expect(fundingAudits[0].action).toBe('WALLET_CARD_TOP_UP_COMPLETED');
      expect(
        JSON.stringify(serializeApiValue(fundingAudits[0])),
      ).not.toContain('4111-1111-1111-1111');

      const journal = await prisma.journalTransaction.findFirstOrThrow({
        where: { walletFundingTransactionId: fundingId },
        include: { ledgerEntries: true },
      });
      expect(journal.ledgerEntries.length).toBeGreaterThanOrEqual(2);
      persistedLedgerEntryId = journal.ledgerEntries[0].id;

      const fundingReferenceNumber = topUpRes.body.data.funding.referenceNumber;
      for (const entry of journal.ledgerEntries) {
        const entryAudits = await auditService.findByEntity(
          'LedgerEntry',
          entry.id,
        );
        expect(entryAudits).toHaveLength(1);
        expect(entryAudits[0].ledgerEntryId).toBe(entry.id);
        expect(entryAudits[0].correlationId).toBe(fundingReferenceNumber);
      }
    });

    it('rolls back audit row atomically when the caller transaction rolls back', async () => {
      const syntheticEntityId = 888_000_000n + BigInt(Date.now() % 1_000_000);
      const rollbackCorr = ids.reference('RB');

      await expect(
        prisma.runInTransaction(async (tx) => {
          await auditService.record(
            {
              actorUserId: adminId,
              actorType: ActorType.ADMIN,
              action: 'TRANSACTION_ROLLBACK_TEST',
              entityType: 'Payment',
              entityId: syntheticEntityId,
              afterState: { amount: '100.00' },
              correlationId: rollbackCorr,
            },
            tx,
          );

          throw new Error('Simulated business failure after audit write');
        }),
      ).rejects.toThrow('Simulated business failure after audit write');

      const persisted = await auditService.findByEntity(
        'Payment',
        syntheticEntityId,
      );
      expect(persisted).toEqual([]);
    });

    it('rolls back the enclosing business mutation when a mandatory audit write fails validation', async () => {
      const originalName = 'Audit E2E Support';

      await expect(
        prisma.runInTransaction(async (tx) => {
          await tx.user.update({
            where: { id: supportId },
            data: { fullName: 'SHOULD_ROLL_BACK_NAME' },
          });

          // Fails mandatory audit validation (human actor missing actorUserId)
          await auditService.record(
            {
              actorUserId: null,
              actorType: ActorType.ADMIN,
              action: 'USER_PROFILE_UPDATED',
              entityType: 'User',
              entityId: supportId,
            },
            tx,
          );
        }),
      ).rejects.toThrow(/actorUserId is required/i);

      const reloaded = await prisma.user.findUniqueOrThrow({
        where: { id: supportId },
        select: { fullName: true },
      });
      expect(reloaded.fullName).toBe(originalName);
    });

    it('redacts passwords, JWTs, OTPs, provider secrets, and sensitive KYC document references in PostgreSQL JSONB', async () => {
      const correlationId = ids.reference('SAN');
      const fakeJwt =
        'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiI5OSJ9.supersecretpart';

      await auditService.record({
        actorUserId: adminId,
        actorType: ActorType.ADMIN,
        action: 'AUDIT_SANITIZATION_VERIFICATION',
        entityType: 'Biller',
        entityId: 900_001n,
        beforeState: {
          password: 'PlainSecretPassword!9',
          otp: '654321',
          jwt: fakeJwt,
          documentReference: 's3://kyc/private-passport-123.png',
          cardLast4: '1234',
        },
        afterState: {
          endpointConfig: {
            baseUrl: 'https://biller.paylink.local',
            apiKey: 'provider-api-key-999',
            signingSecret: 'hmac-secret-999',
          },
          documentType: 'PASSPORT',
        },
        rationale: `Checked Bearer token ${fakeJwt}`,
        correlationId,
      });

      const rows = await prisma.auditLog.findMany({
        where: { correlationId },
      });
      expect(rows).toHaveLength(1);
      const serialized = JSON.stringify(serializeApiValue(rows[0]));
      expect(serialized).not.toContain('PlainSecretPassword!9');
      expect(serialized).not.toContain('654321');
      expect(serialized).not.toContain(fakeJwt);
      expect(serialized).not.toContain('s3://kyc/private-passport-123.png');
      expect(serialized).not.toContain('provider-api-key-999');
      expect(serialized).not.toContain('hmac-secret-999');
      expect(rows[0].beforeState).toMatchObject({
        password: '[REDACTED]',
        otp: '[REDACTED]',
        jwt: '[REDACTED]',
        documentReference: '[REDACTED]',
        cardLast4: '1234',
      });
      expect(rows[0].afterState).toMatchObject({
        endpointConfig: {
          baseUrl: 'https://biller.paylink.local',
          apiKey: '[REDACTED]',
          signingSecret: '[REDACTED]',
        },
        documentType: 'PASSPORT',
      });
    });

    it('handles concurrent audit writes cleanly with zero lost rows', async () => {
      const concurrentEntityId = 777_000_000n + BigInt(Date.now() % 1_000_000);
      const batchCorr = ids.reference('CONC');

      await Promise.all(
        Array.from({ length: 10 }, (_, idx) =>
          auditService.record({
            actorUserId: adminId,
            actorType: ActorType.ADMIN,
            action: `CONCURRENT_EVENT_${idx + 1}`,
            entityType: 'Wallet',
            entityId: concurrentEntityId,
            afterState: { sequence: idx + 1 },
            correlationId: batchCorr,
          }),
        ),
      );

      const persisted = await auditService.findByEntity(
        'Wallet',
        concurrentEntityId,
      );
      expect(persisted).toHaveLength(10);
      const uniqueIds = new Set(persisted.map((row) => row.id.toString()));
      expect(uniqueIds.size).toBe(10);
    });
  });

  describe('Admin Query API, RBAC Authorization & Boundary Validation', () => {
    it('enforces 401 for unauthenticated and 403 for unauthorized roles (CUSTOMER, AGENT, and SUPPORT on global query)', async () => {
      await request(app.getHttpServer()).get('/api/v1/audit-logs').expect(401);

      await request(app.getHttpServer())
        .get('/api/v1/audit-logs')
        .set('Authorization', `Bearer ${customerToken}`)
        .expect(403);

      await request(app.getHttpServer())
        .get('/api/v1/audit-logs')
        .set('Authorization', `Bearer ${agentToken}`)
        .expect(403);

      // Global Admin search is ADMIN-only
      await request(app.getHttpServer())
        .get('/api/v1/audit-logs')
        .set('Authorization', `Bearer ${supportToken}`)
        .expect(403);

      await request(app.getHttpServer())
        .get(`/api/v1/audit-logs/${persistedAuditId.toString()}`)
        .set('Authorization', `Bearer ${supportToken}`)
        .expect(403);

      // Entity-scoped trail (UC-12) rejects CUSTOMER & AGENT with 403, permits SUPPORT & ADMIN
      await request(app.getHttpServer())
        .get(`/api/v1/audit-logs/entities/User/${customerId.toString()}`)
        .set('Authorization', `Bearer ${customerToken}`)
        .expect(403);

      await request(app.getHttpServer())
        .get(`/api/v1/audit-logs/entities/User/${customerId.toString()}`)
        .set('Authorization', `Bearer ${agentToken}`)
        .expect(403);

      const supportEntityRes = await request(app.getHttpServer())
        .get(`/api/v1/audit-logs/entities/User/${customerId.toString()}`)
        .set('Authorization', `Bearer ${supportToken}`)
        .expect(200);

      expect(supportEntityRes.body.success).toBe(true);
      expect(Array.isArray(supportEntityRes.body.data)).toBe(true);
      expect(supportEntityRes.body.data.length).toBeGreaterThanOrEqual(1);
    });

    it('supports Admin pagination, multi-filter search, single-record lookup, empty result, and rejects invalid boundary queries', async () => {
      const listRes = await request(app.getHttpServer())
        .get(
          `/api/v1/audit-logs?entityType=User&entityId=${customerId.toString()}&page=1&limit=5`,
        )
        .set('Authorization', `Bearer ${adminToken}`)
        .expect(200);

      expect(listRes.body.success).toBe(true);
      expect(listRes.body.data.length).toBeGreaterThanOrEqual(1);
      expect(listRes.body.data[0].id).toBe(persistedAuditId.toString());
      expect(listRes.body.meta).toMatchObject({
        page: 1,
        limit: 5,
      });

      const byLedgerRes = await request(app.getHttpServer())
        .get(
          `/api/v1/audit-logs?ledgerEntryId=${persistedLedgerEntryId.toString()}`,
        )
        .set('Authorization', `Bearer ${adminToken}`)
        .expect(200);
      expect(byLedgerRes.body.data).toHaveLength(1);
      expect(byLedgerRes.body.data[0].ledgerEntryId).toBe(
        persistedLedgerEntryId.toString(),
      );

      const byIdRes = await request(app.getHttpServer())
        .get(`/api/v1/audit-logs/${persistedAuditId.toString()}`)
        .set('Authorization', `Bearer ${adminToken}`)
        .expect(200);
      expect(byIdRes.body.data.id).toBe(persistedAuditId.toString());

      // Empty result returns 200 with empty array and totalItems = 0
      const emptyRes = await request(app.getHttpServer())
        .get('/api/v1/audit-logs?entityType=Promotion&entityId=999999999999')
        .set('Authorization', `Bearer ${adminToken}`)
        .expect(200);
      expect(emptyRes.body.data).toEqual([]);
      expect(emptyRes.body.meta.totalItems).toBe(0);

      // Boundary validations -> 400 VALIDATION_ERROR
      await request(app.getHttpServer())
        .get('/api/v1/audit-logs?limit=101')
        .set('Authorization', `Bearer ${adminToken}`)
        .expect(400);

      await request(app.getHttpServer())
        .get('/api/v1/audit-logs?entityType=FakeEntity')
        .set('Authorization', `Bearer ${adminToken}`)
        .expect(400);

      await request(app.getHttpServer())
        .get('/api/v1/audit-logs/entities/FakeEntity/1')
        .set('Authorization', `Bearer ${adminToken}`)
        .expect(400);

      await request(app.getHttpServer())
        .get('/api/v1/audit-logs/entities/User/0')
        .set('Authorization', `Bearer ${adminToken}`)
        .expect(400);

      await request(app.getHttpServer())
        .get(
          '/api/v1/audit-logs?from=2026-12-15T00:00:00.000Z&to=2026-12-10T00:00:00.000Z',
        )
        .set('Authorization', `Bearer ${adminToken}`)
        .expect(400);

      // Missing single audit record -> 404
      await request(app.getHttpServer())
        .get('/api/v1/audit-logs/999999999999')
        .set('Authorization', `Bearer ${adminToken}`)
        .expect(404);
    });
  });

  describe('PostgreSQL Immutability Trigger, No-Cascade & CHECK Constraints', () => {
    it('blocks UPDATE, primary-key UPDATE, and DELETE on audit_logs via trg_audit_logs_immutable', async () => {
      await expect(
        prisma.$executeRaw(
          Prisma.sql`UPDATE "audit_logs" SET "action" = 'TAMPERED_ACTION' WHERE "id" = ${persistedAuditId}`,
        ),
      ).rejects.toThrow(/Audit immutability violation/i);

      await expect(
        prisma.$executeRaw(
          Prisma.sql`UPDATE "audit_logs" SET "id" = ${persistedAuditId + 999999n} WHERE "id" = ${persistedAuditId}`,
        ),
      ).rejects.toThrow(/Primary-key update violation/i);

      await expect(
        prisma.$executeRaw(
          Prisma.sql`DELETE FROM "audit_logs" WHERE "id" = ${persistedAuditId}`,
        ),
      ).rejects.toThrow(/Audit immutability violation/i);
    });

    it('enforces ON DELETE RESTRICT on actor_user_id and CHECK constraint audit_logs_actor_user_chk', async () => {
      // Cannot physically delete a User referenced by audit_logs
      await expect(
        prisma.$executeRaw(
          Prisma.sql`DELETE FROM "users" WHERE "id" = ${customerId}`,
        ),
      ).rejects.toThrow(/foreign key constraint|violates/i);

      // Cannot insert a human actor audit row with NULL actor_user_id even via raw SQL
      await expect(
        prisma.$executeRaw(
          Prisma.sql`INSERT INTO "audit_logs" ("actor_user_id", "actor_type", "action", "entity_type", "entity_id") VALUES (NULL, 'ADMIN', 'RAW_BYPASS_TEST', 'User', ${customerId})`,
        ),
      ).rejects.toThrow(/audit_logs_actor_user_chk|check constraint/i);
    });
  });
});
