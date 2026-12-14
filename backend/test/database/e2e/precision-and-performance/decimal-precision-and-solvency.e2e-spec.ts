import {
  EntrySide,
  JournalTransactionType,
} from '../../../../src/common/enums/domain.enums.js';
import { SystemLedgerAccountCode } from '../../../../src/modules/wallet-financial/ledger/interfaces/ledger-posting.interface.js';
import { createE2eTestIds } from '../../../helpers/e2e-test-ids.js';
import {
  createDatabaseTestContext,
  type DatabaseTestContext,
} from '../../fixtures/db-app.fixture.js';
import { assertGlobalDatabaseFinancialInvariants } from '../../fixtures/db-invariants.fixture.js';
import { seedFundedWallet } from '../../fixtures/db-seed.fixture.js';
import { test } from '../../fixtures/test-step.fixture.js';
import { DECIMAL_PRECISION_TEST_DATA } from '../../resources/test-data/concurrency-precision.data.js';

test.describe('Database E2E — 14 Precision & Performance / DECIMAL(18,2) & Solvency Suite', () => {
  let ctx: DatabaseTestContext;

  test.beforeAll(async () => {
    ctx = await createDatabaseTestContext();
  });

  test.afterAll(async () => {
    await ctx?.close();
  });

  test('[TC-DB-E2E-29] Preserves exact DECIMAL(18,2) precision at 0.01, 0.10+0.20, and high-magnitude scale', async () => {
    const ids = createE2eTestIds('prec-dec');

    const { clearing, wallet } = await test.step(
      'Step 1: Seed isolated wallet funded with 0.10 EGP and ensure clearing account',
      async () => {
        const clearingAccount = await ctx.ledgerService.ensureSystemLedgerAccount(
          SystemLedgerAccountCode.EXTERNAL_CARD_CLEARING,
        );
        const seededWallet = await seedFundedWallet(
          ctx.prisma,
          ctx.ledgerService,
          ids,
          'precision',
          DECIMAL_PRECISION_TEST_DATA.classicFloatDriftAmounts[0],
        );
        return { clearing: clearingAccount, wallet: seededWallet };
      },
    );

    await test.step(
      'Step 2: Credit 0.20 EGP and verify 0.10 + 0.20 = exact 0.30 (zero float drift)',
      async () => {
        await ctx.ledgerService.postBalancedJournal({
          referenceNumber: ids.reference('DEC-DRIFT'),
          transactionType: JournalTransactionType.TOP_UP_CARD,
          entries: [
            {
              ledgerAccountId: clearing.id,
              entrySide: EntrySide.DEBIT,
              amount: DECIMAL_PRECISION_TEST_DATA.classicFloatDriftAmounts[1],
            },
            {
              ledgerAccountId: wallet.availableAccountId,
              entrySide: EntrySide.CREDIT,
              amount: DECIMAL_PRECISION_TEST_DATA.classicFloatDriftAmounts[1],
            },
          ],
        });

        const driftBalance = await ctx.ledgerService.computeWalletBalance(
          wallet.walletId,
        );
        expect(driftBalance.availableBalance).toBe(
          DECIMAL_PRECISION_TEST_DATA.expectedFloatDriftSum,
        );
      },
    );

    await test.step(
      `Step 3: Post high-magnitude (${DECIMAL_PRECISION_TEST_DATA.largeAmount}) and smallest-unit (${DECIMAL_PRECISION_TEST_DATA.smallestUnitAmount}) journals`,
      async () => {
        const jBig = await ctx.ledgerService.postBalancedJournal({
          referenceNumber: ids.reference('DEC-BIG'),
          transactionType: JournalTransactionType.TOP_UP_CARD,
          entries: [
            {
              ledgerAccountId: clearing.id,
              entrySide: EntrySide.DEBIT,
              amount: DECIMAL_PRECISION_TEST_DATA.largeAmount,
            },
            {
              ledgerAccountId: wallet.availableAccountId,
              entrySide: EntrySide.CREDIT,
              amount: DECIMAL_PRECISION_TEST_DATA.largeAmount,
            },
          ],
        });
        expect(jBig.totalDebits).toBe(DECIMAL_PRECISION_TEST_DATA.largeAmount);
        expect(jBig.totalCredits).toBe(DECIMAL_PRECISION_TEST_DATA.largeAmount);

        const jTiny = await ctx.ledgerService.postBalancedJournal({
          referenceNumber: ids.reference('DEC-TINY'),
          transactionType: JournalTransactionType.TOP_UP_CARD,
          entries: [
            {
              ledgerAccountId: clearing.id,
              entrySide: EntrySide.DEBIT,
              amount: DECIMAL_PRECISION_TEST_DATA.smallestUnitAmount,
            },
            {
              ledgerAccountId: wallet.availableAccountId,
              entrySide: EntrySide.CREDIT,
              amount: DECIMAL_PRECISION_TEST_DATA.smallestUnitAmount,
            },
          ],
        });
        expect(jTiny.totalDebits).toBe(
          DECIMAL_PRECISION_TEST_DATA.smallestUnitAmount,
        );
      },
    );

    await test.step(
      'Step 4: Assert global double-entry ledger solvency and zero negative wallets across entire DB',
      () => assertGlobalDatabaseFinancialInvariants(ctx.prisma),
    );
  });
});
