import { IsString, Length, Matches } from 'class-validator';
import { POSITIVE_BIGINT_STRING_PATTERN } from '../../../../common/types/shared-contracts.interface.js';

/**
 * Validated input DTOs for DisputeTicket lifecycle (FR-27, UC-06, APR-04).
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
