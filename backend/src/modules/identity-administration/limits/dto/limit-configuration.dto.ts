import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsEnum, IsOptional, IsString, Matches } from 'class-validator';
import { VerificationTier } from '../../../../common/enums/domain.enums.js';
import { DECIMAL_AMOUNT_PATTERN } from '../../../../common/types/shared-contracts.interface.js';

/**
 * Validated input DTO for dynamic tier & single-payment limit updates
 * (FR-18, FR-24, US-30, UC-11, DEC-03).
 */
export class UpdateLimitConfigurationDto {
  @ApiProperty({
    description: 'Verification tier whose limits are being configured',
    enum: VerificationTier,
    enumName: 'VerificationTier',
    example: VerificationTier.VERIFIED,
  })
  @IsEnum(VerificationTier)
  verificationTier!: VerificationTier;

  @ApiProperty({
    description: 'Rolling 24-hour daily payment limit in EGP (exact decimal string)',
    pattern: '^\\d+(\\.\\d{1,2})?$',
    example: '30000.00',
  })
  @IsString()
  @Matches(DECIMAL_AMOUNT_PATTERN, {
    message: 'dailyPaymentLimit must be a valid decimal with up to 2 decimal places',
  })
  dailyPaymentLimit!: string;

  @ApiPropertyOptional({
    description: 'Minimum single payment amount in EGP (exact decimal string)',
    pattern: '^\\d+(\\.\\d{1,2})?$',
    example: '5.00',
  })
  @IsOptional()
  @IsString()
  @Matches(DECIMAL_AMOUNT_PATTERN, {
    message: 'minSinglePayment must be a valid decimal with up to 2 decimal places',
  })
  minSinglePayment?: string;

  @ApiPropertyOptional({
    description: 'Maximum single payment amount in EGP (exact decimal string)',
    pattern: '^\\d+(\\.\\d{1,2})?$',
    example: '10000.00',
  })
  @IsOptional()
  @IsString()
  @Matches(DECIMAL_AMOUNT_PATTERN, {
    message: 'maxSinglePayment must be a valid decimal with up to 2 decimal places',
  })
  maxSinglePayment?: string;
}
