import type { Prisma } from '../generated/prisma/client.js';

/**
 * Shared Prisma transaction client type for atomic cross-module financial
 * operations (Wallets, Ledger, Payments, Refunds, Audit).
 *
 * Services participating in an atomic workflow accept an optional
 * `tx?: PrismaTransactionClient` parameter so callers can compose multiple
 * module operations inside a single ACID database transaction without
 * leaving partially committed financial states.
 */
export type PrismaTransactionClient = Prisma.TransactionClient;

export interface FinancialTransactionOptions {
  readonly maxWaitMs?: number;
  readonly timeoutMs?: number;
  readonly isolationLevel?: Prisma.TransactionIsolationLevel;
}
