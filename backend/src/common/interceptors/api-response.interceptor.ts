import {
  Injectable,
  type CallHandler,
  type ExecutionContext,
  type NestInterceptor,
} from '@nestjs/common';
import type { Request } from 'express';
import { map, type Observable } from 'rxjs';
import { serializeApiValue } from '../utils/serialization.util.js';

export interface ApiSuccessEnvelope<T = unknown> {
  readonly success: true;
  readonly data: T;
  readonly meta?: Record<string, unknown>;
}

const BUSINESS_API_PREFIX = '/api/v1';

function isPaginatedPayload(
  value: unknown,
): value is { items: unknown[]; meta: Record<string, unknown> } {
  return (
    typeof value === 'object' &&
    value !== null &&
    'items' in value &&
    'meta' in value &&
    Array.isArray((value as { items: unknown }).items) &&
    typeof (value as { meta: unknown }).meta === 'object' &&
    (value as { meta: unknown }).meta !== null
  );
}

function isAlreadyEnveloped(value: unknown): value is ApiSuccessEnvelope {
  return (
    typeof value === 'object' &&
    value !== null &&
    (value as { success?: unknown }).success === true &&
    'data' in value
  );
}

/**
 * Wraps business API responses (`/api/v1/...`) in the standard success envelope:
 *   { success: true, data, meta? }
 * and safely serializes BigInt, Prisma.Decimal, and Date values.
 *
 * Infrastructure routes outside `/api/v1` (such as `GET /` and `GET /health/db`)
 * pass through unmodified to preserve existing contracts and Docker healthchecks.
 */
@Injectable()
export class ApiResponseInterceptor implements NestInterceptor {
  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const request = context.switchToHttp().getRequest<Request>();
    const requestPath = request?.originalUrl ?? request?.url ?? '';

    if (!requestPath.startsWith(BUSINESS_API_PREFIX)) {
      return next.handle();
    }

    return next.handle().pipe(
      map((payload: unknown) => {
        if (isAlreadyEnveloped(payload)) {
          return serializeApiValue(payload);
        }

        if (isPaginatedPayload(payload)) {
          return {
            success: true,
            data: serializeApiValue(payload.items),
            meta: serializeApiValue(payload.meta) as Record<string, unknown>,
          } satisfies ApiSuccessEnvelope;
        }

        return {
          success: true,
          data: serializeApiValue(payload ?? null),
        } satisfies ApiSuccessEnvelope;
      }),
    );
  }
}
