import { Prisma } from '../../generated/prisma/client.js';
import type {
  DecimalAmountString,
  PercentagePointsString,
} from '../types/shared-contracts.interface.js';

interface DecimalLike {
  readonly d: number[];
  readonly e: number;
  readonly s: number;
  toString(): string;
}

function isDecimalLike(value: unknown): value is DecimalLike {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  if (Prisma.Decimal.isDecimal(value)) {
    return true;
  }
  const candidate = value as Partial<DecimalLike>;
  return (
    Array.isArray(candidate.d) &&
    typeof candidate.e === 'number' &&
    typeof candidate.s === 'number' &&
    typeof candidate.toString === 'function'
  );
}

/**
 * Recursively serializes API payload values into JSON-safe primitives without
 * losing BigInt or exact Decimal precision (Section 4.F, 4.G, BR-FIN-01):
 * - bigint        -> base-10 string ("42")
 * - Decimal       -> exact decimal string ("350.00")
 * - Date          -> ISO-8601 UTC string ("2026-12-06T21:00:00.000Z")
 * - Array/Object  -> recursively serialized copy
 */
export function serializeApiValue(value: unknown): unknown {
  if (value === null || value === undefined) {
    return value;
  }

  if (typeof value === 'bigint') {
    return value.toString();
  }

  if (value instanceof Date) {
    return value.toISOString();
  }

  if (isDecimalLike(value)) {
    return value.toString();
  }

  if (Array.isArray(value)) {
    return value.map((item) => serializeApiValue(item));
  }

  if (typeof value === 'object') {
    const output: Record<string, unknown> = {};
    for (const [key, entryValue] of Object.entries(
      value as Record<string, unknown>,
    )) {
      if (entryValue !== undefined) {
        output[key] = serializeApiValue(entryValue);
      }
    }
    return output;
  }

  return value;
}

export type DecimalInput = ConstructorParameters<typeof Prisma.Decimal>[0];

/**
 * Formats an exact monetary value to 2 decimal places (EGP piasters) using
 * Prisma.Decimal ROUND_HALF_UP — never IEEE 754 floating-point math (DEC-01, BR-FIN-01).
 */
export function toMoneyString(value: DecimalInput): DecimalAmountString {
  return new Prisma.Decimal(value)
    .toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP)
    .toFixed(2);
}

/**
 * Computes `amount * (percentagePoints / 100)` with exact decimal arithmetic
 * and ROUND_HALF_UP to 2 decimal places (DEC-01: percentage rates are stored
 * as explicit percentage points, e.g., "1.50" = 1.5%, "40.00" = 40%).
 */
export function applyPercentagePoints(
  amount: DecimalInput,
  percentagePoints: PercentagePointsString | DecimalInput,
): DecimalAmountString {
  const base = new Prisma.Decimal(amount);
  const rate = new Prisma.Decimal(percentagePoints).dividedBy(100);
  return base
    .mul(rate)
    .toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP)
    .toFixed(2);
}

/**
 * Adds two or more exact EGP monetary amounts without floating-point drift.
 */
export function sumMoneyAmounts(
  ...amounts: readonly DecimalInput[]
): DecimalAmountString {
  let total = new Prisma.Decimal(0);
  for (const amount of amounts) {
    total = total.plus(new Prisma.Decimal(amount));
  }
  return total.toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP).toFixed(2);
}
