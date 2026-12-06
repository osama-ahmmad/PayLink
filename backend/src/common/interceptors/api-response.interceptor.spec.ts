import type { CallHandler, ExecutionContext } from '@nestjs/common';
import { firstValueFrom, of } from 'rxjs';
import { Prisma } from '../../generated/prisma/client.js';
import { buildPaginatedResult } from '../types/shared-contracts.interface.js';
import { ApiResponseInterceptor } from './api-response.interceptor.js';

function createContext(url: string): ExecutionContext {
  return {
    switchToHttp: () => ({
      getRequest: () => ({ url, originalUrl: url }),
    }),
  } as unknown as ExecutionContext;
}

describe('ApiResponseInterceptor', () => {
  const interceptor = new ApiResponseInterceptor();

  it('passes infrastructure routes outside /api/v1 through unmodified', async () => {
    const rootOut = await firstValueFrom(
      interceptor.intercept(createContext('/'), {
        handle: () => of('Hello World!'),
      } satisfies CallHandler),
    );
    expect(rootOut).toBe('Hello World!');

    const healthOut = await firstValueFrom(
      interceptor.intercept(createContext('/health/db'), {
        handle: () => of({ status: 'ok', database: 'up' }),
      } satisfies CallHandler),
    );
    expect(healthOut).toEqual({ status: 'ok', database: 'up' });
  });

  it('wraps /api/v1 responses in { success: true, data } without meta when not paginated and serializes BigInt/Decimal', async () => {
    const out = await firstValueFrom(
      interceptor.intercept(createContext('/api/v1/payments/1'), {
        handle: () =>
          of({
            id: 101n,
            totalAmount: new Prisma.Decimal('352.50'),
            createdAt: new Date('2026-12-06T20:00:00.000Z'),
          }),
      } satisfies CallHandler),
    );

    expect(out).toEqual({
      success: true,
      data: {
        id: '101',
        totalAmount: '352.5',
        createdAt: '2026-12-06T20:00:00.000Z',
      },
    });
  });

  it('hoists pagination meta to top level { success: true, data, meta }', async () => {
    const paginated = buildPaginatedResult([{ id: 7n }], 25, 2, 10);
    const out = await firstValueFrom(
      interceptor.intercept(createContext('/api/v1/payments?page=2&limit=10'), {
        handle: () => of(paginated),
      } satisfies CallHandler),
    );

    expect(out).toEqual({
      success: true,
      data: [{ id: '7' }],
      meta: {
        page: 2,
        limit: 10,
        totalItems: 25,
        totalPages: 3,
      },
    });
  });
});
