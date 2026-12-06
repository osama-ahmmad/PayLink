import { Injectable, NotImplementedException } from '@nestjs/common';
import { PrismaService } from '../../../prisma/prisma.service.js';
import { BillersService } from '../../biller-management/billers/billers.service.js';
import { AuditService } from '../../supporting/audit/audit.service.js';
import { PromotionsService } from '../../supporting/promotions/promotions.service.js';
import type { UpsertFeeConfigurationDto } from './dto/fee-configuration.dto.js';
import type { FeeBreakdown } from './interfaces/fee-strategy.interface.js';

/**
 * Fee & agent commission domain service (FR-16, FR-17, FR-24, BR-FEE-01..05).
 *
 * Owns: fee_configurations.
 * Delegates promotional override lookup to PromotionsService (APR-08).
 */
@Injectable()
export class FeesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly billersService: BillersService,
    private readonly promotionsService: PromotionsService,
    private readonly auditService: AuditService,
  ) {}

  async calculateFeeBreakdown(
    _billerId: bigint,
    _billAmount: string,
    _isAgentAssisted: boolean,
  ): Promise<FeeBreakdown> {
    throw new NotImplementedException(
      'FeesService.calculateFeeBreakdown is ready for sprint implementation',
    );
  }

  async upsertFeeConfiguration(
    _dto: UpsertFeeConfigurationDto,
    _actorUserId: bigint,
  ): Promise<unknown> {
    throw new NotImplementedException(
      'FeesService.upsertFeeConfiguration is ready for sprint implementation',
    );
  }
}
