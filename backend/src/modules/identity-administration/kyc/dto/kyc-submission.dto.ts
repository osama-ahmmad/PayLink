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
  @IsString()
  @Length(2, 64)
  documentType!: string;

  @IsString()
  @Length(3, 255)
  documentReference!: string;
}

/**
 * Validated input DTO for Admin KYC review decision (APR-09, US-03).
 */
export class ReviewKycSubmissionDto {
  @IsIn(KYC_REVIEW_DECISIONS)
  decision!: KycReviewDecision;

  @IsOptional()
  @IsString()
  @Length(1, 500)
  reviewNote?: string;
}

/**
 * Validated query DTO for Admin KYC submission listing.
 */
export class ListKycSubmissionsQueryDto extends PaginationQueryDto {
  @IsOptional()
  @IsEnum(KycSubmissionStatus)
  status?: KycSubmissionStatus;

  @IsOptional()
  @IsString()
  @Matches(POSITIVE_BIGINT_STRING_PATTERN, {
    message: 'userId must be a positive integer string',
  })
  userId?: string;
}
