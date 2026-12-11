import {
  IsBoolean,
  IsEnum,
  IsObject,
  IsOptional,
  IsString,
  Length,
  Matches,
} from 'class-validator';
import { PaginationQueryDto } from '../../../../common/dto/pagination-query.dto.js';
import {
  ActorType,
  ApprovalStatus,
  BillerCancellationStatus,
  CallbackProcessingStatus,
  DisputeStatus,
  PaymentStatus,
  RefundStatus,
} from '../../../../common/enums/domain.enums.js';
import {
  DECIMAL_AMOUNT_PATTERN,
  POSITIVE_BIGINT_STRING_PATTERN,
  type DecimalAmountString,
} from '../../../../common/types/shared-contracts.interface.js';

/**
 * Validated input DTO for initiating a utility bill payment (FR-09, FR-10, FR-17, UC-01, UC-02).
 *
 * Security rule: initiator identity comes from @CurrentUser(), never body.
 * Agent wallet is resolved server-side for agent-assisted flows (APR-06).
 */
export class InitiatePaymentDto {
  @IsOptional()
  @IsString()
  @Matches(POSITIVE_BIGINT_STRING_PATTERN, {
    message: 'billInquiryId must be a positive integer string',
  })
  billInquiryId?: string;

  @IsString()
  @Matches(POSITIVE_BIGINT_STRING_PATTERN, {
    message: 'billerId must be a positive integer string',
  })
  billerId!: string;

  @IsString()
  @Length(1, 128)
  billReference!: string;

  @IsString()
  @Matches(DECIMAL_AMOUNT_PATTERN, {
    message: 'billAmount must be a valid decimal with up to 2 decimal places',
  })
  billAmount!: string;

  @IsOptional()
  @IsString()
  @Length(10, 20)
  assistedCustomerPhone?: string;
}

/**
 * Validated input DTO for submitting the customer's 6-digit OTP to authorize
 * an agent-assisted customer wallet debit (UC-02 Mode 2, FR-17).
 */
export class ApproveAgentPaymentOtpDto {
  @IsString()
  @Matches(/^\d{6}$/, {
    message: 'otp must be a 6-digit numeric code',
  })
  otp!: string;
}

/**
 * Validated service input DTO for asynchronous biller webhook callbacks (FR-14, BR-BIL-04).
 */
export class ProcessBillerCallbackDto {
  @IsString()
  @Length(2, 32)
  billerCode!: string;

  @IsString()
  @Length(1, 128)
  externalEventId!: string;

  @IsString()
  @Length(1, 128)
  externalTransactionReference!: string;

  @IsString()
  @Length(1, 64)
  eventType!: string;

  @IsObject()
  payload!: Record<string, unknown>;

  @IsOptional()
  @IsBoolean()
  signatureValid?: boolean;
}

/**
 * HTTP request body DTO for `POST /api/v1/payments/callbacks/:billerCode`.
 * `billerCode` is optional in the body when supplied in the route param, and if
 * provided it must match `:billerCode`. Authenticity is verified server-side
 * via `X-Biller-Signature` HMAC-SHA256 (DEF-07); any body `signatureValid` flag
 * is ignored.
 */
export class ReceiveBillerCallbackBodyDto {
  @IsOptional()
  @IsString()
  @Length(2, 32)
  billerCode?: string;

  @IsString()
  @Length(1, 128)
  externalEventId!: string;

  @IsString()
  @Length(1, 128)
  externalTransactionReference!: string;

  @IsString()
  @Length(1, 64)
  eventType!: string;

  @IsObject()
  payload!: Record<string, unknown>;

  @IsOptional()
  @IsBoolean()
  signatureValid?: boolean;
}

/**
 * Query DTO for paginated payment listing & support search (FR-20, US-25, UC-12).
 */
export class ListPaymentsQueryDto extends PaginationQueryDto {
  @IsOptional()
  @IsEnum(PaymentStatus)
  status?: PaymentStatus;

  @IsOptional()
  @IsString()
  @Matches(POSITIVE_BIGINT_STRING_PATTERN, {
    message: 'billerId must be a positive integer string',
  })
  billerId?: string;

  @IsOptional()
  @IsString()
  @Length(1, 128)
  paymentReference?: string;

  @IsOptional()
  @IsString()
  @Length(1, 128)
  billReference?: string;
}

export interface PaymentStateHistoryItemDto {
  readonly id: bigint;
  readonly paymentId: bigint;
  readonly fromStatus: PaymentStatus | null;
  readonly toStatus: PaymentStatus;
  readonly actorType: ActorType;
  readonly actorId: bigint | null;
  readonly reason: string | null;
  readonly changedAt: Date;
}

export interface AgentApprovalSummaryDto {
  readonly id: bigint;
  readonly status: ApprovalStatus;
  readonly attemptCount: number;
  readonly expiresAt: Date;
  readonly verifiedAt: Date | null;
}

export interface PaymentCallbackSummaryDto {
  readonly id: bigint;
  readonly externalEventId: string;
  readonly externalTransactionReference: string;
  readonly eventType: string;
  readonly signatureValid: boolean;
  readonly processingStatus: CallbackProcessingStatus;
  readonly receivedAt: Date;
  readonly processedAt: Date | null;
}

export interface PaymentRefundSummaryDto {
  readonly id: bigint;
  readonly disputeTicketId: bigint | null;
  readonly refundAmount: DecimalAmountString;
  readonly status: RefundStatus;
  readonly reason: string;
  readonly billerCancellationStatus: BillerCancellationStatus;
  readonly createdAt: Date;
}

export interface PaymentDisputeSummaryDto {
  readonly id: bigint;
  readonly requestedByUserId: bigint;
  readonly reviewedByUserId: bigint | null;
  readonly reason: string;
  readonly status: DisputeStatus;
  readonly createdAt: Date;
  readonly resolvedAt: Date | null;
}

export interface PaymentDetailDto {
  readonly id: bigint;
  readonly billInquiryId: bigint | null;
  readonly billerId: bigint;
  readonly initiatedByUserId: bigint;
  readonly payerWalletId: bigint;
  readonly agentWalletId: bigint | null;
  readonly idempotencyKey: string;
  readonly paymentReference: string;
  readonly billReference: string;
  readonly billAmount: DecimalAmountString;
  readonly serviceFee: DecimalAmountString;
  readonly agentCommission: DecimalAmountString;
  readonly totalAmount: DecimalAmountString;
  readonly status: PaymentStatus;
  readonly externalTransactionReference: string | null;
  readonly retryCount: number;
  readonly nextRetryAt: Date | null;
  readonly completedAt: Date | null;
  readonly createdAt: Date;
  readonly updatedAt: Date;
  readonly idempotentReplay?: boolean;
  readonly approvalRequired?: boolean;
  readonly stateHistory: readonly PaymentStateHistoryItemDto[];
  readonly callbacks: readonly PaymentCallbackSummaryDto[];
  readonly agentApprovals: readonly AgentApprovalSummaryDto[];
  readonly refundTransactions: readonly PaymentRefundSummaryDto[];
  readonly disputeTicket: PaymentDisputeSummaryDto | null;
}

export interface BillerCallbackAckDto {
  readonly acknowledged: true;
  readonly duplicate: boolean;
  readonly callbackId: bigint;
  readonly processingStatus: CallbackProcessingStatus;
  readonly paymentId: bigint;
  readonly paymentReference: string;
  readonly paymentStatus: PaymentStatus;
}

export interface DueRetriesBatchResultDto {
  readonly processed: number;
  readonly completed: number;
  readonly refunded: number;
  readonly rescheduled: number;
  readonly exhausted: number;
  readonly failed: number;
}
