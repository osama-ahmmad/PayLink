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
  @IsString()
  @Matches(POSITIVE_BIGINT_STRING_PATTERN, {
    message: 'paymentId must be a positive integer string',
  })
  paymentId!: string;

  @IsString()
  @Length(5, 500)
  reason!: string;
}

export class ResolveDisputeTicketDto {
  @IsString()
  @Length(5, 500)
  notes!: string;
}

export class ListDisputesQueryDto extends PaginationQueryDto {
  @IsOptional()
  @IsEnum(DisputeStatus)
  status?: DisputeStatus;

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
