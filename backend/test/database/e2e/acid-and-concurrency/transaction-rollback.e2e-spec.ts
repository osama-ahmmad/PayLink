import {
  EntrySide,
  JournalTransactionType,
} from '../../../../src/common/enums/domain.enums.js';
import {
  createDatabaseTestContext,
  type DatabaseTestContext,
} from '../../fixtures/db-app.fixture.js';
import {
  seedCoreDatabaseEntities,
  type SeededDatabaseEntities,
} from '../../fixtures/db-seed.fixture.js';
import { test } from '../../fixtures/test-step.fixture.js';
import { CONCURRENCY_TEST_DATA } from '../../resources/test-data/concurrency-precision.data.js';

test.describe('Database E2E — 11 ACID & Concurrency / Transaction Rollback Suite', () => {
  let ctx: DatabaseTestContext;
  let seed: SeededDatabaseEntities;

  test.beforeAll(async () => {
    ctx = await createDatabaseTestContext();
    seed = await seedCoreDatabaseEntities(
      ctx.prisma,
      ctx.ledgerService,
      'acid-rb',
    );
  });

  test.afterAll(async () => {
    await ctx?.close();
  });

  test('[TC-DB-E2E-26] Rolls back journal_transactions and ledger_entries atomically on crash', async () => {
    const ref = seed.ids.reference('JRN-ROLLBACK');

    const balanceBefore = await test.step(
      'Step 1: Capture Wallet A available balance before transaction',
      () => ctx.ledgerService.computeWalletBalance(seed.walletAId),
    );

    await test.step(
      'Step 2: Post balanced journal inside runInTransaction and force mid-tx crash',
      async () => {
        await expect(
          ctx.prisma.runInTransaction(async (tx) => {
            await ctx.ledgerService.postBalancedJournal(
              {
                referenceNumber: ref,
                transactionType: JournalTransactionType.TOP_UP_AGENT_CASH,
                description: 'Must roll back completely',
                entries: [
                  {
                    ledgerAccountId: seed.walletAAvailableId,
                    entrySide: EntrySide.DEBIT,
                    amount: CONCURRENCY_TEST_DATA.rollbackTransferAmount,
                  },
                  {
                    ledgerAccountId: seed.walletBAvailableId,
                    entrySide: EntrySide.CREDIT,
                    amount: CONCURRENCY_TEST_DATA.rollbackTransferAmount,
                  },
                ],
              },
              tx,
            );
            throw new Error('Simulated downstream crash before commit');
          }),
        ).rejects.toThrow('Simulated downstream crash before commit');
      },
    );

    await test.step(
      'Step 3: Verify zero orphan journal row exists and Wallet A balance is unchanged',
      async () => {
        const orphanJournal = await ctx.prisma.journalTransaction.findUnique({
          where: { referenceNumber: ref },
        });
        expect(orphanJournal).toBeNull();

        const balanceAfter = await ctx.ledgerService.computeWalletBalance(
          seed.walletAId,
        );
        expect(balanceAfter.availableBalance).toBe(
          balanceBefore.availableBalance,
        );
      },
    );
  });
});
