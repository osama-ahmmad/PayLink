import { Prisma } from '../../../../src/generated/prisma/client.js';
import {
  createDatabaseTestContext,
  type DatabaseTestContext,
} from '../../fixtures/db-app.fixture.js';
import {
  seedCoreDatabaseEntities,
  type SeededDatabaseEntities,
} from '../../fixtures/db-seed.fixture.js';
import { test } from '../../fixtures/test-step.fixture.js';
import { IMMUTABILITY_ERROR_PATTERNS } from '../../resources/test-data/check-constraints.data.js';

test.describe('Database E2E — 09 Immutability Triggers / Funding & Audit Logs Suite', () => {
  let ctx: DatabaseTestContext;
  let seed: SeededDatabaseEntities;

  test.beforeAll(async () => {
    ctx = await createDatabaseTestContext();
    seed = await seedCoreDatabaseEntities(
      ctx.prisma,
      ctx.ledgerService,
      'trg-aud',
    );
  });

  test.afterAll(async () => {
    await ctx?.close();
  });

  test('[TC-DB-E2E-21] Blocks UPDATE and DELETE on COMPLETED wallet_funding_transactions', async () => {
    await test.step(
      'Step 1: Verify UPDATE on COMPLETED wallet_funding_transactions is rejected',
      async () => {
        await expect(
          ctx.prisma.$executeRaw(
            Prisma.sql`UPDATE "wallet_funding_transactions" SET "amount" = 1.00 WHERE "id" = ${seed.fundingId}`,
          ),
        ).rejects.toThrow(IMMUTABILITY_ERROR_PATTERNS.financialImmutability);
      },
    );

    await test.step(
      'Step 2: Verify DELETE on COMPLETED wallet_funding_transactions is rejected',
      async () => {
        await expect(
          ctx.prisma.$executeRaw(
            Prisma.sql`DELETE FROM "wallet_funding_transactions" WHERE "id" = ${seed.fundingId}`,
          ),
        ).rejects.toThrow(IMMUTABILITY_ERROR_PATTERNS.financialImmutability);
      },
    );
  });

  test('[TC-DB-E2E-22] Blocks UPDATE, DELETE, and PK change on audit_logs (trg_audit_logs_immutable)', async () => {
    await test.step('Step 1: Verify UPDATE on audit_logs is rejected', async () => {
      await expect(
        ctx.prisma.$executeRaw(
          Prisma.sql`UPDATE "audit_logs" SET "action" = 'TAMPERED' WHERE "id" = ${seed.auditLogId}`,
        ),
      ).rejects.toThrow(IMMUTABILITY_ERROR_PATTERNS.auditImmutability);
    });

    await test.step('Step 2: Verify DELETE on audit_logs is rejected', async () => {
      await expect(
        ctx.prisma.$executeRaw(
          Prisma.sql`DELETE FROM "audit_logs" WHERE "id" = ${seed.auditLogId}`,
        ),
      ).rejects.toThrow(IMMUTABILITY_ERROR_PATTERNS.auditImmutability);
    });

    await test.step('Step 3: Verify primary-key UPDATE on audit_logs is rejected', async () => {
      await expect(
        ctx.prisma.$executeRaw(
          Prisma.sql`UPDATE "audit_logs" SET "id" = ${seed.auditLogId + 888888n} WHERE "id" = ${seed.auditLogId}`,
        ),
      ).rejects.toThrow(IMMUTABILITY_ERROR_PATTERNS.primaryKeyImmutability);
    });
  });
});
