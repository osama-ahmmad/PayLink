import {
  Catch,
  HttpException,
  HttpStatus,
  Logger,
  type ArgumentsHost,
  type ExceptionFilter,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { DomainErrorCode } from '../exceptions/domain.exception.js';

export interface SafeErrorBody {
  readonly code: string;
  readonly message: string;
  readonly details?: readonly unknown[];
}

export interface SafeErrorResponse {
  readonly success: false;
  readonly error: SafeErrorBody;
  readonly timestamp: string;
  readonly path: string;
}

interface PrismaErrorLike {
  readonly code?: unknown;
  readonly name?: unknown;
}

function getPrismaKnownErrorCode(exception: unknown): string | null {
  if (typeof exception !== 'object' || exception === null) {
    return null;
  }
  const candidate = exception as PrismaErrorLike;
  if (
    typeof candidate.code === 'string' &&
    /^P\d{4}$/.test(candidate.code)
  ) {
    return candidate.code;
  }
  return null;
}

function mapStatusToDefaultCode(status: number): DomainErrorCode {
  switch (status) {
    case HttpStatus.BAD_REQUEST:
      return DomainErrorCode.VALIDATION_ERROR;
    case HttpStatus.UNAUTHORIZED:
      return DomainErrorCode.UNAUTHORIZED;
    case HttpStatus.FORBIDDEN:
      return DomainErrorCode.FORBIDDEN;
    case HttpStatus.NOT_FOUND:
      return DomainErrorCode.RESOURCE_NOT_FOUND;
    case HttpStatus.CONFLICT:
      return DomainErrorCode.CONFLICT;
    default:
      return DomainErrorCode.INTERNAL_ERROR;
  }
}

function buildErrorResponse(
  code: string,
  message: string,
  path: string,
  details?: readonly unknown[],
): SafeErrorResponse {
  return {
    success: false,
    error: {
      code,
      message,
      ...(details && details.length > 0 ? { details } : {}),
    },
    timestamp: new Date().toISOString(),
    path,
  };
}

/**
 * Consistent safe HTTP error filter across all PayLink modules (Section 4.E, NFR-SEC-01).
 *
 * Standard error envelope:
 * {
 *   "success": false,
 *   "error": { "code": "...", "message": "...", "details": [...] },
 *   "timestamp": "ISO-8601 UTC",
 *   "path": "/api/v1/..."
 * }
 *
 * - Preserves intentional infrastructure health payloads (e.g., GET /health/db 503).
 * - Maps ValidationPipe arrays to `code: "VALIDATION_ERROR"` with `details`.
 * - Maps DomainException & HttpException consistently.
 * - Translates Prisma P2002/P2003/P2025/P2034 without leaking SQL or schema internals.
 * - Never exposes stack traces, DB credentials, or connection strings.
 */
@Catch()
export class SafeHttpExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger(SafeHttpExceptionFilter.name);

  catch(exception: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const response = ctx.getResponse<Response>();
    const request = ctx.getRequest<Request>();
    const path = request.originalUrl ?? request.url;

    if (exception instanceof HttpException) {
      const status = exception.getStatus();
      const exceptionResponse = exception.getResponse();

      if (typeof exceptionResponse === 'object' && exceptionResponse !== null) {
        const record = exceptionResponse as Record<string, unknown>;
        // Preserve infrastructure health 503 payload: { status: 'error', database: 'down' }
        if (!('statusCode' in record) && 'status' in record) {
          response.status(status).json(record);
          return;
        }

        const code =
          typeof record.code === 'string'
            ? record.code
            : mapStatusToDefaultCode(status);

        if (Array.isArray(record.message)) {
          response
            .status(status)
            .json(
              buildErrorResponse(
                code,
                'Validation failed',
                path,
                record.message,
              ),
            );
          return;
        }

        const message =
          typeof record.message === 'string'
            ? record.message
            : exception.message;
        const details = Array.isArray(record.details)
          ? record.details
          : undefined;

        response
          .status(status)
          .json(buildErrorResponse(code, message, path, details));
        return;
      }

      response
        .status(status)
        .json(
          buildErrorResponse(
            mapStatusToDefaultCode(status),
            String(exceptionResponse),
            path,
          ),
        );
      return;
    }

    const prismaCode = getPrismaKnownErrorCode(exception);
    if (prismaCode === 'P2002') {
      response
        .status(HttpStatus.CONFLICT)
        .json(
          buildErrorResponse(
            DomainErrorCode.DATABASE_CONFLICT,
            'A record with the same unique identifier already exists',
            path,
          ),
        );
      return;
    }

    if (prismaCode === 'P2003' || prismaCode === 'P2034') {
      response
        .status(HttpStatus.CONFLICT)
        .json(
          buildErrorResponse(
            DomainErrorCode.DATABASE_CONFLICT,
            'The operation conflicts with an existing record or transaction',
            path,
          ),
        );
      return;
    }

    if (prismaCode === 'P2025') {
      response
        .status(HttpStatus.NOT_FOUND)
        .json(
          buildErrorResponse(
            DomainErrorCode.RESOURCE_NOT_FOUND,
            'Requested record was not found',
            path,
          ),
        );
      return;
    }

    this.logger.error(`Unhandled exception on ${request.method} ${path}`);

    response
      .status(HttpStatus.INTERNAL_SERVER_ERROR)
      .json(
        buildErrorResponse(
          DomainErrorCode.INTERNAL_ERROR,
          'An unexpected internal error occurred',
          path,
        ),
      );
  }
}
