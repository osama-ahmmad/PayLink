import { IsEnum, IsOptional, IsString, Length, Matches } from 'class-validator';
import { PaginationQueryDto } from '../../../../common/dto/pagination-query.dto.js';
import {
  BillerCancellationStatus,
  RefundStatus,
} from '../../../../common/enums/domain.enums.js';
import {
  POSITIVE_BIGINT_STRING_PATTERN,
  type DecimalAmountString,
} from '../../../../common/types/shared-contracts.interface.js';

/**
 * Validated input DTO for executing a completed-payment refund transaction
 * (FR-27, BR-REF-01, AMB-01, UC-06).
 *
 * Financial rule: Refunds bill amount only; service fees and agent commissions
 * are retained and original Payment.status remains COMPLETED.
 */
export class CreateCompletedPaymentRefundDto {
  @IsString()
  @Matches(POSITIVE_BIGINT_STRING_PATTERN, {
    message: 'paymentId must be a positive integer string',
  })
  paymentId!: string;

  @IsOptional()
  @IsString()
  @Matches(POSITIVE_BIGINT_STRING_PATTERN, {
    message: 'disputeTicketId must be a positive integer string',
  })
  disputeTicketId?: string | null;

  @IsString()
  @Length(5, 500)
  reason!: string;
}

export class ListRefundsQueryDto extends PaginationQueryDto {
  @IsOptional()
  @IsString()
  @Matches(POSITIVE_BIGINT_STRING_PATTERN, {
    message: 'paymentId must be a positive integer string',
  })
  paymentId?: string;

  @IsOptional()
  @IsEnum(RefundStatus)
  status?: RefundStatus;
}

export interface RefundTransactionDto {
  readonly id: bigint;
  readonly paymentId: bigint;
  readonly disputeTicketId: bigint | null;
  readonly refundAmount: DecimalAmountString;
  readonly retainedServiceFee: DecimalAmountString;
  readonly retainedAgentCommission: DecimalAmountString;
  readonly status: RefundStatus;
  readonly reason: string;
  readonly billerCancellationStatus: BillerCancellationStatus;
  readonly createdAt: Date;
  readonly updatedAt: Date;
}
