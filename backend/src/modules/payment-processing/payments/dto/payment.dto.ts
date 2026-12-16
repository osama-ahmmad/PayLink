import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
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
  @ApiPropertyOptional({
    description: 'Optional active bill inquiry ID linked to this payment (positive integer string)',
    pattern: '^[1-9]\\d*$',
    example: '401',
  })
  @IsOptional()
  @IsString()
  @Matches(POSITIVE_BIGINT_STRING_PATTERN, {
    message: 'billInquiryId must be a positive integer string',
  })
  billInquiryId?: string;

  @ApiProperty({
    description: 'Target active biller ID (positive integer string)',
    pattern: '^[1-9]\\d*$',
    example: '1',
  })
  @IsString()
  @Matches(POSITIVE_BIGINT_STRING_PATTERN, {
    message: 'billerId must be a positive integer string',
  })
  billerId!: string;

  @ApiProperty({
    description: 'Utility customer account / meter / subscriber reference',
    minLength: 1,
    maxLength: 128,
    example: '123456789012',
  })
  @IsString()
  @Length(1, 128)
  billReference!: string;

  @ApiProperty({
    description: 'Bill amount in EGP (exact decimal string; single payment limits 5.00–10000.00 EGP)',
    pattern: '^\\d+(\\.\\d{1,2})?$',
    example: '350.00',
  })
  @IsString()
  @Matches(DECIMAL_AMOUNT_PATTERN, {
    message: 'billAmount must be a valid decimal with up to 2 decimal places',
  })
  billAmount!: string;

  @ApiPropertyOptional({
    description: 'Customer mobile phone number for Agent Mode 2 (customer wallet debit with OTP approval)',
    minLength: 10,
    maxLength: 20,
    example: '01012345678',
  })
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
  @ApiProperty({
    description: '6-digit numeric OTP provided by the customer to authorize wallet debit',
    pattern: '^\\d{6}$',
    example: '482910',
  })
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
  @ApiProperty({
    description: 'Unique biller code (e.g., TOPUPNET)',
    minLength: 2,
    maxLength: 32,
    example: 'TOPUPNET',
  })
  @IsString()
  @Length(2, 32)
  billerCode!: string;

  @ApiProperty({
    description: 'Unique external callback event ID used for deduplication',
    minLength: 1,
    maxLength: 128,
    example: 'EVT-TOPUP-9001',
  })
  @IsString()
  @Length(1, 128)
  externalEventId!: string;

  @ApiProperty({
    description: 'External biller transaction reference matching the dispatched payment',
    minLength: 1,
    maxLength: 128,
    example: 'TOPUP-TXN-5511',
  })
  @IsString()
  @Length(1, 128)
  externalTransactionReference!: string;

  @ApiProperty({
    description: 'Callback outcome event type (e.g., PAYMENT_SUCCEEDED, PAYMENT_FAILED)',
    minLength: 1,
    maxLength: 64,
    example: 'PAYMENT_SUCCEEDED',
  })
  @IsString()
  @Length(1, 64)
  eventType!: string;

  @ApiProperty({
    description: 'Raw provider callback JSON payload',
    type: 'object',
    additionalProperties: true,
    example: { status: 'SUCCESS', confirmationCode: 'TOPUP-OK-112' },
  })
  @IsObject()
  payload!: Record<string, unknown>;

  @ApiPropertyOptional({
    description: 'Ignored on HTTP ingestion; authenticity is verified server-side via X-Biller-Signature HMAC-SHA256',
    example: true,
  })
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
  @ApiPropertyOptional({
    description: 'Optional biller code; if supplied, must match the `:billerCode` path parameter',
    minLength: 2,
    maxLength: 32,
    example: 'TOPUPNET',
  })
  @IsOptional()
  @IsString()
  @Length(2, 32)
  billerCode?: string;

  @ApiProperty({
    description: 'Unique external callback event ID used for idempotent deduplication (BR-BIL-04)',
    minLength: 1,
    maxLength: 128,
    example: 'EVT-TOPUP-9001',
  })
  @IsString()
  @Length(1, 128)
  externalEventId!: string;

  @ApiProperty({
    description: 'External biller transaction reference matching the dispatched payment',
    minLength: 1,
    maxLength: 128,
    example: 'TOPUP-TXN-5511',
  })
  @IsString()
  @Length(1, 128)
  externalTransactionReference!: string;

  @ApiProperty({
    description: 'Callback outcome event type (e.g., PAYMENT_SUCCEEDED, PAYMENT_FAILED)',
    minLength: 1,
    maxLength: 64,
    example: 'PAYMENT_SUCCEEDED',
  })
  @IsString()
  @Length(1, 64)
  eventType!: string;

  @ApiProperty({
    description: 'Raw provider callback JSON payload',
    type: 'object',
    additionalProperties: true,
    example: { status: 'SUCCESS', confirmationCode: 'TOPUP-OK-112' },
  })
  @IsObject()
  payload!: Record<string, unknown>;

  @ApiPropertyOptional({
    description: 'Ignored by server; signature authenticity is verified cryptographically via X-Biller-Signature header',
    example: true,
  })
  @IsOptional()
  @IsBoolean()
  signatureValid?: boolean;
}

/**
 * Query DTO for paginated payment listing & support search (FR-20, US-25, UC-12).
 */
export class ListPaymentsQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional({
    description: 'Filter payments by payment lifecycle status',
    enum: PaymentStatus,
    enumName: 'PaymentStatus',
  })
  @IsOptional()
  @IsEnum(PaymentStatus)
  status?: PaymentStatus;

  @ApiPropertyOptional({
    description: 'Filter payments by biller ID (positive integer string)',
    pattern: '^[1-9]\\d*$',
    example: '1',
  })
  @IsOptional()
  @IsString()
  @Matches(POSITIVE_BIGINT_STRING_PATTERN, {
    message: 'billerId must be a positive integer string',
  })
  billerId?: string;

  @ApiPropertyOptional({
    description: 'Filter payments by PayLink payment reference',
    minLength: 1,
    maxLength: 128,
    example: 'PAY-20261217-0001',
  })
  @IsOptional()
  @IsString()
  @Length(1, 128)
  paymentReference?: string;

  @ApiPropertyOptional({
    description: 'Filter payments by customer utility bill/meter reference',
    minLength: 1,
    maxLength: 128,
    example: '123456789012',
  })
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
