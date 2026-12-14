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

test.describe('Database E2E — 10 Immutability Triggers / Financial PK Protection Suite', () => {
  let ctx: DatabaseTestContext;
  let seed: SeededDatabaseEntities;

  test.beforeAll(async () => {
    ctx = await createDatabaseTestContext();
    seed = await seedCoreDatabaseEntities(
      ctx.prisma,
      ctx.ledgerService,
      'trg-pk',
    );
  });

  test.afterAll(async () => {
    await ctx?.close();
  });

  test('[TC-DB-E2E-23] Blocks primary-key UPDATE on wallets (trg_wallets_pk_immutable)', async () => {
    await test.step('Step 1: Attempt UPDATE wallets.id and verify trigger blocks it', async () => {
      await expect(
        ctx.prisma.$executeRaw(
          Prisma.sql`UPDATE "wallets" SET "id" = ${seed.walletAId + 888888n} WHERE "id" = ${seed.walletAId}`,
        ),
      ).rejects.toThrow(IMMUTABILITY_ERROR_PATTERNS.primaryKeyImmutability);
    });
  });

  test('[TC-DB-E2E-24] Blocks primary-key UPDATE on ledger_accounts (trg_ledger_accounts_pk_immutable)', async () => {
    await test.step('Step 1: Attempt UPDATE ledger_accounts.id and verify trigger blocks it', async () => {
      await expect(
        ctx.prisma.$executeRaw(
          Prisma.sql`UPDATE "ledger_accounts" SET "id" = ${seed.walletAAvailableId + 888888n} WHERE "id" = ${seed.walletAAvailableId}`,
        ),
      ).rejects.toThrow(IMMUTABILITY_ERROR_PATTERNS.primaryKeyImmutability);
    });
  });

  test('[TC-DB-E2E-25] Blocks primary-key UPDATE on fee_configurations (trg_fee_configurations_pk_immutable)', async () => {
    await test.step('Step 1: Attempt UPDATE fee_configurations.id and verify trigger blocks it', async () => {
      await expect(
        ctx.prisma.$executeRaw(
          Prisma.sql`UPDATE "fee_configurations" SET "id" = ${seed.feeConfigId + 888888n} WHERE "id" = ${seed.feeConfigId}`,
        ),
      ).rejects.toThrow(IMMUTABILITY_ERROR_PATTERNS.primaryKeyImmutability);
    });
  });
});
