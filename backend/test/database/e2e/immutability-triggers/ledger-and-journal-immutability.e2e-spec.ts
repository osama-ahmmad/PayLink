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

test.describe('Database E2E — 08 Immutability Triggers / Ledger & Journal Suite', () => {
  let ctx: DatabaseTestContext;
  let seed: SeededDatabaseEntities;

  test.beforeAll(async () => {
    ctx = await createDatabaseTestContext();
    seed = await seedCoreDatabaseEntities(
      ctx.prisma,
      ctx.ledgerService,
      'trg-led',
    );
  });

  test.afterAll(async () => {
    await ctx?.close();
  });

  test('[TC-DB-E2E-19] Blocks UPDATE and DELETE on ledger_entries (trg_ledger_entries_immutable)', async () => {
    await test.step(
      'Step 1: Verify UPDATE on ledger_entries raises Financial immutability violation',
      async () => {
        await expect(
          ctx.prisma.$executeRaw(
            Prisma.sql`UPDATE "ledger_entries" SET "amount" = 1.00 WHERE "id" = ${seed.ledgerEntryId}`,
          ),
        ).rejects.toThrow(IMMUTABILITY_ERROR_PATTERNS.financialImmutability);
      },
    );

    await test.step(
      'Step 2: Verify DELETE on ledger_entries raises Financial immutability violation',
      async () => {
        await expect(
          ctx.prisma.$executeRaw(
            Prisma.sql`DELETE FROM "ledger_entries" WHERE "id" = ${seed.ledgerEntryId}`,
          ),
        ).rejects.toThrow(IMMUTABILITY_ERROR_PATTERNS.financialImmutability);
      },
    );
  });

  test('[TC-DB-E2E-20] Blocks UPDATE and DELETE on POSTED journal_transactions (trg_journal_transactions_immutable)', async () => {
    await test.step(
      'Step 1: Verify UPDATE on POSTED journal_transactions is rejected',
      async () => {
        await expect(
          ctx.prisma.$executeRaw(
            Prisma.sql`UPDATE "journal_transactions" SET "description" = 'tampered' WHERE "id" = ${seed.journalId}`,
          ),
        ).rejects.toThrow(IMMUTABILITY_ERROR_PATTERNS.financialImmutability);
      },
    );

    await test.step(
      'Step 2: Verify DELETE on POSTED journal_transactions is rejected',
      async () => {
        await expect(
          ctx.prisma.$executeRaw(
            Prisma.sql`DELETE FROM "journal_transactions" WHERE "id" = ${seed.journalId}`,
          ),
        ).rejects.toThrow(IMMUTABILITY_ERROR_PATTERNS.financialImmutability);
      },
    );
  });
});
