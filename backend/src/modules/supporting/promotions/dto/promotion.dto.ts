import { Transform } from 'class-transformer';
import {
  IsBoolean,
  IsDateString,
  IsOptional,
  IsString,
  Matches,
} from 'class-validator';
import { PaginationQueryDto } from '../../../../common/dto/pagination-query.dto.js';
import {
  DECIMAL_AMOUNT_PATTERN,
  type DecimalAmountString,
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
    message:
      'promoFeeOverride must be a valid non-negative decimal with up to 2 decimal places',
  })
  promoFeeOverride!: string;

  @IsDateString()
  promoStartsAt!: string;

  @IsDateString()
  promoEndsAt!: string;
}

/**
 * Validated query DTO for listing configured promotions (Admin).
 */
export class ListPromotionsQueryDto extends PaginationQueryDto {
  @IsOptional()
  @IsString()
  @Matches(POSITIVE_BIGINT_STRING_PATTERN, {
    message: 'billerId must be a positive integer string',
  })
  billerId?: string;

  @IsOptional()
  @Transform(({ value }) => {
    if (value === 'true' || value === true) return true;
    if (value === 'false' || value === false) return false;
    return value;
  })
  @IsBoolean()
  isPromoActive?: boolean;
}

/**
 * Narrow public contract returned by `PromotionsService.findActivePromotionForBiller`
 * and consumed by `FeesService` (FR-16, BR-FEE-04, APR-08).
 */
export interface ActivePromotionDto {
  readonly id: bigint;
  readonly billerId: bigint;
  readonly isPromoActive: boolean;
  readonly promoFeeOverride: DecimalAmountString;
  readonly promoStartsAt: Date;
  readonly promoEndsAt: Date;
}

/**
 * Full Admin API response shape for configured promotions.
 */
export interface PromotionResponseDto extends ActivePromotionDto {
  readonly billerCode?: string;
  readonly billerName?: string;
  readonly createdAt: Date;
  readonly updatedAt: Date;
}
