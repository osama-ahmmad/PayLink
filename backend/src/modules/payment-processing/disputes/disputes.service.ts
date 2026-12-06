import { Injectable, NotImplementedException } from '@nestjs/common';
import type { AuthenticatedUser } from '../../../common/types/authenticated-user.interface.js';
import { PrismaService } from '../../../prisma/prisma.service.js';
import { AuditService } from '../../supporting/audit/audit.service.js';
import { NotificationsService } from '../../supporting/notifications/notifications.service.js';
import { PaymentsService } from '../payments/payments.service.js';
import { RefundsService } from '../refunds/refunds.service.js';
import type {
  OpenDisputeTicketDto,
  ResolveDisputeTicketDto,
} from './dto/dispute.dto.js';

/**
 * Dispute tickets domain service (FR-27, UC-06, APR-04, DEC-09, DEC-11).
 *
 * Owns: dispute_tickets.
 * Delegates approved refund settlement to RefundsService rather than mixing
 * dispute workflow with ledger/refund mechanics.
 */
@Injectable()
export class DisputesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly paymentsService: PaymentsService,
    private readonly refundsService: RefundsService,
    private readonly auditService: AuditService,
    private readonly notificationsService: NotificationsService,
  ) {}

  async openDispute(
    _customer: AuthenticatedUser,
    _dto: OpenDisputeTicketDto,
  ): Promise<unknown> {
    throw new NotImplementedException(
      'DisputesService.openDispute is ready for sprint implementation',
    );
  }

  async approveDispute(
    _ticketId: bigint,
    _reviewer: AuthenticatedUser,
    _dto: ResolveDisputeTicketDto,
  ): Promise<unknown> {
    throw new NotImplementedException(
      'DisputesService.approveDispute is ready for sprint implementation',
    );
  }

  async rejectDispute(
    _ticketId: bigint,
    _reviewer: AuthenticatedUser,
    _dto: ResolveDisputeTicketDto,
  ): Promise<unknown> {
    throw new NotImplementedException(
      'DisputesService.rejectDispute is ready for sprint implementation',
    );
  }
}
