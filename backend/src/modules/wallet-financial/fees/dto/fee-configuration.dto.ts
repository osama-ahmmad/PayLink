import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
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
  @ApiProperty({
    description: 'Target biller ID (positive integer string)',
    pattern: '^[1-9]\\d*$',
    example: '1',
  })
  @IsString()
  @Matches(POSITIVE_BIGINT_STRING_PATTERN, {
    message: 'billerId must be a positive integer string',
  })
  billerId!: string;

  @ApiProperty({
    description: 'Fee calculation strategy model',
    enum: FeeType,
    enumName: 'FeeType',
    example: FeeType.FIXED,
  })
  @IsEnum(FeeType)
  feeType!: FeeType;

  @ApiPropertyOptional({
    description: 'Flat fee amount in EGP (required when feeType is FIXED)',
    pattern: '^\\d+(\\.\\d{1,2})?$',
    nullable: true,
    example: '2.50',
  })
  @IsOptional()
  @IsString()
  @Matches(DECIMAL_AMOUNT_PATTERN, {
    message: 'fixedAmount must be a valid non-negative decimal with up to 2 decimal places',
  })
  fixedAmount?: string | null;

  @ApiPropertyOptional({
    description: 'Percentage rate in explicit percentage points, e.g., "1.50" for 1.5% (required when feeType is PERCENTAGE)',
    pattern: '^\\d{1,3}(\\.\\d{1,2})?$',
    nullable: true,
    example: '1.50',
  })
  @IsOptional()
  @IsString()
  @Matches(PERCENTAGE_POINTS_PATTERN, {
    message:
      'percentageRate must be percentage points with up to 2 decimal places (e.g., 1.50)',
  })
  percentageRate?: string | null;

  @ApiPropertyOptional({
    description: 'Minimum fee floor in EGP for PERCENTAGE model (e.g., "1.00")',
    pattern: '^\\d+(\\.\\d{1,2})?$',
    nullable: true,
    example: '1.00',
  })
  @IsOptional()
  @IsString()
  @Matches(DECIMAL_AMOUNT_PATTERN, {
    message: 'minFee must be a valid non-negative decimal with up to 2 decimal places',
  })
  minFee?: string | null;

  @ApiPropertyOptional({
    description: 'Bill amount threshold in EGP for TIERED model (e.g., "200.00")',
    pattern: '^\\d+(\\.\\d{1,2})?$',
    nullable: true,
    example: '200.00',
  })
  @IsOptional()
  @IsString()
  @Matches(DECIMAL_AMOUNT_PATTERN, {
    message: 'tierThreshold must be a valid non-negative decimal with up to 2 decimal places',
  })
  tierThreshold?: string | null;

  @ApiPropertyOptional({
    description: 'Fee in EGP when billAmount <= tierThreshold (TIERED model)',
    pattern: '^\\d+(\\.\\d{1,2})?$',
    nullable: true,
    example: '2.00',
  })
  @IsOptional()
  @IsString()
  @Matches(DECIMAL_AMOUNT_PATTERN, {
    message: 'tierLowFee must be a valid non-negative decimal with up to 2 decimal places',
  })
  tierLowFee?: string | null;

  @ApiPropertyOptional({
    description: 'Fee in EGP when billAmount > tierThreshold (TIERED model)',
    pattern: '^\\d+(\\.\\d{1,2})?$',
    nullable: true,
    example: '4.00',
  })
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
  @ApiProperty({
    description: 'Target biller ID (positive integer string)',
    pattern: '^[1-9]\\d*$',
    example: '1',
  })
  @IsString()
  @Matches(POSITIVE_BIGINT_STRING_PATTERN, {
    message: 'billerId must be a positive integer string',
  })
  billerId!: string;

  @ApiProperty({
    description: 'Bill amount in EGP (exact decimal string)',
    pattern: '^\\d+(\\.\\d{1,2})?$',
    example: '350.00',
  })
  @IsString()
  @Matches(DECIMAL_AMOUNT_PATTERN, {
    message: 'billAmount must be a valid decimal with up to 2 decimal places',
  })
  billAmount!: string;

  @ApiPropertyOptional({
    description: 'Whether to calculate the 40% agent commission split (defaults to true when caller role is AGENT)',
    example: false,
  })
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
