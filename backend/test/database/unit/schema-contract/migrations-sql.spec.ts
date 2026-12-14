import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { test } from '../../fixtures/test-step.fixture.js';
import {
  EXPECTED_APPLIED_MIGRATIONS,
  EXPECTED_CHECK_CONSTRAINTS,
  EXPECTED_PARTIAL_UNIQUE_INDEXES,
  EXPECTED_TRIGGERS,
} from '../../resources/test-data/schema-contract.data.js';

const MIGRATIONS_DIR = resolve(process.cwd(), 'prisma/migrations');

function readAllMigrationSql(): {
  readonly directories: string[];
  readonly combinedSql: string;
} {
  const directories = readdirSync(MIGRATIONS_DIR, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();

  const combinedSql = directories
    .map((dir) => readFileSync(join(MIGRATIONS_DIR, dir, 'migration.sql'), 'utf8'))
    .join('\n\n');

  return { directories, combinedSql };
}

test.describe('Database Unit — 02 Schema Contract / Migration SQL Static Audit Suite', () => {
  test('[TC-DB-UNIT-03] Contains the exact 4 approved PayLink migrations in chronological order', async () => {
    const { directories } = await test.step(
      'Step 1: Scan prisma/migrations directory entries',
      () => readAllMigrationSql(),
    );

    await test.step(
      'Step 2: Verify all 4 migration folder names match chronological contract',
      () => {
        expect(directories).toEqual([...EXPECTED_APPLIED_MIGRATIONS]);
      },
    );
  });

  test('[TC-DB-UNIT-04] Forbids ON DELETE CASCADE across all migration SQL files (APR-03)', async () => {
    const { combinedSql } = await test.step(
      'Step 1: Load combined SQL from all 4 migration files',
      () => readAllMigrationSql(),
    );

    await test.step(
      'Step 2: Assert zero ON DELETE CASCADE clauses exist in SQL',
      () => {
        expect(combinedSql).not.toMatch(/ON\s+DELETE\s+CASCADE/i);
      },
    );
  });

  test('[TC-DB-UNIT-05] Defines all 11 domain CHECK constraints in migration SQL', async () => {
    const { combinedSql } = await test.step(
      'Step 1: Load combined migration SQL',
      () => readAllMigrationSql(),
    );

    await test.step(
      'Step 2: Verify every expected CHECK constraint name is declared',
      () => {
        for (const checkName of EXPECTED_CHECK_CONSTRAINTS) {
          expect(combinedSql).toContain(checkName);
        }
      },
    );
  });

  test('[TC-DB-UNIT-06] Defines all 7 immutability and PK protection triggers in migration SQL', async () => {
    const { combinedSql } = await test.step(
      'Step 1: Load combined migration SQL',
      () => readAllMigrationSql(),
    );

    await test.step(
      'Step 2: Verify every expected trigger name is declared',
      () => {
        for (const trigger of EXPECTED_TRIGGERS) {
          expect(combinedSql).toContain(trigger.triggerName);
        }
      },
    );
  });

  test('[TC-DB-UNIT-07] Defines the active refund partial unique index in migration SQL', async () => {
    const { combinedSql } = await test.step(
      'Step 1: Load combined migration SQL',
      () => readAllMigrationSql(),
    );

    await test.step(
      'Step 2: Verify refund_transactions_active_payment_uidx is declared',
      () => {
        for (const idx of EXPECTED_PARTIAL_UNIQUE_INDEXES) {
          expect(combinedSql).toContain(idx.indexname);
        }
      },
    );
  });
});
