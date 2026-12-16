import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsEnum,
  IsIn,
  IsOptional,
  IsString,
  Length,
  Matches,
} from 'class-validator';
import { PaginationQueryDto } from '../../../../common/dto/pagination-query.dto.js';
import { KycSubmissionStatus } from '../../../../common/enums/domain.enums.js';
import { POSITIVE_BIGINT_STRING_PATTERN } from '../../../../common/types/shared-contracts.interface.js';

const KYC_REVIEW_DECISIONS = [
  KycSubmissionStatus.APPROVED,
  KycSubmissionStatus.REJECTED,
] as const;

export type KycReviewDecision = (typeof KYC_REVIEW_DECISIONS)[number];

/**
 * Safe API projection of a KYC submission record (APR-09).
 */
export interface KycSubmissionResponseDto {
  readonly id: bigint;
  readonly userId: bigint;
  readonly reviewedByUserId: bigint | null;
  readonly documentType: string;
  readonly documentReference: string;
  readonly status: KycSubmissionStatus;
  readonly reviewNote: string | null;
  readonly submittedAt: Date;
  readonly reviewedAt: Date | null;
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

/**
 * Validated input DTO for customer KYC document submission (FR-02, US-02, ASM-06).
 */
export class SubmitKycDto {
  @ApiProperty({
    description: 'Type of identity document submitted',
    minLength: 2,
    maxLength: 64,
    example: 'NATIONAL_ID',
  })
  @IsString()
  @Length(2, 64)
  documentType!: string;

  @ApiProperty({
    description: 'Validated metadata reference for the submitted identity document (ASM-06)',
    minLength: 3,
    maxLength: 255,
    example: 'EG-NID-29801010101234',
  })
  @IsString()
  @Length(3, 255)
  documentReference!: string;
}

/**
 * Validated input DTO for Admin KYC review decision (APR-09, US-03).
 */
export class ReviewKycSubmissionDto {
  @ApiProperty({
    description: 'Review decision for the pending KYC submission',
    enum: KYC_REVIEW_DECISIONS,
    enumName: 'KycReviewDecision',
    example: KycSubmissionStatus.APPROVED,
  })
  @IsIn(KYC_REVIEW_DECISIONS)
  decision!: KycReviewDecision;

  @ApiPropertyOptional({
    description: 'Reviewer note (mandatory or recommended when rejecting)',
    minLength: 1,
    maxLength: 500,
    example: 'National ID verified against customer profile',
  })
  @IsOptional()
  @IsString()
  @Length(1, 500)
  reviewNote?: string;
}

/**
 * Validated query DTO for Admin KYC submission listing.
 */
export class ListKycSubmissionsQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional({
    description: 'Filter submissions by KYC review status',
    enum: KycSubmissionStatus,
    enumName: 'KycSubmissionStatus',
  })
  @IsOptional()
  @IsEnum(KycSubmissionStatus)
  status?: KycSubmissionStatus;

  @ApiPropertyOptional({
    description: 'Filter submissions by customer user ID (positive integer string)',
    pattern: '^[1-9]\\d*$',
    example: '101',
  })
  @IsOptional()
  @IsString()
  @Matches(POSITIVE_BIGINT_STRING_PATTERN, {
    message: 'userId must be a positive integer string',
  })
  userId?: string;
}
