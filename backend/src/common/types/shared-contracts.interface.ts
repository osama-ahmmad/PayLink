import type {
  AccountStatus,
  PaymentStatus,
  UserRole,
  VerificationTier,
} from '../enums/domain.enums.js';

/**
 * Exact decimal string matching PostgreSQL DECIMAL(18, 2) (DEC-01, BR-FIN-01).
 * Examples: "5", "5.00", "350.5", "5000.00", "30000.00".
 */
export const DECIMAL_AMOUNT_PATTERN = /^\d{1,16}(\.\d{1,2})?$/;

/**
 * Exact percentage-points string matching PostgreSQL DECIMAL(5, 2) (DEC-01).
 * Examples: "1.5", "1.50", "2.20", "40.00".
 */
export const PERCENTAGE_POINTS_PATTERN = /^\d{1,3}(\.\d{1,2})?$/;

/** Positive integer string representing a PostgreSQL BIGINT primary key (APR-01). */
export const POSITIVE_BIGINT_STRING_PATTERN = /^[1-9]\d*$/;

export type DecimalAmountString = string;
export type PercentagePointsString = string;

export interface MoneyAmount {
  readonly amount: DecimalAmountString;
  readonly currency: 'EGP';
}

/** Shared cross-module identity & entity references (no Prisma model leakage). */
export interface UserReference {
  readonly userId: bigint;
  readonly phoneNumber: string;
  readonly role: UserRole;
  readonly verificationTier: VerificationTier;
  readonly status: AccountStatus;
}

export interface WalletReference {
  readonly walletId: bigint;
  readonly userId: bigint;
  readonly currency: string;
}

export interface BillerReference {
  readonly billerId: bigint;
  readonly code: string;
  readonly name: string;
}

export interface PaymentReference {
  readonly paymentId: bigint;
  readonly paymentReference: string;
  readonly idempotencyKey: string;
  readonly status: PaymentStatus;
}

/** Standard pagination structures for list & history endpoints. */
export interface PaginationMeta {
  readonly page: number;
  readonly limit: number;
  readonly totalItems: number;
  readonly totalPages: number;
}

export interface PaginatedResult<T> {
  readonly items: readonly T[];
  readonly meta: PaginationMeta;
}

export function buildPaginatedResult<T>(
  items: readonly T[],
  totalItems: number,
  page: number,
  limit: number,
): PaginatedResult<T> {
  return {
    items,
    meta: {
      page,
      limit,
      totalItems,
      totalPages: limit > 0 ? Math.ceil(totalItems / limit) : 0,
    },
  };
}
