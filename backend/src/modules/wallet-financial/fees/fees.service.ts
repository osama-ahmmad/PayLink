import { HttpStatus, Injectable, NotImplementedException } from '@nestjs/common';
import { ActorType, FeeType } from '../../../common/enums/domain.enums.js';
import {
  DomainErrorCode,
  DomainException,
} from '../../../common/exceptions/domain.exception.js';
import {
  DECIMAL_AMOUNT_PATTERN,
  type DecimalAmountString,
  PERCENTAGE_POINTS_PATTERN,
  type PercentagePointsString,
} from '../../../common/types/shared-contracts.interface.js';
import {
  applyPercentagePoints,
  sumMoneyAmounts,
  toMoneyString,
} from '../../../common/utils/serialization.util.js';
import { Prisma } from '../../../generated/prisma/client.js';
import { PrismaService } from '../../../prisma/prisma.service.js';
import type { PrismaTransactionClient } from '../../../prisma/prisma.types.js';
import { BillersService } from '../../biller-management/billers/billers.service.js';
import { AuditService } from '../../supporting/audit/audit.service.js';
import { PromotionsService } from '../../supporting/promotions/promotions.service.js';
import { recordFinancialAudit } from '../common/safe-supporting.util.js';
import type {
  FeeConfigurationResponseDto,
  UpsertFeeConfigurationDto,
} from './dto/fee-configuration.dto.js';
import type {
  FeeBreakdown,
  FeeStrategy,
} from './interfaces/fee-strategy.interface.js';
import {
  FixedFeeStrategy,
  PercentageFeeStrategy,
  PromoZeroFeeStrategy,
  TieredFeeStrategy,
} from './strategies/fee-strategies.js';

/**
 * Approved agent commission split in explicit percentage points (FR-17, BR-FEE-05, DEC-01).
 */
export const AGENT_COMMISSION_PERCENTAGE_POINTS: PercentagePointsString =
  '40.00';

interface ActivePromotionLike {
  readonly isPromoActive?: boolean;
  readonly promoFeeOverride?: string | Prisma.Decimal | number;
  readonly promoStartsAt?: Date;
  readonly promoEndsAt?: Date;
}

function isPromotionRecord(value: unknown): value is ActivePromotionLike {
  return (
    typeof value === 'object' &&
    value !== null &&
    'promoFeeOverride' in value
  );
}

function mapFeeConfigRow(row: {
  readonly id: bigint;
  readonly billerId: bigint;
  readonly feeType: FeeType;
  readonly fixedAmount: Prisma.Decimal | null;
  readonly percentageRate: Prisma.Decimal | null;
  readonly minFee: Prisma.Decimal | null;
  readonly tierThreshold: Prisma.Decimal | null;
  readonly tierLowFee: Prisma.Decimal | null;
  readonly tierHighFee: Prisma.Decimal | null;
  readonly createdAt: Date;
  readonly updatedAt: Date;
  readonly biller?: {
    readonly code: string;
    readonly name: string;
  };
}): FeeConfigurationResponseDto {
  return {
    id: row.id,
    billerId: row.billerId,
    ...(row.biller
      ? { billerCode: row.biller.code, billerName: row.biller.name }
      : {}),
    feeType: row.feeType,
    fixedAmount: row.fixedAmount !== null ? toMoneyString(row.fixedAmount) : null,
    percentageRate:
      row.percentageRate !== null ? toMoneyString(row.percentageRate) : null,
    minFee: row.minFee !== null ? toMoneyString(row.minFee) : null,
    tierThreshold:
      row.tierThreshold !== null ? toMoneyString(row.tierThreshold) : null,
    tierLowFee: row.tierLowFee !== null ? toMoneyString(row.tierLowFee) : null,
    tierHighFee:
      row.tierHighFee !== null ? toMoneyString(row.tierHighFee) : null,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function hasValue(value: string | null | undefined): value is string {
  return value !== undefined && value !== null && value.trim().length > 0;
}

type DbClient = PrismaService | PrismaTransactionClient;

/**
 * Fee & agent commission domain service (FR-16, FR-17, FR-24, BR-FEE-01..05, DEC-01).
 *
 * Primary model: fee_configurations.
 * Delegates promotional override lookup to PromotionsService (APR-08).
 * Configuration updates append versioned FeeConfiguration records so historical
 * fee configurations and past transaction fee snapshots are never rewritten.
 */
@Injectable()
export class FeesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly billersService: BillersService,
    private readonly promotionsService: PromotionsService,
    private readonly auditService: AuditService,
  ) {}

  private buildStrategyFromConfig(
    config: FeeConfigurationResponseDto,
  ): FeeStrategy {
    switch (config.feeType) {
      case FeeType.FIXED: {
        if (config.fixedAmount === null) {
          throw new DomainException(
            DomainErrorCode.CONFLICT,
            'Fixed fee configuration is missing fixedAmount',
            HttpStatus.CONFLICT,
          );
        }
        return new FixedFeeStrategy(config.fixedAmount);
      }
      case FeeType.PERCENTAGE: {
        if (config.percentageRate === null) {
          throw new DomainException(
            DomainErrorCode.CONFLICT,
            'Percentage fee configuration is missing percentageRate',
            HttpStatus.CONFLICT,
          );
        }
        return new PercentageFeeStrategy(config.percentageRate, config.minFee);
      }
      case FeeType.TIERED: {
        if (
          config.tierThreshold === null ||
          config.tierLowFee === null ||
          config.tierHighFee === null
        ) {
          throw new DomainException(
            DomainErrorCode.CONFLICT,
            'Tiered fee configuration is missing threshold or tier fees',
            HttpStatus.CONFLICT,
          );
        }
        return new TieredFeeStrategy(
          config.tierThreshold,
          config.tierLowFee,
          config.tierHighFee,
        );
      }
    }
  }

  private async resolveActivePromotion(
    billerId: bigint,
    at: Date,
    db: DbClient,
  ): Promise<{ readonly promoFeeOverride: DecimalAmountString } | null> {
    try {
      const promo = await this.promotionsService.findActivePromotionForBiller(
        billerId,
        at,
      );
      if (isPromotionRecord(promo) && promo.promoFeeOverride !== undefined) {
        return {
          promoFeeOverride: toMoneyString(promo.promoFeeOverride),
        };
      }
      return null;
    } catch (error) {
      if (!(error instanceof NotImplementedException)) {
        throw error;
      }
      // Fallback read-only lookup while unowned supporting/promotions scaffold throws NotImplementedException.
      const activePromo = await db.promotion.findFirst({
        where: {
          billerId,
          isPromoActive: true,
          promoStartsAt: { lte: at },
          promoEndsAt: { gt: at },
        },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        select: {
          promoFeeOverride: true,
        },
      });

      if (!activePromo) {
        return null;
      }

      return {
        promoFeeOverride: toMoneyString(activePromo.promoFeeOverride),
      };
    }
  }

  /**
   * Computes exact agent commission (40% of collected service fee, ROUND_HALF_UP to 2 dp)
   * using Prisma.Decimal (FR-17, BR-FEE-05, DEC-01).
   */
  calculateAgentCommission(
    serviceFee: DecimalAmountString,
    isAgentAssisted: boolean,
  ): DecimalAmountString {
    if (!isAgentAssisted) {
      return '0.00';
    }
    const feeDecimal = new Prisma.Decimal(serviceFee);
    if (feeDecimal.lte(0)) {
      return '0.00';
    }
    return applyPercentagePoints(feeDecimal, AGENT_COMMISSION_PERCENTAGE_POINTS);
  }

  /**
   * Retrieves the currently active (latest) FeeConfiguration for a biller.
   */
  async getActiveFeeConfiguration(
    billerId: bigint,
    tx?: PrismaTransactionClient,
  ): Promise<FeeConfigurationResponseDto> {
    const db: DbClient = tx ?? this.prisma;

    const config = await db.feeConfiguration.findFirst({
      where: { billerId },
      include: {
        biller: {
          select: { code: true, name: true },
        },
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    });

    if (!config) {
      throw new DomainException(
        DomainErrorCode.RESOURCE_NOT_FOUND,
        `No fee configuration found for biller ${billerId.toString()}`,
        HttpStatus.NOT_FOUND,
      );
    }

    return mapFeeConfigRow(config);
  }

  /**
   * Lists the currently active (latest) FeeConfiguration for each configured biller.
   */
  async listActiveFeeConfigurations(): Promise<FeeConfigurationResponseDto[]> {
    const rows = await this.prisma.feeConfiguration.findMany({
      include: {
        biller: {
          select: { code: true, name: true },
        },
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    });

    const latestByBiller = new Map<bigint, FeeConfigurationResponseDto>();
    for (const row of rows) {
      if (!latestByBiller.has(row.billerId)) {
        latestByBiller.set(row.billerId, mapFeeConfigRow(row));
      }
    }

    return Array.from(latestByBiller.values()).sort((a, b) =>
      a.billerId < b.billerId ? -1 : a.billerId > b.billerId ? 1 : 0,
    );
  }

  /**
   * Public contract consumed by BillInquiriesService and PaymentsService
   * (FR-16, FR-17, BR-FEE-01..05, DEC-01, APR-08).
   */
  async calculateFeeBreakdown(
    billerId: bigint,
    billAmount: string,
    isAgentAssisted: boolean,
    at: Date = new Date(),
    tx?: PrismaTransactionClient,
  ): Promise<FeeBreakdown> {
    const trimmedAmount = billAmount.trim();
    if (!DECIMAL_AMOUNT_PATTERN.test(trimmedAmount)) {
      throw new DomainException(
        DomainErrorCode.VALIDATION_ERROR,
        'billAmount must be a valid decimal with up to 2 decimal places',
        HttpStatus.BAD_REQUEST,
      );
    }

    const billDecimal = new Prisma.Decimal(trimmedAmount);
    if (billDecimal.lte(0)) {
      throw new DomainException(
        DomainErrorCode.VALIDATION_ERROR,
        'billAmount must be strictly greater than 0.00 EGP',
        HttpStatus.BAD_REQUEST,
      );
    }

    const normalizedBill = toMoneyString(billDecimal);
    const db: DbClient = tx ?? this.prisma;
    const activeConfig = await this.getActiveFeeConfiguration(billerId, tx);
    const activePromotion = await this.resolveActivePromotion(billerId, at, db);

    let strategy: FeeStrategy;
    let promoApplied = false;

    if (activePromotion !== null) {
      strategy = new PromoZeroFeeStrategy(activePromotion.promoFeeOverride);
      promoApplied = true;
    } else {
      strategy = this.buildStrategyFromConfig(activeConfig);
    }

    const serviceFee = strategy.calculate(normalizedBill);
    const agentCommission = this.calculateAgentCommission(
      serviceFee,
      isAgentAssisted,
    );
    const totalAmount = sumMoneyAmounts(normalizedBill, serviceFee);

    return {
      billAmount: normalizedBill,
      serviceFee,
      agentCommission,
      totalAmount,
      promoApplied,
    };
  }

  /**
   * Dynamically configures a biller's fee structure by appending a new active
   * FeeConfiguration record while preserving prior fee configurations and
   * historical transaction snapshots (FR-16, FR-24, US-30, UC-11, DEC-01).
   */
  async upsertFeeConfiguration(
    dto: UpsertFeeConfigurationDto,
    actorUserId: bigint,
    ipAddress?: string | null,
  ): Promise<FeeConfigurationResponseDto> {
    const billerId = BigInt(dto.billerId);
    const validatedData = this.validateFeeConfigurationPayload(dto);

    return this.prisma.runInTransaction(async (tx) => {
      const biller = await tx.biller.findUnique({
        where: { id: billerId },
        select: { id: true, code: true, name: true },
      });

      if (!biller) {
        throw new DomainException(
          DomainErrorCode.RESOURCE_NOT_FOUND,
          `Biller ${billerId.toString()} was not found`,
          HttpStatus.NOT_FOUND,
        );
      }

      const previous = await tx.feeConfiguration.findFirst({
        where: { billerId },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      });

      const created = await tx.feeConfiguration.create({
        data: {
          billerId,
          feeType: dto.feeType,
          fixedAmount: validatedData.fixedAmount,
          percentageRate: validatedData.percentageRate,
          minFee: validatedData.minFee,
          tierThreshold: validatedData.tierThreshold,
          tierLowFee: validatedData.tierLowFee,
          tierHighFee: validatedData.tierHighFee,
        },
        include: {
          biller: {
            select: { code: true, name: true },
          },
        },
      });

      const mapped = mapFeeConfigRow(created);

      await recordFinancialAudit(
        this.auditService,
        {
          actorUserId,
          actorType: ActorType.ADMIN,
          action: 'FEE_CONFIGURATION_UPDATED',
          entityType: 'FeeConfiguration',
          entityId: created.id,
          beforeState: previous
            ? {
                id: previous.id.toString(),
                feeType: previous.feeType,
                fixedAmount: previous.fixedAmount?.toString() ?? null,
                percentageRate: previous.percentageRate?.toString() ?? null,
                minFee: previous.minFee?.toString() ?? null,
                tierThreshold: previous.tierThreshold?.toString() ?? null,
                tierLowFee: previous.tierLowFee?.toString() ?? null,
                tierHighFee: previous.tierHighFee?.toString() ?? null,
              }
            : null,
          afterState: {
            id: mapped.id.toString(),
            billerId: mapped.billerId.toString(),
            feeType: mapped.feeType,
            fixedAmount: mapped.fixedAmount,
            percentageRate: mapped.percentageRate,
            minFee: mapped.minFee,
            tierThreshold: mapped.tierThreshold,
            tierLowFee: mapped.tierLowFee,
            tierHighFee: mapped.tierHighFee,
          },
          rationale: `Updated ${dto.feeType} fee configuration for biller ${biller.code}`,
          ipAddress: ipAddress ?? null,
        },
        tx,
      );

      return mapped;
    });
  }

  private validateFeeConfigurationPayload(dto: UpsertFeeConfigurationDto): {
    fixedAmount: Prisma.Decimal | null;
    percentageRate: Prisma.Decimal | null;
    minFee: Prisma.Decimal | null;
    tierThreshold: Prisma.Decimal | null;
    tierLowFee: Prisma.Decimal | null;
    tierHighFee: Prisma.Decimal | null;
  } {
    switch (dto.feeType) {
      case FeeType.FIXED: {
        if (!hasValue(dto.fixedAmount)) {
          throw new DomainException(
            DomainErrorCode.VALIDATION_ERROR,
            'fixedAmount is required when feeType is FIXED',
            HttpStatus.BAD_REQUEST,
          );
        }
        if (
          hasValue(dto.percentageRate) ||
          hasValue(dto.minFee) ||
          hasValue(dto.tierThreshold) ||
          hasValue(dto.tierLowFee) ||
          hasValue(dto.tierHighFee)
        ) {
          throw new DomainException(
            DomainErrorCode.VALIDATION_ERROR,
            'FIXED fee configuration only accepts fixedAmount',
            HttpStatus.BAD_REQUEST,
          );
        }
        const fixedDecimal = new Prisma.Decimal(dto.fixedAmount.trim());
        if (fixedDecimal.lt(0)) {
          throw new DomainException(
            DomainErrorCode.VALIDATION_ERROR,
            'fixedAmount must not be negative',
            HttpStatus.BAD_REQUEST,
          );
        }
        return {
          fixedAmount: new Prisma.Decimal(toMoneyString(fixedDecimal)),
          percentageRate: null,
          minFee: null,
          tierThreshold: null,
          tierLowFee: null,
          tierHighFee: null,
        };
      }

      case FeeType.PERCENTAGE: {
        if (!hasValue(dto.percentageRate)) {
          throw new DomainException(
            DomainErrorCode.VALIDATION_ERROR,
            'percentageRate is required when feeType is PERCENTAGE',
            HttpStatus.BAD_REQUEST,
          );
        }
        if (
          hasValue(dto.fixedAmount) ||
          hasValue(dto.tierThreshold) ||
          hasValue(dto.tierLowFee) ||
          hasValue(dto.tierHighFee)
        ) {
          throw new DomainException(
            DomainErrorCode.VALIDATION_ERROR,
            'PERCENTAGE fee configuration only accepts percentageRate and optional minFee',
            HttpStatus.BAD_REQUEST,
          );
        }
        const rawRate = dto.percentageRate.trim();
        if (!PERCENTAGE_POINTS_PATTERN.test(rawRate)) {
          throw new DomainException(
            DomainErrorCode.VALIDATION_ERROR,
            'percentageRate must be valid percentage points with up to 2 decimal places',
            HttpStatus.BAD_REQUEST,
          );
        }
        const rateDecimal = new Prisma.Decimal(rawRate);
        if (rateDecimal.lt(0) || rateDecimal.gt(100)) {
          throw new DomainException(
            DomainErrorCode.VALIDATION_ERROR,
            'percentageRate must be between 0.00 and 100.00 percentage points',
            HttpStatus.BAD_REQUEST,
          );
        }

        let minFeeDecimal: Prisma.Decimal | null = null;
        if (hasValue(dto.minFee)) {
          minFeeDecimal = new Prisma.Decimal(dto.minFee.trim());
          if (minFeeDecimal.lt(0)) {
            throw new DomainException(
              DomainErrorCode.VALIDATION_ERROR,
              'minFee must not be negative',
              HttpStatus.BAD_REQUEST,
            );
          }
          minFeeDecimal = new Prisma.Decimal(toMoneyString(minFeeDecimal));
        }

        return {
          fixedAmount: null,
          percentageRate: new Prisma.Decimal(toMoneyString(rateDecimal)),
          minFee: minFeeDecimal,
          tierThreshold: null,
          tierLowFee: null,
          tierHighFee: null,
        };
      }

      case FeeType.TIERED: {
        if (
          !hasValue(dto.tierThreshold) ||
          !hasValue(dto.tierLowFee) ||
          !hasValue(dto.tierHighFee)
        ) {
          throw new DomainException(
            DomainErrorCode.VALIDATION_ERROR,
            'tierThreshold, tierLowFee, and tierHighFee are required when feeType is TIERED',
            HttpStatus.BAD_REQUEST,
          );
        }
        if (
          hasValue(dto.fixedAmount) ||
          hasValue(dto.percentageRate) ||
          hasValue(dto.minFee)
        ) {
          throw new DomainException(
            DomainErrorCode.VALIDATION_ERROR,
            'TIERED fee configuration only accepts tierThreshold, tierLowFee, and tierHighFee',
            HttpStatus.BAD_REQUEST,
          );
        }

        const thresholdDecimal = new Prisma.Decimal(dto.tierThreshold.trim());
        const lowDecimal = new Prisma.Decimal(dto.tierLowFee.trim());
        const highDecimal = new Prisma.Decimal(dto.tierHighFee.trim());

        if (thresholdDecimal.lte(0)) {
          throw new DomainException(
            DomainErrorCode.VALIDATION_ERROR,
            'tierThreshold must be strictly greater than 0.00 EGP',
            HttpStatus.BAD_REQUEST,
          );
        }
        if (lowDecimal.lt(0) || highDecimal.lt(0)) {
          throw new DomainException(
            DomainErrorCode.VALIDATION_ERROR,
            'tierLowFee and tierHighFee must not be negative',
            HttpStatus.BAD_REQUEST,
          );
        }

        return {
          fixedAmount: null,
          percentageRate: null,
          minFee: null,
          tierThreshold: new Prisma.Decimal(toMoneyString(thresholdDecimal)),
          tierLowFee: new Prisma.Decimal(toMoneyString(lowDecimal)),
          tierHighFee: new Prisma.Decimal(toMoneyString(highDecimal)),
        };
      }
    }
  }
}
