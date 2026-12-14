import { Prisma } from '../../../src/generated/prisma/client.js';
import type { PrismaService } from '../../../src/prisma/prisma.service.js';

export interface AppliedMigrationRow {
  readonly migration_name: string;
  readonly finished_at: Date | null;
}

export interface ForeignKeyRuleRow {
  readonly conname: string;
  readonly table_name: string;
  readonly confdeltype: string;
}

export interface CheckConstraintRow {
  readonly table_name: string;
  readonly conname: string;
}

export interface TriggerRow {
  readonly table_name: string;
  readonly trigger_name: string;
  readonly event_manipulation: string;
}

export interface PartialUniqueIndexRow {
  readonly indexname: string;
  readonly tablename: string;
}

export interface ExplainPlanNode {
  readonly 'Node Type'?: string;
  readonly 'Index Name'?: string;
  readonly Plans?: readonly ExplainPlanNode[];
}

export interface ExplainPlanWrapper {
  readonly Plan?: ExplainPlanNode;
}

export async function listAppliedMigrations(
  prisma: PrismaService,
): Promise<AppliedMigrationRow[]> {
  return prisma.$queryRaw<AppliedMigrationRow[]>`
    SELECT migration_name, finished_at
    FROM _prisma_migrations
    ORDER BY started_at ASC
  `;
}

export async function listPublicDomainTables(
  prisma: PrismaService,
): Promise<string[]> {
  const rows = await prisma.$queryRaw<{ table_name: string }[]>`
    SELECT table_name
    FROM information_schema.tables
    WHERE table_schema = 'public'
      AND table_type = 'BASE TABLE'
      AND table_name <> '_prisma_migrations'
    ORDER BY table_name ASC
  `;
  return rows.map((r) => r.table_name);
}

export async function listPublicEnums(
  prisma: PrismaService,
): Promise<string[]> {
  const rows = await prisma.$queryRaw<{ typname: string }[]>`
    SELECT t.typname
    FROM pg_type t
    JOIN pg_namespace n ON n.oid = t.typnamespace
    WHERE n.nspname = 'public' AND t.typtype = 'e'
    ORDER BY t.typname ASC
  `;
  return rows.map((r) => r.typname);
}

export async function listForeignKeyRules(
  prisma: PrismaService,
): Promise<ForeignKeyRuleRow[]> {
  return prisma.$queryRaw<ForeignKeyRuleRow[]>`
    SELECT conname,
           conrelid::regclass::text AS table_name,
           confdeltype::text AS confdeltype
    FROM pg_constraint
    WHERE contype = 'f' AND connamespace = 'public'::regnamespace
    ORDER BY table_name ASC, conname ASC
  `;
}

export async function listCheckConstraints(
  prisma: PrismaService,
): Promise<CheckConstraintRow[]> {
  return prisma.$queryRaw<CheckConstraintRow[]>`
    SELECT conrelid::regclass::text AS table_name, conname
    FROM pg_constraint
    WHERE contype = 'c'
      AND connamespace = 'public'::regnamespace
      AND conname NOT LIKE '%_not_null'
    ORDER BY table_name ASC, conname ASC
  `;
}

export async function listPublicTriggers(
  prisma: PrismaService,
): Promise<TriggerRow[]> {
  return prisma.$queryRaw<TriggerRow[]>`
    SELECT event_object_table AS table_name,
           trigger_name,
           event_manipulation
    FROM information_schema.triggers
    WHERE trigger_schema = 'public'
    ORDER BY table_name ASC, trigger_name ASC, event_manipulation ASC
  `;
}

export async function listPartialUniqueIndexes(
  prisma: PrismaService,
): Promise<PartialUniqueIndexRow[]> {
  return prisma.$queryRaw<PartialUniqueIndexRow[]>`
    SELECT indexname, tablename
    FROM pg_indexes
    WHERE schemaname = 'public'
      AND indexdef ILIKE '%UNIQUE%'
      AND indexdef ILIKE '%WHERE%'
    ORDER BY indexname ASC
  `;
}

/**
 * Recursively collects all PostgreSQL index names referenced inside an
 * EXPLAIN (FORMAT JSON) plan tree. Pure function for deterministic unit testing.
 */
export function extractIndexNamesFromExplainPlan(
  explainPayload: unknown,
): string[] {
  const found = new Set<string>();

  const walkNode = (node: unknown): void => {
    if (!node || typeof node !== 'object') {
      return;
    }

    if (Array.isArray(node)) {
      for (const item of node) {
        walkNode(item);
      }
      return;
    }

    const record = node as Record<string, unknown>;
    if (
      typeof record['Index Name'] === 'string' &&
      record['Index Name'].length > 0
    ) {
      found.add(record['Index Name']);
    }

    if ('QUERY PLAN' in record) {
      walkNode(record['QUERY PLAN']);
    }
    if ('Plan' in record) {
      walkNode(record['Plan']);
    }
    if (Array.isArray(record['Plans'])) {
      walkNode(record['Plans']);
    }
  };

  walkNode(explainPayload);
  return Array.from(found).sort();
}

/**
 * Executes EXPLAIN (FORMAT JSON) inside a read-only transaction with seqscan
 * disabled so PostgreSQL confirms an eligible index exists even on small test tables.
 */
export async function explainQueryIndexUsage(
  prisma: PrismaService,
  querySql: Prisma.Sql,
): Promise<{ readonly rawJson: string; readonly usedIndexes: string[] }> {
  return prisma.runInTransaction(async (tx) => {
    await tx.$executeRaw`SET LOCAL enable_seqscan = off`;
    const rows = await tx.$queryRaw<{ 'QUERY PLAN': unknown }[]>(
      Prisma.sql`EXPLAIN (FORMAT JSON) ${querySql}`,
    );
    return {
      rawJson: JSON.stringify(rows),
      usedIndexes: extractIndexNamesFromExplainPlan(rows),
    };
  });
}
