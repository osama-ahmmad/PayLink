import { HttpStatus, Injectable } from '@nestjs/common';
import {
  ActorType,
  VerificationTier,
} from '../../../common/enums/domain.enums.js';
import {
  DomainErrorCode,
  DomainException,
} from '../../../common/exceptions/domain.exception.js';
import type { DecimalAmountString } from '../../../common/types/shared-contracts.interface.js';
import { toMoneyString } from '../../../common/utils/serialization.util.js';
import { Prisma } from '../../../generated/prisma/client.js';
import { PrismaService } from '../../../prisma/prisma.service.js';
import type { PrismaTransactionClient } from '../../../prisma/prisma.types.js';
import { AuditService } from '../../supporting/audit/audit.service.js';
import { recordIdentityAudit } from '../common/safe-audit.util.js';
import type { UpdateLimitConfigurationDto } from './dto/limit-configuration.dto.js';

export interface TierLimitPolicy {
  readonly verificationTier: VerificationTier;
  readonly dailyPaymentLimit: DecimalAmountString;
  readonly minSinglePayment: DecimalAmountString;
  readonly maxSinglePayment: DecimalAmountString;
}

export interface ValidatePaymentLimitInput {
  readonly verificationTier: VerificationTier;
  readonly amount: DecimalAmountString;
  readonly rolling24hTotal?: DecimalAmountString;
}

/**
 * Approved baseline tier limit policies (BR-PAY-01, BR-PAY-02, DEC-03) used
 * when a tier has not yet been overridden in `limit_configurations`.
 */
const DEFAULT_TIER_LIMITS: Readonly<Record<VerificationTier, TierLimitPolicy>> =
  {
    [VerificationTier.BASIC]: {
      verificationTier: VerificationTier.BASIC,
      dailyPaymentLimit: '5000.00',
      minSinglePayment: '5.00',
      maxSinglePayment: '10000.00',
    },
    [VerificationTier.VERIFIED]: {
      verificationTier: VerificationTier.VERIFIED,
      dailyPaymentLimit: '30000.00',
      minSinglePayment: '5.00',
      maxSinglePayment: '10000.00',
    },
  };

const ORDERED_TIERS: readonly VerificationTier[] = [
  VerificationTier.BASIC,
  VerificationTier.VERIFIED,
];

function parseExactDecimal(
  value: string,
  fieldName: string,
): Prisma.Decimal {
  try {
    return new Prisma.Decimal(value);
  } catch {
    throw new DomainException(
      DomainErrorCode.VALIDATION_ERROR,
      `${fieldName} must be a valid decimal amount`,
      HttpStatus.BAD_REQUEST,
    );
  }
}

/**
 * Administrative Limits & Configurations domain service (FR-18, FR-24, US-30, UC-11, DEC-03).
 *
 * Group 1 — Identity & Administration (Owner: Shimaa).
 * Primary model: limit_configurations.
 * Consumed by supporting/fraud (FraudService) and Wallet/Payment modules for
 * payment limit enforcement.
 */
@Injectable()
export class LimitsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditService: AuditService,
  ) {}

  async getTierLimit(
    tier: VerificationTier,
    tx?: PrismaTransactionClient,
  ): Promise<TierLimitPolicy> {
    const db = tx ?? this.prisma;
    const configured = await db.limitConfiguration.findUnique({
      where: { verificationTier: tier },
    });

    if (!configured) {
      return DEFAULT_TIER_LIMITS[tier];
    }

    return {
      verificationTier: configured.verificationTier,
      dailyPaymentLimit: toMoneyString(configured.dailyPaymentLimit),
      minSinglePayment: toMoneyString(configured.minSinglePayment),
      maxSinglePayment: toMoneyString(configured.maxSinglePayment),
    };
  }

  async listAllTierLimits(): Promise<TierLimitPolicy[]> {
    const rows = await this.prisma.limitConfiguration.findMany();
    const byTier = new Map<VerificationTier, TierLimitPolicy>();

    for (const row of rows) {
      byTier.set(row.verificationTier, {
        verificationTier: row.verificationTier,
        dailyPaymentLimit: toMoneyString(row.dailyPaymentLimit),
        minSinglePayment: toMoneyString(row.minSinglePayment),
        maxSinglePayment: toMoneyString(row.maxSinglePayment),
      });
    }

    return ORDERED_TIERS.map(
      (tier) => byTier.get(tier) ?? DEFAULT_TIER_LIMITS[tier],
    );
  }

  async updateTierLimit(
    dto: UpdateLimitConfigurationDto,
    actorUserId: bigint,
    tx?: PrismaTransactionClient,
    ipAddress?: string | null,
  ): Promise<TierLimitPolicy> {
    const execute = async (
      client: PrismaTransactionClient,
    ): Promise<TierLimitPolicy> => {
      const existing = await client.limitConfiguration.findUnique({
        where: { verificationTier: dto.verificationTier },
      });
      const baseline = DEFAULT_TIER_LIMITS[dto.verificationTier];

      const beforePolicy: TierLimitPolicy = existing
        ? {
            verificationTier: existing.verificationTier,
            dailyPaymentLimit: toMoneyString(existing.dailyPaymentLimit),
            minSinglePayment: toMoneyString(existing.minSinglePayment),
            maxSinglePayment: toMoneyString(existing.maxSinglePayment),
          }
        : baseline;

      const dailyLimit = parseExactDecimal(
        dto.dailyPaymentLimit,
        'dailyPaymentLimit',
      );
      const minSingle = parseExactDecimal(
        dto.minSinglePayment ?? beforePolicy.minSinglePayment,
        'minSinglePayment',
      );
      const maxSingle = parseExactDecimal(
        dto.maxSinglePayment ?? beforePolicy.maxSinglePayment,
        'maxSinglePayment',
      );

      if (dailyLimit.lte(0)) {
        throw new DomainException(
          DomainErrorCode.VALIDATION_ERROR,
          'dailyPaymentLimit must be greater than 0.00 EGP',
          HttpStatus.BAD_REQUEST,
        );
      }

      if (minSingle.lte(0)) {
        throw new DomainException(
          DomainErrorCode.VALIDATION_ERROR,
          'minSinglePayment must be greater than 0.00 EGP',
          HttpStatus.BAD_REQUEST,
        );
      }

      if (maxSingle.lt(minSingle)) {
        throw new DomainException(
          DomainErrorCode.VALIDATION_ERROR,
          'maxSinglePayment must be greater than or equal to minSinglePayment',
          HttpStatus.BAD_REQUEST,
        );
      }

      const normalizedDaily = toMoneyString(dailyLimit);
      const normalizedMin = toMoneyString(minSingle);
      const normalizedMax = toMoneyString(maxSingle);

      const saved = await client.limitConfiguration.upsert({
        where: { verificationTier: dto.verificationTier },
        create: {
          verificationTier: dto.verificationTier,
          dailyPaymentLimit: new Prisma.Decimal(normalizedDaily),
          minSinglePayment: new Prisma.Decimal(normalizedMin),
          maxSinglePayment: new Prisma.Decimal(normalizedMax),
        },
        update: {
          dailyPaymentLimit: new Prisma.Decimal(normalizedDaily),
          minSinglePayment: new Prisma.Decimal(normalizedMin),
          maxSinglePayment: new Prisma.Decimal(normalizedMax),
        },
      });

      const afterPolicy: TierLimitPolicy = {
        verificationTier: saved.verificationTier,
        dailyPaymentLimit: toMoneyString(saved.dailyPaymentLimit),
        minSinglePayment: toMoneyString(saved.minSinglePayment),
        maxSinglePayment: toMoneyString(saved.maxSinglePayment),
      };

      await recordIdentityAudit(
        this.auditService,
        {
          actorUserId,
          actorType: ActorType.ADMIN,
          action: 'LIMIT_CONFIGURATION_UPDATED',
          entityType: 'LimitConfiguration',
          entityId: saved.id,
          beforeState: { ...beforePolicy },
          afterState: { ...afterPolicy },
          rationale: `Updated limit configuration for verification tier ${dto.verificationTier}`,
          ipAddress: ipAddress ?? null,
        },
        client,
      );

      return afterPolicy;
    };

    if (tx) {
      return execute(tx);
    }
    return this.prisma.runInTransaction(execute);
  }

  /**
   * Reusable exact-decimal limit check contract for Fraud, Wallet, and Payment
   * modules (FR-18, BR-PAY-01, BR-PAY-02, NFR-NUM-01).
   *
   * Throws `DomainException(LIMIT_EXCEEDED, ..., 422)` when single-payment
   * bounds or the rolling 24-hour daily tier limit are violated.
   */
  async assertPaymentWithinLimits(
    input: ValidatePaymentLimitInput,
    tx?: PrismaTransactionClient,
  ): Promise<TierLimitPolicy> {
    const policy = await this.getTierLimit(input.verificationTier, tx);
    const amount = parseExactDecimal(input.amount, 'amount');
    const minSingle = new Prisma.Decimal(policy.minSinglePayment);
    const maxSingle = new Prisma.Decimal(policy.maxSinglePayment);
    const dailyLimit = new Prisma.Decimal(policy.dailyPaymentLimit);

    if (amount.lt(minSingle) || amount.gt(maxSingle)) {
      throw new DomainException(
        DomainErrorCode.LIMIT_EXCEEDED,
        `Payment amount must be between ${policy.minSinglePayment} and ${policy.maxSinglePayment} EGP`,
        HttpStatus.UNPROCESSABLE_ENTITY,
      );
    }

    if (input.rolling24hTotal !== undefined) {
      const rollingTotal = parseExactDecimal(
        input.rolling24hTotal,
        'rolling24hTotal',
      );
      if (rollingTotal.lt(0)) {
        throw new DomainException(
          DomainErrorCode.VALIDATION_ERROR,
          'rolling24hTotal must not be negative',
          HttpStatus.BAD_REQUEST,
        );
      }
      if (rollingTotal.plus(amount).gt(dailyLimit)) {
        throw new DomainException(
          DomainErrorCode.LIMIT_EXCEEDED,
          `Payment exceeds the rolling 24-hour daily limit of ${policy.dailyPaymentLimit} EGP for tier ${policy.verificationTier}`,
          HttpStatus.UNPROCESSABLE_ENTITY,
        );
      }
    }

    return policy;
  }
}
