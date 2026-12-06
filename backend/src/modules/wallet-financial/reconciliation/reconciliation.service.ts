import { Injectable, NotImplementedException } from '@nestjs/common';
import { PrismaService } from '../../../prisma/prisma.service.js';
import { BillersService } from '../../biller-management/billers/billers.service.js';
import { PaymentsService } from '../../payment-processing/payments/payments.service.js';
import { AuditService } from '../../supporting/audit/audit.service.js';
import { NotificationsService } from '../../supporting/notifications/notifications.service.js';
import type { IngestSettlementFileDto } from './dto/reconciliation.dto.js';

/**
 * Settlement & daily reconciliation domain service (FR-26, US-27, UC-07).
 *
 * Owns: settlement_files, reconciliation_reports, reconciliation_entries.
 */
@Injectable()
export class ReconciliationService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly billersService: BillersService,
    private readonly paymentsService: PaymentsService,
    private readonly auditService: AuditService,
    private readonly notificationsService: NotificationsService,
  ) {}

  async ingestAndReconcile(_dto: IngestSettlementFileDto): Promise<unknown> {
    throw new NotImplementedException(
      'ReconciliationService.ingestAndReconcile is ready for sprint implementation',
    );
  }

  async getReportByDate(_reportDate: Date): Promise<unknown[]> {
    throw new NotImplementedException(
      'ReconciliationService.getReportByDate is ready for sprint implementation',
    );
  }
}
