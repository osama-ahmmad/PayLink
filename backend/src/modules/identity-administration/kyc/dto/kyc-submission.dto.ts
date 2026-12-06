import { IsIn, IsOptional, IsString, Length } from 'class-validator';
import { KycSubmissionStatus } from '../../../../common/enums/domain.enums.js';

const KYC_REVIEW_DECISIONS = [
  KycSubmissionStatus.APPROVED,
  KycSubmissionStatus.REJECTED,
] as const;

export type KycReviewDecision = (typeof KYC_REVIEW_DECISIONS)[number];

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
