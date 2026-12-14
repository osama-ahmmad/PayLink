import { test } from '../../fixtures/test-step.fixture.js';
import {
  CHECK_CONSTRAINT_TEST_DATA,
  IMMUTABILITY_ERROR_PATTERNS,
} from '../../resources/test-data/check-constraints.data.js';
import {
  CONCURRENCY_TEST_DATA,
  DECIMAL_PRECISION_TEST_DATA,
} from '../../resources/test-data/concurrency-precision.data.js';
import {
  EXPECTED_APPLIED_MIGRATIONS,
  EXPECTED_CHECK_CONSTRAINTS,
  EXPECTED_DOMAIN_TABLES,
  EXPECTED_ENUM_COUNT,
  EXPECTED_FOREIGN_KEY_SUMMARY,
  EXPECTED_PARTIAL_UNIQUE_INDEXES,
  EXPECTED_TRIGGERS,
} from '../../resources/test-data/schema-contract.data.js';

test.describe('Database Unit — 03 Schema Contract / Test Data Integrity Suite', () => {
  test('[TC-DB-UNIT-08] Maintains unique sorted contract inventories matching approved ERD counts', async () => {
    await test.step('Step 1: Verify migrations, 25 sorted tables, and 29 enum count', () => {
      expect(EXPECTED_APPLIED_MIGRATIONS).toHaveLength(4);
      expect(EXPECTED_DOMAIN_TABLES).toHaveLength(25);
      expect(new Set(EXPECTED_DOMAIN_TABLES).size).toBe(25);
      expect([...EXPECTED_DOMAIN_TABLES]).toEqual(
        [...EXPECTED_DOMAIN_TABLES].sort(),
      );
      expect(EXPECTED_ENUM_COUNT).toBe(29);
    });

    await test.step('Step 2: Verify FK rule totals and zero cascades', () => {
      expect(EXPECTED_FOREIGN_KEY_SUMMARY.totalCount).toBe(
        EXPECTED_FOREIGN_KEY_SUMMARY.restrictCount +
          EXPECTED_FOREIGN_KEY_SUMMARY.setNullCount +
          EXPECTED_FOREIGN_KEY_SUMMARY.cascadeCount,
      );
      expect(EXPECTED_FOREIGN_KEY_SUMMARY.cascadeCount).toBe(0);
    });

    await test.step('Step 3: Verify 11 CHECKs, 7 triggers, and 1 partial unique index', () => {
      expect(EXPECTED_CHECK_CONSTRAINTS).toHaveLength(11);
      expect(new Set(EXPECTED_CHECK_CONSTRAINTS).size).toBe(11);
      expect(EXPECTED_TRIGGERS).toHaveLength(7);
      expect(EXPECTED_PARTIAL_UNIQUE_INDEXES).toHaveLength(1);
    });
  });

  test('[TC-DB-UNIT-09] Defines negative test datasets for all 11 CHECK constraints and error patterns', async () => {
    await test.step('Step 1: Verify all 11 CHECK negative payload datasets exist', () => {
      expect(Object.keys(CHECK_CONSTRAINT_TEST_DATA)).toHaveLength(11);
    });

    await test.step('Step 2: Verify all 5 trigger/FK error regex patterns exist', () => {
      expect(Object.keys(IMMUTABILITY_ERROR_PATTERNS)).toHaveLength(5);
    });
  });

  test('[TC-DB-UNIT-10] Keeps concurrency and DECIMAL(18,2) test vectors mathematically consistent', async () => {
    await test.step('Step 1: Verify overdraft race fulfilled + rejected equals total attempts', () => {
      const { overdraftRace } = CONCURRENCY_TEST_DATA;
      expect(
        overdraftRace.expectedFulfilled + overdraftRace.expectedRejected,
      ).toBe(overdraftRace.concurrentAttempts);
      expect(
        Number(overdraftRace.initialBalance) /
          Number(overdraftRace.holdAmountPerAttempt),
      ).toBe(overdraftRace.expectedFulfilled);
    });

    await test.step('Step 2: Verify 0.10 + 0.20 = 0.30 decimal test vector', () => {
      expect(DECIMAL_PRECISION_TEST_DATA.classicFloatDriftAmounts).toEqual([
        '0.10',
        '0.20',
      ]);
      expect(DECIMAL_PRECISION_TEST_DATA.expectedFloatDriftSum).toBe('0.30');
    });
  });
});
