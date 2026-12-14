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
import { CHECK_CONSTRAINT_TEST_DATA } from '../../resources/test-data/check-constraints.data.js';

test.describe('Database E2E — 04 CHECK Constraints / Financial & Ledger Suite', () => {
  let ctx: DatabaseTestContext;
  let seed: SeededDatabaseEntities;

  test.beforeAll(async () => {
    ctx = await createDatabaseTestContext();
    seed = await seedCoreDatabaseEntities(
      ctx.prisma,
      ctx.ledgerService,
      'chk-fin',
    );
  });

  test.afterAll(async () => {
    await ctx?.close();
  });

  test('[TC-DB-E2E-08] Rejects mismatched wallet_id vs balance_bucket on ledger_accounts', async () => {
    const data = CHECK_CONSTRAINT_TEST_DATA.ledgerAccountBucketMismatch;

    await test.step(
      'Step 1: Reject AVAILABLE account with wallet_id = NULL',
      async () => {
        await expect(
          ctx.prisma.$executeRaw(Prisma.sql`
            INSERT INTO "ledger_accounts" (
              "wallet_id", "account_code", "account_type",
              "normal_side", "currency", "balance_bucket", "updated_at"
            )
            VALUES (
              NULL, ${seed.ids.reference('BAD_AVAIL')}, 'LIABILITY',
              'CREDIT', ${data.currency}, 'AVAILABLE', NOW()
            )
          `),
        ).rejects.toThrow(data.expectedConstraint);
      },
    );

    await test.step(
      'Step 2: Reject SYSTEM account attached to a non-null wallet_id',
      async () => {
        await expect(
          ctx.prisma.$executeRaw(Prisma.sql`
            INSERT INTO "ledger_accounts" (
              "wallet_id", "account_code", "account_type",
              "normal_side", "currency", "balance_bucket", "updated_at"
            )
            VALUES (
              ${seed.walletAId}, ${seed.ids.reference('BAD_SYS')}, 'REVENUE',
              'CREDIT', ${data.currency}, 'SYSTEM', NOW()
            )
          `),
        ).rejects.toThrow(data.expectedConstraint);
      },
    );
  });

  test('[TC-DB-E2E-09] Rejects journal_transactions linked to multiple parent sources', async () => {
    const data = CHECK_CONSTRAINT_TEST_DATA.journalDualSource;

    await test.step(
      'Step 1: Attempt INSERT with both wallet_funding_transaction_id and payment_id populated',
      async () => {
        await expect(
          ctx.prisma.$executeRaw(Prisma.sql`
            INSERT INTO "journal_transactions" (
              "reference_number", "transaction_type",
              "wallet_funding_transaction_id", "payment_id", "updated_at"
            )
            VALUES (
              ${seed.ids.reference('BAD_DUAL')},
              ${data.transactionType}::"JournalTransactionType",
              ${seed.fundingId},
              ${seed.paymentId},
              NOW()
            )
          `),
        ).rejects.toThrow(data.expectedConstraint);
      },
    );
  });

  test('[TC-DB-E2E-10] Rejects zero and negative ledger entry amounts', async () => {
    const data = CHECK_CONSTRAINT_TEST_DATA.ledgerEntryNonPositive;

    await test.step(
      'Step 1: Attempt INSERT into ledger_entries with amount = 0.00',
      async () => {
        await expect(
          ctx.prisma.$executeRaw(Prisma.sql`
            INSERT INTO "ledger_entries" (
              "ledger_account_id", "journal_transaction_id", "entry_side", "amount"
            )
            VALUES (
              ${seed.walletAAvailableId}, ${seed.journalId},
              'CREDIT', ${data.zeroAmount}::numeric
            )
          `),
        ).rejects.toThrow(data.expectedConstraint);
      },
    );

    await test.step(
      'Step 2: Attempt INSERT into ledger_entries with negative amount = -10.00',
      async () => {
        await expect(
          ctx.prisma.$executeRaw(Prisma.sql`
            INSERT INTO "ledger_entries" (
              "ledger_account_id", "journal_transaction_id", "entry_side", "amount"
            )
            VALUES (
              ${seed.walletAAvailableId}, ${seed.journalId},
              'CREDIT', ${data.negativeAmount}::numeric
            )
          `),
        ).rejects.toThrow(data.expectedConstraint);
      },
    );
  });

  test('[TC-DB-E2E-11] Rejects AGENT_CASH self-transfers where wallet_id = source_wallet_id', async () => {
    const data = CHECK_CONSTRAINT_TEST_DATA.fundingSelfTransfer;

    await test.step(
      'Step 1: Attempt INSERT into wallet_funding_transactions with wallet_id = source_wallet_id',
      async () => {
        await expect(
          ctx.prisma.$executeRaw(Prisma.sql`
            INSERT INTO "wallet_funding_transactions" (
              "wallet_id", "source_wallet_id", "initiated_by_user_id",
              "reference_number", "idempotency_key", "transaction_type",
              "amount", "updated_at"
            )
            VALUES (
              ${seed.walletAId}, ${seed.walletAId}, ${seed.userAId},
              ${seed.ids.reference('BAD_SELF')}, ${seed.ids.idempotencyKey('bad-self')},
              ${data.transactionType}::"WalletFundingType",
              ${data.amount}::numeric, NOW()
            )
          `),
        ).rejects.toThrow(data.expectedConstraint);
      },
    );
  });
});
