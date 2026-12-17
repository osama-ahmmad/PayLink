import {
  ConflictException,
  HttpStatus,
  Inject,
  Injectable,
} from '@nestjs/common';
import {
  ActorType,
  BillerCancellationStatus,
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
import { toMoneyString } from '../../../common/utils/serialization.util.js';
import { Prisma } from '../../../generated/prisma/client.js';
import { PrismaService } from '../../../prisma/prisma.service.js';
import { UsersService } from '../../identity-administration/users/users.service.js';
import { AuditService } from '../../supporting/audit/audit.service.js';
import { NOTIFICATION_EVENT_TYPES } from '../../supporting/notifications/interfaces/notification-events.interface.js';
import { NotificationsService } from '../../supporting/notifications/notifications.service.js';
import {
  enqueueUserSmsNotification,
  recordPaymentAudit,
} from '../common/payment-audit-notification.util.js';
import {
  PAYMENT_BILLER_GATEWAY,
  type PaymentBillerGateway,
} from '../common/payment-biller.gateway.js';
import {
  PAYMENT_FINANCIAL_GATEWAY,
  type PaymentFinancialGateway,
} from '../common/payment-financial.gateway.js';
import { PaymentsService } from '../payments/payments.service.js';
import type {
  CreateCompletedPaymentRefundDto,
  ListRefundsQueryDto,
  RefundTransactionDto,
} from './dto/refund.dto.js';

interface RefundRowWithPayment {
  id: bigint;
  paymentId: bigint;
  disputeTicketId: bigint | null;
  refundAmount: Prisma.Decimal;
  status: RefundStatus;
  reason: string;
  billerCancellationStatus: BillerCancellationStatus;
  createdAt: Date;
  updatedAt: Date;
  payment: {
    serviceFee: Prisma.Decimal;
    agentCommission: Prisma.Decimal;
    initiatedByUserId: bigint;
    payerWallet: { userId: bigint };
  };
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

function mapRefundToDto(row: RefundRowWithPayment): RefundTransactionDto {
  return {
    id: row.id,
    paymentId: row.paymentId,
    disputeTicketId: row.disputeTicketId,
    refundAmount: toMoneyString(row.refundAmount),
    retainedServiceFee: toMoneyString(row.payment.serviceFee),
    retainedAgentCommission: toMoneyString(row.payment.agentCommission),
    status: row.status,
    reason: row.reason,
    billerCancellationStatus: row.billerCancellationStatus,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

/**
 * Completed-payment refunds domain service (FR-27, BR-REF-01, AMB-01, UC-06).
 *
 * Primary model: refund_transactions.
 * Financial invariants:
 * - Only COMPLETED payments are eligible; original Payment.status remains COMPLETED.
 * - Refunds strictly the exact billAmount only; service fees and agent commissions
 *   are retained and never clawed back.
 * - Prevents duplicate refunds per payment and per dispute ticket.
 * - Coordinates financial posting strictly via PaymentFinancialGateway.
 */
@Injectable()
export class RefundsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly paymentsService: PaymentsService,
    private readonly usersService: UsersService,
    private readonly auditService: AuditService,
    private readonly notificationsService: NotificationsService,
    @Inject(PAYMENT_FINANCIAL_GATEWAY)
    private readonly financialGateway: PaymentFinancialGateway,
    @Inject(PAYMENT_BILLER_GATEWAY)
    private readonly billerGateway: PaymentBillerGateway,
  ) {}

  async executeCompletedPaymentRefund(
    approver: AuthenticatedUser,
    dto: CreateCompletedPaymentRefundDto,
    ipAddress?: string | null,
  ): Promise<RefundTransactionDto> {
    if (
      approver.role !== UserRole.SUPPORT &&
      approver.role !== UserRole.ADMIN
    ) {
      throw new DomainException(
        DomainErrorCode.FORBIDDEN,
        'Only support staff or administrators may execute completed-payment refunds',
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
    const disputeTicketId =
      dto.disputeTicketId !== undefined && dto.disputeTicketId !== null
        ? BigInt(dto.disputeTicketId)
        : null;

    const actorType = mapRoleToActorType(approver.role);

    // Step 1 (DEF-05, DEF-06): Lock Payment row (FOR UPDATE), validate eligibility,
    // prevent concurrent duplicate refunds, and create (or re-initiate a prior FAILED)
    // RefundTransaction in INITIATED status (bill amount only per BR-REF-01).
    const initiatedContext = await this.prisma.runInTransaction(async (tx) => {
      if (typeof tx.$queryRaw === 'function') {
        await tx.$queryRaw(
          Prisma.sql`SELECT "id" FROM "payments" WHERE "id" = ${paymentId} FOR UPDATE`,
        );
      }

      const payment = await this.paymentsService.findPaymentForInternalWorkflow(
        paymentId,
        tx,
      );

      if (!payment) {
        throw new DomainException(
          DomainErrorCode.RESOURCE_NOT_FOUND,
          'Original payment not found',
          HttpStatus.NOT_FOUND,
        );
      }

      if (payment.status !== PaymentStatus.COMPLETED) {
        throw new ConflictException({
          statusCode: HttpStatus.CONFLICT,
          code: DomainErrorCode.INVALID_STATE_TRANSITION,
          error: 'Conflict',
          message: `Completed-payment refunds require Payment.status = COMPLETED (current status: ${payment.status})`,
        });
      }

      const existingRefund = await tx.refundTransaction.findFirst({
        where: {
          paymentId,
          status: { in: [RefundStatus.INITIATED, RefundStatus.COMPLETED] },
        },
        select: { id: true, status: true },
      });

      if (existingRefund) {
        throw new DomainException(
          DomainErrorCode.CONFLICT,
          `A refund transaction (#${existingRefund.id.toString()}, status: ${existingRefund.status}) already exists for this payment`,
          HttpStatus.CONFLICT,
        );
      }

      let failedRefundToRetryId: bigint | null = null;
      if (disputeTicketId !== null) {
        const ticket = await tx.disputeTicket.findUnique({
          where: { id: disputeTicketId },
          select: {
            id: true,
            paymentId: true,
            status: true,
            refundTransaction: { select: { id: true, status: true } },
          },
        });

        if (!ticket) {
          throw new DomainException(
            DomainErrorCode.RESOURCE_NOT_FOUND,
            'Referenced dispute ticket not found',
            HttpStatus.NOT_FOUND,
          );
        }

        if (ticket.paymentId !== paymentId) {
          throw new DomainException(
            DomainErrorCode.VALIDATION_ERROR,
            'Dispute ticket does not belong to the specified payment',
            HttpStatus.BAD_REQUEST,
          );
        }

        if (ticket.status !== DisputeStatus.APPROVED) {
          throw new DomainException(
            DomainErrorCode.CONFLICT,
            `Dispute ticket must be APPROVED before issuing a refund (current status: ${ticket.status})`,
            HttpStatus.CONFLICT,
          );
        }

        if (ticket.refundTransaction !== null) {
          if (ticket.refundTransaction.status === RefundStatus.FAILED) {
            failedRefundToRetryId = ticket.refundTransaction.id;
          } else {
            throw new DomainException(
              DomainErrorCode.CONFLICT,
              'A refund transaction already exists for this dispute ticket',
              HttpStatus.CONFLICT,
            );
          }
        }
      }

      const refund =
        failedRefundToRetryId !== null
          ? await tx.refundTransaction.update({
              where: { id: failedRefundToRetryId },
              data: {
                status: RefundStatus.INITIATED,
                reason,
                billerCancellationStatus: BillerCancellationStatus.NOT_SENT,
              },
            })
          : await tx.refundTransaction.create({
              data: {
                paymentId: payment.id,
                disputeTicketId,
                refundAmount: new Prisma.Decimal(payment.billAmount),
                status: RefundStatus.INITIATED,
                reason,
                billerCancellationStatus: BillerCancellationStatus.NOT_SENT,
              },
            });

      return { refund, payment };
    });

    const { refund, payment } = initiatedContext;

    // Step 2 (UC-06 step 8): Notify external biller adapter to cancel bill
    let cancellationStatus: BillerCancellationStatus =
      BillerCancellationStatus.NOT_SENT;
    const biller = await this.billerGateway.getBillerById(payment.billerId);

    if (biller) {
      try {
        const confirmed = await this.billerGateway.notifyCancellation(
          biller,
          payment.paymentReference,
        );
        cancellationStatus = confirmed
          ? BillerCancellationStatus.CONFIRMED
          : BillerCancellationStatus.REJECTED_BY_BILLER;
      } catch (error) {
        // If no BillerAdapter is registered yet (HTTP 503), preserve NOT_SENT
        // instead of blocking or mislabeling as SENT; real adapter errors fail refund.
        if (
          error instanceof DomainException &&
          error.getStatus() === HttpStatus.SERVICE_UNAVAILABLE
        ) {
          cancellationStatus = BillerCancellationStatus.NOT_SENT;
        } else {
          await this.prisma.refundTransaction.update({
            where: { id: refund.id },
            data: {
              status: RefundStatus.FAILED,
              billerCancellationStatus: BillerCancellationStatus.SENT,
            },
          });
          throw error;
        }
      }

      // UC-06 Exception Flow 8a: Biller explicitly rejected cancellation
      if (cancellationStatus === BillerCancellationStatus.REJECTED_BY_BILLER) {
        await this.prisma.runInTransaction(async (tx) => {
          await tx.refundTransaction.update({
            where: { id: refund.id },
            data: {
              status: RefundStatus.FAILED,
              billerCancellationStatus:
                BillerCancellationStatus.REJECTED_BY_BILLER,
            },
          });

          await recordPaymentAudit(
            this.auditService,
            {
              actorUserId: approver.userId,
              actorType,
              action: 'COMPLETED_PAYMENT_REFUND_BILLER_REJECTED',
              entityType: 'RefundTransaction',
              entityId: refund.id,
              beforeState: { status: RefundStatus.INITIATED },
              afterState: {
                status: RefundStatus.FAILED,
                billerCancellationStatus:
                  BillerCancellationStatus.REJECTED_BY_BILLER,
              },
              rationale:
                'External biller rejected bill cancellation request; escalated for manual review',
              ipAddress: ipAddress ?? null,
            },
            tx,
          );
        });

        throw new DomainException(
          DomainErrorCode.CONFLICT,
          'External biller rejected the cancellation request; refund marked FAILED for manual settlement review',
          HttpStatus.UNPROCESSABLE_ENTITY,
        );
      }
    }

    // Step 3 (UC-06 step 9–11): Atomically post bill-only ledger refund & mark RefundTransaction COMPLETED
    let completedRefund: RefundRowWithPayment;
    try {
      completedRefund = await this.prisma.runInTransaction(async (tx) => {
        await this.financialGateway.postCompletedPaymentRefund(
          {
            refundTransactionId: refund.id,
            paymentId: payment.id,
            paymentReference: payment.paymentReference,
            payerWalletId: payment.payerWalletId,
            refundAmount: payment.billAmount,
            retainedServiceFee: payment.serviceFee,
            retainedAgentCommission: payment.agentCommission,
            reason,
          },
          tx,
        );

        const updated = await tx.refundTransaction.update({
          where: { id: refund.id },
          data: {
            status: RefundStatus.COMPLETED,
            billerCancellationStatus: cancellationStatus,
          },
          include: {
            payment: {
              select: {
                serviceFee: true,
                agentCommission: true,
                initiatedByUserId: true,
                payerWallet: { select: { userId: true } },
              },
            },
          },
        });

        await recordPaymentAudit(
          this.auditService,
          {
            actorUserId: approver.userId,
            actorType,
            action: 'COMPLETED_PAYMENT_REFUNDED',
            entityType: 'RefundTransaction',
            entityId: refund.id,
            beforeState: { status: RefundStatus.INITIATED },
            afterState: {
              status: RefundStatus.COMPLETED,
              paymentId: payment.id.toString(),
              paymentStatus: PaymentStatus.COMPLETED,
              refundAmount: payment.billAmount,
              retainedServiceFee: payment.serviceFee,
              retainedAgentCommission: payment.agentCommission,
              billerCancellationStatus: cancellationStatus,
            },
            rationale: reason,
            ipAddress: ipAddress ?? null,
          },
          tx,
        );

        return updated;
      });
    } catch (error) {
      await this.prisma.refundTransaction.update({
        where: { id: refund.id },
        data: {
          status: RefundStatus.FAILED,
          billerCancellationStatus: cancellationStatus,
        },
      });
      throw error;
    }

    await enqueueUserSmsNotification(
      this.usersService,
      this.notificationsService,
      {
        recipientUserId: payment.payerUserId,
        paymentId: payment.id,
        eventType: NOTIFICATION_EVENT_TYPES.REFUND_COMPLETED,
        messageBody: `Refund of ${payment.billAmount} EGP for completed payment ${payment.paymentReference} has been credited to your wallet (service fee retained per policy).`,
      },
    );

    return mapRefundToDto(completedRefund);
  }

  async listRefunds(
    query: ListRefundsQueryDto,
    requester: AuthenticatedUser,
  ): Promise<PaginatedResult<RefundTransactionDto>> {
    const isPrivileged =
      requester.role === UserRole.SUPPORT || requester.role === UserRole.ADMIN;

    const where: Prisma.RefundTransactionWhereInput = {
      ...(query.paymentId ? { paymentId: BigInt(query.paymentId) } : {}),
      ...(query.status ? { status: query.status } : {}),
      ...(!isPrivileged
        ? {
            payment: {
              OR: [
                { initiatedByUserId: requester.userId },
                { payerWallet: { userId: requester.userId } },
              ],
            },
          }
        : {}),
    };

    const skip = (query.page - 1) * query.limit;
    const [rows, totalItems] = await Promise.all([
      this.prisma.refundTransaction.findMany({
        where,
        include: {
          payment: {
            select: {
              serviceFee: true,
              agentCommission: true,
              initiatedByUserId: true,
              payerWallet: { select: { userId: true } },
            },
          },
        },
        orderBy: { createdAt: 'desc' },
        skip,
        take: query.limit,
      }),
      this.prisma.refundTransaction.count({ where }),
    ]);

    return buildPaginatedResult(
      rows.map(mapRefundToDto),
      totalItems,
      query.page,
      query.limit,
    );
  }

  async getRefundByIdForRequester(
    refundId: bigint,
    requester: AuthenticatedUser,
  ): Promise<RefundTransactionDto> {
    const row = await this.prisma.refundTransaction.findUnique({
      where: { id: refundId },
      include: {
        payment: {
          select: {
            serviceFee: true,
            agentCommission: true,
            initiatedByUserId: true,
            payerWallet: { select: { userId: true } },
          },
        },
      },
    });

    if (!row) {
      throw new DomainException(
        DomainErrorCode.RESOURCE_NOT_FOUND,
        'Refund transaction not found',
        HttpStatus.NOT_FOUND,
      );
    }

    const isPrivileged =
      requester.role === UserRole.SUPPORT || requester.role === UserRole.ADMIN;
    const isOwner =
      row.payment.initiatedByUserId === requester.userId ||
      row.payment.payerWallet.userId === requester.userId;

    if (!isPrivileged && !isOwner) {
      throw new DomainException(
        DomainErrorCode.FORBIDDEN,
        'You do not have permission to access this refund transaction',
        HttpStatus.FORBIDDEN,
      );
    }

    return mapRefundToDto(row);
  }
}
