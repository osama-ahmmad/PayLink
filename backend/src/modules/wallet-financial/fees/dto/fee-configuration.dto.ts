import {
  IsBoolean,
  IsEnum,
  IsOptional,
  IsString,
  Matches,
} from 'class-validator';
import { FeeType } from '../../../../common/enums/domain.enums.js';
import {
  DECIMAL_AMOUNT_PATTERN,
  type DecimalAmountString,
  PERCENTAGE_POINTS_PATTERN,
  type PercentagePointsString,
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
  @Matches(DECIMAL_AMOUNT_PATTERN, {
    message: 'fixedAmount must be a valid non-negative decimal with up to 2 decimal places',
  })
  fixedAmount?: string | null;

  @IsOptional()
  @IsString()
  @Matches(PERCENTAGE_POINTS_PATTERN, {
    message:
      'percentageRate must be percentage points with up to 2 decimal places (e.g., 1.50)',
  })
  percentageRate?: string | null;

  @IsOptional()
  @IsString()
  @Matches(DECIMAL_AMOUNT_PATTERN, {
    message: 'minFee must be a valid non-negative decimal with up to 2 decimal places',
  })
  minFee?: string | null;

  @IsOptional()
  @IsString()
  @Matches(DECIMAL_AMOUNT_PATTERN, {
    message: 'tierThreshold must be a valid non-negative decimal with up to 2 decimal places',
  })
  tierThreshold?: string | null;

  @IsOptional()
  @IsString()
  @Matches(DECIMAL_AMOUNT_PATTERN, {
    message: 'tierLowFee must be a valid non-negative decimal with up to 2 decimal places',
  })
  tierLowFee?: string | null;

  @IsOptional()
  @IsString()
  @Matches(DECIMAL_AMOUNT_PATTERN, {
    message: 'tierHighFee must be a valid non-negative decimal with up to 2 decimal places',
  })
  tierHighFee?: string | null;
}

/**
 * Validated input DTO for fee & agent commission calculation preview (FR-16, FR-17, BR-FEE-01..05).
 */
export class CalculateFeePreviewDto {
  @IsString()
  @Matches(POSITIVE_BIGINT_STRING_PATTERN, {
    message: 'billerId must be a positive integer string',
  })
  billerId!: string;

  @IsString()
  @Matches(DECIMAL_AMOUNT_PATTERN, {
    message: 'billAmount must be a valid decimal with up to 2 decimal places',
  })
  billAmount!: string;

  @IsOptional()
  @IsBoolean()
  isAgentAssisted?: boolean;
}

export interface FeeConfigurationResponseDto {
  readonly id: bigint;
  readonly billerId: bigint;
  readonly billerCode?: string;
  readonly billerName?: string;
  readonly feeType: FeeType;
  readonly fixedAmount: DecimalAmountString | null;
  readonly percentageRate: PercentagePointsString | null;
  readonly minFee: DecimalAmountString | null;
  readonly tierThreshold: DecimalAmountString | null;
  readonly tierLowFee: DecimalAmountString | null;
  readonly tierHighFee: DecimalAmountString | null;
  readonly createdAt: Date;
  readonly updatedAt: Date;
}
