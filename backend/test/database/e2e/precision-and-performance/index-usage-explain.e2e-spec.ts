import { Prisma } from '../../../../src/generated/prisma/client.js';
import {
  createDatabaseTestContext,
  type DatabaseTestContext,
} from '../../fixtures/db-app.fixture.js';
import { explainQueryIndexUsage } from '../../fixtures/db-introspection.fixture.js';
import {
  seedCoreDatabaseEntities,
  type SeededDatabaseEntities,
} from '../../fixtures/db-seed.fixture.js';
import { test } from '../../fixtures/test-step.fixture.js';
import { EXPECTED_HOT_QUERY_INDEXES } from '../../resources/test-data/schema-contract.data.js';

test.describe('Database E2E — 15 Precision & Performance / Composite Index Usage Suite', () => {
  let ctx: DatabaseTestContext;
  let seed: SeededDatabaseEntities;

  test.beforeAll(async () => {
    ctx = await createDatabaseTestContext();
    seed = await seedCoreDatabaseEntities(
      ctx.prisma,
      ctx.ledgerService,
      'perf-idx',
    );
  });

  test.afterAll(async () => {
    await ctx?.close();
  });

  test('[TC-DB-E2E-30] Uses composite index on ledger_entries (ledger_account_id, created_at)', async () => {
    const plan = await test.step(
      'Step 1: Run EXPLAIN (FORMAT JSON) for hot ledger_entries statement query',
      () =>
        explainQueryIndexUsage(
          ctx.prisma,
          Prisma.sql`
            SELECT * FROM "ledger_entries"
            WHERE "ledger_account_id" = ${seed.walletAAvailableId}
            ORDER BY "created_at" DESC
            LIMIT 20
          `,
        ),
    );

    await test.step(
      'Step 2: Assert ledger_entries_ledger_account_id_created_at_idx is selected',
      () => {
        expect(plan.usedIndexes).toContain(
          EXPECTED_HOT_QUERY_INDEXES.ledgerEntriesByAccountCreatedAt,
        );
      },
    );
  });

  test('[TC-DB-E2E-31] Uses composite index on payments (payer_wallet_id, created_at)', async () => {
    const plan = await test.step(
      'Step 1: Run EXPLAIN (FORMAT JSON) for hot payments history query',
      () =>
        explainQueryIndexUsage(
          ctx.prisma,
          Prisma.sql`
            SELECT * FROM "payments"
            WHERE "payer_wallet_id" = ${seed.walletAId}
            ORDER BY "created_at" DESC
            LIMIT 20
          `,
        ),
    );

    await test.step(
      'Step 2: Assert payments_payer_wallet_id_created_at_idx is selected',
      () => {
        expect(plan.usedIndexes).toContain(
          EXPECTED_HOT_QUERY_INDEXES.paymentsByPayerWalletCreatedAt,
        );
      },
    );
  });
});
