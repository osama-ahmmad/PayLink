import { IsEnum, IsOptional, IsString, Matches } from 'class-validator';
import { VerificationTier } from '../../../../common/enums/domain.enums.js';
import { DECIMAL_AMOUNT_PATTERN } from '../../../../common/types/shared-contracts.interface.js';

/**
 * Validated input DTO for dynamic tier & single-payment limit updates
 * (FR-18, FR-24, US-30, UC-11, DEC-03).
 */
export class UpdateLimitConfigurationDto {
  @IsEnum(VerificationTier)
  verificationTier!: VerificationTier;

  @IsString()
  @Matches(DECIMAL_AMOUNT_PATTERN, {
    message: 'dailyPaymentLimit must be a valid decimal with up to 2 decimal places',
  })
  dailyPaymentLimit!: string;

  @IsOptional()
  @IsString()
  @Matches(DECIMAL_AMOUNT_PATTERN, {
    message: 'minSinglePayment must be a valid decimal with up to 2 decimal places',
  })
  minSinglePayment?: string;

  @IsOptional()
  @IsString()
  @Matches(DECIMAL_AMOUNT_PATTERN, {
    message: 'maxSinglePayment must be a valid decimal with up to 2 decimal places',
  })
  maxSinglePayment?: string;
}
