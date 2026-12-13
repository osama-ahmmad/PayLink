import { NotImplementedException } from '@nestjs/common';
import { FeeType } from '../../../common/enums/domain.enums.js';
import { DomainErrorCode } from '../../../common/exceptions/domain.exception.js';
import { Prisma } from '../../../generated/prisma/client.js';
import type { PrismaService } from '../../../prisma/prisma.service.js';
import type { BillersService } from '../../biller-management/billers/billers.service.js';
import type { AuditService } from '../../supporting/audit/audit.service.js';
import type { PromotionsService } from '../../supporting/promotions/promotions.service.js';
import { FeesService } from './fees.service.js';
import {
  FixedFeeStrategy,
  PercentageFeeStrategy,
  PromoZeroFeeStrategy,
  TieredFeeStrategy,
} from './strategies/fee-strategies.js';

function createMockFeesDeps() {
  const txMock = {
    biller: { findUnique: vi.fn() },
    feeConfiguration: {
      findFirst: vi.fn(),
      findMany: vi.fn(),
      create: vi.fn(),
    },
    promotion: {
      findFirst: vi.fn(),
    },
  };

  const prismaMock = {
    ...txMock,
    runInTransaction: vi.fn(
      async <T>(op: (tx: typeof txMock) => Promise<T>): Promise<T> =>
        op(txMock),
    ),
  };

  const billersMock = {};
  const promotionsMock = {
    findActivePromotionForBiller: vi.fn().mockResolvedValue(null),
  };
  const auditMock = {
    record: vi.fn().mockResolvedValue(undefined),
  };

  const service = new FeesService(
    prismaMock as unknown as PrismaService,
    billersMock as unknown as BillersService,
    promotionsMock as unknown as PromotionsService,
    auditMock as unknown as AuditService,
  );

  return { service, prismaMock, txMock, promotionsMock };
}

describe('Fee Strategies & FeesService', () => {
  describe('Strategy classes (BR-FEE-01..04, DEC-01)', () => {
    it('FixedFeeStrategy returns exact fixed fee (Electricity/Water 2.50 EGP)', () => {
      const strategy = new FixedFeeStrategy('2.50');
      expect(strategy.calculate('350.00')).toBe('2.50');
      expect(strategy.calculate('5.00')).toBe('2.50');
    });

    it('PercentageFeeStrategy divides percentage points by 100 with ROUND_HALF_UP and enforces minFee', () => {
      const strategy = new PercentageFeeStrategy('1.50', '1.00');
      // 50.00 * 1.5% = 0.75 -> minFee 1.00
      expect(strategy.calculate('50.00')).toBe('1.00');
      // 350.00 * 1.5% = 5.25
      expect(strategy.calculate('350.00')).toBe('5.25');
      // 100.34 * 1.5% = 1.5051 -> ROUND_HALF_UP = 1.51
      expect(strategy.calculate('100.34')).toBe('1.51');
      // 100.33 * 1.5% = 1.50495 -> ROUND_HALF_UP = 1.50
      expect(strategy.calculate('100.33')).toBe('1.50');
      // Exact half-way: 67.00 * 1.5% = 1.005 -> ROUND_HALF_UP = 1.01
      expect(strategy.calculate('67.00')).toBe('1.01');
    });

    it('TieredFeeStrategy applies low fee at/below threshold and high fee above threshold (NetCo 2/4 EGP)', () => {
      const strategy = new TieredFeeStrategy('200.00', '2.00', '4.00');
      expect(strategy.calculate('199.99')).toBe('2.00');
      expect(strategy.calculate('200.00')).toBe('2.00');
      expect(strategy.calculate('200.01')).toBe('4.00');
    });

    it('PromoZeroFeeStrategy returns 0.00 EGP override', () => {
      const strategy = new PromoZeroFeeStrategy();
      expect(strategy.calculate('500.00')).toBe('0.00');
    });
  });

  describe('FeesService.calculateFeeBreakdown', () => {
    it('calculates fixed fee and 40% agent commission (UC-02: 500 EGP + 2.50 fee -> 1.00 commission)', async () => {
      const { service, prismaMock } = createMockFeesDeps();
      const now = new Date('2026-12-07T10:00:00.000Z');

      prismaMock.feeConfiguration.findFirst.mockResolvedValue({
        id: 1n,
        billerId: 10n,
        feeType: FeeType.FIXED,
        fixedAmount: new Prisma.Decimal('2.50'),
        percentageRate: null,
        minFee: null,
        tierThreshold: null,
        tierLowFee: null,
        tierHighFee: null,
        createdAt: now,
        updatedAt: now,
      });
      prismaMock.promotion.findFirst.mockResolvedValue(null);

      const customerBreakdown = await service.calculateFeeBreakdown(
        10n,
        '500.00',
        false,
      );
      expect(customerBreakdown).toEqual({
        billAmount: '500.00',
        serviceFee: '2.50',
        agentCommission: '0.00',
        totalAmount: '502.50',
        promoApplied: false,
      });

      const agentBreakdown = await service.calculateFeeBreakdown(
        10n,
        '500.00',
        true,
      );
      expect(agentBreakdown).toEqual({
        billAmount: '500.00',
        serviceFee: '2.50',
        agentCommission: '1.00',
        totalAmount: '502.50',
        promoApplied: false,
      });
    });

    it('overrides fee and agent commission to 0.00 EGP when an active promotion exists (BR-FEE-04, BR-FEE-05)', async () => {
      const { service, prismaMock, promotionsMock } = createMockFeesDeps();
      const now = new Date('2026-12-07T10:00:00.000Z');

      prismaMock.feeConfiguration.findFirst.mockResolvedValue({
        id: 2n,
        billerId: 20n,
        feeType: FeeType.PERCENTAGE,
        fixedAmount: null,
        percentageRate: new Prisma.Decimal('1.50'),
        minFee: new Prisma.Decimal('1.00'),
        tierThreshold: null,
        tierLowFee: null,
        tierHighFee: null,
        createdAt: now,
        updatedAt: now,
      });
      promotionsMock.findActivePromotionForBiller.mockResolvedValue({
        id: 5n,
        billerId: 20n,
        isPromoActive: true,
        promoFeeOverride: '0.00',
        promoStartsAt: new Date('2026-12-07T00:00:00.000Z'),
        promoEndsAt: new Date('2026-12-08T00:00:00.000Z'),
      });

      const breakdown = await service.calculateFeeBreakdown(
        20n,
        '350.00',
        true,
        now,
      );
      expect(breakdown).toEqual({
        billAmount: '350.00',
        serviceFee: '0.00',
        agentCommission: '0.00',
        totalAmount: '350.00',
        promoApplied: true,
      });
      expect(promotionsMock.findActivePromotionForBiller).toHaveBeenCalledWith(
        20n,
        now,
        undefined,
      );
      expect(prismaMock.promotion.findFirst).not.toHaveBeenCalled();
    });

    it('delegates strictly to PromotionsService public contract without any direct Prisma promotion fallback', async () => {
      const { service, prismaMock, promotionsMock } = createMockFeesDeps();
      const now = new Date('2026-12-07T10:00:00.000Z');

      prismaMock.feeConfiguration.findFirst.mockResolvedValue({
        id: 3n,
        billerId: 30n,
        feeType: FeeType.TIERED,
        fixedAmount: null,
        percentageRate: null,
        minFee: null,
        tierThreshold: new Prisma.Decimal('200.00'),
        tierLowFee: new Prisma.Decimal('2.00'),
        tierHighFee: new Prisma.Decimal('4.00'),
        createdAt: now,
        updatedAt: now,
      });
      promotionsMock.findActivePromotionForBiller.mockResolvedValue(null);

      const breakdown = await service.calculateFeeBreakdown(
        30n,
        '250.00',
        true,
        now,
      );
      expect(breakdown).toEqual({
        billAmount: '250.00',
        serviceFee: '4.00',
        agentCommission: '1.60',
        totalAmount: '254.00',
        promoApplied: false,
      });
      expect(prismaMock.promotion.findFirst).not.toHaveBeenCalled();

      promotionsMock.findActivePromotionForBiller.mockRejectedValueOnce(
        new NotImplementedException('Unexpected failure'),
      );
      await expect(
        service.calculateFeeBreakdown(30n, '250.00', true, now),
      ).rejects.toBeInstanceOf(NotImplementedException);
      expect(prismaMock.promotion.findFirst).not.toHaveBeenCalled();
    });
  });

  describe('FeesService.upsertFeeConfiguration', () => {
    it('appends a new FeeConfiguration version preserving historical configurations', async () => {
      const { service, txMock } = createMockFeesDeps();
      const now = new Date('2026-12-07T12:00:00.000Z');

      txMock.biller.findUnique.mockResolvedValue({
        id: 10n,
        code: 'TOPUPNET',
        name: 'TopUpNet',
      });
      txMock.feeConfiguration.findFirst.mockResolvedValue(null);
      txMock.feeConfiguration.create.mockResolvedValue({
        id: 55n,
        billerId: 10n,
        feeType: FeeType.PERCENTAGE,
        fixedAmount: null,
        percentageRate: new Prisma.Decimal('1.50'),
        minFee: new Prisma.Decimal('1.00'),
        tierThreshold: null,
        tierLowFee: null,
        tierHighFee: null,
        createdAt: now,
        updatedAt: now,
        biller: { code: 'TOPUPNET', name: 'TopUpNet' },
      });

      const saved = await service.upsertFeeConfiguration(
        {
          billerId: '10',
          feeType: FeeType.PERCENTAGE,
          percentageRate: '1.50',
          minFee: '1.00',
        },
        1n,
      );

      expect(saved.id).toBe(55n);
      expect(saved.percentageRate).toBe('1.50');
      expect(saved.minFee).toBe('1.00');
      expect(txMock.feeConfiguration.create).toHaveBeenCalledTimes(1);
    });

    it('rejects mismatched or invalid fee configuration fields', async () => {
      const { service } = createMockFeesDeps();

      await expect(
        service.upsertFeeConfiguration(
          {
            billerId: '10',
            feeType: FeeType.FIXED,
            fixedAmount: '2.50',
            percentageRate: '1.50',
          },
          1n,
        ),
      ).rejects.toMatchObject({ code: DomainErrorCode.VALIDATION_ERROR });

      await expect(
        service.upsertFeeConfiguration(
          {
            billerId: '10',
            feeType: FeeType.PERCENTAGE,
            percentageRate: '101.00',
          },
          1n,
        ),
      ).rejects.toMatchObject({ code: DomainErrorCode.VALIDATION_ERROR });

      await expect(
        service.upsertFeeConfiguration(
          {
            billerId: '10',
            feeType: FeeType.TIERED,
            tierThreshold: '0.00',
            tierLowFee: '2.00',
            tierHighFee: '4.00',
          },
          1n,
        ),
      ).rejects.toMatchObject({ code: DomainErrorCode.VALIDATION_ERROR });
    });
  });
});
