import { IsEnum, IsOptional, IsString, Matches } from 'class-validator';
import { FeeType } from '../../../../common/enums/domain.enums.js';
import {
  DECIMAL_AMOUNT_PATTERN,
  PERCENTAGE_POINTS_PATTERN,
  POSITIVE_BIGINT_STRING_PATTERN,
} from '../../../../common/types/shared-contracts.interface.js';

/**
 * Validated input DTO for dynamic fee configuration updates (FR-16, FR-24, US-30, UC-11).
 *
 * DEC-01 convention: percentageRate stores explicit percentage points (e.g., "1.50" = 1.5%).
 */
export class UpsertFeeConfigurationDto {
  @IsString()
  @Matches(POSITIVE_BIGINT_STRING_PATTERN, {
    message: 'billerId must be a positive integer string',
  })
  billerId!: string;

  @IsEnum(FeeType)
  feeType!: FeeType;

  @IsOptional()
  @IsString()
  @Matches(DECIMAL_AMOUNT_PATTERN)
  fixedAmount?: string | null;

  @IsOptional()
  @IsString()
  @Matches(PERCENTAGE_POINTS_PATTERN, {
    message: 'percentageRate must be percentage points with up to 2 decimal places (e.g., 1.50)',
  })
  percentageRate?: string | null;

  @IsOptional()
  @IsString()
  @Matches(DECIMAL_AMOUNT_PATTERN)
  minFee?: string | null;

  @IsOptional()
  @IsString()
  @Matches(DECIMAL_AMOUNT_PATTERN)
  tierThreshold?: string | null;

  @IsOptional()
  @IsString()
  @Matches(DECIMAL_AMOUNT_PATTERN)
  tierLowFee?: string | null;

  @IsOptional()
  @IsString()
  @Matches(DECIMAL_AMOUNT_PATTERN)
  tierHighFee?: string | null;
}
