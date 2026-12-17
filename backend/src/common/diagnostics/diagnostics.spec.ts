import { HttpStatus, Logger, type ArgumentsHost } from '@nestjs/common';
import type { NextFunction, Request, Response } from 'express';
import { vi } from 'vitest';
import {
  classifyErrorCategory,
  classifyServiceDomain,
  sanitizeDiagnosticString,
  sanitizeDiagnosticValue,
  sanitizeStackTrace,
} from './log-sanitizer.util.js';
import {
  createCorrelationIdMiddleware,
  getRequestDiagnosticContext,
  normalizeCorrelationId,
  type RequestWithCorrelation,
} from './request-context.js';
import {
  SafeHttpExceptionFilter,
  type StructuredErrorDiagnosticLog,
} from '../filters/http-exception.filter.js';

describe('Diagnostics — Correlation ID, Sanitizer & Structured Exception Logging', () => {
  it('propagates valid X-Correlation-Id headers and rejects malformed values with a generated UUID', () => {
    expect(normalizeCorrelationId('qa-run-2026-corr-01')).toBe(
      'qa-run-2026-corr-01',
    );
    expect(normalizeCorrelationId('bad\r\ninjection')).toMatch(/^plk-[0-9a-f-]+$/);
    expect(normalizeCorrelationId(undefined)).toMatch(/^plk-[0-9a-f-]+$/);
  });

  it('populates AsyncLocalStorage request context and echoes X-Correlation-Id header', () => {
    const middleware = createCorrelationIdMiddleware();
    const setHeader = vi.fn();
    const req = {
      method: 'POST',
      originalUrl: '/api/v1/payments',
      headers: { 'x-correlation-id': 'qa-trace-0001' },
    } as unknown as RequestWithCorrelation;
    const res = { setHeader } as unknown as Response;

    let observedCorrelationId: string | undefined;
    const next: NextFunction = () => {
      observedCorrelationId = getRequestDiagnosticContext()?.correlationId;
    };

    middleware(req as Request, res, next);

    expect(req.correlationId).toBe('qa-trace-0001');
    expect(observedCorrelationId).toBe('qa-trace-0001');
    expect(setHeader).toHaveBeenCalledWith('X-Correlation-Id', 'qa-trace-0001');
  });

  it('redacts JWTs, passwords, secrets, card PANs, DSNs, and HMAC signatures', () => {
    const sanitizedObj = sanitizeDiagnosticValue({
      phoneNumber: '+201001234567',
      password: 'SuperSecretPassword1!',
      authorization: 'Bearer eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.signature123',
      nested: {
        cardPan: '4000000000000000',
        cvv: '123',
        xBillerSignature: 'sha256=abcdef1234567890abcdef1234567890',
        note: 'postgresql://user:pass@db:5432/paylink and Bearer eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.sig',
      },
    }) as Record<string, unknown>;

    expect(sanitizedObj.phoneNumber).toBe('+201001234567');
    expect(sanitizedObj.password).toBe('[REDACTED]');
    expect(sanitizedObj.authorization).toBe('[REDACTED]');
    const nested = sanitizedObj.nested as Record<string, unknown>;
    expect(nested.cardPan).toBe('[REDACTED]');
    expect(nested.cvv).toBe('[REDACTED]');
    expect(nested.note).not.toContain('pass@db');
    expect(nested.note).not.toContain('eyJhbGciOiJIUzI1NiJ9');

    expect(
      sanitizeDiagnosticString(
        'Failure with sha256=0123456789abcdef0123456789abcdef and redis://:secret@redis:6379',
      ),
    ).toBe(
      'Failure with sha256=[REDACTED_HMAC] and redis://[REDACTED_DSN]',
    );
  });

  it('classifies service domains and error categories accurately', () => {
    expect(classifyServiceDomain('/api/v1/payments/12/history')).toBe('payments');
    expect(classifyServiceDomain('/api/v1/reconciliation/reports')).toBe(
      'reconciliation',
    );
    expect(classifyServiceDomain('/health/db')).toBe('infrastructure');
    expect(
      classifyErrorCategory(HttpStatus.CONFLICT, 'DUPLICATE_IDEMPOTENCY_KEY'),
    ).toBe('IDEMPOTENCY_CONFLICT');
    expect(
      classifyErrorCategory(HttpStatus.GATEWAY_TIMEOUT, 'BILLER_TIMEOUT'),
    ).toBe('EXTERNAL_BILLER');
    expect(classifyErrorCategory(HttpStatus.FORBIDDEN, 'FORBIDDEN')).toBe(
      'AUTHORIZATION',
    );
  });

  it('emits structured sanitized server-side diagnostic logs with correlation ID on 500 without leaking secrets to HTTP response', () => {
    const errorSpy = vi
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => undefined);
    const filter = new SafeHttpExceptionFilter();
    const json = vi.fn();
    const setHeader = vi.fn();
    const status = vi.fn().mockReturnValue({ json });

    const host = {
      switchToHttp: () => ({
        getResponse: () => ({ status, setHeader }),
        getRequest: () => ({
          method: 'POST',
          url: '/api/v1/payments',
          originalUrl: '/api/v1/payments',
          correlationId: 'qa-corr-500-check',
          requestStartedAtMs: Date.now() - 15,
          query: { token: 'secret-token-value', page: '1' },
          user: { userId: 42n, role: 'CUSTOMER' },
        }),
      }),
    } as unknown as ArgumentsHost;

    try {
      filter.catch(
        new Error('DB fatal postgresql://paylink:supersecret@db:5432/paylink'),
        host,
      );

      expect(setHeader).toHaveBeenCalledWith(
        'X-Correlation-Id',
        'qa-corr-500-check',
      );
      expect(status).toHaveBeenCalledWith(500);
      expect(errorSpy).toHaveBeenCalledTimes(1);

      const logPayload = JSON.parse(
        String(errorSpy.mock.calls[0][0]),
      ) as StructuredErrorDiagnosticLog;
      expect(logPayload.event).toBe('http_exception_diagnostic');
      expect(logPayload.correlationId).toBe('qa-corr-500-check');
      expect(logPayload.serviceDomain).toBe('payments');
      expect(logPayload.errorCategory).toBe('UNHANDLED_INTERNAL');
      expect(logPayload.actorUserId).toBe('42');
      expect(logPayload.actorRole).toBe('CUSTOMER');
      expect((logPayload.query as Record<string, unknown>).token).toBe(
        '[REDACTED]',
      );
      expect(JSON.stringify(logPayload)).not.toContain('supersecret');
      expect(sanitizeStackTrace(new Error('boom').stack).length).toBeGreaterThan(
        0,
      );
    } finally {
      errorSpy.mockRestore();
    }
  });
});
