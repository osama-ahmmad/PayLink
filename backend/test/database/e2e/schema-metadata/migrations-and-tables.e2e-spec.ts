import {
  createDatabaseTestContext,
  type DatabaseTestContext,
} from '../../fixtures/db-app.fixture.js';
import {
  listAppliedMigrations,
  listPublicDomainTables,
  listPublicEnums,
} from '../../fixtures/db-introspection.fixture.js';
import { test } from '../../fixtures/test-step.fixture.js';
import {
  EXPECTED_APPLIED_MIGRATIONS,
  EXPECTED_DOMAIN_TABLES,
  EXPECTED_ENUM_COUNT,
} from '../../resources/test-data/schema-contract.data.js';

test.describe('Database E2E — 01 Schema Metadata / Migrations, Tables & Enums Suite', () => {
  let ctx: DatabaseTestContext;

  test.beforeAll(async () => {
    ctx = await createDatabaseTestContext();
  });

  test.afterAll(async () => {
    await ctx?.close();
  });

  test('[TC-DB-E2E-01] Has all 4 approved Prisma migrations applied cleanly with non-null finished_at', async () => {
    const migrations = await test.step(
      'Step 1: Query _prisma_migrations ordered by started_at',
      () => listAppliedMigrations(ctx.prisma),
    );

    await test.step(
      'Step 2: Verify exact 4 migration names and confirm every finished_at is non-null',
      () => {
        expect(migrations.map((m) => m.migration_name)).toEqual([
          ...EXPECTED_APPLIED_MIGRATIONS,
        ]);
        expect(migrations.every((m) => m.finished_at !== null)).toBe(true);
      },
    );
  });

  test('[TC-DB-E2E-02] Exposes the exact 25 domain tables and 29 PostgreSQL enums in public schema', async () => {
    const tables = await test.step(
      'Step 1: Query public BASE TABLE names excluding _prisma_migrations',
      () => listPublicDomainTables(ctx.prisma),
    );

    const enums = await test.step(
      'Step 2: Query public PostgreSQL enum types from pg_type',
      () => listPublicEnums(ctx.prisma),
    );

    await test.step(
      'Step 3: Assert exact 25 domain table names and 29 enum types',
      () => {
        expect(tables).toEqual([...EXPECTED_DOMAIN_TABLES]);
        expect(enums).toHaveLength(EXPECTED_ENUM_COUNT);
      },
    );
  });
});
