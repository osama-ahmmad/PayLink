import { NotificationStatus } from '../../../../common/enums/domain.enums.js';

/**
 * Approved retry semantics (FR-23, BR-NOT-01, Hard Case #5):
 * - Initial delivery attempt runs with `retryCount = 0` (`PENDING`).
 * - Up to 3 automatic retries follow on provider failure (`retryCount = 1, 2, 3`)
 *   using exponential backoff (`baseDelayMs * 2^(retryNumber - 1)`).
 * - After the 3rd automatic retry fails (4 total delivery attempts), the
 *   notification is marked `UNDELIVERED` with `nextRetryAt = null`.
 */
export const DEFAULT_MAX_NOTIFICATION_RETRIES = 3;
export const DEFAULT_NOTIFICATION_RETRY_BASE_DELAY_MS = 1_000;

export interface NotificationRetryTransition {
  readonly status:
    | typeof NotificationStatus.FAILED
    | typeof NotificationStatus.UNDELIVERED;
  readonly retryCount: number;
  readonly nextRetryAt: Date | null;
  readonly exhausted: boolean;
}

export function computeNextNotificationRetryTransition(params: {
  currentStatus: NotificationStatus;
  currentRetryCount: number;
  maxRetries?: number;
  baseDelayMs?: number;
  now?: Date;
}): NotificationRetryTransition {
  const maxRetries = Math.max(
    0,
    params.maxRetries ?? DEFAULT_MAX_NOTIFICATION_RETRIES,
  );
  const baseDelayMs = Math.max(
    1,
    params.baseDelayMs ?? DEFAULT_NOTIFICATION_RETRY_BASE_DELAY_MS,
  );
  const now = params.now ?? new Date();

  const nextRetryNumber =
    params.currentStatus === NotificationStatus.PENDING
      ? 1
      : params.currentRetryCount + 1;

  if (nextRetryNumber > maxRetries) {
    return {
      status: NotificationStatus.UNDELIVERED,
      retryCount: maxRetries,
      nextRetryAt: null,
      exhausted: true,
    };
  }

  const delayMs = baseDelayMs * Math.pow(2, nextRetryNumber - 1);
  return {
    status: NotificationStatus.FAILED,
    retryCount: nextRetryNumber,
    nextRetryAt: new Date(now.getTime() + delayMs),
    exhausted: false,
  };
}
