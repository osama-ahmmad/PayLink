import {
  IsBoolean,
  IsDateString,
  IsString,
  Matches,
} from 'class-validator';
import {
  DECIMAL_AMOUNT_PATTERN,
  POSITIVE_BIGINT_STRING_PATTERN,
} from '../../../../common/types/shared-contracts.interface.js';

/**
 * Validated input DTO for configuring a biller promotion (FR-16, FR-24, US-31, APR-08).
 */
export class ConfigurePromotionDto {
  @IsString()
  @Matches(POSITIVE_BIGINT_STRING_PATTERN, {
    message: 'billerId must be a positive integer string',
  })
  billerId!: string;

  @IsBoolean()
  isPromoActive!: boolean;

  /** Exact decimal string override (e.g., "0.00" per BR-FEE-04). */
  @IsString()
  @Matches(DECIMAL_AMOUNT_PATTERN, {
    message: 'promoFeeOverride must be a valid decimal with up to 2 decimal places',
  })
  promoFeeOverride!: string;

  @IsDateString()
  promoStartsAt!: string;

  @IsDateString()
  promoEndsAt!: string;
}
