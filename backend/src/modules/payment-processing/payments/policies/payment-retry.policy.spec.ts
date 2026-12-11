import { HttpStatus } from '@nestjs/common';
import {
  BillerIntegrationErrorCode,
  BillerIntegrationException,
} from '../../../biller-management/common/biller-integration.exception.js';
import {
  BillerTimeoutError,
  classifyBillerError,
  computeNextRetryAt,
  executeWithBillerTimeout,
  isRetryableBillerOutcome,
  MAX_UNKNOWN_RETRY_ATTEMPTS,
  UNKNOWN_RETRY_SCHEDULE_MINUTES,
} from './payment-retry.policy.js';

describe('payment-retry.policy', () => {
  it('follows the approved 1m, 5m, 15m schedule and exhausts after 3 attempts (BR-BIL-02)', () => {
    expect(UNKNOWN_RETRY_SCHEDULE_MINUTES).toEqual([1, 5, 15]);
    expect(MAX_UNKNOWN_RETRY_ATTEMPTS).toBe(3);

    const base = new Date('2026-12-07T12:00:00.000Z');
    expect(computeNextRetryAt(0, base)?.toISOString()).toBe(
      '2026-12-07T12:01:00.000Z',
    );
    expect(computeNextRetryAt(1, base)?.toISOString()).toBe(
      '2026-12-07T12:05:00.000Z',
    );
    expect(computeNextRetryAt(2, base)?.toISOString()).toBe(
      '2026-12-07T12:15:00.000Z',
    );
    expect(computeNextRetryAt(3, base)).toBeNull();
    expect(computeNextRetryAt(-1, base)).toBeNull();
  });

  it('classifies transient network/timeout errors as retryable and business errors as terminal', () => {
    expect(classifyBillerError(new BillerTimeoutError(10_000))).toBe(
      'TRANSIENT_RETRYABLE',
    );
    expect(classifyBillerError({ code: 'ETIMEDOUT' })).toBe(
      'TRANSIENT_RETRYABLE',
    );
    expect(classifyBillerError({ code: 'ECONNRESET' })).toBe(
      'TRANSIENT_RETRYABLE',
    );
    expect(classifyBillerError({ status: 503 })).toBe('TRANSIENT_RETRYABLE');
    expect(classifyBillerError({ statusCode: 504 })).toBe(
      'TRANSIENT_RETRYABLE',
    );
    expect(classifyBillerError({ name: 'AbortError' })).toBe(
      'TRANSIENT_RETRYABLE',
    );
    expect(
      classifyBillerError(
        new BillerIntegrationException(
          BillerIntegrationErrorCode.BILLER_UNAVAILABLE,
          'Upstream 503',
          HttpStatus.SERVICE_UNAVAILABLE,
        ),
      ),
    ).toBe('TRANSIENT_RETRYABLE');
    expect(
      classifyBillerError(
        new BillerIntegrationException(
          BillerIntegrationErrorCode.BILLER_INVALID_RESPONSE,
          'Bad gateway',
          HttpStatus.BAD_GATEWAY,
        ),
      ),
    ).toBe('TRANSIENT_RETRYABLE');

    expect(
      classifyBillerError(
        new BillerIntegrationException(
          BillerIntegrationErrorCode.BILLER_REJECTED,
          'Invalid meter',
          HttpStatus.UNPROCESSABLE_ENTITY,
        ),
      ),
    ).toBe('TERMINAL_NON_RETRYABLE');
    expect(
      classifyBillerError(
        new BillerIntegrationException(
          BillerIntegrationErrorCode.BILLER_ADAPTER_NOT_FOUND,
          'No adapter',
          HttpStatus.NOT_IMPLEMENTED,
        ),
      ),
    ).toBe('TERMINAL_NON_RETRYABLE');
    expect(classifyBillerError({ status: 400 })).toBe('TERMINAL_NON_RETRYABLE');
    expect(classifyBillerError({ status: 422 })).toBe('TERMINAL_NON_RETRYABLE');
    expect(classifyBillerError(new Error('Invalid meter number'))).toBe(
      'TERMINAL_NON_RETRYABLE',
    );
    expect(classifyBillerError(null)).toBe('TERMINAL_NON_RETRYABLE');
  });

  it('marks only TIMEOUT and ACCEPTED_ASYNC outcomes as retryable', () => {
    expect(isRetryableBillerOutcome('TIMEOUT')).toBe(true);
    expect(isRetryableBillerOutcome('ACCEPTED_ASYNC')).toBe(true);
    expect(isRetryableBillerOutcome('PAID')).toBe(false);
    expect(isRetryableBillerOutcome('REJECTED')).toBe(false);
  });

  it('rejects with BillerTimeoutError when an external biller exceeds the timeout threshold', async () => {
    await expect(
      executeWithBillerTimeout(
        () => new Promise((resolve) => setTimeout(resolve, 200)),
        25,
      ),
    ).rejects.toBeInstanceOf(BillerTimeoutError);

    await expect(
      executeWithBillerTimeout(async () => 'PAID', 200),
    ).resolves.toBe('PAID');
  });
});
