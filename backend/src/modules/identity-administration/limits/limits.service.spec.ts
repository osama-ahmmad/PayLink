import { HttpStatus } from '@nestjs/common';
import { vi } from 'vitest';
import { VerificationTier } from '../../../common/enums/domain.enums.js';
import {
  DomainErrorCode,
  DomainException,
} from '../../../common/exceptions/domain.exception.js';
import { Prisma } from '../../../generated/prisma/client.js';
import type { PrismaService } from '../../../prisma/prisma.service.js';
import type { AuditService } from '../../supporting/audit/audit.service.js';
import { LimitsService } from './limits.service.js';

describe('LimitsService', () => {
  function createHarness() {
    const tx = {
      limitConfiguration: {
        findUnique: vi.fn(),
        findMany: vi.fn(),
        upsert: vi.fn(),
      },
    };

    const prisma = {
      ...tx,
      runInTransaction: vi.fn(
        async <T>(op: (client: typeof tx) => Promise<T>): Promise<T> => op(tx),
      ),
    } as unknown as PrismaService;

    const auditService = {
      record: vi.fn().mockResolvedValue(undefined),
    } as unknown as AuditService & { record: ReturnType<typeof vi.fn> };

    const service = new LimitsService(prisma, auditService);
    return { service, tx, auditService };
  }

  it('returns documented BR-PAY-01 / BR-PAY-02 baseline limits when DB has no overrides', async () => {
    const { service, tx } = createHarness();
    tx.limitConfiguration.findUnique.mockResolvedValue(null);
    tx.limitConfiguration.findMany.mockResolvedValue([]);

    await expect(service.getTierLimit(VerificationTier.BASIC)).resolves.toEqual(
      {
        verificationTier: VerificationTier.BASIC,
        dailyPaymentLimit: '5000.00',
        minSinglePayment: '5.00',
        maxSinglePayment: '10000.00',
      },
    );

    await expect(
      service.getTierLimit(VerificationTier.VERIFIED),
    ).resolves.toEqual({
      verificationTier: VerificationTier.VERIFIED,
      dailyPaymentLimit: '30000.00',
      minSinglePayment: '5.00',
      maxSinglePayment: '10000.00',
    });

    const all = await service.listAllTierLimits();
    expect(all).toHaveLength(2);
    expect(all[0].verificationTier).toBe(VerificationTier.BASIC);
    expect(all[1].verificationTier).toBe(VerificationTier.VERIFIED);
  });

  it('updates tier limit with exact Decimal values and records audit log', async () => {
    const { service, tx, auditService } = createHarness();
    tx.limitConfiguration.findUnique.mockResolvedValue(null);
    tx.limitConfiguration.upsert.mockResolvedValue({
      id: 1n,
      verificationTier: VerificationTier.BASIC,
      dailyPaymentLimit: new Prisma.Decimal('7500.50'),
      minSinglePayment: new Prisma.Decimal('10.00'),
      maxSinglePayment: new Prisma.Decimal('5000.00'),
    });

    const updated = await service.updateTierLimit(
      {
        verificationTier: VerificationTier.BASIC,
        dailyPaymentLimit: '7500.5',
        minSinglePayment: '10',
        maxSinglePayment: '5000.00',
      },
      1n,
    );

    expect(updated).toEqual({
      verificationTier: VerificationTier.BASIC,
      dailyPaymentLimit: '7500.50',
      minSinglePayment: '10.00',
      maxSinglePayment: '5000.00',
    });
    expect(auditService.record).toHaveBeenCalledTimes(1);
  });

  it('rejects zero/negative limits or maxSinglePayment < minSinglePayment', async () => {
    const { service, tx } = createHarness();
    tx.limitConfiguration.findUnique.mockResolvedValue(null);

    try {
      await service.updateTierLimit(
        {
          verificationTier: VerificationTier.BASIC,
          dailyPaymentLimit: '0.00',
        },
        1n,
      );
      expect.unreachable('Expected updateTierLimit to throw');
    } catch (error) {
      expect(error).toBeInstanceOf(DomainException);
      expect((error as DomainException).code).toBe(
        DomainErrorCode.VALIDATION_ERROR,
      );
      expect((error as DomainException).getStatus()).toBe(
        HttpStatus.BAD_REQUEST,
      );
    }

    await expect(
      service.updateTierLimit(
        {
          verificationTier: VerificationTier.BASIC,
          dailyPaymentLimit: '5000.00',
          minSinglePayment: '0.00',
        },
        1n,
      ),
    ).rejects.toMatchObject({
      code: DomainErrorCode.VALIDATION_ERROR,
    });

    await expect(
      service.updateTierLimit(
        {
          verificationTier: VerificationTier.BASIC,
          dailyPaymentLimit: '5000.00',
          minSinglePayment: '500.00',
          maxSinglePayment: '499.99',
        },
        1n,
      ),
    ).rejects.toMatchObject({
      code: DomainErrorCode.VALIDATION_ERROR,
    });
  });

  it('enforces single-payment and rolling 24h Decimal boundaries without floating-point drift', async () => {
    const { service, tx } = createHarness();
    tx.limitConfiguration.findUnique.mockResolvedValue(null);

    // Lower boundary: 4.99 rejected, 5.00 accepted
    try {
      await service.assertPaymentWithinLimits({
        verificationTier: VerificationTier.BASIC,
        amount: '4.99',
      });
      expect.unreachable('Expected assertPaymentWithinLimits to throw');
    } catch (error) {
      expect(error).toBeInstanceOf(DomainException);
      expect((error as DomainException).code).toBe(
        DomainErrorCode.LIMIT_EXCEEDED,
      );
      expect((error as DomainException).getStatus()).toBe(
        HttpStatus.UNPROCESSABLE_ENTITY,
      );
    }

    await expect(
      service.assertPaymentWithinLimits({
        verificationTier: VerificationTier.BASIC,
        amount: '5.00',
      }),
    ).resolves.toBeDefined();

    // Upper single boundary: 10000.00 accepted, 10000.01 rejected
    await expect(
      service.assertPaymentWithinLimits({
        verificationTier: VerificationTier.VERIFIED,
        amount: '10000.00',
        rolling24hTotal: '20000.00',
      }),
    ).resolves.toBeDefined();

    await expect(
      service.assertPaymentWithinLimits({
        verificationTier: VerificationTier.VERIFIED,
        amount: '10000.01',
      }),
    ).rejects.toMatchObject({
      code: DomainErrorCode.LIMIT_EXCEEDED,
    });

    // Exact piaster precision: 4800.10 + 199.90 = 5000.00 (OK), + 199.91 = 5000.01 (REJECTED)
    await expect(
      service.assertPaymentWithinLimits({
        verificationTier: VerificationTier.BASIC,
        amount: '199.90',
        rolling24hTotal: '4800.10',
      }),
    ).resolves.toBeDefined();

    await expect(
      service.assertPaymentWithinLimits({
        verificationTier: VerificationTier.BASIC,
        amount: '199.91',
        rolling24hTotal: '4800.10',
      }),
    ).rejects.toMatchObject({
      code: DomainErrorCode.LIMIT_EXCEEDED,
    });
  });
});
