import {
  createDatabaseTestContext,
  type DatabaseTestContext,
} from '../../fixtures/db-app.fixture.js';
import {
  listCheckConstraints,
  listForeignKeyRules,
  listPartialUniqueIndexes,
  listPublicTriggers,
} from '../../fixtures/db-introspection.fixture.js';
import { test } from '../../fixtures/test-step.fixture.js';
import {
  EXPECTED_CHECK_CONSTRAINTS,
  EXPECTED_FOREIGN_KEY_SUMMARY,
  EXPECTED_PARTIAL_UNIQUE_INDEXES,
  EXPECTED_TRIGGERS,
} from '../../resources/test-data/schema-contract.data.js';

test.describe('Database E2E — 02 Schema Metadata / Constraints, Triggers & Indexes Suite', () => {
  let ctx: DatabaseTestContext;

  test.beforeAll(async () => {
    ctx = await createDatabaseTestContext();
  });

  test.afterAll(async () => {
    await ctx?.close();
  });

  test('[TC-DB-E2E-03] Enforces APR-03 foreign key delete policy (38 RESTRICT, 1 SET NULL, 0 CASCADE)', async () => {
    const fks = await test.step(
      'Step 1: Introspect all foreign key rules from pg_constraint',
      () => listForeignKeyRules(ctx.prisma),
    );

    await test.step(
      'Step 2: Verify 39 total FKs with 0 CASCADE, 38 RESTRICT, and 1 SET NULL on notifications',
      () => {
        expect(fks).toHaveLength(EXPECTED_FOREIGN_KEY_SUMMARY.totalCount);
        expect(fks.filter((fk) => fk.confdeltype === 'c')).toHaveLength(
          EXPECTED_FOREIGN_KEY_SUMMARY.cascadeCount,
        );
        expect(fks.filter((fk) => fk.confdeltype === 'r')).toHaveLength(
          EXPECTED_FOREIGN_KEY_SUMMARY.restrictCount,
        );
        expect(fks.filter((fk) => fk.confdeltype === 'n')).toEqual([
          expect.objectContaining(
            EXPECTED_FOREIGN_KEY_SUMMARY.setNullConstraint,
          ),
        ]);
      },
    );
  });

  test('[TC-DB-E2E-04] Registers all 11 CHECK constraints, 7 immutability triggers, and partial refund unique index', async () => {
    const checks = await test.step(
      'Step 1: Introspect all 11 domain CHECK constraints',
      () => listCheckConstraints(ctx.prisma),
    );

    const triggers = await test.step(
      'Step 2: Introspect all 7 immutability and PK protection triggers',
      () => listPublicTriggers(ctx.prisma),
    );

    const partialUnique = await test.step(
      'Step 3: Introspect partial unique indexes from pg_indexes',
      () => listPartialUniqueIndexes(ctx.prisma),
    );

    await test.step(
      'Step 4: Assert all CHECK constraints, triggers, and refund_transactions_active_payment_uidx match contract',
      () => {
        expect(checks.map((c) => c.conname)).toEqual(
          expect.arrayContaining([...EXPECTED_CHECK_CONSTRAINTS]),
        );

        const uniqueTriggerNames = Array.from(
          new Set(triggers.map((t) => t.trigger_name)),
        ).sort();
        expect(uniqueTriggerNames).toEqual(
          EXPECTED_TRIGGERS.map((t) => t.triggerName).sort(),
        );

        expect(partialUnique).toEqual(
          expect.arrayContaining(
            EXPECTED_PARTIAL_UNIQUE_INDEXES.map((idx) =>
              expect.objectContaining(idx),
            ),
          ),
        );
      },
    );
  });
});
