import { HttpStatus } from '@nestjs/common';
import { DomainErrorCode } from '../../../../common/exceptions/domain.exception.js';
import { Prisma } from '../../../../generated/prisma/client.js';
import {
  MAX_AUDIT_STATE_BYTES,
  isSensitiveAuditKey,
  parseAuditDateRange,
  redactSensitiveAuditString,
  sanitizeAuditStatePayload,
  sanitizeOptionalAuditText,
  validateAuditAction,
  validateAuditEntityType,
  validatePositiveAuditBigInt,
} from './audit-sanitizer.util.js';

describe('audit-sanitizer.util', () => {
  it('classifies sensitive keys accurately while allowing safe fields like cardLast4 and documentType', () => {
    expect(isSensitiveAuditKey('password')).toBe(true);
    expect(isSensitiveAuditKey('password_hash')).toBe(true);
    expect(isSensitiveAuditKey('jwt')).toBe(true);
    expect(isSensitiveAuditKey('otpHash')).toBe(true);
    expect(isSensitiveAuditKey('webhook_secret')).toBe(true);
    expect(isSensitiveAuditKey('documentReference')).toBe(true);
    expect(isSensitiveAuditKey('national_id')).toBe(true);

    expect(isSensitiveAuditKey('cardLast4')).toBe(false);
    expect(isSensitiveAuditKey('documentType')).toBe(false);
    expect(isSensitiveAuditKey('idempotencyKey')).toBe(false);
    expect(isSensitiveAuditKey('status')).toBe(false);
  });

  it('handles Prisma.Decimal, nested arrays, non-plain class instances, invalid Dates, and depth bounds safely', () => {
    class FakePrismaDelegate {
      internal = 'should-not-serialize';
    }

    const deep = { a: { b: { c: { d: { e: { f: { g: 'too-deep' } } } } } } };

    const result = sanitizeAuditStatePayload(
      {
        amount: new Prisma.Decimal('352.50'),
        badDate: new Date('not-a-date'),
        nestedList: [{ token: 'secret', ok: true }, undefined],
        delegate: new FakePrismaDelegate(),
        deep,
      },
      'afterState',
    );

    expect(result).toEqual({
      amount: '352.5',
      badDate: '[Invalid Date]',
      nestedList: [{ token: '[REDACTED]', ok: true }, '[Unsupported]'],
      delegate: '[UnsupportedObject]',
      deep: { a: { b: { c: { d: { e: '[MaxDepthExceeded]' } } } } },
    });
  });

  it('rejects non-plain root objects and oversized UTF-8 payloads', () => {
    expect(() =>
      sanitizeAuditStatePayload(
        ['not', 'a', 'record'] as unknown as Record<string, unknown>,
        'beforeState',
      ),
    ).toThrow(
      expect.objectContaining({
        code: DomainErrorCode.VALIDATION_ERROR,
        status: HttpStatus.BAD_REQUEST,
      }),
    );

    expect(() =>
      sanitizeAuditStatePayload(
        { blob: 'x'.repeat(MAX_AUDIT_STATE_BYTES + 1) },
        'afterState',
      ),
    ).toThrow(
      expect.objectContaining({
        code: DomainErrorCode.VALIDATION_ERROR,
        status: HttpStatus.BAD_REQUEST,
      }),
    );
  });

  it('redacts Bearer tokens and base64 data URIs in text fields and enforces text length bounds', () => {
    expect(redactSensitiveAuditString('Bearer super.secret.value')).toBe(
      '[REDACTED]',
    );
    expect(
      redactSensitiveAuditString('data:application/pdf;base64,JVBERi0xLjQ='),
    ).toBe('[REDACTED]');
    expect(sanitizeOptionalAuditText('   ', 'rationale', 100)).toBeNull();
    expect(() =>
      sanitizeOptionalAuditText('a'.repeat(101), 'rationale', 100),
    ).toThrow(
      expect.objectContaining({
        code: DomainErrorCode.VALIDATION_ERROR,
        status: HttpStatus.BAD_REQUEST,
      }),
    );
  });

  it('validates entityType, positive BigInt bounds, actions, and date ranges', () => {
    expect(validateAuditEntityType('Payment')).toBe('Payment');
    expect(validatePositiveAuditBigInt(1n, 'entityId')).toBe(1n);
    expect(validateAuditAction('PAYMENT_COMPLETED')).toBe('PAYMENT_COMPLETED');

    expect(() =>
      validatePositiveAuditBigInt(9223372036854775808n, 'entityId'),
    ).toThrow();
    expect(() => validateAuditAction('lowercase action')).toThrow();
    expect(() => parseAuditDateRange('not-a-date', undefined)).toThrow();
  });
});
