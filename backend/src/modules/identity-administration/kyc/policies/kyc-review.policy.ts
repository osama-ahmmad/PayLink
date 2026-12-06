import { BadRequestException, ForbiddenException } from '@nestjs/common';
import {
  KycSubmissionStatus,
  UserRole,
} from '../../../../common/enums/domain.enums.js';

/**
 * Enforces the approved KYC Submission review invariant (APR-09, Agreement §5.6):
 * - PENDING   => reviewedByUserId MUST be null
 * - APPROVED  => reviewedByUserId MUST be a valid Admin user ID
 * - REJECTED  => reviewedByUserId MUST be a valid Admin user ID
 * - Reviewer must not be the submitting user.
 *
 * Note: Role reconciliation with FR-02/ASM-06 (Admin vs Support) is tracked in DEC-11.
 */
export function assertKycReviewerInvariant(params: {
  readonly status: KycSubmissionStatus;
  readonly submitterUserId: bigint;
  readonly reviewedByUserId: bigint | null;
  readonly reviewerRole?: UserRole;
}): void {
  const { status, submitterUserId, reviewedByUserId, reviewerRole } = params;

  if (status === KycSubmissionStatus.PENDING) {
    if (reviewedByUserId !== null) {
      throw new BadRequestException(
        'PENDING KYC submissions must not have a reviewedByUserId',
      );
    }
    return;
  }

  if (reviewedByUserId === null) {
    throw new BadRequestException(
      `${status} KYC submissions require a valid reviewer user ID`,
    );
  }

  if (reviewedByUserId === submitterUserId) {
    throw new ForbiddenException(
      'Users cannot review their own KYC submissions',
    );
  }

  if (reviewerRole !== UserRole.ADMIN) {
    throw new ForbiddenException(
      'Only ADMIN users are permitted to review KYC submissions under the approved database design (APR-09 / DEC-11)',
    );
  }
}
