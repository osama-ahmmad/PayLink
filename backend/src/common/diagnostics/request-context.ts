import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';

export const CORRELATION_ID_HEADER = 'x-correlation-id';
export const REQUEST_ID_HEADER = 'x-request-id';

const SAFE_CORRELATION_ID_PATTERN = /^[A-Za-z0-9._:-]{8,128}$/;

export interface RequestDiagnosticContext {
  readonly correlationId: string;
  readonly method: string;
  readonly path: string;
  readonly startedAtMs: number;
}

export interface RequestWithCorrelation extends Request {
  correlationId?: string;
  requestStartedAtMs?: number;
}

const requestContextStorage = new AsyncLocalStorage<RequestDiagnosticContext>();

export function normalizeCorrelationId(rawHeader: unknown): string {
  const candidate = Array.isArray(rawHeader) ? rawHeader[0] : rawHeader;
  if (
    typeof candidate === 'string' &&
    SAFE_CORRELATION_ID_PATTERN.test(candidate.trim())
  ) {
    return candidate.trim();
  }
  return `plk-${randomUUID()}`;
}

export function getRequestDiagnosticContext():
  | RequestDiagnosticContext
  | undefined {
  return requestContextStorage.getStore();
}

export function getCurrentCorrelationId(request?: {
  correlationId?: string;
  headers?: Record<string, unknown>;
}): string {
  const fromStore = requestContextStorage.getStore()?.correlationId;
  if (fromStore) {
    return fromStore;
  }
  if (request?.correlationId) {
    return request.correlationId;
  }
  const headerValue =
    request?.headers?.[CORRELATION_ID_HEADER] ??
    request?.headers?.[REQUEST_ID_HEADER];
  return normalizeCorrelationId(headerValue);
}

/**
 * Attaches a validated or generated correlation ID to every incoming HTTP
 * request, exposes it via AsyncLocalStorage for downstream services/filters,
 * and echoes `X-Correlation-Id` on every response without mutating JSON envelopes.
 */
export function createCorrelationIdMiddleware() {
  return (req: Request, res: Response, next: NextFunction): void => {
    const typedReq = req as RequestWithCorrelation;
    const incomingHeader =
      req.headers?.[CORRELATION_ID_HEADER] ?? req.headers?.[REQUEST_ID_HEADER];
    const correlationId = normalizeCorrelationId(incomingHeader);
    const startedAtMs = Date.now();

    typedReq.correlationId = correlationId;
    typedReq.requestStartedAtMs = startedAtMs;

    if (typeof res.setHeader === 'function') {
      res.setHeader('X-Correlation-Id', correlationId);
    }

    const context: RequestDiagnosticContext = {
      correlationId,
      method: req.method ?? 'UNKNOWN',
      path: req.originalUrl ?? req.url ?? '/',
      startedAtMs,
    };

    requestContextStorage.run(context, () => {
      next();
    });
  };
}
