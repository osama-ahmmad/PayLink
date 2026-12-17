import {
  ConflictException,
  HttpStatus,
  Injectable,
} from '@nestjs/common';
import {
  ActorType,
  DisputeStatus,
  PaymentStatus,
  RefundStatus,
  UserRole,
} from '../../../common/enums/domain.enums.js';
import {
  DomainErrorCode,
  DomainException,
} from '../../../common/exceptions/domain.exception.js';
import type { AuthenticatedUser } from '../../../common/types/authenticated-user.interface.js';
import {
  buildPaginatedResult,
  type PaginatedResult,
} from '../../../common/types/shared-contracts.interface.js';
import type { Prisma } from '../../../generated/prisma/client.js';
import { PrismaService } from '../../../prisma/prisma.service.js';
import { UsersService } from '../../identity-administration/users/users.service.js';
import { AuditService } from '../../supporting/audit/audit.service.js';
import { NOTIFICATION_EVENT_TYPES } from '../../supporting/notifications/interfaces/notification-events.interface.js';
import { NotificationsService } from '../../supporting/notifications/notifications.service.js';
import {
  enqueueUserSmsNotification,
  recordPaymentAudit,
} from '../common/payment-audit-notification.util.js';
import { PaymentsService } from '../payments/payments.service.js';
import type { RefundTransactionDto } from '../refunds/dto/refund.dto.js';
import { RefundsService } from '../refunds/refunds.service.js';
import type {
  DisputeTicketDto,
  ListDisputesQueryDto,
  OpenDisputeTicketDto,
  ResolveDisputeTicketDto,
} from './dto/dispute.dto.js';

interface DisputeTicketRow {
  id: bigint;
  paymentId: bigint;
  requestedByUserId: bigint;
  reviewedByUserId: bigint | null;
  reason: string;
  status: DisputeStatus;
  createdAt: Date;
  resolvedAt: Date | null;
  updatedAt: Date;
}

function mapRoleToActorType(role: UserRole): ActorType {
  switch (role) {
    case UserRole.ADMIN:
      return ActorType.ADMIN;
    case UserRole.SUPPORT:
      return ActorType.SUPPORT;
    case UserRole.AGENT:
      return ActorType.AGENT;
    case UserRole.CUSTOMER:
      return ActorType.CUSTOMER;
  }
}

function mapDisputeToDto(
  row: DisputeTicketRow,
  refundTransaction?: RefundTransactionDto | null,
): DisputeTicketDto {
  return {
    id: row.id,
    paymentId: row.paymentId,
    requestedByUserId: row.requestedByUserId,
    reviewedByUserId: row.reviewedByUserId,
    reason: row.reason,
    status: row.status,
    createdAt: row.createdAt,
    resolvedAt: row.resolvedAt,
    updatedAt: row.updatedAt,
    ...(refundTransaction !== undefined ? { refundTransaction } : {}),
  };
}

/**
 * Dispute tickets domain service (FR-27, US-28, UC-06, APR-04, DEC-09, DEC-11).
 *
 * Primary model: dispute_tickets.
 * Kept strictly independent from `RefundTransaction` (APR-04).
 * Enforces `0..1` dispute per COMPLETED payment (DEC-09), prevents self-review,
 * delegates approved refund execution to `RefundsService`, and leaves zero
 * ledger impact when a dispute is rejected (UC-06 Alt Flow 4a).
 */
@Injectable()
export class DisputesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly paymentsService: PaymentsService,
    private readonly refundsService: RefundsService,
    private readonly usersService: UsersService,
    private readonly auditService: AuditService,
    private readonly notificationsService: NotificationsService,
  ) {}

  async openDispute(
    customer: AuthenticatedUser,
    dto: OpenDisputeTicketDto,
    ipAddress?: string | null,
  ): Promise<DisputeTicketDto> {
    if (customer.role !== UserRole.CUSTOMER) {
      throw new DomainException(
        DomainErrorCode.FORBIDDEN,
        'Only customers may open payment dispute tickets',
        HttpStatus.FORBIDDEN,
      );
    }

    const reason = dto.reason.trim();
    if (reason.length < 5) {
      throw new DomainException(
        DomainErrorCode.VALIDATION_ERROR,
        'reason must contain at least 5 non-whitespace characters',
        HttpStatus.BAD_REQUEST,
      );
    }

    const paymentId = BigInt(dto.paymentId);

    const created = await this.prisma.runInTransaction(async (tx) => {
      const payment = await this.paymentsService.findPaymentForInternalWorkflow(
        paymentId,
        tx,
      );

      if (!payment) {
        throw new DomainException(
          DomainErrorCode.RESOURCE_NOT_FOUND,
          'Payment not found',
          HttpStatus.NOT_FOUND,
        );
      }

      const isOwner =
        payment.initiatedByUserId === customer.userId ||
        payment.payerUserId === customer.userId;
      if (!isOwner) {
        throw new DomainException(
          DomainErrorCode.FORBIDDEN,
          'You may only open a dispute for your own payment',
          HttpStatus.FORBIDDEN,
        );
      }

      if (payment.status !== PaymentStatus.COMPLETED) {
        throw new ConflictException({
          statusCode: HttpStatus.CONFLICT,
          code: DomainErrorCode.INVALID_STATE_TRANSITION,
          error: 'Conflict',
          message: `Disputes can only be opened for COMPLETED payments (current status: ${payment.status})`,
        });
      }

      const existing = await tx.disputeTicket.findUnique({
        where: { paymentId },
        select: { id: true, status: true },
      });

      if (existing) {
        throw new DomainException(
          DomainErrorCode.CONFLICT,
          `A dispute ticket (#${existing.id.toString()}, status: ${existing.status}) already exists for this payment`,
          HttpStatus.CONFLICT,
        );
      }

      const ticket = await tx.disputeTicket.create({
        data: {
          paymentId,
          requestedByUserId: customer.userId,
          reviewedByUserId: null,
          reason,
          status: DisputeStatus.PENDING_SUPPORT_REVIEW,
        },
      });

      await recordPaymentAudit(
        this.auditService,
        {
          actorUserId: customer.userId,
          actorType: mapRoleToActorType(customer.role),
          action: 'DISPUTE_TICKET_OPENED',
          entityType: 'DisputeTicket',
          entityId: ticket.id,
          beforeState: null,
          afterState: {
            paymentId: paymentId.toString(),
            status: DisputeStatus.PENDING_SUPPORT_REVIEW,
          },
          rationale: reason,
          ipAddress: ipAddress ?? null,
        },
        tx,
      );

      return ticket;
    });

    return mapDisputeToDto(created);
  }

  async listMyDisputes(
    customer: AuthenticatedUser,
    query: ListDisputesQueryDto,
  ): Promise<PaginatedResult<DisputeTicketDto>> {
    const where: Prisma.DisputeTicketWhereInput = {
      requestedByUserId: customer.userId,
      ...(query.status ? { status: query.status } : {}),
      ...(query.paymentId ? { paymentId: BigInt(query.paymentId) } : {}),
    };

    const skip = (query.page - 1) * query.limit;
    const [rows, totalItems] = await Promise.all([
      this.prisma.disputeTicket.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip,
        take: query.limit,
      }),
      this.prisma.disputeTicket.count({ where }),
    ]);

    return buildPaginatedResult(
      rows.map((row) => mapDisputeToDto(row)),
      totalItems,
      query.page,
      query.limit,
    );
  }

  async listDisputes(
    query: ListDisputesQueryDto,
  ): Promise<PaginatedResult<DisputeTicketDto>> {
    const where: Prisma.DisputeTicketWhereInput = {
      ...(query.status ? { status: query.status } : {}),
      ...(query.paymentId ? { paymentId: BigInt(query.paymentId) } : {}),
    };

    const skip = (query.page - 1) * query.limit;
    const [rows, totalItems] = await Promise.all([
      this.prisma.disputeTicket.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip,
        take: query.limit,
      }),
      this.prisma.disputeTicket.count({ where }),
    ]);

    return buildPaginatedResult(
      rows.map((row) => mapDisputeToDto(row)),
      totalItems,
      query.page,
      query.limit,
    );
  }

  async getDisputeByIdForRequester(
    ticketId: bigint,
    requester: AuthenticatedUser,
  ): Promise<DisputeTicketDto> {
    const row = await this.prisma.disputeTicket.findUnique({
      where: { id: ticketId },
    });

    if (!row) {
      throw new DomainException(
        DomainErrorCode.RESOURCE_NOT_FOUND,
        'Dispute ticket not found',
        HttpStatus.NOT_FOUND,
      );
    }

    const isPrivileged =
      requester.role === UserRole.SUPPORT || requester.role === UserRole.ADMIN;
    if (!isPrivileged && row.requestedByUserId !== requester.userId) {
      throw new DomainException(
        DomainErrorCode.FORBIDDEN,
        'You do not have permission to access this dispute ticket',
        HttpStatus.FORBIDDEN,
      );
    }

    return mapDisputeToDto(row);
  }

  async approveDispute(
    ticketId: bigint,
    reviewer: AuthenticatedUser,
    dto: ResolveDisputeTicketDto,
    ipAddress?: string | null,
  ): Promise<DisputeTicketDto> {
    if (
      reviewer.role !== UserRole.SUPPORT &&
      reviewer.role !== UserRole.ADMIN
    ) {
      throw new DomainException(
        DomainErrorCode.FORBIDDEN,
        'Only support staff or administrators may approve disputes',
        HttpStatus.FORBIDDEN,
      );
    }

    const notes = dto.notes.trim();
    if (notes.length < 5) {
      throw new DomainException(
        DomainErrorCode.VALIDATION_ERROR,
        'notes must contain at least 5 non-whitespace characters',
        HttpStatus.BAD_REQUEST,
      );
    }

    const approvedTicket = await this.prisma.runInTransaction(async (tx) => {
      const existing = await tx.disputeTicket.findUnique({
        where: { id: ticketId },
        include: {
          refundTransaction: { select: { id: true, status: true } },
        },
      });

      if (!existing) {
        throw new DomainException(
          DomainErrorCode.RESOURCE_NOT_FOUND,
          'Dispute ticket not found',
          HttpStatus.NOT_FOUND,
        );
      }

      if (existing.requestedByUserId === reviewer.userId) {
        throw new DomainException(
          DomainErrorCode.FORBIDDEN,
          'Reviewers cannot approve their own dispute ticket',
          HttpStatus.FORBIDDEN,
        );
      }

      // DEF-06: Allow safe retry when the dispute was already APPROVED but its
      // linked RefundTransaction previously FAILED (without double-approving).
      const isRetryOfFailedRefund =
        existing.status === DisputeStatus.APPROVED &&
        existing.refundTransaction?.status === RefundStatus.FAILED;

      if (
        existing.status !== DisputeStatus.PENDING_SUPPORT_REVIEW &&
        !isRetryOfFailedRefund
      ) {
        throw new ConflictException({
          statusCode: HttpStatus.CONFLICT,
          code: DomainErrorCode.INVALID_STATE_TRANSITION,
          error: 'Conflict',
          message: `Dispute ticket has already been resolved (status: ${existing.status})`,
        });
      }

      if (isRetryOfFailedRefund) {
        return existing;
      }

      const resolvedAt = new Date();
      const updatedCount = await tx.disputeTicket.updateMany({
        where: {
          id: ticketId,
          status: DisputeStatus.PENDING_SUPPORT_REVIEW,
        },
        data: {
          status: DisputeStatus.APPROVED,
          reviewedByUserId: reviewer.userId,
          resolvedAt,
        },
      });

      if (updatedCount.count !== 1) {
        throw new ConflictException({
          statusCode: HttpStatus.CONFLICT,
          code: DomainErrorCode.INVALID_STATE_TRANSITION,
          error: 'Conflict',
          message: 'Dispute ticket status changed concurrently',
        });
      }

      await recordPaymentAudit(
        this.auditService,
        {
          actorUserId: reviewer.userId,
          actorType: mapRoleToActorType(reviewer.role),
          action: 'DISPUTE_TICKET_APPROVED',
          entityType: 'DisputeTicket',
          entityId: ticketId,
          beforeState: { status: DisputeStatus.PENDING_SUPPORT_REVIEW },
          afterState: {
            status: DisputeStatus.APPROVED,
            reviewedByUserId: reviewer.userId.toString(),
            resolvedAt: resolvedAt.toISOString(),
          },
          rationale: notes,
          ipAddress: ipAddress ?? null,
        },
        tx,
      );

      return tx.disputeTicket.findUniqueOrThrow({ where: { id: ticketId } });
    });

    const refund = await this.refundsService.executeCompletedPaymentRefund(
      reviewer,
      {
        paymentId: approvedTicket.paymentId.toString(),
        disputeTicketId: approvedTicket.id.toString(),
        reason: notes,
      },
      ipAddress,
    );

    return mapDisputeToDto(approvedTicket, refund);
  }

  async rejectDispute(
    ticketId: bigint,
    reviewer: AuthenticatedUser,
    dto: ResolveDisputeTicketDto,
    ipAddress?: string | null,
  ): Promise<DisputeTicketDto> {
    if (
      reviewer.role !== UserRole.SUPPORT &&
      reviewer.role !== UserRole.ADMIN
    ) {
      throw new DomainException(
        DomainErrorCode.FORBIDDEN,
        'Only support staff or administrators may reject disputes',
        HttpStatus.FORBIDDEN,
      );
    }

    const notes = dto.notes.trim();
    if (notes.length < 5) {
      throw new DomainException(
        DomainErrorCode.VALIDATION_ERROR,
        'notes must contain at least 5 non-whitespace characters',
        HttpStatus.BAD_REQUEST,
      );
    }

    const rejected = await this.prisma.runInTransaction(async (tx) => {
      const existing = await tx.disputeTicket.findUnique({
        where: { id: ticketId },
      });

      if (!existing) {
        throw new DomainException(
          DomainErrorCode.RESOURCE_NOT_FOUND,
          'Dispute ticket not found',
          HttpStatus.NOT_FOUND,
        );
      }

      if (existing.requestedByUserId === reviewer.userId) {
        throw new DomainException(
          DomainErrorCode.FORBIDDEN,
          'Reviewers cannot reject their own dispute ticket',
          HttpStatus.FORBIDDEN,
        );
      }

      if (existing.status !== DisputeStatus.PENDING_SUPPORT_REVIEW) {
        throw new ConflictException({
          statusCode: HttpStatus.CONFLICT,
          code: DomainErrorCode.INVALID_STATE_TRANSITION,
          error: 'Conflict',
          message: `Dispute ticket has already been resolved (status: ${existing.status})`,
        });
      }

      const resolvedAt = new Date();
      const updatedCount = await tx.disputeTicket.updateMany({
        where: {
          id: ticketId,
          status: DisputeStatus.PENDING_SUPPORT_REVIEW,
        },
        data: {
          status: DisputeStatus.REJECTED,
          reviewedByUserId: reviewer.userId,
          resolvedAt,
        },
      });

      if (updatedCount.count !== 1) {
        throw new ConflictException({
          statusCode: HttpStatus.CONFLICT,
          code: DomainErrorCode.INVALID_STATE_TRANSITION,
          error: 'Conflict',
          message: 'Dispute ticket status changed concurrently',
        });
      }

      await recordPaymentAudit(
        this.auditService,
        {
          actorUserId: reviewer.userId,
          actorType: mapRoleToActorType(reviewer.role),
          action: 'DISPUTE_TICKET_REJECTED',
          entityType: 'DisputeTicket',
          entityId: ticketId,
          beforeState: { status: DisputeStatus.PENDING_SUPPORT_REVIEW },
          afterState: {
            status: DisputeStatus.REJECTED,
            reviewedByUserId: reviewer.userId.toString(),
            resolvedAt: resolvedAt.toISOString(),
          },
          rationale: notes,
          ipAddress: ipAddress ?? null,
        },
        tx,
      );

      return tx.disputeTicket.findUniqueOrThrow({ where: { id: ticketId } });
    });

    await enqueueUserSmsNotification(
      this.usersService,
      this.notificationsService,
      {
        recipientUserId: rejected.requestedByUserId,
        paymentId: rejected.paymentId,
        eventType: NOTIFICATION_EVENT_TYPES.DISPUTE_REJECTED,
        messageBody: `Your dispute ticket #${rejected.id.toString()} was reviewed and rejected: ${notes}`,
      },
    );

    return mapDisputeToDto(rejected, null);
  }
}
