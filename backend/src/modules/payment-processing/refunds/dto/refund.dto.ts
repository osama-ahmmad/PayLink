import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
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
  @ApiProperty({
    description: 'ID of the COMPLETED payment to refund (positive integer string)',
    pattern: '^[1-9]\\d*$',
    example: '901',
  })
  @IsString()
  @Matches(POSITIVE_BIGINT_STRING_PATTERN, {
    message: 'paymentId must be a positive integer string',
  })
  paymentId!: string;

  @ApiPropertyOptional({
    description: 'Optional linked dispute ticket ID (positive integer string)',
    pattern: '^[1-9]\\d*$',
    nullable: true,
    example: '501',
  })
  @IsOptional()
  @IsString()
  @Matches(POSITIVE_BIGINT_STRING_PATTERN, {
    message: 'disputeTicketId must be a positive integer string',
  })
  disputeTicketId?: string | null;

  @ApiProperty({
    description: 'Audit justification for issuing the completed-payment refund',
    minLength: 5,
    maxLength: 500,
    example: 'Approved customer refund request for erroneous meter payment',
  })
  @IsString()
  @Length(5, 500)
  reason!: string;
}

export class ListRefundsQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional({
    description: 'Filter refund transactions by original payment ID (positive integer string)',
    pattern: '^[1-9]\\d*$',
    example: '901',
  })
  @IsOptional()
  @IsString()
  @Matches(POSITIVE_BIGINT_STRING_PATTERN, {
    message: 'paymentId must be a positive integer string',
  })
  paymentId?: string;

  @ApiPropertyOptional({
    description: 'Filter refund transactions by refund status',
    enum: RefundStatus,
    enumName: 'RefundStatus',
  })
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
