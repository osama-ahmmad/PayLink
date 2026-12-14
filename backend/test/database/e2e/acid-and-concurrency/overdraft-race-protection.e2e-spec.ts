import {
  EntrySide,
  JournalTransactionType,
} from '../../../../src/common/enums/domain.enums.js';
import { createE2eTestIds } from '../../../helpers/e2e-test-ids.js';
import {
  createDatabaseTestContext,
  type DatabaseTestContext,
} from '../../fixtures/db-app.fixture.js';
import { seedFundedWallet } from '../../fixtures/db-seed.fixture.js';
import { test } from '../../fixtures/test-step.fixture.js';
import { CONCURRENCY_TEST_DATA } from '../../resources/test-data/concurrency-precision.data.js';

test.describe('Database E2E — 13 ACID & Concurrency / Overdraft Race Protection Suite', () => {
  let ctx: DatabaseTestContext;

  test.beforeAll(async () => {
    ctx = await createDatabaseTestContext();
  });

  test.afterAll(async () => {
    await ctx?.close();
  });

  test('[TC-DB-E2E-28] Prevents negative wallet balances under 10 concurrent overdraft holds', async () => {
    const ids = createE2eTestIds('acid-race');
    const raceData = CONCURRENCY_TEST_DATA.overdraftRace;

    const raceWallet = await test.step(
      `Step 1: Seed isolated customer wallet funded with exactly ${raceData.initialBalance} EGP`,
      () =>
        seedFundedWallet(
          ctx.prisma,
          ctx.ledgerService,
          ids,
          'race',
          raceData.initialBalance,
        ),
    );

    const settled = await test.step(
      `Step 2: Fire ${raceData.concurrentAttempts} simultaneous ${raceData.holdAmountPerAttempt} EGP holds`,
      () =>
        Promise.allSettled(
          Array.from({ length: raceData.concurrentAttempts }, (_, idx) =>
            ctx.ledgerService.postBalancedJournal({
              referenceNumber: ids.reference(`RACE-HOLD-${idx}`),
              transactionType: JournalTransactionType.PAYMENT_HOLD,
              entries: [
                {
                  ledgerAccountId: raceWallet.availableAccountId,
                  entrySide: EntrySide.DEBIT,
                  amount: raceData.holdAmountPerAttempt,
                },
                {
                  ledgerAccountId: raceWallet.heldAccountId,
                  entrySide: EntrySide.CREDIT,
                  amount: raceData.holdAmountPerAttempt,
                },
              ],
            }),
          ),
        ),
    );

    await test.step(
      `Step 3: Verify exactly ${raceData.expectedFulfilled} succeed, ${raceData.expectedRejected} reject, and balance is ${raceData.expectedFinalAvailable} available / ${raceData.expectedFinalHeld} held`,
      async () => {
        const fulfilled = settled.filter((r) => r.status === 'fulfilled');
        const rejected = settled.filter((r) => r.status === 'rejected');

        expect(fulfilled).toHaveLength(raceData.expectedFulfilled);
        expect(rejected).toHaveLength(raceData.expectedRejected);

        const finalBalance = await ctx.ledgerService.computeWalletBalance(
          raceWallet.walletId,
        );
        expect(finalBalance.availableBalance).toBe(
          raceData.expectedFinalAvailable,
        );
        expect(finalBalance.heldBalance).toBe(raceData.expectedFinalHeld);
      },
    );
  });
});
