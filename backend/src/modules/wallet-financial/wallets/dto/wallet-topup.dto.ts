import { Type } from 'class-transformer';
import { IsInt, IsString, Length, Matches, Max, Min } from 'class-validator';
import { DECIMAL_AMOUNT_PATTERN } from '../../../../common/types/shared-contracts.interface.js';

/**
 * Validated input DTO for simulated credit/debit card top-ups (FR-04, US-06, UC-03, AMB-03).
 */
export class SimulatedCardTopUpDto {
  /** Exact decimal string between 5.00 and 10,000.00 EGP (DEC-01, AMB-03). */
  @IsString()
  @Matches(DECIMAL_AMOUNT_PATTERN, {
    message: 'amount must be a valid non-negative decimal with up to 2 decimal places',
  })
  amount!: string;

  @IsString()
  @Length(13, 19)
  cardPan!: string;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(12)
  expiryMonth!: number;

  @Type(() => Number)
  @IsInt()
  @Min(2025)
  @Max(2099)
  expiryYear!: number;

  @IsString()
  @Matches(/^\d{3,4}$/, { message: 'cvv must be 3 or 4 digits' })
  cvv!: string;
}

/**
 * Validated input DTO for agent cash deposit top-ups (FR-04, US-07, UC-03, ASM-05).
 */
export class AgentCashTopUpDto {
  @IsString()
  @Length(10, 20)
  customerPhoneNumber!: string;

  /** Exact decimal string between 5.00 and 10,000.00 EGP (DEC-01, AMB-03). */
  @IsString()
  @Matches(DECIMAL_AMOUNT_PATTERN, {
    message: 'amount must be a valid non-negative decimal with up to 2 decimal places',
  })
  amount!: string;
}
