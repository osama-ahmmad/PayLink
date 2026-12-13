import { HttpStatus } from '@nestjs/common';
import {
  ActorType,
  BillerProtocol,
  BillerStatus,
} from '../../../common/enums/domain.enums.js';
import {
  DomainErrorCode,
  DomainException,
} from '../../../common/exceptions/domain.exception.js';
import { Prisma } from '../../../generated/prisma/client.js';
import type { PrismaService } from '../../../prisma/prisma.service.js';
import type { BillersService } from '../../biller-management/billers/billers.service.js';
import type { AuditService } from '../audit/audit.service.js';
import { PromotionsService } from './promotions.service.js';

function createMockPromotionsDeps() {
  const txMock = {
    promotion: {
      findFirst: vi.fn(),
      findMany: vi.fn(),
      count: vi.fn(),
      create: vi.fn(),
    },
  };

  const prismaMock = {
    ...txMock,
    runInTransaction: vi.fn(
      async <T>(op: (tx: typeof txMock) => Promise<T>): Promise<T> =>
        op(txMock),
    ),
  };

  const billersMock = {
    getActiveBillerOrThrow: vi.fn(),
    findById: vi.fn(),
  };

  const auditMock = {
    record: vi.fn().mockResolvedValue(undefined),
  };

  const service = new PromotionsService(
    prismaMock as unknown as PrismaService,
    billersMock as unknown as BillersService,
    auditMock as unknown as AuditService,
  );

  return { service, prismaMock, txMock, billersMock, auditMock };
}

describe('PromotionsService (TDD — active promotion selection & configuration)', () => {
  describe('findActivePromotionForBiller', () => {
    it('returns the matching active promotion when biller and UTC window [promoStartsAt, promoEndsAt) match', async () => {
      const { service, prismaMock } = createMockPromotionsDeps();
      const at = new Date('2026-12-15T12:00:00.000Z');
      const startsAt = new Date('2026-12-15T00:00:00.000Z');
      const endsAt = new Date('2026-12-16T00:00:00.000Z');
      const createdAt = new Date('2026-12-13T10:00:00.000Z');

      prismaMock.promotion.findFirst.mockResolvedValue({
        id: 42n,
        billerId: 10n,
        isPromoActive: true,
        promoFeeOverride: new Prisma.Decimal('0.00'),
        promoStartsAt: startsAt,
        promoEndsAt: endsAt,
        createdAt,
        updatedAt: createdAt,
      });

      const active = await service.findActivePromotionForBiller(10n, at);

      expect(active).toEqual({
        id: 42n,
        billerId: 10n,
        isPromoActive: true,
        promoFeeOverride: '0.00',
        promoStartsAt: startsAt,
        promoEndsAt: endsAt,
      });

      expect(prismaMock.promotion.findFirst).toHaveBeenCalledWith({
        where: {
          billerId: 10n,
          isPromoActive: true,
          promoStartsAt: { lte: at },
          promoEndsAt: { gt: at },
        },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      });
    });

    it('returns null when no active promotion matches the biller or time window (other biller, future, expired, or inactive)', async () => {
      const { service, prismaMock } = createMockPromotionsDeps();
      prismaMock.promotion.findFirst.mockResolvedValue(null);

      const at = new Date('2026-12-15T12:00:00.000Z');
      const result = await service.findActivePromotionForBiller(99n, at);

      expect(result).toBeNull();
      expect(prismaMock.promotion.findFirst).toHaveBeenCalledWith({
        where: {
          billerId: 99n,
          isPromoActive: true,
          promoStartsAt: { lte: at },
          promoEndsAt: { gt: at },
        },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      });
    });

    it('uses half-open UTC boundary [promoStartsAt, promoEndsAt): inclusive at exact start, exclusive at exact end', async () => {
      const { service, prismaMock } = createMockPromotionsDeps();
      const startsAt = new Date('2026-12-15T00:00:00.000Z');
      const endsAt = new Date('2026-12-16T00:00:00.000Z');

      prismaMock.promotion.findFirst.mockImplementation(
        async (args: {
          where: {
            billerId: bigint;
            isPromoActive: boolean;
            promoStartsAt: { lte: Date };
            promoEndsAt: { gt: Date };
          };
        }) => {
          const checkAt = args.where.promoStartsAt.lte;
          const matches =
            args.where.billerId === 10n &&
            args.where.isPromoActive === true &&
            startsAt.getTime() <= checkAt.getTime() &&
            endsAt.getTime() > checkAt.getTime();
          if (!matches) {
            return null;
          }
          return {
            id: 1n,
            billerId: 10n,
            isPromoActive: true,
            promoFeeOverride: new Prisma.Decimal('0.00'),
            promoStartsAt: startsAt,
            promoEndsAt: endsAt,
            createdAt: startsAt,
            updatedAt: startsAt,
          };
        },
      );

      // 1ms before start -> ignored
      expect(
        await service.findActivePromotionForBiller(
          10n,
          new Date(startsAt.getTime() - 1),
        ),
      ).toBeNull();

      // Exact start -> active
      expect(
        await service.findActivePromotionForBiller(10n, startsAt),
      ).not.toBeNull();

      // 1ms before end -> active
      expect(
        await service.findActivePromotionForBiller(
          10n,
          new Date(endsAt.getTime() - 1),
        ),
      ).not.toBeNull();

      // Exact end -> expired (ignored)
      expect(
        await service.findActivePromotionForBiller(10n, endsAt),
      ).toBeNull();

      // Different biller during active window -> ignored
      expect(
        await service.findActivePromotionForBiller(20n, startsAt),
      ).toBeNull();
    });

    it('rejects invalid Date objects passed to findActivePromotionForBiller', async () => {
      const { service } = createMockPromotionsDeps();

      await expect(
        service.findActivePromotionForBiller(10n, new Date('invalid-date')),
      ).rejects.toMatchObject({
        code: DomainErrorCode.VALIDATION_ERROR,
      });
    });
  });

  describe('configurePromotion', () => {
    it('validates biller via BillersService.getActiveBillerOrThrow, persists promotion, and records audit inside a transaction', async () => {
      const { service, txMock, billersMock, auditMock } =
        createMockPromotionsDeps();
      const createdAt = new Date('2026-12-13T15:00:00.000Z');
      const startsAt = new Date('2026-12-14T00:00:00.000Z');
      const endsAt = new Date('2026-12-20T00:00:00.000Z');

      billersMock.getActiveBillerOrThrow.mockResolvedValue({
        id: 10n,
        code: 'ELECTROCO',
        name: 'ElectroCo',
        category: 'ELECTRICITY',
        protocol: BillerProtocol.REST_SYNC,
        status: BillerStatus.ACTIVE,
        endpointConfig: {},
        serviceSchemas: [],
      });

      txMock.promotion.create.mockResolvedValue({
        id: 77n,
        billerId: 10n,
        isPromoActive: true,
        promoFeeOverride: new Prisma.Decimal('0.00'),
        promoStartsAt: startsAt,
        promoEndsAt: endsAt,
        createdAt,
        updatedAt: createdAt,
        biller: { code: 'ELECTROCO', name: 'ElectroCo' },
      });

      const saved = await service.configurePromotion(
        {
          billerId: '10',
          isPromoActive: true,
          promoFeeOverride: '0.00',
          promoStartsAt: startsAt.toISOString(),
          promoEndsAt: endsAt.toISOString(),
        },
        1n,
        '127.0.0.1',
      );

      expect(billersMock.getActiveBillerOrThrow).toHaveBeenCalledWith(
        10n,
        txMock,
      );
      expect(saved).toEqual({
        id: 77n,
        billerId: 10n,
        billerCode: 'ELECTROCO',
        billerName: 'ElectroCo',
        isPromoActive: true,
        promoFeeOverride: '0.00',
        promoStartsAt: startsAt,
        promoEndsAt: endsAt,
        createdAt,
        updatedAt: createdAt,
      });
      expect(auditMock.record).toHaveBeenCalledWith(
        expect.objectContaining({
          actorUserId: 1n,
          actorType: ActorType.ADMIN,
          action: 'PROMOTION_CONFIGURED',
          entityType: 'Promotion',
          entityId: 77n,
          ipAddress: '127.0.0.1',
        }),
        txMock,
      );
    });

    it('rejects invalid date range where promoEndsAt <= promoStartsAt without touching DB', async () => {
      const { service, prismaMock } = createMockPromotionsDeps();

      await expect(
        service.configurePromotion(
          {
            billerId: '10',
            isPromoActive: true,
            promoFeeOverride: '0.00',
            promoStartsAt: '2026-12-20T00:00:00.000Z',
            promoEndsAt: '2026-12-20T00:00:00.000Z',
          },
          1n,
        ),
      ).rejects.toMatchObject({ code: DomainErrorCode.VALIDATION_ERROR });

      await expect(
        service.configurePromotion(
          {
            billerId: '10',
            isPromoActive: true,
            promoFeeOverride: '0.00',
            promoStartsAt: '2026-12-21T00:00:00.000Z',
            promoEndsAt: '2026-12-20T00:00:00.000Z',
          },
          1n,
        ),
      ).rejects.toMatchObject({ code: DomainErrorCode.VALIDATION_ERROR });

      expect(prismaMock.runInTransaction).not.toHaveBeenCalled();
    });

    it('propagates 404 RESOURCE_NOT_FOUND and 422 BILLER_DISABLED from BillersService', async () => {
      const { service, billersMock, txMock } = createMockPromotionsDeps();

      billersMock.getActiveBillerOrThrow.mockRejectedValueOnce(
        new DomainException(
          DomainErrorCode.RESOURCE_NOT_FOUND,
          'Biller 999 was not found',
          HttpStatus.NOT_FOUND,
        ),
      );

      await expect(
        service.configurePromotion(
          {
            billerId: '999',
            isPromoActive: true,
            promoFeeOverride: '0.00',
            promoStartsAt: '2026-12-14T00:00:00.000Z',
            promoEndsAt: '2026-12-20T00:00:00.000Z',
          },
          1n,
        ),
      ).rejects.toMatchObject({ code: DomainErrorCode.RESOURCE_NOT_FOUND });

      billersMock.getActiveBillerOrThrow.mockRejectedValueOnce(
        new DomainException(
          DomainErrorCode.BILLER_DISABLED,
          'Biller "OLDCO" is currently disabled',
          HttpStatus.UNPROCESSABLE_ENTITY,
        ),
      );

      await expect(
        service.configurePromotion(
          {
            billerId: '11',
            isPromoActive: true,
            promoFeeOverride: '0.00',
            promoStartsAt: '2026-12-14T00:00:00.000Z',
            promoEndsAt: '2026-12-20T00:00:00.000Z',
          },
          1n,
        ),
      ).rejects.toMatchObject({ code: DomainErrorCode.BILLER_DISABLED });

      expect(txMock.promotion.create).not.toHaveBeenCalled();
    });
  });
});
