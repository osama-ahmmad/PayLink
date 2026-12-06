import { Injectable, NotImplementedException } from '@nestjs/common';
import type { AuthenticatedUser } from '../../../common/types/authenticated-user.interface.js';
import { PrismaService } from '../../../prisma/prisma.service.js';
import { BillersService } from '../../biller-management/billers/billers.service.js';
import { AuditService } from '../../supporting/audit/audit.service.js';
import { NotificationsService } from '../../supporting/notifications/notifications.service.js';
import { LedgerService } from '../../wallet-financial/ledger/ledger.service.js';
import { PaymentsService } from '../payments/payments.service.js';
import type { CreateCompletedPaymentRefundDto } from './dto/refund.dto.js';

/**
 * Completed-payment refunds domain service (FR-27, BR-REF-01, AMB-01, UC-06).
 *
 * Owns: refund_transactions.
 * Distinct from automated hold release of FAILED payments (UC-04) and distinct
 * from DisputeTicket lifecycle management (APR-04).
 */
@Injectable()
export class RefundsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly paymentsService: PaymentsService,
    private readonly ledgerService: LedgerService,
    private readonly billersService: BillersService,
    private readonly auditService: AuditService,
    private readonly notificationsService: NotificationsService,
  ) {}

  async executeCompletedPaymentRefund(
    _approver: AuthenticatedUser,
    _dto: CreateCompletedPaymentRefundDto,
  ): Promise<unknown> {
    throw new NotImplementedException(
      'RefundsService.executeCompletedPaymentRefund is ready for sprint implementation',
    );
  }
}
