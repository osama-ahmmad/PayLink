/**
 * Centralized test vectors for ACID rollback, concurrency, overdraft protection,
 * and DECIMAL(18, 2) precision database suites.
 */

export const CONCURRENCY_TEST_DATA = {
  initialFundingAmount: '5000.00',
  rollbackTransferAmount: '100.00',
  bidirectionalTransferAmount: '10.00',
  bidirectionalTransferPairs: [
    { direction: 'A_TO_B', tag: 'AB-1' },
    { direction: 'B_TO_A', tag: 'BA-1' },
    { direction: 'A_TO_B', tag: 'AB-2' },
    { direction: 'B_TO_A', tag: 'BA-2' },
    { direction: 'A_TO_B', tag: 'AB-3' },
    { direction: 'B_TO_A', tag: 'BA-3' },
  ] as const,
  overdraftRace: {
    initialBalance: '200.00',
    holdAmountPerAttempt: '100.00',
    concurrentAttempts: 10,
    expectedFulfilled: 2,
    expectedRejected: 8,
    expectedFinalAvailable: '0.00',
    expectedFinalHeld: '200.00',
  },
} as const;

export const DECIMAL_PRECISION_TEST_DATA = {
  largeAmount: '123456789012.34',
  smallestUnitAmount: '0.01',
  classicFloatDriftAmounts: ['0.10', '0.20'] as const,
  expectedFloatDriftSum: '0.30',
} as const;
