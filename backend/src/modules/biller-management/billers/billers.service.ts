import { Injectable, NotImplementedException } from '@nestjs/common';
import type { BillerStatus } from '../../../common/enums/domain.enums.js';
import { PrismaService } from '../../../prisma/prisma.service.js';
import { AuditService } from '../../supporting/audit/audit.service.js';
import type { CreateBillerDto } from './dto/create-biller.dto.js';

/**
 * Biller catalog domain service (FR-06, FR-07, US-08, US-09, US-10, UC-10).
 *
 * Owns: billers, biller_service_schemas.
 * Note: Promotions are intentionally decoupled into PromotionsModule (APR-08).
 */
@Injectable()
export class BillersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditService: AuditService,
  ) {}

  async listActiveBillers(): Promise<unknown[]> {
    throw new NotImplementedException(
      'BillersService.listActiveBillers is ready for sprint implementation',
    );
  }

  async findByCode(_code: string): Promise<unknown> {
    throw new NotImplementedException(
      'BillersService.findByCode is ready for sprint implementation',
    );
  }

  async createBiller(
    _dto: CreateBillerDto,
    _actorUserId: bigint,
  ): Promise<unknown> {
    throw new NotImplementedException(
      'BillersService.createBiller is ready for sprint implementation',
    );
  }

  async updateBillerStatus(
    _billerId: bigint,
    _status: BillerStatus,
    _actorUserId: bigint,
    _rationale: string,
  ): Promise<void> {
    throw new NotImplementedException(
      'BillersService.updateBillerStatus is ready for sprint implementation',
    );
  }
}
