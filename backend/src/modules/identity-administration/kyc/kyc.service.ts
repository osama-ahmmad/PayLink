import { Injectable, NotImplementedException } from '@nestjs/common';
import type { AuthenticatedUser } from '../../../common/types/authenticated-user.interface.js';
import { PrismaService } from '../../../prisma/prisma.service.js';
import { AuditService } from '../../supporting/audit/audit.service.js';
import { UsersService } from '../users/users.service.js';
import type {
  ReviewKycSubmissionDto,
  SubmitKycDto,
} from './dto/kyc-submission.dto.js';

/**
 * KYC verification domain service (FR-02, US-02, US-03, UC-08, APR-09).
 *
 * Owns: kyc_submissions.
 */
@Injectable()
export class KycService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly usersService: UsersService,
    private readonly auditService: AuditService,
  ) {}

  async submitDocuments(
    _submitter: AuthenticatedUser,
    _dto: SubmitKycDto,
  ): Promise<unknown> {
    throw new NotImplementedException(
      'KycService.submitDocuments is ready for sprint implementation',
    );
  }

  async reviewSubmission(
    _submissionId: bigint,
    _reviewer: AuthenticatedUser,
    _dto: ReviewKycSubmissionDto,
  ): Promise<unknown> {
    throw new NotImplementedException(
      'KycService.reviewSubmission is ready for sprint implementation',
    );
  }
}
