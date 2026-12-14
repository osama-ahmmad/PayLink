import { evaluateFinancialInvariants } from '../../fixtures/db-invariants.fixture.js';
import { test } from '../../fixtures/test-step.fixture.js';

test.describe('Database Unit — 05 Invariants / Global Financial Invariant Evaluator Suite', () => {
  test('[TC-DB-UNIT-14] Passes when zero unbalanced journals and zero negative wallet balances exist', async () => {
    const report = await test.step('Step 1: Evaluate empty violation sets', () =>
      evaluateFinancialInvariants([], []),
    );

    await test.step('Step 2: Verify report.ok is true with zero violations', () => {
      expect(report.ok).toBe(true);
      expect(report.violations).toEqual([]);
    });
  });

  test('[TC-DB-UNIT-15] Flags unbalanced POSTED journals with ID, reference, debits, and credits', async () => {
    const report = await test.step(
      'Step 1: Evaluate simulated unbalanced POSTED journal #42',
      () =>
        evaluateFinancialInvariants(
          [
            {
              id: 42n,
              reference_number: 'JRN-UNBAL-42',
              debits: '100.00',
              credits: '99.50',
            },
          ],
          [],
        ),
    );

    await test.step('Step 2: Assert violation message contains journal ID, ref, debits, and credits', () => {
      expect(report.ok).toBe(false);
      expect(report.violations).toHaveLength(1);
      expect(report.violations[0]).toContain('#42');
      expect(report.violations[0]).toContain('JRN-UNBAL-42');
      expect(report.violations[0]).toContain('debits=100.00');
      expect(report.violations[0]).toContain('credits=99.50');
    });
  });

  test('[TC-DB-UNIT-16] Flags negative wallet balances with wallet ID, bucket, and balance', async () => {
    const report = await test.step(
      'Step 1: Evaluate simulated negative AVAILABLE balance on wallet #7',
      () =>
        evaluateFinancialInvariants(
          [],
          [
            {
              wallet_id: 7n,
              balance_bucket: 'AVAILABLE',
              balance: '-15.00',
            },
          ],
        ),
    );

    await test.step('Step 2: Assert violation reports wallet ID, bucket, and negative balance', () => {
      expect(report.ok).toBe(false);
      expect(report.violations).toHaveLength(1);
      expect(report.violations[0]).toContain('#7');
      expect(report.violations[0]).toContain('AVAILABLE');
      expect(report.violations[0]).toContain('-15.00');
    });
  });

  test('[TC-DB-UNIT-17] Aggregates both ledger solvency and negative wallet violations together', async () => {
    const report = await test.step(
      'Step 1: Evaluate combined unbalanced journal and negative HELD wallet',
      () =>
        evaluateFinancialInvariants(
          [
            {
              id: 1n,
              reference_number: 'JRN-1',
              debits: '10.00',
              credits: '5.00',
            },
          ],
          [
            {
              wallet_id: 2n,
              balance_bucket: 'HELD',
              balance: '-0.01',
            },
          ],
        ),
    );

    await test.step('Step 2: Verify both violations are reported together', () => {
      expect(report.ok).toBe(false);
      expect(report.violations).toHaveLength(2);
    });
  });
});
