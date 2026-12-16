import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsEnum,
  IsInt,
  IsOptional,
  IsString,
  Length,
  Matches,
  Max,
  Min,
} from 'class-validator';
import { PaginationQueryDto } from '../../../../common/dto/pagination-query.dto.js';
import {
  WalletFundingStatus,
  WalletFundingType,
} from '../../../../common/enums/domain.enums.js';
import {
  DECIMAL_AMOUNT_PATTERN,
  type DecimalAmountString,
} from '../../../../common/types/shared-contracts.interface.js';
import type {
  DerivedWalletBalance,
  LedgerAccountSummary,
} from '../../ledger/interfaces/ledger-posting.interface.js';

/**
 * Validated input DTO for simulated credit/debit card top-ups (FR-04, US-06, UC-03, AMB-03).
 */
export class SimulatedCardTopUpDto {
  /** Exact decimal string between 5.00 and 10,000.00 EGP (DEC-01, AMB-03). */
  @ApiProperty({
    description: 'Top-up amount in EGP (exact decimal string between 5.00 and 10000.00)',
    pattern: '^\\d+(\\.\\d{1,2})?$',
    example: '1000.00',
  })
  @IsString()
  @Matches(DECIMAL_AMOUNT_PATTERN, {
    message:
      'amount must be a valid non-negative decimal with up to 2 decimal places',
  })
  amount!: string;

  @ApiProperty({
    description: 'Simulated test card PAN (Luhn-valid 13–19 digits; 4111111111111111 succeeds, 4000000000000002 declines)',
    minLength: 13,
    maxLength: 19,
    example: '4111111111111111',
  })
  @IsString()
  @Length(13, 19)
  cardPan!: string;

  @ApiProperty({
    description: 'Card expiry month (1–12)',
    type: 'integer',
    minimum: 1,
    maximum: 12,
    example: 12,
  })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(12)
  expiryMonth!: number;

  @ApiProperty({
    description: 'Card expiry four-digit year (2025–2099)',
    type: 'integer',
    minimum: 2025,
    maximum: 2099,
    example: 2030,
  })
  @Type(() => Number)
  @IsInt()
  @Min(2025)
  @Max(2099)
  expiryYear!: number;

  @ApiProperty({
    description: '3- or 4-digit simulated card security code',
    pattern: '^\\d{3,4}$',
    example: '123',
  })
  @IsString()
  @Matches(/^\d{3,4}$/, { message: 'cvv must be 3 or 4 digits' })
  cvv!: string;
}

/**
 * Validated input DTO for agent cash deposit top-ups (FR-04, US-07, UC-03, ASM-05).
 */
export class AgentCashTopUpDto {
  @ApiProperty({
    description: 'Registered PayLink mobile phone number of the recipient customer',
    minLength: 10,
    maxLength: 20,
    example: '01012345678',
  })
  @IsString()
  @Length(10, 20)
  customerPhoneNumber!: string;

  /** Exact decimal string between 5.00 and 10,000.00 EGP (DEC-01, AMB-03). */
  @ApiProperty({
    description: 'Cash deposit amount in EGP transferred from agent wallet to customer wallet (5.00–10000.00)',
    pattern: '^\\d+(\\.\\d{1,2})?$',
    example: '500.00',
  })
  @IsString()
  @Matches(DECIMAL_AMOUNT_PATTERN, {
    message:
      'amount must be a valid non-negative decimal with up to 2 decimal places',
  })
  amount!: string;
}

/**
 * Validated query DTO for paginated wallet funding history.
 */
export class ListWalletFundingsQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional({
    description: 'Filter funding history by funding mechanism',
    enum: WalletFundingType,
    enumName: 'WalletFundingType',
  })
  @IsOptional()
  @IsEnum(WalletFundingType)
  transactionType?: WalletFundingType;

  @ApiPropertyOptional({
    description: 'Filter funding history by funding status',
    enum: WalletFundingStatus,
    enumName: 'WalletFundingStatus',
  })
  @IsOptional()
  @IsEnum(WalletFundingStatus)
  status?: WalletFundingStatus;
}

export interface WalletSummaryDto {
  readonly walletId: bigint;
  readonly userId: bigint;
  readonly currency: string;
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

export interface WalletDetailsDto {
  readonly id: bigint;
  readonly userId: bigint;
  readonly currency: string;
  readonly availableBalance: DecimalAmountString;
  readonly heldBalance: DecimalAmountString;
  readonly ledgerAccounts: readonly LedgerAccountSummary[];
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

export interface WalletFundingResponseDto {
  readonly id: bigint;
  readonly walletId: bigint;
  readonly sourceWalletId: bigint | null;
  readonly initiatedByUserId: bigint;
  readonly referenceNumber: string;
  readonly idempotencyKey: string;
  readonly transactionType: WalletFundingType;
  readonly amount: DecimalAmountString;
  readonly status: WalletFundingStatus;
  readonly externalReference: string | null;
  readonly completedAt: Date | null;
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

export interface WalletFundingResultDto {
  readonly funding: WalletFundingResponseDto;
  readonly journalReferenceNumber: string | null;
  readonly walletBalance: DerivedWalletBalance;
  readonly idempotentReplay: boolean;
}

export interface AgentWalletSummaryDto {
  readonly walletId: bigint;
  readonly userId: bigint;
  readonly currency: string;
  readonly availableBalance: DecimalAmountString;
  readonly heldBalance: DecimalAmountString;
  readonly cashTopUpsFundedCount: number;
  readonly cashTopUpsFundedTotal: DecimalAmountString;
  readonly commissionsEarnedCount: number;
  readonly commissionsEarnedTotal: DecimalAmountString;
}
