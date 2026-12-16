import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsBoolean,
  IsDateString,
  IsEnum,
  IsOptional,
  IsString,
  Length,
  Matches,
} from 'class-validator';
import { PaginationQueryDto } from '../../../../common/dto/pagination-query.dto.js';
import {
  PaymentStatus,
  ReconciliationMatchResult,
  ReconciliationReportStatus,
  SettlementFileStatus,
} from '../../../../common/enums/domain.enums.js';
import {
  POSITIVE_BIGINT_STRING_PATTERN,
  type DecimalAmountString,
} from '../../../../common/types/shared-contracts.interface.js';

export const RECONCILIATION_UTC_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

function transformBooleanQueryValue({ value }: { value: unknown }): unknown {
  if (value === true || value === 'true') {
    return true;
  }
  if (value === false || value === 'false') {
    return false;
  }
  return value;
}

/**
 * Validated input DTO for ingesting a daily biller settlement file (FR-26, UC-07).
 *
 * Preserves the foundation fields (`billerId`, `fileName`, `fileChecksum`,
 * `businessDate`, `storageKey`) while supporting inline `csvContent` (for API /
 * batch ingestion) or `SettlementFileStoragePort` resolution via `storageKey`.
 */
export class IngestSettlementFileDto {
  @ApiProperty({
    description: 'Biller ID for which the settlement file is being ingested (positive integer string)',
    pattern: '^[1-9]\\d*$',
    example: '1',
  })
  @IsString()
  @Matches(POSITIVE_BIGINT_STRING_PATTERN, {
    message: 'billerId must be a positive integer string',
  })
  billerId!: string;

  @ApiProperty({
    description: 'Original settlement file name',
    minLength: 1,
    maxLength: 255,
    example: 'electroco_settlement_2026-12-16.csv',
  })
  @IsString()
  @Length(1, 255)
  fileName!: string;

  @ApiPropertyOptional({
    description: 'Optional SHA-256 hex checksum for idempotent duplicate-file detection (computed server-side if omitted)',
    minLength: 16,
    maxLength: 128,
    example: 'a3b4c5d6e7f809101112131415161718',
  })
  @IsOptional()
  @IsString()
  @Length(16, 128)
  fileChecksum?: string;

  @ApiProperty({
    description: 'Operational business date of the settlement file (ISO-8601 date or timestamp)',
    format: 'date-time',
    example: '2026-12-16T00:00:00.000Z',
  })
  @IsDateString()
  businessDate!: string;

  @ApiProperty({
    description: 'Storage key identifying the file in settlement storage',
    minLength: 1,
    maxLength: 512,
    example: 'settlements/electroco/2026-12-16.csv',
  })
  @IsString()
  @Length(1, 512)
  storageKey!: string;

  @ApiPropertyOptional({
    description: 'Optional inline CSV content (if omitted, file is loaded via SettlementFileStoragePort using storageKey)',
    example: 'billerTransactionRef,paymentReference,amount,status\nELECTRO-CONF-8821,PAY-20261216-0001,350.00,PAID',
  })
  @IsOptional()
  @IsString()
  csvContent?: string;
}

/**
 * Validated query DTO for listing reconciliation reports (Support/Admin).
 */
export class ListReconciliationReportsQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional({
    description: 'Filter reports by UTC calendar date (YYYY-MM-DD)',
    pattern: '^\\d{4}-\\d{2}-\\d{2}$',
    example: '2026-12-16',
  })
  @IsOptional()
  @IsString()
  @Matches(RECONCILIATION_UTC_DATE_PATTERN, {
    message: 'reportDate must be a valid UTC calendar date in YYYY-MM-DD format',
  })
  reportDate?: string;

  @ApiPropertyOptional({
    description: 'Filter reports by biller ID (positive integer string)',
    pattern: '^[1-9]\\d*$',
    example: '1',
  })
  @IsOptional()
  @IsString()
  @Matches(POSITIVE_BIGINT_STRING_PATTERN, {
    message: 'billerId must be a positive integer string',
  })
  billerId?: string;

  @ApiPropertyOptional({
    description: 'Filter reports by review status',
    enum: ReconciliationReportStatus,
    enumName: 'ReconciliationReportStatus',
  })
  @IsOptional()
  @IsEnum(ReconciliationReportStatus)
  status?: ReconciliationReportStatus;

  @ApiPropertyOptional({
    description: 'Filter reports with (true) or without (false) discrepancies',
    type: 'boolean',
    example: true,
  })
  @IsOptional()
  @Transform(transformBooleanQueryValue)
  @IsBoolean()
  hasDiscrepancies?: boolean;
}

/**
 * Validated query DTO for listing entries of a specific reconciliation report.
 */
export class ListReconciliationEntriesQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional({
    description: 'Filter entries by reconciliation match classification',
    enum: ReconciliationMatchResult,
    enumName: 'ReconciliationMatchResult',
  })
  @IsOptional()
  @IsEnum(ReconciliationMatchResult)
  matchResult?: ReconciliationMatchResult;

  @ApiPropertyOptional({
    description: 'When true, return only discrepancy entries',
    type: 'boolean',
    example: true,
  })
  @IsOptional()
  @Transform(transformBooleanQueryValue)
  @IsBoolean()
  onlyDiscrepancies?: boolean;

  @ApiPropertyOptional({
    description: 'Filter entries by matched PayLink payment ID (positive integer string)',
    pattern: '^[1-9]\\d*$',
    example: '901',
  })
  @IsOptional()
  @IsString()
  @Matches(POSITIVE_BIGINT_STRING_PATTERN, {
    message: 'paymentId must be a positive integer string',
  })
  paymentId?: string;

  @ApiPropertyOptional({
    description: 'Filter entries by external biller transaction reference',
    minLength: 1,
    maxLength: 128,
    example: 'ELECTRO-CONF-8821',
  })
  @IsOptional()
  @IsString()
  @Length(1, 128)
  billerTransactionRef?: string;
}

/**
 * Validated query DTO for the Support cross-report discrepancy review queue.
 */
export class ListDiscrepanciesQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional({
    description: 'Filter discrepancies by match classification',
    enum: ReconciliationMatchResult,
    enumName: 'ReconciliationMatchResult',
  })
  @IsOptional()
  @IsEnum(ReconciliationMatchResult)
  matchResult?: ReconciliationMatchResult;

  @ApiPropertyOptional({
    description: 'Filter discrepancies by report UTC date (YYYY-MM-DD)',
    pattern: '^\\d{4}-\\d{2}-\\d{2}$',
    example: '2026-12-16',
  })
  @IsOptional()
  @IsString()
  @Matches(RECONCILIATION_UTC_DATE_PATTERN, {
    message: 'reportDate must be a valid UTC calendar date in YYYY-MM-DD format',
  })
  reportDate?: string;

  @ApiPropertyOptional({
    description: 'Filter discrepancies by biller ID (positive integer string)',
    pattern: '^[1-9]\\d*$',
    example: '1',
  })
  @IsOptional()
  @IsString()
  @Matches(POSITIVE_BIGINT_STRING_PATTERN, {
    message: 'billerId must be a positive integer string',
  })
  billerId?: string;

  @ApiPropertyOptional({
    description: 'Filter discrepancies by parent report status',
    enum: ReconciliationReportStatus,
    enumName: 'ReconciliationReportStatus',
  })
  @IsOptional()
  @IsEnum(ReconciliationReportStatus)
  reportStatus?: ReconciliationReportStatus;
}

/**
 * Validated DTO for Support/Admin review status transition on a report.
 */
export class UpdateReconciliationReportStatusDto {
  @ApiProperty({
    description: 'Next review lifecycle status (GENERATED -> IN_REVIEW -> RESOLVED)',
    enum: ReconciliationReportStatus,
    enumName: 'ReconciliationReportStatus',
    example: ReconciliationReportStatus.IN_REVIEW,
  })
  @IsEnum(ReconciliationReportStatus)
  status!: ReconciliationReportStatus;

  @ApiPropertyOptional({
    description: 'Optional audit note describing the reconciliation review action',
    minLength: 3,
    maxLength: 500,
    example: 'Assigned Hard Case #7 discrepancy to finance team',
  })
  @IsOptional()
  @IsString()
  @Length(3, 500)
  rationale?: string;
}

export interface SettlementFileResponseDto {
  readonly id: bigint;
  readonly billerId: bigint;
  readonly fileName: string;
  readonly fileChecksum: string;
  readonly businessDate: Date;
  readonly storageKey: string;
  readonly status: SettlementFileStatus;
  readonly recordCount: number;
  readonly receivedAt: Date;
  readonly processedAt: Date | null;
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

export interface ReconciliationEntryResponseDto {
  readonly id: bigint;
  readonly reconciliationReportId: bigint;
  readonly paymentId: bigint | null;
  readonly billerTransactionRef: string;
  readonly billerStatus: string;
  readonly internalStatus: PaymentStatus | null;
  readonly billerAmount: DecimalAmountString;
  readonly internalAmount: DecimalAmountString | null;
  readonly matchResult: ReconciliationMatchResult;
  readonly resolutionAction: string | null;
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

export interface ReconciliationReportSummaryJson {
  readonly currency: 'EGP';
  readonly billerId: string;
  readonly billerCode: string;
  readonly businessDate: string;
  readonly fileName: string;
  readonly fileChecksum: string;
  readonly totalBillerAmount: DecimalAmountString;
  readonly totalMatchedAmount: DecimalAmountString;
  readonly totalDiscrepancyBillerAmount: DecimalAmountString;
  readonly breakdown: {
    readonly reconciled: number;
    readonly reconciledLate: number;
    readonly reconciledRefunded: number;
    readonly criticalDiscrepancies: number;
    readonly amountMismatches: number;
    readonly missingInBiller: number;
    readonly duplicateRows: number;
    readonly unexpectedRecords: number;
    readonly unknownStatusRows: number;
  };
}

export interface ReconciliationReportResponseDto {
  readonly id: bigint;
  readonly settlementFileId: bigint;
  readonly reportDate: Date;
  readonly totalRecords: number;
  readonly matchedRecords: number;
  readonly discrepancyRecords: number;
  readonly status: ReconciliationReportStatus;
  readonly summaryJson: unknown;
  readonly createdAt: Date;
  readonly updatedAt: Date;
  readonly settlementFile?: SettlementFileResponseDto | null;
}

export interface ReconciliationReportDetailResponseDto
  extends ReconciliationReportResponseDto {
  readonly entries: readonly ReconciliationEntryResponseDto[];
}

export interface IngestSettlementFileResultDto {
  readonly idempotentReplay: boolean;
  readonly settlementFile: SettlementFileResponseDto;
  readonly report: ReconciliationReportResponseDto;
  readonly entries: readonly ReconciliationEntryResponseDto[];
}
