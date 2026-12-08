import { IsEnum, IsOptional, IsString, Matches } from 'class-validator';
import { PaginationQueryDto } from '../../../../common/dto/pagination-query.dto.js';
import {
  BalanceBucket,
  JournalTransactionType,
} from '../../../../common/enums/domain.enums.js';

export const UTC_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Validated query DTO for admin daily operational totals rollup (FR-28, US-32).
 */
export class DailyTotalsQueryDto {
  @IsOptional()
  @IsString()
  @Matches(UTC_DATE_PATTERN, {
    message: 'date must be a valid UTC calendar date in YYYY-MM-DD format',
  })
  date?: string;
}

/**
 * Validated query DTO for paginated wallet ledger history (FR-03, FR-05, US-05).
 */
export class ListLedgerEntriesQueryDto extends PaginationQueryDto {
  @IsOptional()
  @IsEnum(BalanceBucket)
  balanceBucket?: BalanceBucket;

  @IsOptional()
  @IsEnum(JournalTransactionType)
  transactionType?: JournalTransactionType;
}
