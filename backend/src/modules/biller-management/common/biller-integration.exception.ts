import { HttpException, HttpStatus } from '@nestjs/common';

/**
 * Machine-readable error codes for external biller integration failures
 * (FR-08, FR-13, FR-15, BR-BIL-01, NFR-RESI-01, NFR-SEC-01).
 *
 * Formatted automatically by the global `SafeHttpExceptionFilter` into the
 * standard `{ success: false, error: { code, message }, timestamp, path }`
 * envelope without exposing provider credentials, raw URLs, or stack traces.
 */
export const BillerIntegrationErrorCode = {
  BILLER_TIMEOUT: 'BILLER_TIMEOUT',
  BILLER_UNAVAILABLE: 'BILLER_UNAVAILABLE',
  BILLER_REJECTED: 'BILLER_REJECTED',
  BILLER_INVALID_RESPONSE: 'BILLER_INVALID_RESPONSE',
  BILLER_ADAPTER_NOT_FOUND: 'BILLER_ADAPTER_NOT_FOUND',
} as const;

export type BillerIntegrationErrorCode =
  (typeof BillerIntegrationErrorCode)[keyof typeof BillerIntegrationErrorCode];

export class BillerIntegrationException extends HttpException {
  readonly code: BillerIntegrationErrorCode;

  constructor(
    code: BillerIntegrationErrorCode,
    message: string,
    status: HttpStatus,
  ) {
    super(
      {
        statusCode: status,
        code,
        error: HttpStatus[status] ?? 'BILLER_INTEGRATION_ERROR',
        message,
      },
      status,
    );
    this.code = code;
  }
}
