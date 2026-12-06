import { HttpException, HttpStatus } from '@nestjs/common';

/**
 * Standard machine-readable error codes for business rule and domain failures.
 */
export const DomainErrorCode = {
  VALIDATION_ERROR: 'VALIDATION_ERROR',
  RESOURCE_NOT_FOUND: 'RESOURCE_NOT_FOUND',
  CONFLICT: 'CONFLICT',
  UNAUTHORIZED: 'UNAUTHORIZED',
  FORBIDDEN: 'FORBIDDEN',
  INSUFFICIENT_FUNDS: 'INSUFFICIENT_FUNDS',
  LIMIT_EXCEEDED: 'LIMIT_EXCEEDED',
  VELOCITY_BLOCKED: 'VELOCITY_BLOCKED',
  ACCOUNT_BLOCKED: 'ACCOUNT_BLOCKED',
  BILLER_DISABLED: 'BILLER_DISABLED',
  INVALID_STATE_TRANSITION: 'INVALID_STATE_TRANSITION',
  DUPLICATE_IDEMPOTENCY_KEY: 'DUPLICATE_IDEMPOTENCY_KEY',
  UNBALANCED_JOURNAL: 'UNBALANCED_JOURNAL',
  DATABASE_CONFLICT: 'DATABASE_CONFLICT',
  INTERNAL_ERROR: 'INTERNAL_ERROR',
} as const;

export type DomainErrorCode =
  (typeof DomainErrorCode)[keyof typeof DomainErrorCode];

/**
 * Business-rule exception carrying a stable PayLink error code and safe HTTP status.
 */
export class DomainException extends HttpException {
  readonly code: DomainErrorCode;

  constructor(
    code: DomainErrorCode,
    message: string,
    status: HttpStatus = HttpStatus.UNPROCESSABLE_ENTITY,
  ) {
    super(
      {
        statusCode: status,
        code,
        error: HttpStatus[status] ?? 'DOMAIN_ERROR',
        message,
      },
      status,
    );
    this.code = code;
  }
}
