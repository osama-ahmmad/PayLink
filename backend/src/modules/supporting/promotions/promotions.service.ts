import { HttpStatus, Injectable } from '@nestjs/common';
import { ActorType } from '../../../common/enums/domain.enums.js';
import {
  DomainErrorCode,
  DomainException,
} from '../../../common/exceptions/domain.exception.js';
import {
  buildPaginatedResult,
  DECIMAL_AMOUNT_PATTERN,
  type PaginatedResult,
} from '../../../common/types/shared-contracts.interface.js';
import { toMoneyString } from '../../../common/utils/serialization.util.js';
import { Prisma } from '../../../generated/prisma/client.js';
import { PrismaService } from '../../../prisma/prisma.service.js';
import type { PrismaTransactionClient } from '../../../prisma/prisma.types.js';
import { BillersService } from '../../biller-management/billers/billers.service.js';
import { AuditService } from '../audit/audit.service.js';
import type {
  ActivePromotionDto,
  ConfigurePromotionDto,
  ListPromotionsQueryDto,
  PromotionResponseDto,
} from './dto/promotion.dto.js';

type DbClient = PrismaService | PrismaTransactionClient;

function parseUtcDate(raw: string, fieldName: string): Date {
  const parsed = new Date(raw);
  if (Number.isNaN(parsed.getTime())) {
    throw new DomainException(
      DomainErrorCode.VALIDATION_ERROR,
      `${fieldName} must be a valid ISO-8601 UTC timestamp`,
      HttpStatus.BAD_REQUEST,
    );
  }
  return parsed;
}

function mapActivePromotion(row: {
  readonly id: bigint;
  readonly billerId: bigint;
  readonly isPromoActive: boolean;
  readonly promoFeeOverride: Prisma.Decimal;
  readonly promoStartsAt: Date;
  readonly promoEndsAt: Date;
}): ActivePromotionDto {
  return {
    id: row.id,
    billerId: row.billerId,
    isPromoActive: row.isPromoActive,
    promoFeeOverride: toMoneyString(row.promoFeeOverride),
    promoStartsAt: row.promoStartsAt,
    promoEndsAt: row.promoEndsAt,
  };
}

function mapPromotionResponse(row: {
  readonly id: bigint;
  readonly billerId: bigint;
  readonly isPromoActive: boolean;
  readonly promoFeeOverride: Prisma.Decimal;
  readonly promoStartsAt: Date;
  readonly promoEndsAt: Date;
  readonly createdAt: Date;
  readonly updatedAt: Date;
  readonly biller?: {
    readonly code: string;
    readonly name: string;
  };
}): PromotionResponseDto {
  return {
    ...mapActivePromotion(row),
    ...(row.biller
      ? { billerCode: row.biller.code, billerName: row.biller.name }
      : {}),
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

/**
 * Promotions domain service (FR-16, FR-24, US-31, BR-FEE-04, APR-08).
 *
 * Primary model: `promotions`.
 * Separated from `Biller` and `FeeConfiguration` per approved database design (APR-08).
 *
 * Boundary & Overlap Notes (pending final team confirmation under DEC-10):
 * - All promotion windows are stored and evaluated in UTC (`TIMESTAMPTZ`, ASM-08).
 * - Active window evaluation uses half-open interval `[promoStartsAt, promoEndsAt)`:
 *   `promoStartsAt <= at` AND `promoEndsAt > at`.
 * - Multiple/overlapping active promotions per biller are permitted by schema (`DEC-10`);
 *   when more than one matches, the most recently created active promotion is selected
 *   deterministically (`orderBy: [{ createdAt: 'desc' }, { id: 'desc' }]`).
 */
@Injectable()
export class PromotionsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly billersService: BillersService,
    private readonly auditService: AuditService,
  ) {}

  /**
   * Public contract consumed by `FeesService` to check whether a biller has an
   * active promotional fee override at UTC timestamp `at` (FR-16, US-31, BR-FEE-04).
   */
  async findActivePromotionForBiller(
    billerId: bigint,
    at: Date,
    tx?: PrismaTransactionClient,
  ): Promise<ActivePromotionDto | null> {
    if (billerId <= 0n) {
      throw new DomainException(
        DomainErrorCode.VALIDATION_ERROR,
        'billerId must be a positive integer',
        HttpStatus.BAD_REQUEST,
      );
    }

    if (!(at instanceof Date) || Number.isNaN(at.getTime())) {
      throw new DomainException(
        DomainErrorCode.VALIDATION_ERROR,
        'Evaluation timestamp "at" must be a valid Date',
        HttpStatus.BAD_REQUEST,
      );
    }

    const db: DbClient = tx ?? this.prisma;
    const active = await db.promotion.findFirst({
      where: {
        billerId,
        isPromoActive: true,
        promoStartsAt: { lte: at },
        promoEndsAt: { gt: at },
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    });

    return active ? mapActivePromotion(active) : null;
  }

  /**
   * Admin-only promotion configuration (FR-16, FR-24, US-31, APR-08, FR-25).
   *
   * - Validates target biller exists and is ACTIVE strictly via `BillersService.getActiveBillerOrThrow`
   *   (no private cross-module queries on `billers`).
   * - Validates `promoFeeOverride >= 0.00` (exact Decimal) and `promoEndsAt > promoStartsAt`.
   * - Persists the promotion and records an immutable `AuditLog` atomically inside a transaction.
   */
  async configurePromotion(
    dto: ConfigurePromotionDto,
    actorUserId: bigint,
    ipAddress?: string | null,
  ): Promise<PromotionResponseDto> {
    const billerId = BigInt(dto.billerId);
    const trimmedOverride = dto.promoFeeOverride.trim();
    if (!DECIMAL_AMOUNT_PATTERN.test(trimmedOverride)) {
      throw new DomainException(
        DomainErrorCode.VALIDATION_ERROR,
        'promoFeeOverride must be a valid non-negative decimal with up to 2 decimal places',
        HttpStatus.BAD_REQUEST,
      );
    }

    const overrideDecimal = new Prisma.Decimal(trimmedOverride);
    if (overrideDecimal.lt(0)) {
      throw new DomainException(
        DomainErrorCode.VALIDATION_ERROR,
        'promoFeeOverride must not be negative',
        HttpStatus.BAD_REQUEST,
      );
    }
    const normalizedOverride = toMoneyString(overrideDecimal);

    const promoStartsAt = parseUtcDate(dto.promoStartsAt, 'promoStartsAt');
    const promoEndsAt = parseUtcDate(dto.promoEndsAt, 'promoEndsAt');

    if (promoEndsAt.getTime() <= promoStartsAt.getTime()) {
      throw new DomainException(
        DomainErrorCode.VALIDATION_ERROR,
        'promoEndsAt must be strictly after promoStartsAt',
        HttpStatus.BAD_REQUEST,
      );
    }

    return this.prisma.runInTransaction(async (tx) => {
      const biller = await this.billersService.getActiveBillerOrThrow(
        billerId,
        tx,
      );

      const created = await tx.promotion.create({
        data: {
          billerId: biller.id,
          isPromoActive: dto.isPromoActive,
          promoFeeOverride: new Prisma.Decimal(normalizedOverride),
          promoStartsAt,
          promoEndsAt,
        },
        include: {
          biller: {
            select: { code: true, name: true },
          },
        },
      });

      const response = mapPromotionResponse(created);

      await this.auditService.record(
        {
          actorUserId,
          actorType: ActorType.ADMIN,
          action: 'PROMOTION_CONFIGURED',
          entityType: 'Promotion',
          entityId: created.id,
          beforeState: null,
          afterState: {
            id: response.id.toString(),
            billerId: response.billerId.toString(),
            billerCode: biller.code,
            isPromoActive: response.isPromoActive,
            promoFeeOverride: response.promoFeeOverride,
            promoStartsAt: response.promoStartsAt.toISOString(),
            promoEndsAt: response.promoEndsAt.toISOString(),
          },
          rationale: `Configured promotion for biller ${biller.code} (${response.promoStartsAt.toISOString()} to ${response.promoEndsAt.toISOString()})`,
          ipAddress: ipAddress ?? null,
        },
        tx,
      );

      return response;
    });
  }

  /**
   * Paginated Admin directory of configured promotions.
   */
  async listPromotions(
    query: ListPromotionsQueryDto,
  ): Promise<PaginatedResult<PromotionResponseDto>> {
    const page = query.page ?? 1;
    const limit = query.limit ?? 20;
    const where: Prisma.PromotionWhereInput = {
      ...(query.billerId ? { billerId: BigInt(query.billerId) } : {}),
      ...(query.isPromoActive !== undefined
        ? { isPromoActive: query.isPromoActive }
        : {}),
    };

    const skip = (page - 1) * limit;

    const [rows, totalItems] = await Promise.all([
      this.prisma.promotion.findMany({
        where,
        include: {
          biller: {
            select: { code: true, name: true },
          },
        },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip,
        take: limit,
      }),
      this.prisma.promotion.count({ where }),
    ]);

    return buildPaginatedResult(
      rows.map(mapPromotionResponse),
      totalItems,
      page,
      limit,
    );
  }

  /**
   * Lists all promotions configured for a specific biller (Admin).
   * Validates biller existence via `BillersService.findById`.
   */
  async listPromotionsForBiller(
    billerId: bigint,
  ): Promise<PromotionResponseDto[]> {
    const biller = await this.billersService.findById(billerId);
    if (!biller) {
      throw new DomainException(
        DomainErrorCode.RESOURCE_NOT_FOUND,
        `Biller ${billerId.toString()} was not found`,
        HttpStatus.NOT_FOUND,
      );
    }

    const rows = await this.prisma.promotion.findMany({
      where: { billerId },
      include: {
        biller: {
          select: { code: true, name: true },
        },
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    });

    return rows.map(mapPromotionResponse);
  }
}
