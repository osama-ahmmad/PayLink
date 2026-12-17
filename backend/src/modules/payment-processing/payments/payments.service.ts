import { randomBytes } from 'node:crypto';
import {
  ConflictException,
  HttpStatus,
  Inject,
  Injectable,
  Logger,
  NotImplementedException,
  Optional,
} from '@nestjs/common';
import {
  AccountStatus,
  ActorType,
  ApprovalStatus,
  BillInquiryStatus,
  BillerProtocol,
  BillerStatus,
  CallbackProcessingStatus,
  NotificationChannel,
  PaymentStatus,
  UserRole,
} from '../../../common/enums/domain.enums.js';
import {
  DomainErrorCode,
  DomainException,
} from '../../../common/exceptions/domain.exception.js';
import type { AuthenticatedUser } from '../../../common/types/authenticated-user.interface.js';
import {
  buildPaginatedResult,
  type DecimalAmountString,
  type PaginatedResult,
} from '../../../common/types/shared-contracts.interface.js';
import {
  sumMoneyAmounts,
  toMoneyString,
} from '../../../common/utils/serialization.util.js';
import { Prisma } from '../../../generated/prisma/client.js';
import { PrismaService } from '../../../prisma/prisma.service.js';
import type { PrismaTransactionClient } from '../../../prisma/prisma.types.js';
import type { BillerPaymentResponse } from '../../biller-management/billers/interfaces/biller-adapter.interface.js';
import { LimitsService } from '../../identity-administration/limits/limits.service.js';
import type { UserProfileDto } from '../../identity-administration/users/dto/user-account.dto.js';
import { UsersService } from '../../identity-administration/users/users.service.js';
import { AuditService } from '../../supporting/audit/audit.service.js';
import { FraudService } from '../../supporting/fraud/fraud.service.js';
import { NOTIFICATION_EVENT_TYPES } from '../../supporting/notifications/interfaces/notification-events.interface.js';
import { NotificationsService } from '../../supporting/notifications/notifications.service.js';
import {
  enqueuePaymentNotification,
  recordPaymentAudit,
} from '../common/payment-audit-notification.util.js';
import {
  PAYMENT_BILLER_GATEWAY,
  type PaymentBillerContext,
  type PaymentBillerGateway,
} from '../common/payment-biller.gateway.js';
import {
  PAYMENT_CALLBACK_SIGNATURE_VERIFIER,
  type PaymentCallbackSignatureVerifier,
} from '../common/payment-callback-signature.verifier.js';
import {
  PAYMENT_FINANCIAL_GATEWAY,
  type PaymentFinancialGateway,
} from '../common/payment-financial.gateway.js';
import type {
  ApproveAgentPaymentOtpDto,
  BillerCallbackAckDto,
  DueRetriesBatchResultDto,
  InitiatePaymentDto,
  ListPaymentsQueryDto,
  PaymentDetailDto,
  PaymentStateHistoryItemDto,
  ProcessBillerCallbackDto,
} from './dto/payment.dto.js';
import {
  classifyBillerError,
  computeNextRetryAt,
  DEFAULT_BILLER_TIMEOUT_MS,
  executeWithBillerTimeout,
  isRetryableBillerOutcome,
  MAX_UNKNOWN_RETRY_ATTEMPTS,
  PAYMENT_BILLER_TIMEOUT_MS,
} from './policies/payment-retry.policy.js';
import { PaymentStateMachine } from './state/payment-state-machine.js';
import {
  generateSixDigitOtp,
  hashOtp,
  verifyOtpHash,
} from './utils/otp.util.js';

const OTP_TTL_MS = 5 * 60_000;
const MAX_OTP_ATTEMPTS = 3;
const VELOCITY_WINDOW_MS = 60_000;
const VELOCITY_MAX_ATTEMPTS = 5;
const ROLLING_24H_WINDOW_MS = 24 * 60 * 60_000;

const SUCCESS_CALLBACK_EVENTS = new Set([
  'SUCCESS',
  'PAID',
  'COMPLETED',
  'CONFIRMED_PAID',
  'PAYMENT_SUCCESS',
  'PAYMENT_COMPLETED',
]);

const FAILURE_CALLBACK_EVENTS = new Set([
  'FAILED',
  'FAILURE',
  'REJECTED',
  'REFUSED',
  'PAYMENT_FAILED',
  'PAYMENT_REJECTED',
]);

const PAYMENT_DETAIL_INCLUDE = {
  stateHistory: {
    orderBy: [{ changedAt: 'asc' }, { id: 'asc' }],
  },
  callbacks: {
    orderBy: [{ receivedAt: 'asc' }, { id: 'asc' }],
  },
  agentApprovals: {
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
  },
  refundTransactions: {
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  },
  disputeTicket: true,
} satisfies Prisma.PaymentInclude;

type PaymentWithRelations = Prisma.PaymentGetPayload<{
  include: typeof PAYMENT_DETAIL_INCLUDE;
}>;

export interface PaymentInitiationResult {
  readonly payment: PaymentDetailDto;
  readonly httpStatus: HttpStatus;
  readonly idempotentReplay: boolean;
}

export interface InternalPaymentWorkflowContext {
  readonly id: bigint;
  readonly billerId: bigint;
  readonly billerCode: string;
  readonly initiatedByUserId: bigint;
  readonly payerUserId: bigint;
  readonly payerWalletId: bigint;
  readonly agentWalletId: bigint | null;
  readonly paymentReference: string;
  readonly billReference: string;
  readonly billAmount: DecimalAmountString;
  readonly serviceFee: DecimalAmountString;
  readonly agentCommission: DecimalAmountString;
  readonly totalAmount: DecimalAmountString;
  readonly status: PaymentStatus;
}

/**
 * Read-only payment snapshot exposed to `ReconciliationModule` so reconciliation
 * never queries `payments` privately across module boundaries (FR-26, UC-07).
 */
export interface ReconciliationPaymentSnapshot {
  readonly id: bigint;
  readonly billerId: bigint;
  readonly paymentReference: string;
  readonly billReference: string;
  readonly externalTransactionReference: string | null;
  readonly billAmount: DecimalAmountString;
  readonly serviceFee: DecimalAmountString;
  readonly totalAmount: DecimalAmountString;
  readonly status: PaymentStatus;
  readonly createdAt: Date;
  readonly completedAt: Date | null;
}

export interface FindPaymentsForReconciliationInput {
  readonly billerId: bigint;
  readonly businessDate: Date;
  readonly paymentReferences: readonly string[];
  readonly externalTransactionReferences: readonly string[];
}

export interface ResolvePaymentFromReconciliationInput {
  readonly paymentId: bigint;
  readonly outcome: 'PAID' | 'REJECTED';
  readonly externalTransactionReference?: string;
  readonly reason: string;
  readonly actor?: AuthenticatedUser;
  readonly ipAddress?: string | null;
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

function mapPaymentToDto(
  row: PaymentWithRelations,
  extra?: { idempotentReplay?: boolean; approvalRequired?: boolean },
): PaymentDetailDto {
  return {
    id: row.id,
    billInquiryId: row.billInquiryId,
    billerId: row.billerId,
    initiatedByUserId: row.initiatedByUserId,
    payerWalletId: row.payerWalletId,
    agentWalletId: row.agentWalletId,
    idempotencyKey: row.idempotencyKey,
    paymentReference: row.paymentReference,
    billReference: row.billReference,
    billAmount: toMoneyString(row.billAmount),
    serviceFee: toMoneyString(row.serviceFee),
    agentCommission: toMoneyString(row.agentCommission),
    totalAmount: toMoneyString(row.totalAmount),
    status: row.status,
    externalTransactionReference: row.externalTransactionReference,
    retryCount: row.retryCount,
    nextRetryAt: row.nextRetryAt,
    completedAt: row.completedAt,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    ...(extra?.idempotentReplay !== undefined
      ? { idempotentReplay: extra.idempotentReplay }
      : {}),
    ...(extra?.approvalRequired !== undefined
      ? { approvalRequired: extra.approvalRequired }
      : {}),
    stateHistory: row.stateHistory.map((item) => ({
      id: item.id,
      paymentId: item.paymentId,
      fromStatus: item.fromStatus,
      toStatus: item.toStatus,
      actorType: item.actorType,
      actorId: item.actorId,
      reason: item.reason,
      changedAt: item.changedAt,
    })),
    callbacks: row.callbacks.map((cb) => ({
      id: cb.id,
      externalEventId: cb.externalEventId,
      externalTransactionReference: cb.externalTransactionReference,
      eventType: cb.eventType,
      signatureValid: cb.signatureValid,
      processingStatus: cb.processingStatus,
      receivedAt: cb.receivedAt,
      processedAt: cb.processedAt,
    })),
    agentApprovals: row.agentApprovals.map((approval) => ({
      id: approval.id,
      status: approval.status,
      attemptCount: approval.attemptCount,
      expiresAt: approval.expiresAt,
      verifiedAt: approval.verifiedAt,
    })),
    refundTransactions: row.refundTransactions.map((refund) => ({
      id: refund.id,
      disputeTicketId: refund.disputeTicketId,
      refundAmount: toMoneyString(refund.refundAmount),
      status: refund.status,
      reason: refund.reason,
      billerCancellationStatus: refund.billerCancellationStatus,
      createdAt: refund.createdAt,
    })),
    disputeTicket: row.disputeTicket
      ? {
          id: row.disputeTicket.id,
          requestedByUserId: row.disputeTicket.requestedByUserId,
          reviewedByUserId: row.disputeTicket.reviewedByUserId,
          reason: row.disputeTicket.reason,
          status: row.disputeTicket.status,
          createdAt: row.disputeTicket.createdAt,
          resolvedAt: row.disputeTicket.resolvedAt,
        }
      : null,
  };
}

function generatePaymentReference(): string {
  const randomHex = randomBytes(4).toString('hex').toUpperCase();
  return `PAY-${Date.now()}-${randomHex}`;
}

function isUniqueConstraintError(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    (error as { code?: unknown }).code === 'P2002'
  );
}

function resolveHttpStatusForPayment(status: PaymentStatus): HttpStatus {
  if (
    status === PaymentStatus.UNKNOWN ||
    status === PaymentStatus.SENT_TO_BILLER ||
    status === PaymentStatus.INITIATED
  ) {
    return HttpStatus.ACCEPTED;
  }
  return HttpStatus.OK;
}

/**
 * Payment orchestration domain service (FR-09..FR-15, FR-17..FR-20, UC-01, UC-02, UC-04, UC-05, UC-12).
 *
 * Primary models: payments, payment_state_history, payment_callbacks, agent_payment_approvals.
 * All financial postings, balance checks, fee calculations, biller integrations,
 * user/limit checks, audits, and notifications execute through public service
 * contracts and hexagonal ports — never direct writes to other modules' tables.
 */
@Injectable()
export class PaymentsService {
  private readonly logger = new Logger(PaymentsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly stateMachine: PaymentStateMachine,
    private readonly usersService: UsersService,
    private readonly limitsService: LimitsService,
    private readonly fraudService: FraudService,
    private readonly auditService: AuditService,
    private readonly notificationsService: NotificationsService,
    @Inject(PAYMENT_FINANCIAL_GATEWAY)
    private readonly financialGateway: PaymentFinancialGateway,
    @Inject(PAYMENT_BILLER_GATEWAY)
    private readonly billerGateway: PaymentBillerGateway,
    @Inject(PAYMENT_CALLBACK_SIGNATURE_VERIFIER)
    private readonly callbackSignatureVerifier: PaymentCallbackSignatureVerifier,
    @Optional()
    @Inject(PAYMENT_BILLER_TIMEOUT_MS)
    private readonly billerTimeoutMs: number = DEFAULT_BILLER_TIMEOUT_MS,
  ) {}

  private normalizeIdempotencyKey(rawKey: string): string {
    const key = rawKey.trim();
    if (key.length < 8 || key.length > 128) {
      throw new DomainException(
        DomainErrorCode.VALIDATION_ERROR,
        'Idempotency-Key header is required and must be between 8 and 128 characters',
        HttpStatus.BAD_REQUEST,
      );
    }
    return key;
  }

  private parsePositiveBillAmount(rawAmount: string): DecimalAmountString {
    let parsed: Prisma.Decimal;
    try {
      parsed = new Prisma.Decimal(rawAmount);
    } catch {
      throw new DomainException(
        DomainErrorCode.VALIDATION_ERROR,
        'billAmount must be a valid decimal amount',
        HttpStatus.BAD_REQUEST,
      );
    }
    if (parsed.lte(0)) {
      throw new DomainException(
        DomainErrorCode.VALIDATION_ERROR,
        'billAmount must be greater than 0.00 EGP',
        HttpStatus.BAD_REQUEST,
      );
    }
    return toMoneyString(parsed);
  }

  private assertAccountEligibleForPayment(
    user: UserProfileDto,
    now: Date,
  ): void {
    if (
      user.status === AccountStatus.DEACTIVATED ||
      user.deletedAt !== null ||
      user.status === AccountStatus.MANUALLY_BLOCKED
    ) {
      throw new DomainException(
        DomainErrorCode.ACCOUNT_BLOCKED,
        'Account is blocked or deactivated and cannot initiate payments',
        HttpStatus.FORBIDDEN,
      );
    }

    if (
      user.status === AccountStatus.VELOCITY_BLOCKED &&
      user.velocityBlockedUntil !== null &&
      user.velocityBlockedUntil.getTime() > now.getTime()
    ) {
      throw new DomainException(
        DomainErrorCode.VELOCITY_BLOCKED,
        `Account is temporarily velocity-blocked until ${user.velocityBlockedUntil.toISOString()}`,
        HttpStatus.UNPROCESSABLE_ENTITY,
      );
    }
  }

  private assertIdempotentReplayMatches(
    existing: PaymentWithRelations,
    actor: AuthenticatedUser,
    expected: {
      billerId: bigint;
      billReference: string;
      billAmount: DecimalAmountString;
      billInquiryId: bigint | null;
    },
  ): void {
    if (existing.initiatedByUserId !== actor.userId) {
      throw new DomainException(
        DomainErrorCode.DUPLICATE_IDEMPOTENCY_KEY,
        'Idempotency-Key is already associated with another payment',
        HttpStatus.CONFLICT,
      );
    }

    if (
      existing.billerId !== expected.billerId ||
      existing.billReference !== expected.billReference ||
      toMoneyString(existing.billAmount) !== expected.billAmount ||
      existing.billInquiryId !== expected.billInquiryId
    ) {
      throw new DomainException(
        DomainErrorCode.DUPLICATE_IDEMPOTENCY_KEY,
        'Idempotency-Key was already used with different payment parameters',
        HttpStatus.CONFLICT,
      );
    }
  }

  /**
   * Authoritative transactional transition helper: validates via `PaymentStateMachine`,
   * enforces atomic compare-and-swap (`WHERE id = paymentId AND status = expectedFrom`)
   * to reject stale or concurrent transitions, and appends an immutable
   * `PaymentStateHistory` row in the same ACID transaction.
   */
  private async transitionPaymentInTx(
    tx: PrismaTransactionClient,
    params: {
      paymentId: bigint;
      expectedFrom: PaymentStatus;
      toStatus: PaymentStatus;
      actorType: ActorType;
      actorId: bigint | null;
      reason: string;
      updateData?: Omit<Prisma.PaymentUpdateManyMutationInput, 'status'>;
    },
  ): Promise<void> {
    this.stateMachine.assertTransition(params.expectedFrom, params.toStatus);

    const updated = await tx.payment.updateMany({
      where: {
        id: params.paymentId,
        status: params.expectedFrom,
      },
      data: {
        ...params.updateData,
        status: params.toStatus,
      },
    });

    if (updated.count !== 1) {
      throw new ConflictException({
        statusCode: HttpStatus.CONFLICT,
        code: DomainErrorCode.INVALID_STATE_TRANSITION,
        error: 'Conflict',
        message: `Stale or concurrent payment state transition from ${params.expectedFrom} to ${params.toStatus} on payment ${params.paymentId.toString()}`,
      });
    }

    await tx.paymentStateHistory.create({
      data: {
        paymentId: params.paymentId,
        fromStatus: params.expectedFrom,
        toStatus: params.toStatus,
        actorType: params.actorType,
        actorId: params.actorId,
        reason: params.reason,
      },
    });
  }

  private async evaluateFraudAndLimits(
    payerUser: UserProfileDto,
    payerWalletId: bigint,
    paymentId: bigint,
    billAmount: DecimalAmountString,
    now: Date,
    tx?: PrismaTransactionClient,
    ipAddress?: string | null,
  ): Promise<void> {
    let fraudServiceAvailable = true;
    try {
      await this.fraudService.evaluatePaymentEligibility(
        payerUser.id,
        billAmount,
        {
          payerWalletId,
          currentPaymentId: paymentId,
          now,
          tx,
          ipAddress,
        },
      );
    } catch (error) {
      if (error instanceof NotImplementedException) {
        fraudServiceAvailable = false;
      } else {
        throw error;
      }
    }

    if (!fraudServiceAvailable) {
      this.assertAccountEligibleForPayment(payerUser, now);
      // Fallback to Shimaa's live LimitsService + payment-table rolling 24h & velocity
      // checks inside the caller's wallet-locked transaction without mutating `users`.
      const db = tx ?? this.prisma;
      const window24hStart = new Date(now.getTime() - ROLLING_24H_WINDOW_MS);
      const recentPayments = await db.payment.findMany({
        where: {
          payerWalletId,
          id: { not: paymentId },
          createdAt: { gte: window24hStart },
          status: {
            in: [
              PaymentStatus.COMPLETED,
              PaymentStatus.FUNDS_HELD,
              PaymentStatus.SENT_TO_BILLER,
              PaymentStatus.UNKNOWN,
            ],
          },
        },
        select: { billAmount: true },
      });

      const rolling24hTotal =
        recentPayments.length > 0
          ? sumMoneyAmounts(...recentPayments.map((p) => p.billAmount))
          : '0.00';

      await this.limitsService.assertPaymentWithinLimits(
        {
          verificationTier: payerUser.verificationTier,
          amount: billAmount,
          rolling24hTotal,
        },
        tx,
      );

      const window60sStart = new Date(now.getTime() - VELOCITY_WINDOW_MS);
      // Count payments in the 60s window that were already evaluated (non-INITIATED)
      // or earlier-ID attempts so 5 concurrent requests pass while the 6th is blocked.
      const attemptsInWindow = await db.payment.count({
        where: {
          payerWalletId,
          id: { not: paymentId },
          createdAt: { gte: window60sStart },
          OR: [
            { status: { not: PaymentStatus.INITIATED } },
            { id: { lt: paymentId } },
          ],
        },
      });

      if (attemptsInWindow >= VELOCITY_MAX_ATTEMPTS) {
        throw new DomainException(
          DomainErrorCode.VELOCITY_BLOCKED,
          'Velocity limit exceeded: more than 5 payment attempts within 60 seconds',
          HttpStatus.UNPROCESSABLE_ENTITY,
        );
      }
    }
  }

  private async loadPaymentDetailOrThrow(
    paymentId: bigint,
    tx?: PrismaTransactionClient,
  ): Promise<PaymentWithRelations> {
    const db = tx ?? this.prisma;
    const row = await db.payment.findUnique({
      where: { id: paymentId },
      include: PAYMENT_DETAIL_INCLUDE,
    });
    if (!row) {
      throw new DomainException(
        DomainErrorCode.RESOURCE_NOT_FOUND,
        `Payment ${paymentId.toString()} was not found`,
        HttpStatus.NOT_FOUND,
      );
    }
    return row;
  }

  private async notifyCustomerPaymentOutcome(
    recipientUser: UserProfileDto,
    payment: PaymentWithRelations,
    messageBody: string,
    eventType: string = NOTIFICATION_EVENT_TYPES.NOTIFICATION_DISPATCH_REQUESTED,
    tx?: PrismaTransactionClient,
  ): Promise<void> {
    await enqueuePaymentNotification(
      this.notificationsService,
      {
        recipientUserId: recipientUser.id,
        paymentId: payment.id,
        channel: NotificationChannel.SMS,
        destination: recipientUser.phoneNumber,
        messageBody,
        eventType,
      },
      tx,
    );
    await enqueuePaymentNotification(
      this.notificationsService,
      {
        recipientUserId: recipientUser.id,
        paymentId: payment.id,
        channel: NotificationChannel.PUSH,
        destination: recipientUser.id.toString(),
        messageBody,
        eventType,
      },
      tx,
    );
  }

  private async executeInitiatedPaymentPipeline(params: {
    paymentId: bigint;
    biller: PaymentBillerContext;
    payerUser: UserProfileDto;
    actorType: ActorType;
    actorUserId: bigint;
    ipAddress?: string | null;
  }): Promise<PaymentInitiationResult> {
    const { paymentId, biller, payerUser, actorType, actorUserId, ipAddress } =
      params;
    const now = new Date();
    const initialPayment = await this.loadPaymentDetailOrThrow(paymentId);
    const billAmount = toMoneyString(initialPayment.billAmount);
    const serviceFee = toMoneyString(initialPayment.serviceFee);
    const agentCommission = toMoneyString(initialPayment.agentCommission);
    const totalAmount = toMoneyString(initialPayment.totalAmount);

    // Phases 1 & 2 (DEF-04): Atomically lock payer wallet (FOR UPDATE), evaluate
    // fraud/limits/velocity, verify balance, reserve funds, and transition
    // INITIATED -> FUNDS_HELD (or INITIATED -> REJECTED) so concurrent requests
    // can never bypass limits, double-spend, or leave an orphaned INITIATED row.
    let rejectionError: unknown = null;
    try {
      await this.prisma.runInTransaction(async (tx) => {
        await this.financialGateway.lockWalletsForUpdate?.(
          [initialPayment.payerWalletId],
          tx,
        );

        try {
          await this.evaluateFraudAndLimits(
            payerUser,
            initialPayment.payerWalletId,
            paymentId,
            billAmount,
            now,
            tx,
            ipAddress,
          );
        } catch (error) {
          rejectionError = error;
          const reason =
            error instanceof Error
              ? error.message
              : 'Payment eligibility rejected';
          await this.transitionPaymentInTx(tx, {
            paymentId,
            expectedFrom: PaymentStatus.INITIATED,
            toStatus: PaymentStatus.REJECTED,
            actorType: ActorType.SYSTEM,
            actorId: actorUserId,
            reason,
          });
          await recordPaymentAudit(
            this.auditService,
            {
              actorUserId,
              actorType,
              action: 'PAYMENT_REJECTED',
              entityType: 'Payment',
              entityId: paymentId,
              beforeState: { status: PaymentStatus.INITIATED },
              afterState: { status: PaymentStatus.REJECTED },
              rationale: reason,
              ipAddress: ipAddress ?? null,
            },
            tx,
          );
          return;
        }

        const balance = await this.financialGateway.computeWalletBalance(
          initialPayment.payerWalletId,
          tx,
        );

        if (new Prisma.Decimal(balance.availableBalance).lt(totalAmount)) {
          const reason = 'Insufficient available wallet balance';
          rejectionError = new DomainException(
            DomainErrorCode.INSUFFICIENT_FUNDS,
            'Insufficient available wallet balance for bill amount plus service fee',
            HttpStatus.UNPROCESSABLE_ENTITY,
          );
          await this.transitionPaymentInTx(tx, {
            paymentId,
            expectedFrom: PaymentStatus.INITIATED,
            toStatus: PaymentStatus.REJECTED,
            actorType: ActorType.SYSTEM,
            actorId: actorUserId,
            reason,
          });
          await recordPaymentAudit(
            this.auditService,
            {
              actorUserId,
              actorType,
              action: 'PAYMENT_REJECTED_INSUFFICIENT_FUNDS',
              entityType: 'Payment',
              entityId: paymentId,
              beforeState: { status: PaymentStatus.INITIATED },
              afterState: { status: PaymentStatus.REJECTED },
              rationale: reason,
              ipAddress: ipAddress ?? null,
            },
            tx,
          );
          return;
        }

        await this.financialGateway.holdFunds(
          {
            paymentId,
            paymentReference: initialPayment.paymentReference,
            idempotencyKey: initialPayment.idempotencyKey,
            payerWalletId: initialPayment.payerWalletId,
            totalAmount,
          },
          tx,
        );

        await this.transitionPaymentInTx(tx, {
          paymentId,
          expectedFrom: PaymentStatus.INITIATED,
          toStatus: PaymentStatus.FUNDS_HELD,
          actorType: ActorType.SYSTEM,
          actorId: actorUserId,
          reason: `Reserved ${totalAmount} EGP in wallet held balance`,
        });

        await recordPaymentAudit(
          this.auditService,
          {
            actorUserId,
            actorType,
            action: 'PAYMENT_FUNDS_HELD',
            entityType: 'Payment',
            entityId: paymentId,
            beforeState: { status: PaymentStatus.INITIATED },
            afterState: { status: PaymentStatus.FUNDS_HELD, totalAmount },
            rationale: 'Two-phase wallet funds reservation succeeded',
            ipAddress: ipAddress ?? null,
          },
          tx,
        );
      });
    } catch (error) {
      // Defense-in-depth: if LedgerService.holdFunds rejects with INSUFFICIENT_FUNDS
      // after rolling back the hold transaction, mark the payment REJECTED so it
      // never remains orphaned in INITIATED.
      if (
        error instanceof DomainException &&
        error.code === DomainErrorCode.INSUFFICIENT_FUNDS
      ) {
        await this.prisma.runInTransaction(async (tx) => {
          await this.transitionPaymentInTx(tx, {
            paymentId,
            expectedFrom: PaymentStatus.INITIATED,
            toStatus: PaymentStatus.REJECTED,
            actorType: ActorType.SYSTEM,
            actorId: actorUserId,
            reason: error.message,
          });
          await recordPaymentAudit(
            this.auditService,
            {
              actorUserId,
              actorType,
              action: 'PAYMENT_REJECTED_INSUFFICIENT_FUNDS',
              entityType: 'Payment',
              entityId: paymentId,
              beforeState: { status: PaymentStatus.INITIATED },
              afterState: { status: PaymentStatus.REJECTED },
              rationale: error.message,
              ipAddress: ipAddress ?? null,
            },
            tx,
          );
        });
      }
      throw error;
    }

    if (rejectionError !== null) {
      throw rejectionError;
    }

    // Phase 3a: Persist SENT_TO_BILLER before external network I/O
    await this.prisma.runInTransaction(async (tx) => {
      await this.transitionPaymentInTx(tx, {
        paymentId,
        expectedFrom: PaymentStatus.FUNDS_HELD,
        toStatus: PaymentStatus.SENT_TO_BILLER,
        actorType: ActorType.SYSTEM,
        actorId: actorUserId,
        reason: `Dispatched payment to biller ${biller.code}`,
      });
    });

    // Phase 3b: Dispatch to BillerAdapter with BR-BIL-01 10-second timeout guard
    let billerResponse: BillerPaymentResponse;
    try {
      billerResponse = await executeWithBillerTimeout(
        () =>
          this.billerGateway.executePayment(biller, {
            paymentReference: initialPayment.paymentReference,
            billReference: initialPayment.billReference,
            billAmount,
            idempotencyKey: initialPayment.idempotencyKey,
          }),
        this.billerTimeoutMs,
      );
    } catch (error) {
      const classification = classifyBillerError(error);
      if (classification === 'TRANSIENT_RETRYABLE') {
        billerResponse = {
          outcome: 'TIMEOUT',
          reason:
            error instanceof Error
              ? error.message
              : 'External biller request timed out',
        };
      } else {
        billerResponse = {
          outcome: 'REJECTED',
          reason:
            error instanceof Error
              ? error.message
              : 'External biller rejected the payment request',
        };
      }
    }

    return this.applyBillerExecutionOutcome({
      paymentId,
      fromStatus: PaymentStatus.SENT_TO_BILLER,
      billerResponse,
      biller,
      payerUser,
      billAmount,
      serviceFee,
      agentCommission,
      totalAmount,
      actorType: ActorType.SYSTEM,
      actorUserId,
      ipAddress,
    });
  }

  private async applyBillerExecutionOutcome(params: {
    paymentId: bigint;
    fromStatus:
      | typeof PaymentStatus.SENT_TO_BILLER
      | typeof PaymentStatus.UNKNOWN;
    billerResponse: BillerPaymentResponse;
    biller: PaymentBillerContext;
    payerUser: UserProfileDto;
    billAmount: DecimalAmountString;
    serviceFee: DecimalAmountString;
    agentCommission: DecimalAmountString;
    totalAmount: DecimalAmountString;
    actorType: ActorType;
    actorUserId: bigint | null;
    ipAddress?: string | null;
  }): Promise<PaymentInitiationResult> {
    const {
      paymentId,
      fromStatus,
      billerResponse,
      biller,
      payerUser,
      billAmount,
      serviceFee,
      agentCommission,
      totalAmount,
      actorType,
      actorUserId,
      ipAddress,
    } = params;

    if (billerResponse.outcome === 'PAID') {
      const completed = await this.prisma.runInTransaction(async (tx) => {
        const payment = await this.loadPaymentDetailOrThrow(paymentId, tx);
        const settledAt = new Date();

        await this.financialGateway.settleHold(
          {
            paymentId,
            paymentReference: payment.paymentReference,
            payerWalletId: payment.payerWalletId,
            agentWalletId: payment.agentWalletId,
            billerId: biller.id,
            billAmount,
            serviceFee,
            agentCommission,
            totalAmount,
          },
          tx,
        );

        await this.transitionPaymentInTx(tx, {
          paymentId,
          expectedFrom: fromStatus,
          toStatus: PaymentStatus.COMPLETED,
          actorType,
          actorId: actorUserId,
          reason:
            billerResponse.reason ??
            `Biller ${biller.code} confirmed payment PAID`,
          updateData: {
            completedAt: settledAt,
            nextRetryAt: null,
            ...(billerResponse.externalTransactionReference
              ? {
                  externalTransactionReference:
                    billerResponse.externalTransactionReference,
                }
              : {}),
          },
        });

        await recordPaymentAudit(
          this.auditService,
          {
            actorUserId,
            actorType,
            action: 'PAYMENT_COMPLETED',
            entityType: 'Payment',
            entityId: paymentId,
            beforeState: { status: fromStatus },
            afterState: {
              status: PaymentStatus.COMPLETED,
              totalAmount,
              externalTransactionReference:
                billerResponse.externalTransactionReference ?? null,
            },
            rationale: `Payment settled with biller ${biller.code}`,
            ipAddress: ipAddress ?? null,
          },
          tx,
        );

        const completedPayment = await this.loadPaymentDetailOrThrow(
          paymentId,
          tx,
        );

        await this.notifyCustomerPaymentOutcome(
          payerUser,
          completedPayment,
          `PayLink payment ${completedPayment.paymentReference} for ${biller.name} (${totalAmount} EGP) completed successfully.`,
          NOTIFICATION_EVENT_TYPES.PAYMENT_COMPLETED,
          tx,
        );

        return completedPayment;
      });

      return {
        payment: mapPaymentToDto(completed),
        httpStatus: HttpStatus.OK,
        idempotentReplay: false,
      };
    }

    if (billerResponse.outcome === 'ACCEPTED_ASYNC') {
      const updated = await this.prisma.runInTransaction(async (tx) => {
        if (billerResponse.externalTransactionReference) {
          await tx.payment.update({
            where: { id: paymentId },
            data: {
              externalTransactionReference:
                billerResponse.externalTransactionReference,
            },
          });
        }
        return this.loadPaymentDetailOrThrow(paymentId, tx);
      });

      return {
        payment: mapPaymentToDto(updated),
        httpStatus: HttpStatus.ACCEPTED,
        idempotentReplay: false,
      };
    }

    if (billerResponse.outcome === 'REJECTED') {
      const refusalReason =
        billerResponse.reason ?? `Biller ${biller.code} refused payment`;

      await this.prisma.runInTransaction(async (tx) => {
        await this.transitionPaymentInTx(tx, {
          paymentId,
          expectedFrom: fromStatus,
          toStatus: PaymentStatus.FAILED,
          actorType,
          actorId: actorUserId,
          reason: refusalReason,
          updateData: {
            nextRetryAt: null,
            ...(billerResponse.externalTransactionReference
              ? {
                  externalTransactionReference:
                    billerResponse.externalTransactionReference,
                }
              : {}),
          },
        });

        await recordPaymentAudit(
          this.auditService,
          {
            actorUserId,
            actorType,
            action: 'PAYMENT_FAILED',
            entityType: 'Payment',
            entityId: paymentId,
            beforeState: { status: fromStatus },
            afterState: { status: PaymentStatus.FAILED },
            rationale: refusalReason,
            ipAddress: ipAddress ?? null,
          },
          tx,
        );
      });

      let finalPayment: PaymentWithRelations;
      try {
        finalPayment = await this.executeFailedHoldReleaseInternal(
          paymentId,
          refusalReason,
          actorType,
          actorUserId,
          ipAddress,
          payerUser,
        );
      } catch (releaseError) {
        // UC-04 Exception Flow 4a: Retain FAILED status so hold release can be
        // retried safely without claiming refund success.
        this.logger.error(
          `Automated hold release failed for payment #${paymentId.toString()}; payment remains FAILED for retry: ${releaseError instanceof Error ? releaseError.message : 'unknown error'}`,
        );
        finalPayment = await this.loadPaymentDetailOrThrow(paymentId);
        await this.notifyCustomerPaymentOutcome(
          payerUser,
          finalPayment,
          `PayLink payment ${finalPayment.paymentReference} failed (${refusalReason}). Refund release is queued for recovery.`,
          NOTIFICATION_EVENT_TYPES.PAYMENT_FAILED,
        );
      }

      return {
        payment: mapPaymentToDto(finalPayment),
        httpStatus: HttpStatus.OK,
        idempotentReplay: false,
      };
    }

    // Outcome === 'TIMEOUT' (BR-BIL-01, BR-BIL-02, UC-05, Strict Rule 2.5)
    const timeoutNow = new Date();
    const nextRetryAt = computeNextRetryAt(0, timeoutNow);
    const timeoutReason =
      billerResponse.reason ??
      `Biller ${biller.code} timed out after ${this.billerTimeoutMs}ms; funds remain held pending automated retries`;

    const unknownPayment = await this.prisma.runInTransaction(async (tx) => {
      await this.transitionPaymentInTx(tx, {
        paymentId,
        expectedFrom: fromStatus,
        toStatus: PaymentStatus.UNKNOWN,
        actorType,
        actorId: actorUserId,
        reason: timeoutReason,
        updateData: {
          retryCount: 0,
          nextRetryAt,
        },
      });

      await recordPaymentAudit(
        this.auditService,
        {
          actorUserId,
          actorType,
          action: 'PAYMENT_MARKED_UNKNOWN',
          entityType: 'Payment',
          entityId: paymentId,
          beforeState: { status: fromStatus },
          afterState: {
            status: PaymentStatus.UNKNOWN,
            retryCount: 0,
            nextRetryAt: nextRetryAt?.toISOString() ?? null,
          },
          rationale: timeoutReason,
          ipAddress: ipAddress ?? null,
        },
        tx,
      );

      const loadedUnknown = await this.loadPaymentDetailOrThrow(paymentId, tx);

      await this.notifyCustomerPaymentOutcome(
        payerUser,
        loadedUnknown,
        `PayLink payment ${loadedUnknown.paymentReference} is processing. Final status is pending confirmation from ${biller.name}.`,
        NOTIFICATION_EVENT_TYPES.PAYMENT_UNKNOWN,
        tx,
      );

      return loadedUnknown;
    });

    return {
      payment: mapPaymentToDto(unknownPayment),
      httpStatus: HttpStatus.ACCEPTED,
      idempotentReplay: false,
    };
  }

  private async executeFailedHoldReleaseInternal(
    paymentId: bigint,
    reason: string,
    actorType: ActorType,
    actorUserId: bigint | null,
    ipAddress?: string | null,
    notifyRecipient?: UserProfileDto,
  ): Promise<PaymentWithRelations> {
    return this.prisma.runInTransaction(async (tx) => {
      const payment = await this.loadPaymentDetailOrThrow(paymentId, tx);
      const totalAmount = toMoneyString(payment.totalAmount);

      await this.financialGateway.releaseHold(
        {
          paymentId,
          paymentReference: payment.paymentReference,
          payerWalletId: payment.payerWalletId,
          totalAmount,
          reason,
        },
        tx,
      );

      await this.transitionPaymentInTx(tx, {
        paymentId,
        expectedFrom: PaymentStatus.FAILED,
        toStatus: PaymentStatus.REFUNDED,
        actorType,
        actorId: actorUserId,
        reason: `Released held funds (${totalAmount} EGP) back to available balance`,
        updateData: {
          nextRetryAt: null,
        },
      });

      await recordPaymentAudit(
        this.auditService,
        {
          actorUserId,
          actorType,
          action: 'PAYMENT_HOLD_RELEASED_REFUNDED',
          entityType: 'Payment',
          entityId: paymentId,
          beforeState: { status: PaymentStatus.FAILED },
          afterState: { status: PaymentStatus.REFUNDED, totalAmount },
          rationale: reason,
          ipAddress: ipAddress ?? null,
        },
        tx,
      );

      const refundedPayment = await this.loadPaymentDetailOrThrow(
        paymentId,
        tx,
      );

      if (notifyRecipient) {
        await this.notifyCustomerPaymentOutcome(
          notifyRecipient,
          refundedPayment,
          `PayLink payment ${refundedPayment.paymentReference} failed (${reason}). Held funds (${totalAmount} EGP) were returned to your available balance.`,
          NOTIFICATION_EVENT_TYPES.PAYMENT_REFUNDED,
          tx,
        );
      }

      return refundedPayment;
    });
  }

  async initiatePayment(
    actor: AuthenticatedUser,
    rawIdempotencyKey: string,
    dto: InitiatePaymentDto,
    ipAddress?: string | null,
  ): Promise<PaymentInitiationResult> {
    if (actor.role !== UserRole.CUSTOMER && actor.role !== UserRole.AGENT) {
      throw new DomainException(
        DomainErrorCode.FORBIDDEN,
        'Only customers and agents may initiate bill payments',
        HttpStatus.FORBIDDEN,
      );
    }

    const idempotencyKey = this.normalizeIdempotencyKey(rawIdempotencyKey);
    const billerId = BigInt(dto.billerId);
    const billInquiryId = dto.billInquiryId ? BigInt(dto.billInquiryId) : null;
    const billReference = dto.billReference.trim();
    const billAmount = this.parsePositiveBillAmount(dto.billAmount);

    // 1. Strict Idempotency Check (FR-10, BR-PAY-03)
    const existingByKey = await this.prisma.payment.findUnique({
      where: { idempotencyKey },
      include: PAYMENT_DETAIL_INCLUDE,
    });
    if (existingByKey) {
      this.assertIdempotentReplayMatches(existingByKey, actor, {
        billerId,
        billReference,
        billAmount,
        billInquiryId,
      });
      return {
        payment: mapPaymentToDto(existingByKey, { idempotentReplay: true }),
        httpStatus: resolveHttpStatusForPayment(existingByKey.status),
        idempotentReplay: true,
      };
    }

    const now = new Date();
    const initiator = await this.usersService.findById(actor.userId);
    if (!initiator) {
      throw new DomainException(
        DomainErrorCode.RESOURCE_NOT_FOUND,
        'Authenticated user account not found',
        HttpStatus.NOT_FOUND,
      );
    }
    this.assertAccountEligibleForPayment(initiator, now);

    // 2. Resolve Payer Wallet, Agent Wallet & Mode (UC-01 vs UC-02 Mode 1 & Mode 2)
    let payerUser: UserProfileDto = initiator;
    let payerWalletId: bigint;
    let agentWalletId: bigint | null = null;
    let isAgentAssisted = false;
    let requiresCustomerOtp = false;

    if (actor.role === UserRole.CUSTOMER) {
      if (dto.assistedCustomerPhone !== undefined) {
        throw new DomainException(
          DomainErrorCode.VALIDATION_ERROR,
          'assistedCustomerPhone is only permitted for agent-assisted payments',
          HttpStatus.BAD_REQUEST,
        );
      }
      if (initiator.walletId === null) {
        throw new DomainException(
          DomainErrorCode.RESOURCE_NOT_FOUND,
          'Customer wallet was not found',
          HttpStatus.NOT_FOUND,
        );
      }
      payerWalletId = initiator.walletId;
    } else {
      if (initiator.walletId === null) {
        throw new DomainException(
          DomainErrorCode.RESOURCE_NOT_FOUND,
          'Agent wallet was not found',
          HttpStatus.NOT_FOUND,
        );
      }
      isAgentAssisted = true;
      agentWalletId = initiator.walletId;

      if (dto.assistedCustomerPhone !== undefined) {
        const customer = await this.usersService.findByPhoneNumber(
          dto.assistedCustomerPhone,
        );
        if (!customer) {
          throw new DomainException(
            DomainErrorCode.RESOURCE_NOT_FOUND,
            'Assisted customer account not found',
            HttpStatus.NOT_FOUND,
          );
        }
        if (customer.role !== UserRole.CUSTOMER) {
          throw new DomainException(
            DomainErrorCode.VALIDATION_ERROR,
            'assistedCustomerPhone must belong to a customer account',
            HttpStatus.BAD_REQUEST,
          );
        }
        this.assertAccountEligibleForPayment(customer, now);
        if (customer.walletId === null) {
          throw new DomainException(
            DomainErrorCode.RESOURCE_NOT_FOUND,
            'Assisted customer wallet was not found',
            HttpStatus.NOT_FOUND,
          );
        }
        payerUser = customer;
        payerWalletId = customer.walletId;
        requiresCustomerOtp = true;
      } else {
        payerWalletId = initiator.walletId;
      }
    }

    // 3. Validate Biller Context (FR-06, US-09)
    const biller = await this.billerGateway.getBillerById(billerId);
    if (!biller) {
      throw new DomainException(
        DomainErrorCode.RESOURCE_NOT_FOUND,
        `Biller ${billerId.toString()} was not found`,
        HttpStatus.NOT_FOUND,
      );
    }
    if (biller.status !== BillerStatus.ACTIVE) {
      throw new DomainException(
        DomainErrorCode.BILLER_DISABLED,
        `Biller "${biller.name}" is currently disabled and cannot accept payments`,
        HttpStatus.UNPROCESSABLE_ENTITY,
      );
    }

    // 4. Validate BillInquiry Context if referenced (FR-08, APR-07, BR-BIL-03, DEF-03)
    if (billInquiryId !== null) {
      let inquiry;
      if (this.billerGateway.validateInquiryForPayment) {
        inquiry = await this.billerGateway.validateInquiryForPayment(
          billInquiryId,
          actor.userId,
          biller.id,
          undefined,
          [actor.userId, payerUser.id],
        );
      } else {
        inquiry = await this.billerGateway.getBillInquiryById(billInquiryId);
        if (!inquiry) {
          throw new DomainException(
            DomainErrorCode.RESOURCE_NOT_FOUND,
            `Bill inquiry ${billInquiryId.toString()} was not found`,
            HttpStatus.NOT_FOUND,
          );
        }
        if (inquiry.billerId !== biller.id) {
          throw new DomainException(
            DomainErrorCode.VALIDATION_ERROR,
            'billInquiryId does not belong to the specified billerId',
            HttpStatus.BAD_REQUEST,
          );
        }
        if (
          inquiry.requestedByUserId !== actor.userId &&
          inquiry.requestedByUserId !== payerUser.id
        ) {
          throw new DomainException(
            DomainErrorCode.FORBIDDEN,
            'You do not have permission to use another user bill inquiry',
            HttpStatus.FORBIDDEN,
          );
        }
        if (inquiry.status !== BillInquiryStatus.ACTIVE) {
          throw new DomainException(
            DomainErrorCode.CONFLICT,
            `Bill inquiry ${inquiry.inquiryReference} is not active (status: ${inquiry.status})`,
            HttpStatus.CONFLICT,
          );
        }
        if (inquiry.expiresAt.getTime() <= now.getTime()) {
          throw new DomainException(
            DomainErrorCode.CONFLICT,
            `Bill inquiry ${inquiry.inquiryReference} has expired`,
            HttpStatus.CONFLICT,
          );
        }
      }

      if (inquiry.billReference !== billReference) {
        throw new DomainException(
          DomainErrorCode.VALIDATION_ERROR,
          'billReference does not match the referenced bill inquiry',
          HttpStatus.BAD_REQUEST,
        );
      }

      if (
        biller.protocol === BillerProtocol.SOAP_XML &&
        new Prisma.Decimal(billAmount).gt(inquiry.outstandingAmount)
      ) {
        throw new DomainException(
          DomainErrorCode.VALIDATION_ERROR,
          `Payment amount (${billAmount} EGP) exceeds outstanding bill balance (${inquiry.outstandingAmount} EGP) for ${biller.name}`,
          HttpStatus.UNPROCESSABLE_ENTITY,
        );
      }
    }

    // 5. Calculate Fee & Commission through FeesService / PaymentFinancialGateway (FR-16, FR-17)
    const feeBreakdown = await this.financialGateway.calculateFeeBreakdown(
      biller.id,
      billAmount,
      isAgentAssisted,
    );
    const serviceFee = toMoneyString(feeBreakdown.serviceFee);
    const agentCommission = isAgentAssisted
      ? toMoneyString(feeBreakdown.agentCommission)
      : '0.00';
    const expectedTotal = sumMoneyAmounts(billAmount, serviceFee);
    const totalAmount = toMoneyString(feeBreakdown.totalAmount);

    if (totalAmount !== expectedTotal) {
      throw new DomainException(
        DomainErrorCode.INTERNAL_ERROR,
        'Fee breakdown totalAmount does not match billAmount + serviceFee',
        HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }

    // 6. Atomically create Payment in INITIATED + initial PaymentStateHistory (+ OTP if Mode 2)
    const actorType = mapRoleToActorType(actor.role);
    const paymentReference = generatePaymentReference();
    let createdPaymentId: bigint;
    let generatedOtp: string | null = null;

    try {
      createdPaymentId = await this.prisma.runInTransaction(async (tx) => {
        if (billInquiryId !== null) {
          await this.billerGateway.markInquiryConsumed?.(billInquiryId, tx);
        }

        const payment = await tx.payment.create({
          data: {
            billInquiryId,
            billerId: biller.id,
            initiatedByUserId: actor.userId,
            payerWalletId,
            agentWalletId,
            idempotencyKey,
            paymentReference,
            billReference,
            billAmount: new Prisma.Decimal(billAmount),
            serviceFee: new Prisma.Decimal(serviceFee),
            agentCommission: new Prisma.Decimal(agentCommission),
            totalAmount: new Prisma.Decimal(totalAmount),
            status: PaymentStatus.INITIATED,
          },
          select: { id: true },
        });

        await tx.paymentStateHistory.create({
          data: {
            paymentId: payment.id,
            fromStatus: null,
            toStatus: PaymentStatus.INITIATED,
            actorType,
            actorId: actor.userId,
            reason: requiresCustomerOtp
              ? 'Agent-assisted customer wallet payment initiated; awaiting customer OTP approval'
              : 'Payment initiated',
          },
        });

        if (requiresCustomerOtp) {
          generatedOtp = generateSixDigitOtp();
          await tx.agentPaymentApproval.create({
            data: {
              paymentId: payment.id,
              otpHash: hashOtp(generatedOtp),
              status: ApprovalStatus.PENDING,
              attemptCount: 0,
              expiresAt: new Date(now.getTime() + OTP_TTL_MS),
            },
          });
        }

        await recordPaymentAudit(
          this.auditService,
          {
            actorUserId: actor.userId,
            actorType,
            action: 'PAYMENT_INITIATED',
            entityType: 'Payment',
            entityId: payment.id,
            beforeState: null,
            afterState: {
              paymentReference,
              billerId: biller.id.toString(),
              billAmount,
              serviceFee,
              agentCommission,
              totalAmount,
              status: PaymentStatus.INITIATED,
              requiresCustomerOtp,
            },
            rationale: 'Utility bill payment initiated',
            ipAddress: ipAddress ?? null,
          },
          tx,
        );

        return payment.id;
      });
    } catch (error) {
      if (isUniqueConstraintError(error)) {
        const concurrentExisting = await this.prisma.payment.findUnique({
          where: { idempotencyKey },
          include: PAYMENT_DETAIL_INCLUDE,
        });
        if (concurrentExisting) {
          this.assertIdempotentReplayMatches(concurrentExisting, actor, {
            billerId,
            billReference,
            billAmount,
            billInquiryId,
          });
          return {
            payment: mapPaymentToDto(concurrentExisting, {
              idempotentReplay: true,
            }),
            httpStatus: resolveHttpStatusForPayment(concurrentExisting.status),
            idempotentReplay: true,
          };
        }
      }
      throw error;
    }

    if (requiresCustomerOtp && generatedOtp !== null) {
      const pendingPayment = await this.loadPaymentDetailOrThrow(
        createdPaymentId,
      );
      await enqueuePaymentNotification(this.notificationsService, {
        recipientUserId: payerUser.id,
        paymentId: createdPaymentId,
        channel: NotificationChannel.SMS,
        destination: payerUser.phoneNumber,
        messageBody: `Your PayLink OTP to authorize bill payment ${paymentReference} (${totalAmount} EGP for ${biller.name}) is ${generatedOtp}.`,
      });

      return {
        payment: mapPaymentToDto(pendingPayment, { approvalRequired: true }),
        httpStatus: HttpStatus.ACCEPTED,
        idempotentReplay: false,
      };
    }

    return this.executeInitiatedPaymentPipeline({
      paymentId: createdPaymentId,
      biller,
      payerUser,
      actorType,
      actorUserId: actor.userId,
      ipAddress,
    });
  }

  async approveAgentPaymentOtp(
    paymentId: bigint,
    actor: AuthenticatedUser,
    dto: ApproveAgentPaymentOtpDto,
    ipAddress?: string | null,
  ): Promise<PaymentInitiationResult> {
    if (actor.role !== UserRole.AGENT) {
      throw new DomainException(
        DomainErrorCode.FORBIDDEN,
        'Only the initiating agent may submit customer OTP approval',
        HttpStatus.FORBIDDEN,
      );
    }

    const payment = await this.loadPaymentDetailOrThrow(paymentId);
    if (payment.initiatedByUserId !== actor.userId) {
      throw new DomainException(
        DomainErrorCode.FORBIDDEN,
        'You may only submit OTP approval for payments you initiated',
        HttpStatus.FORBIDDEN,
      );
    }

    if (payment.status !== PaymentStatus.INITIATED) {
      throw new ConflictException({
        statusCode: HttpStatus.CONFLICT,
        code: DomainErrorCode.INVALID_STATE_TRANSITION,
        error: 'Conflict',
        message: `Payment ${payment.paymentReference} is not awaiting OTP approval (status: ${payment.status})`,
      });
    }

    const latestApproval = payment.agentApprovals[0];
    if (!latestApproval || latestApproval.status !== ApprovalStatus.PENDING) {
      throw new DomainException(
        DomainErrorCode.CONFLICT,
        'No pending OTP approval exists for this payment',
        HttpStatus.CONFLICT,
      );
    }

    const now = new Date();
    if (latestApproval.expiresAt.getTime() <= now.getTime()) {
      await this.prisma.runInTransaction(async (tx) => {
        await tx.agentPaymentApproval.update({
          where: { id: latestApproval.id },
          data: { status: ApprovalStatus.EXPIRED },
        });
        await this.transitionPaymentInTx(tx, {
          paymentId,
          expectedFrom: PaymentStatus.INITIATED,
          toStatus: PaymentStatus.REJECTED,
          actorType: ActorType.SYSTEM,
          actorId: actor.userId,
          reason: 'Customer OTP expired before verification',
        });
      });

      throw new DomainException(
        DomainErrorCode.CONFLICT,
        'Customer OTP has expired and the payment has been rejected',
        HttpStatus.UNPROCESSABLE_ENTITY,
      );
    }

    const otpMatches = verifyOtpHash(dto.otp, latestApproval.otpHash);
    if (!otpMatches) {
      const nextAttempts = latestApproval.attemptCount + 1;
      const locked = nextAttempts >= MAX_OTP_ATTEMPTS;

      await this.prisma.runInTransaction(async (tx) => {
        await tx.agentPaymentApproval.update({
          where: { id: latestApproval.id },
          data: {
            attemptCount: nextAttempts,
            status: locked ? ApprovalStatus.LOCKED : ApprovalStatus.PENDING,
          },
        });

        if (locked) {
          await this.transitionPaymentInTx(tx, {
            paymentId,
            expectedFrom: PaymentStatus.INITIATED,
            toStatus: PaymentStatus.REJECTED,
            actorType: ActorType.SYSTEM,
            actorId: actor.userId,
            reason: 'Customer OTP locked after maximum invalid attempts',
          });
        }
      });

      throw new DomainException(
        DomainErrorCode.VALIDATION_ERROR,
        locked
          ? 'Invalid OTP; maximum attempts reached and payment rejected'
          : 'Invalid customer OTP code',
        HttpStatus.UNPROCESSABLE_ENTITY,
      );
    }

    await this.prisma.runInTransaction(async (tx) => {
      await tx.agentPaymentApproval.update({
        where: { id: latestApproval.id },
        data: {
          status: ApprovalStatus.VERIFIED,
          attemptCount: latestApproval.attemptCount + 1,
          verifiedAt: now,
        },
      });
    });

    const biller = await this.billerGateway.getBillerById(payment.billerId);
    if (!biller || biller.status !== BillerStatus.ACTIVE) {
      throw new DomainException(
        DomainErrorCode.BILLER_DISABLED,
        'Biller is no longer active',
        HttpStatus.UNPROCESSABLE_ENTITY,
      );
    }

    const payerWallet = await this.prisma.wallet.findUnique({
      where: { id: payment.payerWalletId },
      select: { userId: true },
    });
    if (!payerWallet) {
      throw new DomainException(
        DomainErrorCode.RESOURCE_NOT_FOUND,
        'Payer wallet owner not found',
        HttpStatus.NOT_FOUND,
      );
    }
    const payerUser = await this.usersService.getProfileById(
      payerWallet.userId,
    );

    return this.executeInitiatedPaymentPipeline({
      paymentId,
      biller,
      payerUser,
      actorType: ActorType.AGENT,
      actorUserId: actor.userId,
      ipAddress,
    });
  }

  async findByReference(paymentReference: string): Promise<PaymentDetailDto> {
    const row = await this.prisma.payment.findUnique({
      where: { paymentReference: paymentReference.trim() },
      include: PAYMENT_DETAIL_INCLUDE,
    });
    if (!row) {
      throw new DomainException(
        DomainErrorCode.RESOURCE_NOT_FOUND,
        `Payment "${paymentReference}" was not found`,
        HttpStatus.NOT_FOUND,
      );
    }
    return mapPaymentToDto(row);
  }

  async findById(
    paymentId: bigint,
    tx?: PrismaTransactionClient,
  ): Promise<PaymentDetailDto | null> {
    const db = tx ?? this.prisma;
    const row = await db.payment.findUnique({
      where: { id: paymentId },
      include: PAYMENT_DETAIL_INCLUDE,
    });
    return row ? mapPaymentToDto(row) : null;
  }

  /**
   * Read-only internal contract consumed by `RefundsService` and `DisputesService`.
   */
  async findPaymentForInternalWorkflow(
    paymentId: bigint,
    tx?: PrismaTransactionClient,
  ): Promise<InternalPaymentWorkflowContext | null> {
    const db = tx ?? this.prisma;
    const row = await db.payment.findUnique({
      where: { id: paymentId },
      select: {
        id: true,
        billerId: true,
        initiatedByUserId: true,
        payerWalletId: true,
        agentWalletId: true,
        paymentReference: true,
        billReference: true,
        billAmount: true,
        serviceFee: true,
        agentCommission: true,
        totalAmount: true,
        status: true,
        biller: { select: { code: true } },
        payerWallet: { select: { userId: true } },
      },
    });
    if (!row) {
      return null;
    }

    return {
      id: row.id,
      billerId: row.billerId,
      billerCode: row.biller.code,
      initiatedByUserId: row.initiatedByUserId,
      payerUserId: row.payerWallet.userId,
      payerWalletId: row.payerWalletId,
      agentWalletId: row.agentWalletId,
      paymentReference: row.paymentReference,
      billReference: row.billReference,
      billAmount: toMoneyString(row.billAmount),
      serviceFee: toMoneyString(row.serviceFee),
      agentCommission: toMoneyString(row.agentCommission),
      totalAmount: toMoneyString(row.totalAmount),
      status: row.status,
    };
  }

  private async assertRequesterCanAccessPayment(
    payment: PaymentDetailDto,
    requester: AuthenticatedUser,
  ): Promise<void> {
    if (
      requester.role === UserRole.SUPPORT ||
      requester.role === UserRole.ADMIN
    ) {
      return;
    }

    if (payment.initiatedByUserId === requester.userId) {
      return;
    }

    const requesterProfile = await this.usersService.findById(requester.userId);
    if (
      requesterProfile?.walletId !== null &&
      requesterProfile?.walletId !== undefined &&
      payment.payerWalletId === requesterProfile.walletId
    ) {
      return;
    }

    throw new DomainException(
      DomainErrorCode.FORBIDDEN,
      'You do not have permission to access this payment',
      HttpStatus.FORBIDDEN,
    );
  }

  async findByIdForRequester(
    paymentId: bigint,
    requester: AuthenticatedUser,
  ): Promise<PaymentDetailDto> {
    const payment = await this.findById(paymentId);
    if (!payment) {
      throw new DomainException(
        DomainErrorCode.RESOURCE_NOT_FOUND,
        `Payment ${paymentId.toString()} was not found`,
        HttpStatus.NOT_FOUND,
      );
    }
    await this.assertRequesterCanAccessPayment(payment, requester);
    return payment;
  }

  async findByReferenceForRequester(
    paymentReference: string,
    requester: AuthenticatedUser,
  ): Promise<PaymentDetailDto> {
    const payment = await this.findByReference(paymentReference);
    await this.assertRequesterCanAccessPayment(payment, requester);
    return payment;
  }

  async getPaymentStateHistory(
    paymentId: bigint,
    requester: AuthenticatedUser,
  ): Promise<readonly PaymentStateHistoryItemDto[]> {
    const payment = await this.findByIdForRequester(paymentId, requester);
    return payment.stateHistory;
  }

  async listPayments(
    query: ListPaymentsQueryDto,
    requester: AuthenticatedUser,
  ): Promise<PaginatedResult<PaymentDetailDto>> {
    const isPrivileged =
      requester.role === UserRole.SUPPORT || requester.role === UserRole.ADMIN;

    let ownershipFilter: Prisma.PaymentWhereInput = {};
    if (!isPrivileged) {
      const profile = await this.usersService.findById(requester.userId);
      ownershipFilter =
        profile?.walletId !== null && profile?.walletId !== undefined
          ? {
              OR: [
                { initiatedByUserId: requester.userId },
                { payerWalletId: profile.walletId },
              ],
            }
          : { initiatedByUserId: requester.userId };
    }

    const where: Prisma.PaymentWhereInput = {
      ...ownershipFilter,
      ...(query.status ? { status: query.status } : {}),
      ...(query.billerId ? { billerId: BigInt(query.billerId) } : {}),
      ...(query.paymentReference
        ? { paymentReference: query.paymentReference.trim() }
        : {}),
      ...(query.billReference
        ? { billReference: query.billReference.trim() }
        : {}),
    };

    const skip = (query.page - 1) * query.limit;
    const [rows, totalItems] = await Promise.all([
      this.prisma.payment.findMany({
        where,
        include: PAYMENT_DETAIL_INCLUDE,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip,
        take: query.limit,
      }),
      this.prisma.payment.count({ where }),
    ]);

    return buildPaginatedResult(
      rows.map((row) => mapPaymentToDto(row)),
      totalItems,
      query.page,
      query.limit,
    );
  }

  async processBillerCallback(
    dto: ProcessBillerCallbackDto,
    headers: Readonly<Record<string, string | string[] | undefined>> = {},
  ): Promise<BillerCallbackAckDto> {
    const biller = await this.billerGateway.getBillerByCode(dto.billerCode);
    if (!biller) {
      throw new DomainException(
        DomainErrorCode.RESOURCE_NOT_FOUND,
        `Biller "${dto.billerCode}" was not found`,
        HttpStatus.NOT_FOUND,
      );
    }

    const payment = await this.prisma.payment.findFirst({
      where: {
        billerId: biller.id,
        OR: [
          {
            externalTransactionReference: dto.externalTransactionReference,
          },
          { paymentReference: dto.externalTransactionReference },
        ],
      },
      include: PAYMENT_DETAIL_INCLUDE,
    });

    if (!payment) {
      throw new DomainException(
        DomainErrorCode.RESOURCE_NOT_FOUND,
        `No payment matching biller "${biller.code}" and reference "${dto.externalTransactionReference}" was found`,
        HttpStatus.NOT_FOUND,
      );
    }

    // 1. Always verify HMAC signature BEFORE deduplication so unauthenticated
    // callers cannot obtain HTTP 200 / payment status by replaying an externalEventId.
    const signatureValid = this.callbackSignatureVerifier.verify({
      biller,
      dto,
      headers,
    });

    // 2. Deduplicate by unique externalEventId (BR-BIL-04)
    const existingCallback = await this.prisma.paymentCallback.findUnique({
      where: { externalEventId: dto.externalEventId },
      select: { id: true, paymentId: true, processingStatus: true },
    });
    if (existingCallback) {
      if (!signatureValid) {
        throw new DomainException(
          DomainErrorCode.UNAUTHORIZED,
          'Biller callback signature verification failed',
          HttpStatus.UNAUTHORIZED,
        );
      }
      this.logger.log(
        `Ignored duplicate biller callback externalEventId="${dto.externalEventId}" for Payment#${payment.id.toString()}`,
      );
      return {
        acknowledged: true,
        duplicate: true,
        callbackId: existingCallback.id,
        processingStatus: CallbackProcessingStatus.DUPLICATE_IGNORED,
        paymentId: payment.id,
        paymentReference: payment.paymentReference,
        paymentStatus: payment.status,
      };
    }

    // 2. Persist callback receipt independently before business processing
    let callbackId: bigint;
    try {
      const createdCallback = await this.prisma.paymentCallback.create({
        data: {
          paymentId: payment.id,
          externalEventId: dto.externalEventId,
          externalTransactionReference: dto.externalTransactionReference,
          eventType: dto.eventType,
          payload: dto.payload as Prisma.InputJsonValue,
          signatureValid,
          processingStatus: CallbackProcessingStatus.RECEIVED,
        },
        select: { id: true },
      });
      callbackId = createdCallback.id;
    } catch (error) {
      if (isUniqueConstraintError(error)) {
        const duplicate = await this.prisma.paymentCallback.findUnique({
          where: { externalEventId: dto.externalEventId },
          select: { id: true },
        });
        if (duplicate) {
          return {
            acknowledged: true,
            duplicate: true,
            callbackId: duplicate.id,
            processingStatus: CallbackProcessingStatus.DUPLICATE_IGNORED,
            paymentId: payment.id,
            paymentReference: payment.paymentReference,
            paymentStatus: payment.status,
          };
        }
      }
      throw error;
    }

    if (!signatureValid) {
      await this.prisma.paymentCallback.update({
        where: { id: callbackId },
        data: {
          processingStatus: CallbackProcessingStatus.INVALID_SIGNATURE,
          processedAt: new Date(),
        },
      });
      await recordPaymentAudit(this.auditService, {
        actorUserId: null,
        actorType: ActorType.BILLER_CALLBACK,
        action: 'PAYMENT_CALLBACK_INVALID_SIGNATURE',
        entityType: 'PaymentCallback',
        entityId: callbackId,
        beforeState: null,
        afterState: {
          paymentId: payment.id.toString(),
          billerCode: biller.code,
          externalEventId: dto.externalEventId,
          processingStatus: CallbackProcessingStatus.INVALID_SIGNATURE,
        },
        rationale: 'Rejected callback with invalid signature',
      });
      throw new DomainException(
        DomainErrorCode.UNAUTHORIZED,
        'Biller callback signature verification failed',
        HttpStatus.UNAUTHORIZED,
      );
    }

    // 3. Ignore callbacks arriving after payment already reached a terminal state
    if (this.stateMachine.isTerminal(payment.status)) {
      await this.prisma.paymentCallback.update({
        where: { id: callbackId },
        data: {
          processingStatus: CallbackProcessingStatus.DUPLICATE_IGNORED,
          processedAt: new Date(),
        },
      });
      return {
        acknowledged: true,
        duplicate: true,
        callbackId,
        processingStatus: CallbackProcessingStatus.DUPLICATE_IGNORED,
        paymentId: payment.id,
        paymentReference: payment.paymentReference,
        paymentStatus: payment.status,
      };
    }

    if (
      payment.status !== PaymentStatus.SENT_TO_BILLER &&
      payment.status !== PaymentStatus.UNKNOWN
    ) {
      await this.prisma.paymentCallback.update({
        where: { id: callbackId },
        data: {
          processingStatus: CallbackProcessingStatus.FAILED,
          processedAt: new Date(),
        },
      });
      throw new ConflictException({
        statusCode: HttpStatus.CONFLICT,
        code: DomainErrorCode.INVALID_STATE_TRANSITION,
        error: 'Conflict',
        message: `Payment ${payment.paymentReference} in status ${payment.status} cannot process biller callbacks`,
      });
    }

    // 4. Validate optional callback amount consistency against stored billAmount
    const payloadAmountRaw = dto.payload.billAmount ?? dto.payload.amount;
    if (
      typeof payloadAmountRaw === 'string' ||
      typeof payloadAmountRaw === 'number'
    ) {
      const normalizedExpected = toMoneyString(payment.billAmount);
      let normalizedPayloadAmount: string;
      try {
        normalizedPayloadAmount = toMoneyString(String(payloadAmountRaw));
      } catch {
        await this.prisma.paymentCallback.update({
          where: { id: callbackId },
          data: {
            processingStatus: CallbackProcessingStatus.FAILED,
            processedAt: new Date(),
          },
        });
        throw new DomainException(
          DomainErrorCode.VALIDATION_ERROR,
          'Callback payload amount is not a valid decimal',
          HttpStatus.UNPROCESSABLE_ENTITY,
        );
      }

      if (normalizedPayloadAmount !== normalizedExpected) {
        await this.prisma.paymentCallback.update({
          where: { id: callbackId },
          data: {
            processingStatus: CallbackProcessingStatus.FAILED,
            processedAt: new Date(),
          },
        });
        throw new DomainException(
          DomainErrorCode.VALIDATION_ERROR,
          'Callback payload amount does not match payment billAmount',
          HttpStatus.UNPROCESSABLE_ENTITY,
        );
      }
    }

    const normalizedEventType = dto.eventType.trim().toUpperCase();
    let outcome: 'PAID' | 'REJECTED';
    if (SUCCESS_CALLBACK_EVENTS.has(normalizedEventType)) {
      outcome = 'PAID';
    } else if (FAILURE_CALLBACK_EVENTS.has(normalizedEventType)) {
      outcome = 'REJECTED';
    } else {
      await this.prisma.paymentCallback.update({
        where: { id: callbackId },
        data: {
          processingStatus: CallbackProcessingStatus.FAILED,
          processedAt: new Date(),
        },
      });
      throw new DomainException(
        DomainErrorCode.VALIDATION_ERROR,
        `Unsupported biller callback eventType "${dto.eventType}"`,
        HttpStatus.BAD_REQUEST,
      );
    }

    const payerWallet = await this.prisma.wallet.findUnique({
      where: { id: payment.payerWalletId },
      select: { userId: true },
    });
    if (!payerWallet) {
      await this.prisma.paymentCallback.update({
        where: { id: callbackId },
        data: {
          processingStatus: CallbackProcessingStatus.FAILED,
          processedAt: new Date(),
        },
      });
      throw new DomainException(
        DomainErrorCode.RESOURCE_NOT_FOUND,
        'Payer wallet owner not found',
        HttpStatus.NOT_FOUND,
      );
    }
    const payerUser = await this.usersService.getProfileById(
      payerWallet.userId,
    );

    const callbackReason =
      typeof dto.payload.reason === 'string' &&
      dto.payload.reason.trim().length > 0
        ? dto.payload.reason.trim()
        : `Asynchronous callback "${dto.eventType}" from ${biller.code}`;

    try {
      const outcomeResult = await this.applyBillerExecutionOutcome({
        paymentId: payment.id,
        fromStatus: payment.status,
        billerResponse: {
          outcome,
          externalTransactionReference: dto.externalTransactionReference,
          reason: callbackReason,
        },
        biller,
        payerUser,
        billAmount: toMoneyString(payment.billAmount),
        serviceFee: toMoneyString(payment.serviceFee),
        agentCommission: toMoneyString(payment.agentCommission),
        totalAmount: toMoneyString(payment.totalAmount),
        actorType: ActorType.BILLER_CALLBACK,
        actorUserId: null,
      });

      await this.prisma.paymentCallback.update({
        where: { id: callbackId },
        data: {
          processingStatus: CallbackProcessingStatus.PROCESSED,
          processedAt: new Date(),
        },
      });

      return {
        acknowledged: true,
        duplicate: false,
        callbackId,
        processingStatus: CallbackProcessingStatus.PROCESSED,
        paymentId: payment.id,
        paymentReference: payment.paymentReference,
        paymentStatus: outcomeResult.payment.status,
      };
    } catch (error) {
      await this.prisma.paymentCallback.update({
        where: { id: callbackId },
        data: {
          processingStatus: CallbackProcessingStatus.FAILED,
          processedAt: new Date(),
        },
      });
      throw error;
    }
  }

  async requeryUnknownPayment(
    paymentId: bigint,
    actor?: AuthenticatedUser,
  ): Promise<PaymentDetailDto> {
    const payment = await this.loadPaymentDetailOrThrow(paymentId);

    if (payment.status !== PaymentStatus.UNKNOWN) {
      throw new ConflictException({
        statusCode: HttpStatus.CONFLICT,
        code: DomainErrorCode.INVALID_STATE_TRANSITION,
        error: 'Conflict',
        message: `Only payments in UNKNOWN status can be re-queried (current status: ${payment.status})`,
      });
    }

    const biller = await this.billerGateway.getBillerById(payment.billerId);
    if (!biller) {
      throw new DomainException(
        DomainErrorCode.RESOURCE_NOT_FOUND,
        `Biller ${payment.billerId.toString()} was not found`,
        HttpStatus.NOT_FOUND,
      );
    }

    let queryResponse: BillerPaymentResponse;
    try {
      queryResponse = await executeWithBillerTimeout(
        () =>
          this.billerGateway.queryPaymentStatus(
            biller,
            payment.paymentReference,
          ),
        this.billerTimeoutMs,
      );
    } catch (error) {
      const classification = classifyBillerError(error);
      if (classification === 'TRANSIENT_RETRYABLE') {
        queryResponse = {
          outcome: 'TIMEOUT',
          reason:
            error instanceof Error
              ? error.message
              : 'Biller status query timed out',
        };
      } else {
        throw error;
      }
    }

    const actorType = actor ? mapRoleToActorType(actor.role) : ActorType.SYSTEM;
    const actorUserId = actor ? actor.userId : null;

    if (isRetryableBillerOutcome(queryResponse.outcome)) {
      const nextRetryCount = Math.min(
        payment.retryCount + 1,
        MAX_UNKNOWN_RETRY_ATTEMPTS,
      );
      const nextRetryAt = computeNextRetryAt(nextRetryCount, new Date());

      const updated = await this.prisma.runInTransaction(async (tx) => {
        const cas = await tx.payment.updateMany({
          where: {
            id: paymentId,
            status: PaymentStatus.UNKNOWN,
            retryCount: payment.retryCount,
          },
          data: {
            retryCount: nextRetryCount,
            nextRetryAt,
          },
        });

        if (cas.count !== 1) {
          throw new ConflictException({
            statusCode: HttpStatus.CONFLICT,
            code: DomainErrorCode.INVALID_STATE_TRANSITION,
            error: 'Conflict',
            message: 'Payment retry state changed concurrently',
          });
        }

        await recordPaymentAudit(
          this.auditService,
          {
            actorUserId,
            actorType,
            action:
              nextRetryAt === null
                ? 'PAYMENT_UNKNOWN_RETRIES_EXHAUSTED'
                : 'PAYMENT_UNKNOWN_RETRY_RESCHEDULED',
            entityType: 'Payment',
            entityId: paymentId,
            beforeState: {
              status: PaymentStatus.UNKNOWN,
              retryCount: payment.retryCount,
              nextRetryAt: payment.nextRetryAt?.toISOString() ?? null,
            },
            afterState: {
              status: PaymentStatus.UNKNOWN,
              retryCount: nextRetryCount,
              nextRetryAt: nextRetryAt?.toISOString() ?? null,
            },
            rationale:
              queryResponse.reason ??
              'Biller status remained indeterminate; funds remain held per Strict Rule 2.5',
          },
          tx,
        );

        return this.loadPaymentDetailOrThrow(paymentId, tx);
      });

      return mapPaymentToDto(updated);
    }

    const payerWallet = await this.prisma.wallet.findUnique({
      where: { id: payment.payerWalletId },
      select: { userId: true },
    });
    if (!payerWallet) {
      throw new DomainException(
        DomainErrorCode.RESOURCE_NOT_FOUND,
        'Payer wallet owner not found',
        HttpStatus.NOT_FOUND,
      );
    }
    const payerUser = await this.usersService.getProfileById(
      payerWallet.userId,
    );

    const resolved = await this.applyBillerExecutionOutcome({
      paymentId,
      fromStatus: PaymentStatus.UNKNOWN,
      billerResponse: queryResponse,
      biller,
      payerUser,
      billAmount: toMoneyString(payment.billAmount),
      serviceFee: toMoneyString(payment.serviceFee),
      agentCommission: toMoneyString(payment.agentCommission),
      totalAmount: toMoneyString(payment.totalAmount),
      actorType,
      actorUserId,
    });

    return resolved.payment;
  }

  async processDueUnknownRetries(
    now: Date = new Date(),
  ): Promise<DueRetriesBatchResultDto> {
    const duePayments = await this.prisma.payment.findMany({
      where: {
        status: PaymentStatus.UNKNOWN,
        retryCount: { lt: MAX_UNKNOWN_RETRY_ATTEMPTS },
        nextRetryAt: { lte: now },
      },
      select: { id: true },
      orderBy: { nextRetryAt: 'asc' },
      take: 50,
    });

    let completed = 0;
    let refunded = 0;
    let rescheduled = 0;
    let exhausted = 0;
    let failed = 0;

    for (const item of duePayments) {
      try {
        const result = await this.requeryUnknownPayment(item.id);
        if (result.status === PaymentStatus.COMPLETED) {
          completed += 1;
        } else if (result.status === PaymentStatus.REFUNDED) {
          refunded += 1;
        } else if (result.status === PaymentStatus.UNKNOWN) {
          if (result.nextRetryAt === null) {
            exhausted += 1;
          } else {
            rescheduled += 1;
          }
        }
      } catch (error) {
        failed += 1;
        this.logger.error(
          `Failed processing scheduled retry for Payment#${item.id.toString()}: ${error instanceof Error ? error.message : 'unknown error'}`,
        );
      }
    }

    return {
      processed: duePayments.length,
      completed,
      refunded,
      rescheduled,
      exhausted,
      failed,
    };
  }

  async retryFailedHoldRelease(
    paymentId: bigint,
    actor: AuthenticatedUser,
    ipAddress?: string | null,
  ): Promise<PaymentDetailDto> {
    const payment = await this.loadPaymentDetailOrThrow(paymentId);
    if (payment.status !== PaymentStatus.FAILED) {
      throw new ConflictException({
        statusCode: HttpStatus.CONFLICT,
        code: DomainErrorCode.INVALID_STATE_TRANSITION,
        error: 'Conflict',
        message: `Only payments in FAILED status can release held funds (current status: ${payment.status})`,
      });
    }

    const refunded = await this.executeFailedHoldReleaseInternal(
      paymentId,
      'Retry hold release for failed payment',
      mapRoleToActorType(actor.role),
      actor.userId,
      ipAddress,
    );

    const payerWallet = await this.prisma.wallet.findUnique({
      where: { id: refunded.payerWalletId },
      select: { userId: true },
    });
    if (payerWallet) {
      const payerUser = await this.usersService.findById(payerWallet.userId);
      if (payerUser) {
        await this.notifyCustomerPaymentOutcome(
          payerUser,
          refunded,
          `Held funds (${toMoneyString(refunded.totalAmount)} EGP) for failed payment ${refunded.paymentReference} have been returned to your available balance.`,
        );
      }
    }

    return mapPaymentToDto(refunded);
  }

  /**
   * Read-only reconciliation lookup contract owned by Payment Processing
   * (FR-26, UC-07). Strictly scoped to `billerId` so one biller's settlement
   * file can never match or leak another biller's payments.
   */
  async findPaymentsForReconciliation(
    input: FindPaymentsForReconciliationInput,
  ): Promise<readonly ReconciliationPaymentSnapshot[]> {
    const startOfDay = new Date(
      Date.UTC(
        input.businessDate.getUTCFullYear(),
        input.businessDate.getUTCMonth(),
        input.businessDate.getUTCDate(),
      ),
    );
    const nextDay = new Date(startOfDay.getTime() + 24 * 60 * 60_000);

    const uniquePaymentRefs = [
      ...new Set(
        input.paymentReferences
          .map((ref) => ref.trim())
          .filter((ref) => ref.length > 0),
      ),
    ];
    const uniqueExternalRefs = [
      ...new Set(
        input.externalTransactionReferences
          .map((ref) => ref.trim())
          .filter((ref) => ref.length > 0),
      ),
    ];

    const orClauses: Prisma.PaymentWhereInput[] = [
      {
        createdAt: { gte: startOfDay, lt: nextDay },
        status: {
          in: [
            PaymentStatus.COMPLETED,
            PaymentStatus.UNKNOWN,
            PaymentStatus.SENT_TO_BILLER,
          ],
        },
      },
    ];

    if (uniquePaymentRefs.length > 0) {
      orClauses.push({ paymentReference: { in: uniquePaymentRefs } });
    }
    if (uniqueExternalRefs.length > 0) {
      orClauses.push({
        externalTransactionReference: { in: uniqueExternalRefs },
      });
    }

    const rows = await this.prisma.payment.findMany({
      where: {
        billerId: input.billerId,
        OR: orClauses,
      },
      select: {
        id: true,
        billerId: true,
        paymentReference: true,
        billReference: true,
        externalTransactionReference: true,
        billAmount: true,
        serviceFee: true,
        totalAmount: true,
        status: true,
        createdAt: true,
        completedAt: true,
      },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });

    return rows.map((row) => ({
      id: row.id,
      billerId: row.billerId,
      paymentReference: row.paymentReference,
      billReference: row.billReference,
      externalTransactionReference: row.externalTransactionReference,
      billAmount: toMoneyString(row.billAmount),
      serviceFee: toMoneyString(row.serviceFee),
      totalAmount: toMoneyString(row.totalAmount),
      status: row.status,
      createdAt: row.createdAt,
      completedAt: row.completedAt,
    }));
  }

  /**
   * Authoritative public state-resolution contract for Reconciliation (FR-11,
   * FR-26, UC-07). Enforces `PaymentStateMachine` and ledger invariants:
   * - Allows `UNKNOWN -> COMPLETED` / `UNKNOWN -> FAILED -> REFUNDED` from
   *   authoritative settlement evidence.
   * - Allows `SENT_TO_BILLER -> COMPLETED` / `FAILED -> REFUNDED` strictly for
   *   `BATCH_CSV` billers (NetCo morning batch result, UC-07 Alt 1a).
   * - Rejects terminal (`COMPLETED`, `REFUNDED`, `REJECTED`), `FAILED`, and
   *   non-eligible states with `409 INVALID_STATE_TRANSITION` so Hard Case #7
   *   is never silently overwritten.
   */
  async resolvePaymentFromReconciliation(
    input: ResolvePaymentFromReconciliationInput,
  ): Promise<PaymentDetailDto> {
    const payment = await this.loadPaymentDetailOrThrow(input.paymentId);
    const biller = await this.billerGateway.getBillerById(payment.billerId);
    if (!biller) {
      throw new DomainException(
        DomainErrorCode.RESOURCE_NOT_FOUND,
        `Biller ${payment.billerId.toString()} was not found`,
        HttpStatus.NOT_FOUND,
      );
    }

    const fromStatus:
      | typeof PaymentStatus.UNKNOWN
      | typeof PaymentStatus.SENT_TO_BILLER =
      payment.status === PaymentStatus.UNKNOWN
        ? PaymentStatus.UNKNOWN
        : payment.status === PaymentStatus.SENT_TO_BILLER &&
            biller.protocol === BillerProtocol.BATCH_CSV
          ? PaymentStatus.SENT_TO_BILLER
          : (() => {
              throw new ConflictException({
                statusCode: HttpStatus.CONFLICT,
                code: DomainErrorCode.INVALID_STATE_TRANSITION,
                error: 'Conflict',
                message: `Payment ${payment.paymentReference} in status ${payment.status} cannot be resolved by settlement reconciliation`,
              });
            })();

    const payerWallet = await this.prisma.wallet.findUnique({
      where: { id: payment.payerWalletId },
      select: { userId: true },
    });
    if (!payerWallet) {
      throw new DomainException(
        DomainErrorCode.RESOURCE_NOT_FOUND,
        'Payer wallet owner not found',
        HttpStatus.NOT_FOUND,
      );
    }
    const payerUser = await this.usersService.getProfileById(
      payerWallet.userId,
    );

    const actorType = input.actor
      ? mapRoleToActorType(input.actor.role)
      : ActorType.SYSTEM;
    const actorUserId = input.actor ? input.actor.userId : null;

    const resolved = await this.applyBillerExecutionOutcome({
      paymentId: payment.id,
      fromStatus,
      billerResponse: {
        outcome: input.outcome,
        ...(input.externalTransactionReference
          ? { externalTransactionReference: input.externalTransactionReference }
          : {}),
        reason: input.reason,
      },
      biller,
      payerUser,
      billAmount: toMoneyString(payment.billAmount),
      serviceFee: toMoneyString(payment.serviceFee),
      agentCommission: toMoneyString(payment.agentCommission),
      totalAmount: toMoneyString(payment.totalAmount),
      actorType,
      actorUserId,
      ipAddress: input.ipAddress ?? null,
    });

    return resolved.payment;
  }
}
