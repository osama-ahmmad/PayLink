import {
  BadRequestException,
  HttpStatus,
  ServiceUnavailableException,
  type ArgumentsHost,
} from '@nestjs/common';
import { vi } from 'vitest';
import {
  DomainErrorCode,
  DomainException,
} from '../exceptions/domain.exception.js';
import {
  SafeHttpExceptionFilter,
  type SafeErrorResponse,
} from './http-exception.filter.js';

describe('SafeHttpExceptionFilter', () => {
  function createHost(url = '/health/db') {
    const json = vi.fn();
    const status = vi.fn().mockReturnValue({ json });
    const host = {
      switchToHttp: () => ({
        getResponse: () => ({ status }),
        getRequest: () => ({ method: 'GET', url, originalUrl: url }),
      }),
    } as unknown as ArgumentsHost;

    return { host, status, json };
  }

  it('preserves infrastructure HealthService 503 payload without envelope wrapping', () => {
    const filter = new SafeHttpExceptionFilter();
    const { host, status, json } = createHost('/health/db');

    filter.catch(
      new ServiceUnavailableException({ status: 'error', database: 'down' }),
      host,
    );

    expect(status).toHaveBeenCalledWith(503);
    expect(json).toHaveBeenCalledWith({ status: 'error', database: 'down' });
  });

  it('formats DomainException into standard { success: false, error, timestamp, path } envelope', () => {
    const filter = new SafeHttpExceptionFilter();
    const { host, status, json } = createHost('/api/v1/payments');

    filter.catch(
      new DomainException(
        DomainErrorCode.INSUFFICIENT_FUNDS,
        'Insufficient available balance',
        HttpStatus.UNPROCESSABLE_ENTITY,
      ),
      host,
    );

    expect(status).toHaveBeenCalledWith(422);
    const body = json.mock.calls[0][0] as SafeErrorResponse;
    expect(body.success).toBe(false);
    expect(body.error).toEqual({
      code: DomainErrorCode.INSUFFICIENT_FUNDS,
      message: 'Insufficient available balance',
    });
    expect(body.path).toBe('/api/v1/payments');
    expect(Date.parse(body.timestamp)).not.toBeNaN();
  });

  it('formats ValidationPipe BadRequestException with VALIDATION_ERROR code and details array', () => {
    const filter = new SafeHttpExceptionFilter();
    const { host, status, json } = createHost('/api/v1/users');

    filter.catch(
      new BadRequestException({
        statusCode: 400,
        message: ['phoneNumber must be longer than or equal to 10 characters'],
        error: 'Bad Request',
      }),
      host,
    );

    expect(status).toHaveBeenCalledWith(400);
    const body = json.mock.calls[0][0] as SafeErrorResponse;
    expect(body.success).toBe(false);
    expect(body.error.code).toBe(DomainErrorCode.VALIDATION_ERROR);
    expect(body.error.message).toBe('Validation failed');
    expect(body.error.details).toEqual([
      'phoneNumber must be longer than or equal to 10 characters',
    ]);
  });

  it('maps Prisma P2002 unique constraint violation to 409 Conflict without leaking SQL', () => {
    const filter = new SafeHttpExceptionFilter();
    const { host, status, json } = createHost('/api/v1/payments');

    filter.catch(
      { code: 'P2002', message: 'Unique constraint failed on idempotency_key' },
      host,
    );

    expect(status).toHaveBeenCalledWith(409);
    const body = json.mock.calls[0][0] as SafeErrorResponse;
    expect(body.success).toBe(false);
    expect(body.error.code).toBe(DomainErrorCode.DATABASE_CONFLICT);
    expect(JSON.stringify(body)).not.toContain('idempotency_key');
  });

  it('maps Prisma P2025 record not found error to 404 Not Found', () => {
    const filter = new SafeHttpExceptionFilter();
    const { host, status, json } = createHost('/api/v1/billers/999');

    filter.catch({ code: 'P2025', message: 'Record to update not found' }, host);

    expect(status).toHaveBeenCalledWith(404);
    const body = json.mock.calls[0][0] as SafeErrorResponse;
    expect(body.success).toBe(false);
    expect(body.error.code).toBe(DomainErrorCode.RESOURCE_NOT_FOUND);
  });

  it('returns generic 500 JSON without leaking credentials or stack traces for unexpected errors', () => {
    const filter = new SafeHttpExceptionFilter();
    const { host, status, json } = createHost('/api/v1/payments');

    filter.catch(
      new Error('fatal: postgresql://paylink_user:top_secret@db:5432/paylink'),
      host,
    );

    expect(status).toHaveBeenCalledWith(500);
    const body = json.mock.calls[0][0] as SafeErrorResponse;
    expect(body.success).toBe(false);
    expect(body.error.code).toBe(DomainErrorCode.INTERNAL_ERROR);
    expect(JSON.stringify(body)).not.toContain('top_secret');
    expect(JSON.stringify(body)).not.toContain('postgresql://');
  });
});
