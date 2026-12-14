import type { Server } from 'node:http';
import request, { type Response } from 'supertest';
import { SECURITY_TEST_DATA } from '../resources/test-data/api-payloads.data.js';

export interface ApiRequestOptions {
  readonly token?: string;
  readonly headers?: Record<string, string>;
  readonly query?: Record<string, string | number | boolean>;
  readonly body?: Record<string, unknown> | string;
}

export interface ApiSuccessEnvelope<T = unknown> {
  readonly success: true;
  readonly data: T;
  readonly meta?: Record<string, unknown>;
}

export interface ApiErrorEnvelope {
  readonly success: false;
  readonly error: {
    readonly code: string;
    readonly message: string;
    readonly details?: unknown;
  };
}

/**
 * Reusable Supertest HTTP client wrapper with Bearer auth, Idempotency-Key,
 * and query helpers for clean, readable API test steps.
 */
export class PayLinkApiClient {
  constructor(private readonly httpServer: Server) {}

  private applyOptions(
    req: request.Test,
    options?: ApiRequestOptions,
  ): request.Test {
    if (options?.token) {
      req.set('Authorization', `Bearer ${options.token}`);
    }
    if (options?.headers) {
      for (const [key, value] of Object.entries(options.headers)) {
        req.set(key, value);
      }
    }
    if (options?.query) {
      req.query(options.query);
    }
    if (options?.body !== undefined) {
      req.send(options.body);
    }
    return req;
  }

  get(path: string, options?: ApiRequestOptions): Promise<Response> {
    return this.applyOptions(request(this.httpServer).get(path), options);
  }

  post(path: string, options?: ApiRequestOptions): Promise<Response> {
    return this.applyOptions(request(this.httpServer).post(path), options);
  }

  patch(path: string, options?: ApiRequestOptions): Promise<Response> {
    return this.applyOptions(request(this.httpServer).patch(path), options);
  }

  put(path: string, options?: ApiRequestOptions): Promise<Response> {
    return this.applyOptions(request(this.httpServer).put(path), options);
  }

  delete(path: string, options?: ApiRequestOptions): Promise<Response> {
    return this.applyOptions(request(this.httpServer).delete(path), options);
  }
}

/**
 * Pure contract validator for successful PayLink `/api/v1` response envelopes.
 */
export function assertSuccessEnvelope<T = Record<string, unknown>>(
  body: unknown,
): ApiSuccessEnvelope<T> {
  expect(body).toBeTypeOf('object');
  expect(body).not.toBeNull();
  const envelope = body as Record<string, unknown>;
  expect(envelope.success).toBe(true);
  expect('data' in envelope).toBe(true);
  return envelope as unknown as ApiSuccessEnvelope<T>;
}

/**
 * Pure contract validator for PayLink error response envelopes.
 */
export function assertErrorEnvelope(
  body: unknown,
  expectedCode?: string,
): ApiErrorEnvelope {
  expect(body).toBeTypeOf('object');
  expect(body).not.toBeNull();
  const envelope = body as Record<string, unknown>;
  expect(envelope.success).toBe(false);
  expect(envelope.error).toBeTypeOf('object');
  expect(envelope.error).not.toBeNull();

  const err = envelope.error as Record<string, unknown>;
  expect(typeof err.code).toBe('string');
  expect(typeof err.message).toBe('string');
  if (expectedCode) {
    expect(err.code).toBe(expectedCode);
  }
  return envelope as unknown as ApiErrorEnvelope;
}

/**
 * Recursively asserts that no sensitive fields (passwordHash, stack, salt, etc.)
 * leak anywhere inside an API response payload.
 */
export function assertNoSensitiveFields(
  payload: unknown,
  forbiddenKeys: readonly string[] = SECURITY_TEST_DATA.sensitiveResponseFields,
): void {
  const walk = (value: unknown, path: string): void => {
    if (!value || typeof value !== 'object') {
      return;
    }
    if (Array.isArray(value)) {
      value.forEach((item, idx) => walk(item, `${path}[${idx}]`));
      return;
    }
    for (const [key, nested] of Object.entries(
      value as Record<string, unknown>,
    )) {
      if (forbiddenKeys.includes(key)) {
        throw new Error(
          `Sensitive field "${key}" leaked in API response at ${path}.${key}`,
        );
      }
      walk(nested, `${path}.${key}`);
    }
  };

  walk(payload, '$');
}
