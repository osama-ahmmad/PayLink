import type { Prisma } from '../../../src/generated/prisma/client.js';
import type { PrismaService } from '../../../src/prisma/prisma.service.js';

export interface UnbalancedJournalRow {
  readonly id: bigint;
  readonly reference_number: string;
  readonly debits: Prisma.Decimal | string;
  readonly credits: Prisma.Decimal | string;
}

export interface NegativeWalletBalanceRow {
  readonly wallet_id: bigint;
  readonly balance_bucket: string;
  readonly balance: Prisma.Decimal | string;
}

export interface FinancialInvariantsReport {
  readonly ok: boolean;
  readonly unbalancedJournals: readonly UnbalancedJournalRow[];
  readonly negativeWallets: readonly NegativeWalletBalanceRow[];
  readonly violations: readonly string[];
}

/**
 * Pure evaluator for database-level financial invariants (BR-FIN-02, BR-FIN-03).
 * Produces actionable violation messages when any invariant is breached.
 */
export function evaluateFinancialInvariants(
  unbalancedJournals: readonly UnbalancedJournalRow[],
  negativeWallets: readonly NegativeWalletBalanceRow[],
): FinancialInvariantsReport {
  const violations: string[] = [];

  for (const row of unbalancedJournals) {
    violations.push(
      `Unbalanced POSTED journal #${row.id.toString()} (${row.reference_number}): debits=${String(row.debits)} credits=${String(row.credits)}`,
    );
  }

  for (const row of negativeWallets) {
    violations.push(
      `Negative wallet balance on wallet #${row.wallet_id.toString()} (${row.balance_bucket}): balance=${String(row.balance)}`,
    );
  }

  return {
    ok: violations.length === 0,
    unbalancedJournals,
    negativeWallets,
    violations,
  };
}

/**
 * Global double-entry ledger solvency proof (BR-FIN-02).
 * Returns any POSTED journal whose SUM(DEBIT) != SUM(CREDIT).
 */
export async function findUnbalancedPostedJournals(
  prisma: PrismaService,
): Promise<UnbalancedJournalRow[]> {
  return prisma.$queryRaw<UnbalancedJournalRow[]>`
    SELECT jt.id,
           jt.reference_number,
           SUM(CASE WHEN le.entry_side = 'DEBIT'  THEN le.amount ELSE 0 END) AS debits,
           SUM(CASE WHEN le.entry_side = 'CREDIT' THEN le.amount ELSE 0 END) AS credits
    FROM journal_transactions jt
    JOIN ledger_entries le ON le.journal_transaction_id = jt.id
    WHERE jt.status = 'POSTED'
    GROUP BY jt.id, jt.reference_number
    HAVING SUM(CASE WHEN le.entry_side = 'DEBIT'  THEN le.amount ELSE 0 END)
        <> SUM(CASE WHEN le.entry_side = 'CREDIT' THEN le.amount ELSE 0 END)
  `;
}

/**
 * Global zero-negative-wallet-balance proof (BR-FIN-03).
 * Returns any AVAILABLE or HELD wallet ledger account whose derived balance < 0.00.
 */
export async function findNegativeWalletBalances(
  prisma: PrismaService,
): Promise<NegativeWalletBalanceRow[]> {
  return prisma.$queryRaw<NegativeWalletBalanceRow[]>`
    SELECT la.wallet_id,
           la.balance_bucket::text AS balance_bucket,
           COALESCE(
             SUM(CASE WHEN le.entry_side = 'CREDIT' THEN le.amount ELSE -le.amount END),
             0
           ) AS balance
    FROM ledger_accounts la
    LEFT JOIN ledger_entries le ON le.ledger_account_id = la.id
    LEFT JOIN journal_transactions jt ON jt.id = le.journal_transaction_id
    WHERE la.wallet_id IS NOT NULL
      AND (jt.id IS NULL OR jt.status = 'POSTED')
    GROUP BY la.wallet_id, la.balance_bucket
    HAVING COALESCE(
             SUM(CASE WHEN le.entry_side = 'CREDIT' THEN le.amount ELSE -le.amount END),
             0
           ) < 0
  `;
}

/**
 * Runs both global financial invariant SQL checks and throws if any violation exists.
 */
export async function assertGlobalDatabaseFinancialInvariants(
  prisma: PrismaService,
): Promise<FinancialInvariantsReport> {
  const [unbalanced, negativeWallets] = await Promise.all([
    findUnbalancedPostedJournals(prisma),
    findNegativeWalletBalances(prisma),
  ]);

  const report = evaluateFinancialInvariants(unbalanced, negativeWallets);
  expect(report.violations).toEqual([]);
  expect(report.ok).toBe(true);
  return report;
}
