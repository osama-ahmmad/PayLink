import {
  EntrySide,
  JournalTransactionType,
} from '../../../../src/common/enums/domain.enums.js';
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
import { CONCURRENCY_TEST_DATA } from '../../resources/test-data/concurrency-precision.data.js';

test.describe('Database E2E — 12 ACID & Concurrency / Deadlock-Free Transfers Suite', () => {
  let ctx: DatabaseTestContext;
  let seed: SeededDatabaseEntities;

  test.beforeAll(async () => {
    ctx = await createDatabaseTestContext();
    seed = await seedCoreDatabaseEntities(
      ctx.prisma,
      ctx.ledgerService,
      'acid-dl',
    );
  });

  test.afterAll(async () => {
    await ctx?.close();
  });

  test('[TC-DB-E2E-27] Executes opposing concurrent transfers (A <-> B) with zero deadlocks and exact EGP conservation', async () => {
    const { beforeA, beforeB, totalBefore } = await test.step(
      'Step 1: Snapshot Wallet A and Wallet B balances before concurrent burst',
      async () => {
        const a = await ctx.ledgerService.computeWalletBalance(seed.walletAId);
        const b = await ctx.ledgerService.computeWalletBalance(seed.walletBId);
        return {
          beforeA: a,
          beforeB: b,
          totalBefore: new Prisma.Decimal(a.availableBalance).plus(
            b.availableBalance,
          ),
        };
      },
    );

    const results = await test.step(
      'Step 2: Fire 6 simultaneous opposing transfers (3 A->B, 3 B->A)',
      () =>
        Promise.all(
          CONCURRENCY_TEST_DATA.bidirectionalTransferPairs.map((pair) => {
            const from =
              pair.direction === 'A_TO_B'
                ? seed.walletAAvailableId
                : seed.walletBAvailableId;
            const to =
              pair.direction === 'A_TO_B'
                ? seed.walletBAvailableId
                : seed.walletAAvailableId;

            return ctx.ledgerService.postBalancedJournal({
              referenceNumber: seed.ids.reference(`DEADLOCK-${pair.tag}`),
              transactionType: JournalTransactionType.TOP_UP_AGENT_CASH,
              description: `Bidirectional concurrency test ${pair.tag}`,
              entries: [
                {
                  ledgerAccountId: from,
                  entrySide: EntrySide.DEBIT,
                  amount: CONCURRENCY_TEST_DATA.bidirectionalTransferAmount,
                },
                {
                  ledgerAccountId: to,
                  entrySide: EntrySide.CREDIT,
                  amount: CONCURRENCY_TEST_DATA.bidirectionalTransferAmount,
                },
              ],
            });
          }),
        ),
    );

    await test.step(
      'Step 3: Verify all 6 transfers succeeded with zero deadlocks and exact balance conservation',
      async () => {
        expect(results).toHaveLength(
          CONCURRENCY_TEST_DATA.bidirectionalTransferPairs.length,
        );

        const afterA = await ctx.ledgerService.computeWalletBalance(
          seed.walletAId,
        );
        const afterB = await ctx.ledgerService.computeWalletBalance(
          seed.walletBId,
        );
        const totalAfter = new Prisma.Decimal(afterA.availableBalance).plus(
          afterB.availableBalance,
        );

        expect(totalAfter.equals(totalBefore)).toBe(true);
        expect(afterA.availableBalance).toBe(beforeA.availableBalance);
        expect(afterB.availableBalance).toBe(beforeB.availableBalance);
      },
    );
  });
});
