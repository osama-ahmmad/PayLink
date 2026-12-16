import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsEnum, IsOptional, IsString, Length, Matches } from 'class-validator';
import { PaginationQueryDto } from '../../../../common/dto/pagination-query.dto.js';
import { DisputeStatus } from '../../../../common/enums/domain.enums.js';
import { POSITIVE_BIGINT_STRING_PATTERN } from '../../../../common/types/shared-contracts.interface.js';
import type { RefundTransactionDto } from '../../refunds/dto/refund.dto.js';

/**
 * Validated input DTOs for independent DisputeTicket lifecycle
 * (FR-27, UC-06, APR-04, DEC-09, DEC-11).
 */
export class OpenDisputeTicketDto {
  @ApiProperty({
    description: 'ID of the COMPLETED payment being disputed (positive integer string)',
    pattern: '^[1-9]\\d*$',
    example: '901',
  })
  @IsString()
  @Matches(POSITIVE_BIGINT_STRING_PATTERN, {
    message: 'paymentId must be a positive integer string',
  })
  paymentId!: string;

  @ApiProperty({
    description: 'Customer explanation for opening the dispute ticket',
    minLength: 5,
    maxLength: 500,
    example: 'Entered the wrong electricity meter number by mistake',
  })
  @IsString()
  @Length(5, 500)
  reason!: string;
}

export class ResolveDisputeTicketDto {
  @ApiProperty({
    description: 'Support/Admin resolution notes justifying approval or rejection',
    minLength: 5,
    maxLength: 500,
    example: 'Verified payment audit trail and approved bill-amount refund',
  })
  @IsString()
  @Length(5, 500)
  notes!: string;
}

export class ListDisputesQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional({
    description: 'Filter dispute tickets by review status',
    enum: DisputeStatus,
    enumName: 'DisputeStatus',
  })
  @IsOptional()
  @IsEnum(DisputeStatus)
  status?: DisputeStatus;

  @ApiPropertyOptional({
    description: 'Filter dispute tickets by payment ID (positive integer string)',
    pattern: '^[1-9]\\d*$',
    example: '901',
  })
  @IsOptional()
  @IsString()
  @Matches(POSITIVE_BIGINT_STRING_PATTERN, {
    message: 'paymentId must be a positive integer string',
  })
  paymentId?: string;
}

export interface DisputeTicketDto {
  readonly id: bigint;
  readonly paymentId: bigint;
  readonly requestedByUserId: bigint;
  readonly reviewedByUserId: bigint | null;
  readonly reason: string;
  readonly status: DisputeStatus;
  readonly createdAt: Date;
  readonly resolvedAt: Date | null;
  readonly updatedAt: Date;
  readonly refundTransaction?: RefundTransactionDto | null;
}
