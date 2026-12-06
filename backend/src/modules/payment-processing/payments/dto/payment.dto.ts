import {
  IsBoolean,
  IsObject,
  IsOptional,
  IsString,
  Length,
  Matches,
} from 'class-validator';
import {
  DECIMAL_AMOUNT_PATTERN,
  POSITIVE_BIGINT_STRING_PATTERN,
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
 * Validated input DTO for asynchronous biller webhook callbacks (FR-14, BR-BIL-04).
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

  @IsBoolean()
  signatureValid!: boolean;
}
