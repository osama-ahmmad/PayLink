import { Injectable, NotImplementedException } from '@nestjs/common';
import { PrismaService } from '../../../prisma/prisma.service.js';
import { BillersService } from '../../biller-management/billers/billers.service.js';
import { AuditService } from '../audit/audit.service.js';
import type { ConfigurePromotionDto } from './dto/promotion.dto.js';

/**
 * Promotions domain service (FR-16, FR-24, US-31, BR-FEE-04, APR-08).
 *
 * Owns: promotions.
 * Separated from Biller and FeeConfiguration per approved database design.
 * Per-biller cardinality and overlap rules await DEC-10 approval.
 */
@Injectable()
export class PromotionsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly billersService: BillersService,
    private readonly auditService: AuditService,
  ) {}

  async findActivePromotionForBiller(
    _billerId: bigint,
    _at: Date,
  ): Promise<unknown> {
    throw new NotImplementedException(
      'PromotionsService.findActivePromotionForBiller is ready for sprint implementation',
    );
  }

  async configurePromotion(
    _dto: ConfigurePromotionDto,
    _actorUserId: bigint,
  ): Promise<unknown> {
    throw new NotImplementedException(
      'PromotionsService.configurePromotion is ready for sprint implementation',
    );
  }
}
