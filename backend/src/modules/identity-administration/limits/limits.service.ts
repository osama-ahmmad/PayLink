import { Injectable, NotImplementedException } from '@nestjs/common';
import type { VerificationTier } from '../../../common/enums/domain.enums.js';
import { PrismaService } from '../../../prisma/prisma.service.js';
import type { PrismaTransactionClient } from '../../../prisma/prisma.types.js';
import { AuditService } from '../../supporting/audit/audit.service.js';
import type { UpdateLimitConfigurationDto } from './dto/limit-configuration.dto.js';

export interface TierLimitPolicy {
  readonly verificationTier: VerificationTier;
  readonly dailyPaymentLimit: string;
  readonly minSinglePayment: string;
  readonly maxSinglePayment: string;
}

/**
 * Administrative Limits & Configurations domain service (FR-18, FR-24, US-30, UC-11, DEC-03).
 *
 * Group 1 — Identity & Administration (Owner: Shimaa).
 * Primary model: limit_configurations.
 * Consumed by supporting/fraud (FraudService) for payment limit enforcement.
 */
@Injectable()
export class LimitsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditService: AuditService,
  ) {}

  async getTierLimit(_tier: VerificationTier): Promise<TierLimitPolicy> {
    throw new NotImplementedException(
      'LimitsService.getTierLimit is ready for sprint implementation',
    );
  }

  async listAllTierLimits(): Promise<TierLimitPolicy[]> {
    throw new NotImplementedException(
      'LimitsService.listAllTierLimits is ready for sprint implementation',
    );
  }

  async updateTierLimit(
    _dto: UpdateLimitConfigurationDto,
    _actorUserId: bigint,
    _tx?: PrismaTransactionClient,
  ): Promise<TierLimitPolicy> {
    throw new NotImplementedException(
      'LimitsService.updateTierLimit is ready for sprint implementation',
    );
  }
}
