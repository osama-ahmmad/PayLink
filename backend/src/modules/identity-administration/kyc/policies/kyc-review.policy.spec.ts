import { BadRequestException, ForbiddenException } from '@nestjs/common';
import {
  KycSubmissionStatus,
  UserRole,
} from '../../../../common/enums/domain.enums.js';
import { assertKycReviewerInvariant } from './kyc-review.policy.js';

describe('assertKycReviewerInvariant (APR-09)', () => {
  it('allows PENDING submission with null reviewedByUserId', () => {
    expect(() =>
      assertKycReviewerInvariant({
        status: KycSubmissionStatus.PENDING,
        submitterUserId: 10n,
        reviewedByUserId: null,
      }),
    ).not.toThrow();
  });

  it('rejects PENDING submission when reviewedByUserId is populated', () => {
    expect(() =>
      assertKycReviewerInvariant({
        status: KycSubmissionStatus.PENDING,
        submitterUserId: 10n,
        reviewedByUserId: 1n,
        reviewerRole: UserRole.ADMIN,
      }),
    ).toThrow(BadRequestException);
  });

  it.each([KycSubmissionStatus.APPROVED, KycSubmissionStatus.REJECTED])(
    'allows %s submission when reviewed by an ADMIN other than the submitter',
    (status) => {
      expect(() =>
        assertKycReviewerInvariant({
          status,
          submitterUserId: 10n,
          reviewedByUserId: 1n,
          reviewerRole: UserRole.ADMIN,
        }),
      ).not.toThrow();
    },
  );

  it.each([KycSubmissionStatus.APPROVED, KycSubmissionStatus.REJECTED])(
    'rejects %s submission without a reviewer user ID',
    (status) => {
      expect(() =>
        assertKycReviewerInvariant({
          status,
          submitterUserId: 10n,
          reviewedByUserId: null,
          reviewerRole: UserRole.ADMIN,
        }),
      ).toThrow(BadRequestException);
    },
  );

  it('forbids self-review even for an ADMIN user', () => {
    expect(() =>
      assertKycReviewerInvariant({
        status: KycSubmissionStatus.APPROVED,
        submitterUserId: 1n,
        reviewedByUserId: 1n,
        reviewerRole: UserRole.ADMIN,
      }),
    ).toThrow(ForbiddenException);
  });

  it('forbids non-ADMIN reviewer roles under the approved database design', () => {
    expect(() =>
      assertKycReviewerInvariant({
        status: KycSubmissionStatus.APPROVED,
        submitterUserId: 10n,
        reviewedByUserId: 2n,
        reviewerRole: UserRole.CUSTOMER,
      }),
    ).toThrow(ForbiddenException);
  });
});
