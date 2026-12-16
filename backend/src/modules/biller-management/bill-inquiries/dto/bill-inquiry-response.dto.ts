import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsEnum, IsOptional, IsString, Matches } from 'class-validator';
import { PaginationQueryDto } from '../../../../common/dto/pagination-query.dto.js';
import {
  BillInquiryStatus,
  type BillerProtocol,
  type BillerStatus,
} from '../../../../common/enums/domain.enums.js';
import {
  POSITIVE_BIGINT_STRING_PATTERN,
  type DecimalAmountString,
} from '../../../../common/types/shared-contracts.interface.js';

/**
 * Query DTO for listing the authenticated user's own bill inquiries (FR-08).
 */
export class ListBillInquiriesQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional({
    description: 'Filter inquiries by biller ID (positive integer string)',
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
    description: 'Filter inquiries by inquiry lifecycle status',
    enum: BillInquiryStatus,
    enumName: 'BillInquiryStatus',
  })
  @IsOptional()
  @IsEnum(BillInquiryStatus)
  status?: BillInquiryStatus;
}

/**
 * Lightweight Biller summary embedded in every BillInquiry response to reflect
 * the approved mandatory Biller <-> BillInquiry relationship (APR-07).
 */
export interface BillInquiryBillerSummaryDto {
  readonly id: bigint;
  readonly code: string;
  readonly name: string;
  readonly category: string;
  readonly protocol: BillerProtocol;
  readonly status: BillerStatus;
}

/**
 * Public API response DTO for a `BillInquiry` (FR-08, APR-07).
 * BigInt IDs, exact DECIMAL(18, 2) strings, and UTC timestamps are serialized
 * by the global `ApiResponseInterceptor`.
 */
export interface BillInquiryResponseDto {
  readonly id: bigint;
  readonly billerId: bigint;
  readonly requestedByUserId: bigint;
  readonly inquiryReference: string;
  readonly billReference: string;
  readonly inquiryData: Record<string, unknown>;
  readonly outstandingAmount: DecimalAmountString;
  readonly feeAmount: DecimalAmountString;
  readonly totalDue: DecimalAmountString;
  readonly status: BillInquiryStatus;
  readonly expiresAt: Date;
  readonly createdAt: Date;
  readonly updatedAt: Date;
  readonly biller: BillInquiryBillerSummaryDto;
}

/**
 * Public cross-module contract returned by `BillInquiriesService.validateInquiryForPayment`
 * for consumption by Osama's `PaymentsModule` (MODULE_CONTRACTS.md, APR-07).
 */
export interface PaymentInquiryContextDto {
  readonly inquiryId: bigint;
  readonly inquiryReference: string;
  readonly billerId: bigint;
  readonly billerCode: string;
  readonly billerName: string;
  readonly billerProtocol: BillerProtocol;
  readonly requestedByUserId: bigint;
  readonly billReference: string;
  readonly outstandingAmount: DecimalAmountString;
  readonly feeAmount: DecimalAmountString;
  readonly totalDue: DecimalAmountString;
  readonly status: BillInquiryStatus;
  readonly expiresAt: Date;
}
