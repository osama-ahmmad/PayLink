import {
  Catch,
  HttpException,
  HttpStatus,
  Logger,
  type ArgumentsHost,
  type ExceptionFilter,
} from '@nestjs/common';
import type { Response } from 'express';
import {
  classifyErrorCategory,
  classifyServiceDomain,
  sanitizeDiagnosticString,
  sanitizeDiagnosticValue,
  sanitizeStackTrace,
  type DiagnosticErrorCategory,
  type PayLinkServiceDomain,
} from '../diagnostics/log-sanitizer.util.js';
import {
  getCurrentCorrelationId,
  type RequestWithCorrelation,
} from '../diagnostics/request-context.js';
import { DomainErrorCode } from '../exceptions/domain.exception.js';
import type { AuthenticatedUser } from '../types/authenticated-user.interface.js';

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

export interface StructuredErrorDiagnosticLog {
  readonly event: 'http_exception_diagnostic';
  readonly timestamp: string;
  readonly correlationId: string;
  readonly serviceDomain: PayLinkServiceDomain;
  readonly errorCategory: DiagnosticErrorCategory;
  readonly statusCode: number;
  readonly errorCode: string;
  readonly method: string;
  readonly path: string;
  readonly actorUserId: string | null;
  readonly actorRole: string | null;
  readonly durationMs: number | null;
  readonly query: unknown;
  readonly safeMessage: string;
  readonly sanitizedStack?: readonly string[];
}

interface PrismaErrorLike {
  readonly code?: unknown;
  readonly name?: unknown;
}

interface AuthenticatedRequestLike extends RequestWithCorrelation {
  user?: AuthenticatedUser;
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
 * - Propagates `X-Correlation-Id` on every error response header.
 * - Emits sanitized, structured server-side diagnostic logs with service domain
 *   and error category classification (never logging JWTs, passwords, secrets, or PANs).
 * - Preserves intentional infrastructure health payloads (e.g., GET /health/db 503).
 * - Maps ValidationPipe arrays to `code: "VALIDATION_ERROR"` with `details`.
 * - Maps DomainException & HttpException consistently.
 * - Translates Prisma P2002/P2003/P2025/P2034 without leaking SQL or schema internals.
 * - Never exposes stack traces, DB credentials, or connection strings in HTTP bodies.
 */
@Catch()
export class SafeHttpExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger(SafeHttpExceptionFilter.name);

  private emitDiagnosticLog(
    request: AuthenticatedRequestLike,
    correlationId: string,
    path: string,
    statusCode: number,
    errorCode: string,
    safeMessage: string,
    exception: unknown,
  ): void {
    const durationMs =
      typeof request.requestStartedAtMs === 'number'
        ? Math.max(0, Date.now() - request.requestStartedAtMs)
        : null;

    const record: StructuredErrorDiagnosticLog = {
      event: 'http_exception_diagnostic',
      timestamp: new Date().toISOString(),
      correlationId,
      serviceDomain: classifyServiceDomain(path),
      errorCategory: classifyErrorCategory(statusCode, errorCode),
      statusCode,
      errorCode,
      method: request.method ?? 'UNKNOWN',
      path: sanitizeDiagnosticString(path),
      actorUserId: request.user?.userId ? request.user.userId.toString() : null,
      actorRole: request.user?.role ?? null,
      durationMs,
      query: sanitizeDiagnosticValue(request.query ?? {}),
      safeMessage: sanitizeDiagnosticString(safeMessage),
      ...(statusCode >= HttpStatus.INTERNAL_SERVER_ERROR &&
      exception instanceof Error
        ? { sanitizedStack: sanitizeStackTrace(exception.stack) }
        : {}),
    };

    const serialized = JSON.stringify(record);
    if (statusCode >= HttpStatus.INTERNAL_SERVER_ERROR) {
      this.logger.error(serialized);
    } else if (process.env.LOG_HTTP_DIAGNOSTICS === 'true') {
      this.logger.warn(serialized);
    } else {
      this.logger.debug(serialized);
    }
  }

  catch(exception: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const response = ctx.getResponse<Response>();
    const request = ctx.getRequest<AuthenticatedRequestLike>();
    const path = request.originalUrl ?? request.url;
    const correlationId = getCurrentCorrelationId(request);

    if (typeof response.setHeader === 'function') {
      response.setHeader('X-Correlation-Id', correlationId);
    }

    if (exception instanceof HttpException) {
      const status = exception.getStatus();
      const exceptionResponse = exception.getResponse();

      if (typeof exceptionResponse === 'object' && exceptionResponse !== null) {
        const record = exceptionResponse as Record<string, unknown>;
        // Preserve infrastructure health 503 payload: { status: 'error', database: 'down' }
        if (!('statusCode' in record) && 'status' in record) {
          this.emitDiagnosticLog(
            request,
            correlationId,
            path,
            status,
            'INFRASTRUCTURE_UNAVAILABLE',
            'Infrastructure probe returned unhealthy status',
            exception,
          );
          response.status(status).json(record);
          return;
        }

        const code =
          typeof record.code === 'string'
            ? record.code
            : mapStatusToDefaultCode(status);

        if (Array.isArray(record.message)) {
          this.emitDiagnosticLog(
            request,
            correlationId,
            path,
            status,
            code,
            'Validation failed',
            exception,
          );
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

        this.emitDiagnosticLog(
          request,
          correlationId,
          path,
          status,
          code,
          message,
          exception,
        );

        response
          .status(status)
          .json(buildErrorResponse(code, message, path, details));
        return;
      }

      const fallbackCode = mapStatusToDefaultCode(status);
      const fallbackMessage = String(exceptionResponse);
      this.emitDiagnosticLog(
        request,
        correlationId,
        path,
        status,
        fallbackCode,
        fallbackMessage,
        exception,
      );

      response
        .status(status)
        .json(buildErrorResponse(fallbackCode, fallbackMessage, path));
      return;
    }

    const prismaCode = getPrismaKnownErrorCode(exception);
    if (prismaCode === 'P2002') {
      const msg = 'A record with the same unique identifier already exists';
      this.emitDiagnosticLog(
        request,
        correlationId,
        path,
        HttpStatus.CONFLICT,
        DomainErrorCode.DATABASE_CONFLICT,
        msg,
        exception,
      );
      response
        .status(HttpStatus.CONFLICT)
        .json(
          buildErrorResponse(DomainErrorCode.DATABASE_CONFLICT, msg, path),
        );
      return;
    }

    if (prismaCode === 'P2003' || prismaCode === 'P2034') {
      const msg =
        'The operation conflicts with an existing record or transaction';
      this.emitDiagnosticLog(
        request,
        correlationId,
        path,
        HttpStatus.CONFLICT,
        DomainErrorCode.DATABASE_CONFLICT,
        msg,
        exception,
      );
      response
        .status(HttpStatus.CONFLICT)
        .json(
          buildErrorResponse(DomainErrorCode.DATABASE_CONFLICT, msg, path),
        );
      return;
    }

    if (prismaCode === 'P2025') {
      const msg = 'Requested record was not found';
      this.emitDiagnosticLog(
        request,
        correlationId,
        path,
        HttpStatus.NOT_FOUND,
        DomainErrorCode.RESOURCE_NOT_FOUND,
        msg,
        exception,
      );
      response
        .status(HttpStatus.NOT_FOUND)
        .json(
          buildErrorResponse(DomainErrorCode.RESOURCE_NOT_FOUND, msg, path),
        );
      return;
    }

    this.emitDiagnosticLog(
      request,
      correlationId,
      path,
      HttpStatus.INTERNAL_SERVER_ERROR,
      DomainErrorCode.INTERNAL_ERROR,
      'An unexpected internal error occurred',
      exception,
    );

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
