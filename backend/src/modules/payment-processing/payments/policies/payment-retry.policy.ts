import { HttpException } from '@nestjs/common';
import type { BillerPaymentResponse } from '../../../biller-management/billers/interfaces/biller-adapter.interface.js';

/**
 * Approved retry & timeout policy for payments (`FR-13`, `BR-BIL-01`, `BR-BIL-02`, `UC-05`):
 * - Hard synchronous live biller timeout: 10.0 seconds (`10_000` ms).
 * - Automated status re-query schedule for `UNKNOWN` payments:
 *   3 attempts at 1 minute, 5 minutes, and 15 minutes post-timeout.
 * - After 3 exhausted attempts without definitive confirmation, automated
 *   retries pause (`nextRetryAt = null`) and funds remain held until nightly
 *   settlement reconciliation (`UC-07`, Strict Rule 2.5).
 */
export const PAYMENT_BILLER_TIMEOUT_MS = Symbol('PAYMENT_BILLER_TIMEOUT_MS');
export const DEFAULT_BILLER_TIMEOUT_MS = 10_000;
export const UNKNOWN_RETRY_SCHEDULE_MINUTES: readonly number[] = [1, 5, 15];
export const MAX_UNKNOWN_RETRY_ATTEMPTS = UNKNOWN_RETRY_SCHEDULE_MINUTES.length;

export type BillerErrorClassification =
  | 'TRANSIENT_RETRYABLE'
  | 'TERMINAL_NON_RETRYABLE';

const TRANSIENT_ERROR_CODES = new Set<string>([
  'ETIMEDOUT',
  'ECONNRESET',
  'ECONNREFUSED',
  'EAI_AGAIN',
  'ENETUNREACH',
  'EHOSTUNREACH',
  'UND_ERR_CONNECT_TIMEOUT',
  'UND_ERR_HEADERS_TIMEOUT',
  'UND_ERR_BODY_TIMEOUT',
  'BILLER_TIMEOUT',
  'BILLER_UNAVAILABLE',
]);

const TRANSIENT_HTTP_STATUSES = new Set<number>([408, 429, 502, 503, 504]);

export class BillerTimeoutError extends Error {
  readonly code = 'BILLER_TIMEOUT';

  constructor(timeoutMs: number) {
    super(`Biller request exceeded the ${timeoutMs}ms timeout threshold`);
    this.name = 'BillerTimeoutError';
  }
}

/**
 * Computes the next scheduled retry timestamp for an `UNKNOWN` payment:
 * - `completedAttempts = 0` (on initial timeout): +1 minute
 * - `completedAttempts = 1` (after attempt #1 indeterminate): +5 minutes
 * - `completedAttempts = 2` (after attempt #2 indeterminate): +15 minutes
 * - `completedAttempts >= 3` (all 3 attempts exhausted): `null`
 */
export function computeNextRetryAt(
  completedAttempts: number,
  from: Date,
): Date | null {
  if (
    completedAttempts < 0 ||
    completedAttempts >= UNKNOWN_RETRY_SCHEDULE_MINUTES.length
  ) {
    return null;
  }
  const delayMinutes = UNKNOWN_RETRY_SCHEDULE_MINUTES[completedAttempts];
  return new Date(from.getTime() + delayMinutes * 60_000);
}

/**
 * Classifies biller errors into transient/retryable vs terminal/non-retryable.
 */
export function classifyBillerError(error: unknown): BillerErrorClassification {
  if (error instanceof BillerTimeoutError) {
    return 'TRANSIENT_RETRYABLE';
  }

  if (typeof error !== 'object' || error === null) {
    return 'TERMINAL_NON_RETRYABLE';
  }

  const candidate = error as {
    code?: unknown;
    name?: unknown;
    status?: unknown;
    statusCode?: unknown;
    isTransient?: unknown;
  };

  if (candidate.isTransient === true) {
    return 'TRANSIENT_RETRYABLE';
  }

  if (
    typeof candidate.code === 'string' &&
    TRANSIENT_ERROR_CODES.has(candidate.code.toUpperCase())
  ) {
    return 'TRANSIENT_RETRYABLE';
  }

  if (
    typeof candidate.name === 'string' &&
    (candidate.name === 'AbortError' || candidate.name === 'TimeoutError')
  ) {
    return 'TRANSIENT_RETRYABLE';
  }

  const status =
    error instanceof HttpException
      ? error.getStatus()
      : typeof candidate.status === 'number'
        ? candidate.status
        : typeof candidate.statusCode === 'number'
          ? candidate.statusCode
          : null;

  if (status !== null && TRANSIENT_HTTP_STATUSES.has(status)) {
    return 'TRANSIENT_RETRYABLE';
  }

  return 'TERMINAL_NON_RETRYABLE';
}

export function isRetryableBillerOutcome(
  outcome: BillerPaymentResponse['outcome'],
): boolean {
  return outcome === 'TIMEOUT' || outcome === 'ACCEPTED_ASYNC';
}

/**
 * Executes an async biller operation with a deterministic timeout guard
 * (`BR-BIL-01`: default 10.0 seconds). Always clears its timer on settlement.
 */
export async function executeWithBillerTimeout<T>(
  operation: () => Promise<T>,
  timeoutMs: number = DEFAULT_BILLER_TIMEOUT_MS,
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;

  const timeoutPromise = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      reject(new BillerTimeoutError(timeoutMs));
    }, timeoutMs);
  });

  try {
    return await Promise.race([operation(), timeoutPromise]);
  } finally {
    if (timer !== undefined) {
      clearTimeout(timer);
    }
  }
}
