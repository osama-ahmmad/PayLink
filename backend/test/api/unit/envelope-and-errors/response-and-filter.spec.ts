import type { ArgumentsHost, ExecutionContext } from '@nestjs/common';
import { HttpStatus } from '@nestjs/common';
import { lastValueFrom, of } from 'rxjs';
import {
  DomainErrorCode,
  DomainException,
} from '../../../../src/common/exceptions/domain.exception.js';
import { SafeHttpExceptionFilter } from '../../../../src/common/filters/http-exception.filter.js';
import { ApiResponseInterceptor } from '../../../../src/common/interceptors/api-response.interceptor.js';
import { Prisma } from '../../../../src/generated/prisma/client.js';
import {
  assertErrorEnvelope,
  assertNoSensitiveFields,
  assertSuccessEnvelope,
} from '../../fixtures/api-client.fixture.js';
import { test } from '../../fixtures/test-step.fixture.js';

function createHttpExecutionContext(url: string): ExecutionContext {
  return {
    switchToHttp: () => ({
      getRequest: () => ({ originalUrl: url, url }),
    }),
  } as unknown as ExecutionContext;
}

test.describe('API Unit — 05 Envelope & Errors / Interceptor & Safe Exception Filter Suite', () => {
  test('[TC-API-UNIT-11] Wraps /api/v1 responses in { success: true, data } and serializes BigInt/Decimal safely', async () => {
    const interceptor = new ApiResponseInterceptor();

    const wrapped = await test.step(
      'Step 1: Intercept a /api/v1 handler returning BigInt IDs and Prisma.Decimal amounts',
      () =>
        lastValueFrom(
          interceptor.intercept(createHttpExecutionContext('/api/v1/wallets/me'), {
            handle: () =>
              of({
                id: 42n,
                availableBalance: new Prisma.Decimal('125.50'),
              }),
          }),
        ),
    );

    await test.step(
      'Step 2: Assert standard success envelope with stringified BigInt and Decimal values',
      () => {
        const env = assertSuccessEnvelope<{
          id: string;
          availableBalance: string;
        }>(wrapped);
        expect(env.data).toEqual({
          id: '42',
          availableBalance: '125.5',
        });
      },
    );
  });

  test('[TC-API-UNIT-12] Maps DomainException to safe error envelope and redacts unexpected 500 stack traces', async () => {
    const filter = new SafeHttpExceptionFilter();

    const captureResponse = () => {
      let statusCode = 0;
      let body: unknown;
      const host = {
        switchToHttp: () => ({
          getRequest: () => ({ method: 'POST', originalUrl: '/api/v1/payments' }),
          getResponse: () => ({
            status: (code: number) => {
              statusCode = code;
              return {
                json: (payload: unknown) => {
                  body = payload;
                },
              };
            },
          }),
        }),
      } as unknown as ArgumentsHost;

      return { host, read: () => ({ statusCode, body }) };
    };

    await test.step('Step 1: Handle DomainException with exact domain code and HTTP status', () => {
      const cap = captureResponse();
      filter.catch(
        new DomainException(
          DomainErrorCode.INSUFFICIENT_FUNDS,
          'Insufficient available wallet balance',
          HttpStatus.UNPROCESSABLE_ENTITY,
        ),
        cap.host,
      );
      const { statusCode, body } = cap.read();
      expect(statusCode).toBe(422);
      assertErrorEnvelope(body, DomainErrorCode.INSUFFICIENT_FUNDS);
      assertNoSensitiveFields(body);
    });

    await test.step('Step 2: Redact raw SQL/internal errors into generic INTERNAL_SERVER_ERROR without stack leakage', () => {
      const cap = captureResponse();
      filter.catch(
        new Error('SELECT * FROM users WHERE password_hash = leaked_secret'),
        cap.host,
      );
      const { statusCode, body } = cap.read();
      expect(statusCode).toBe(500);
      const err = assertErrorEnvelope(body, DomainErrorCode.INTERNAL_ERROR);
      expect(err.error.message).not.toContain('password_hash');
      assertNoSensitiveFields(body);
    });
  });
});
