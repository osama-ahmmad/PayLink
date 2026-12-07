import { HttpStatus, Injectable } from '@nestjs/common';
import {
  AccountStatus,
  ActorType,
  KycStatus,
  KycSubmissionStatus,
  UserRole,
  VerificationTier,
} from '../../../common/enums/domain.enums.js';
import {
  DomainErrorCode,
  DomainException,
} from '../../../common/exceptions/domain.exception.js';
import type { AuthenticatedUser } from '../../../common/types/authenticated-user.interface.js';
import {
  buildPaginatedResult,
  type PaginatedResult,
} from '../../../common/types/shared-contracts.interface.js';
import type { PaginationQueryDto } from '../../../common/dto/pagination-query.dto.js';
import { PrismaService } from '../../../prisma/prisma.service.js';
import { AuditService } from '../../supporting/audit/audit.service.js';
import { recordIdentityAudit } from '../common/safe-audit.util.js';
import { UsersService } from '../users/users.service.js';
import type {
  KycSubmissionResponseDto,
  ListKycSubmissionsQueryDto,
  ReviewKycSubmissionDto,
  SubmitKycDto,
} from './dto/kyc-submission.dto.js';
import { assertKycReviewerInvariant } from './policies/kyc-review.policy.js';

const KYC_SUBMISSION_SELECT = {
  id: true,
  userId: true,
  reviewedByUserId: true,
  documentType: true,
  documentReference: true,
  status: true,
  reviewNote: true,
  submittedAt: true,
  reviewedAt: true,
  createdAt: true,
  updatedAt: true,
} as const;

/**
 * KYC verification domain service (FR-02, US-02, US-03, UC-08, ASM-06, APR-09).
 *
 * Primary model: kyc_submissions.
 * Reviewer rule (APR-09 / DEC-11):
 * - PENDING   => reviewedByUserId IS NULL, reviewedAt IS NULL
 * - APPROVED  => reviewedByUserId = reviewing ADMIN ID (non-self), upgrades user to VERIFIED
 * - REJECTED  => reviewedByUserId = reviewing ADMIN ID (non-self), sets user kycStatus to REJECTED
 */
@Injectable()
export class KycService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly usersService: UsersService,
    private readonly auditService: AuditService,
  ) {}

  /**
   * Customer submits KYC identity document metadata for manual Admin review
   * (FR-02, US-02, ASM-06, AMB-05).
   */
  async submitDocuments(
    submitter: AuthenticatedUser,
    dto: SubmitKycDto,
    ipAddress?: string | null,
  ): Promise<KycSubmissionResponseDto> {
    if (submitter.role !== UserRole.CUSTOMER) {
      throw new DomainException(
        DomainErrorCode.FORBIDDEN,
        'Only customers may submit KYC verification documents',
        HttpStatus.FORBIDDEN,
      );
    }

    const documentType = dto.documentType.trim();
    const documentReference = dto.documentReference.trim();
    if (documentType.length < 2 || documentReference.length < 3) {
      throw new DomainException(
        DomainErrorCode.VALIDATION_ERROR,
        'documentType and documentReference must not be blank',
        HttpStatus.BAD_REQUEST,
      );
    }

    return this.prisma.runInTransaction(async (tx) => {
      const user = await this.usersService.findById(submitter.userId, tx);
      if (!user) {
        throw new DomainException(
          DomainErrorCode.RESOURCE_NOT_FOUND,
          'Submitting user account not found',
          HttpStatus.NOT_FOUND,
        );
      }

      if (
        user.status === AccountStatus.DEACTIVATED ||
        user.deletedAt !== null ||
        user.status === AccountStatus.MANUALLY_BLOCKED
      ) {
        throw new DomainException(
          DomainErrorCode.ACCOUNT_BLOCKED,
          'Blocked or deactivated accounts cannot submit KYC documents',
          HttpStatus.FORBIDDEN,
        );
      }

      if (
        user.verificationTier === VerificationTier.VERIFIED ||
        user.kycStatus === KycStatus.VERIFIED
      ) {
        throw new DomainException(
          DomainErrorCode.CONFLICT,
          'Account is already verified',
          HttpStatus.CONFLICT,
        );
      }

      const existingPending = await tx.kycSubmission.findFirst({
        where: {
          userId: submitter.userId,
          status: KycSubmissionStatus.PENDING,
        },
        select: { id: true },
      });
      if (existingPending) {
        throw new DomainException(
          DomainErrorCode.CONFLICT,
          'A pending KYC submission already exists for this account',
          HttpStatus.CONFLICT,
        );
      }

      assertKycReviewerInvariant({
        status: KycSubmissionStatus.PENDING,
        submitterUserId: submitter.userId,
        reviewedByUserId: null,
      });

      const created = await tx.kycSubmission.create({
        data: {
          userId: submitter.userId,
          reviewedByUserId: null,
          documentType,
          documentReference,
          status: KycSubmissionStatus.PENDING,
          reviewNote: null,
          reviewedAt: null,
        },
        select: KYC_SUBMISSION_SELECT,
      });

      await this.usersService.updateKycState(
        submitter.userId,
        { kycStatus: KycStatus.PENDING_REVIEW },
        tx,
      );

      await recordIdentityAudit(
        this.auditService,
        {
          actorUserId: submitter.userId,
          actorType: ActorType.CUSTOMER,
          action: 'KYC_SUBMITTED',
          entityType: 'KycSubmission',
          entityId: created.id,
          beforeState: {
            kycStatus: user.kycStatus,
            verificationTier: user.verificationTier,
          },
          afterState: {
            submissionStatus: created.status,
            documentType: created.documentType,
            kycStatus: KycStatus.PENDING_REVIEW,
          },
          rationale: 'Customer submitted KYC identity document metadata',
          ipAddress: ipAddress ?? null,
        },
        tx,
      );

      return created;
    });
  }

  /**
   * Lists the authenticated customer's own KYC submissions.
   */
  async listMySubmissions(
    requester: AuthenticatedUser,
    query: PaginationQueryDto,
  ): Promise<PaginatedResult<KycSubmissionResponseDto>> {
    const where = { userId: requester.userId };
    const skip = (query.page - 1) * query.limit;

    const [items, totalItems] = await Promise.all([
      this.prisma.kycSubmission.findMany({
        where,
        select: KYC_SUBMISSION_SELECT,
        orderBy: [{ submittedAt: 'desc' }, { id: 'desc' }],
        skip,
        take: query.limit,
      }),
      this.prisma.kycSubmission.count({ where }),
    ]);

    return buildPaginatedResult(items, totalItems, query.page, query.limit);
  }

  /**
   * Lists KYC submissions for Admin review with optional status and userId filters.
   */
  async listSubmissions(
    query: ListKycSubmissionsQueryDto,
  ): Promise<PaginatedResult<KycSubmissionResponseDto>> {
    const where = {
      ...(query.status ? { status: query.status } : {}),
      ...(query.userId ? { userId: BigInt(query.userId) } : {}),
    };
    const skip = (query.page - 1) * query.limit;

    const [items, totalItems] = await Promise.all([
      this.prisma.kycSubmission.findMany({
        where,
        select: KYC_SUBMISSION_SELECT,
        orderBy: [{ submittedAt: 'desc' }, { id: 'desc' }],
        skip,
        take: query.limit,
      }),
      this.prisma.kycSubmission.count({ where }),
    ]);

    return buildPaginatedResult(items, totalItems, query.page, query.limit);
  }

  /**
   * Retrieves a single KYC submission by ID with strict ownership checks
   * (customers may only view their own submissions; Admins may view any).
   */
  async getSubmissionByIdForRequester(
    submissionId: bigint,
    requester: AuthenticatedUser,
  ): Promise<KycSubmissionResponseDto> {
    const submission = await this.prisma.kycSubmission.findUnique({
      where: { id: submissionId },
      select: KYC_SUBMISSION_SELECT,
    });

    if (!submission) {
      throw new DomainException(
        DomainErrorCode.RESOURCE_NOT_FOUND,
        'KYC submission not found',
        HttpStatus.NOT_FOUND,
      );
    }

    if (
      requester.role !== UserRole.ADMIN &&
      submission.userId !== requester.userId
    ) {
      throw new DomainException(
        DomainErrorCode.FORBIDDEN,
        'You do not have permission to access another user KYC submission',
        HttpStatus.FORBIDDEN,
      );
    }

    return submission;
  }

  /**
   * Admin approves or rejects a PENDING KYC submission atomically with the
   * user's kycStatus and verificationTier (FR-02, US-03, APR-09, DEC-11).
   */
  async reviewSubmission(
    submissionId: bigint,
    reviewer: AuthenticatedUser,
    dto: ReviewKycSubmissionDto,
    ipAddress?: string | null,
  ): Promise<KycSubmissionResponseDto> {
    const reviewNote = dto.reviewNote?.trim() ?? null;

    return this.prisma.runInTransaction(async (tx) => {
      const existing = await tx.kycSubmission.findUnique({
        where: { id: submissionId },
        select: KYC_SUBMISSION_SELECT,
      });

      if (!existing) {
        throw new DomainException(
          DomainErrorCode.RESOURCE_NOT_FOUND,
          'KYC submission not found',
          HttpStatus.NOT_FOUND,
        );
      }

      assertKycReviewerInvariant({
        status: dto.decision,
        submitterUserId: existing.userId,
        reviewedByUserId: reviewer.userId,
        reviewerRole: reviewer.role,
      });

      if (existing.status !== KycSubmissionStatus.PENDING) {
        throw new DomainException(
          DomainErrorCode.INVALID_STATE_TRANSITION,
          `KYC submission in status ${existing.status} cannot be reviewed again`,
          HttpStatus.CONFLICT,
        );
      }

      const submitterUser = await this.usersService.findById(
        existing.userId,
        tx,
      );
      if (!submitterUser) {
        throw new DomainException(
          DomainErrorCode.RESOURCE_NOT_FOUND,
          'Submitting user account not found',
          HttpStatus.NOT_FOUND,
        );
      }

      if (
        submitterUser.status === AccountStatus.DEACTIVATED ||
        submitterUser.deletedAt !== null
      ) {
        throw new DomainException(
          DomainErrorCode.CONFLICT,
          'Cannot review KYC submission for a deactivated user account',
          HttpStatus.CONFLICT,
        );
      }

      const reviewedAt = new Date();
      // Atomic conditional update prevents race conditions on concurrent reviews.
      const conditionalUpdate = await tx.kycSubmission.updateMany({
        where: {
          id: submissionId,
          status: KycSubmissionStatus.PENDING,
        },
        data: {
          status: dto.decision,
          reviewedByUserId: reviewer.userId,
          reviewNote,
          reviewedAt,
        },
      });

      if (conditionalUpdate.count === 0) {
        throw new DomainException(
          DomainErrorCode.INVALID_STATE_TRANSITION,
          'KYC submission has already been reviewed',
          HttpStatus.CONFLICT,
        );
      }

      const nextUserState =
        dto.decision === KycSubmissionStatus.APPROVED
          ? {
              kycStatus: KycStatus.VERIFIED,
              verificationTier: VerificationTier.VERIFIED,
            }
          : {
              kycStatus: KycStatus.REJECTED,
            };

      const updatedUser = await this.usersService.updateKycState(
        existing.userId,
        nextUserState,
        tx,
      );

      const updatedSubmission = await tx.kycSubmission.findUniqueOrThrow({
        where: { id: submissionId },
        select: KYC_SUBMISSION_SELECT,
      });

      await recordIdentityAudit(
        this.auditService,
        {
          actorUserId: reviewer.userId,
          actorType: ActorType.ADMIN,
          action:
            dto.decision === KycSubmissionStatus.APPROVED
              ? 'KYC_APPROVED'
              : 'KYC_REJECTED',
          entityType: 'KycSubmission',
          entityId: submissionId,
          beforeState: {
            submissionStatus: existing.status,
            reviewedByUserId: null,
            userKycStatus: submitterUser.kycStatus,
            userVerificationTier: submitterUser.verificationTier,
          },
          afterState: {
            submissionStatus: updatedSubmission.status,
            reviewedByUserId: reviewer.userId.toString(),
            userKycStatus: updatedUser.kycStatus,
            userVerificationTier: updatedUser.verificationTier,
          },
          rationale:
            reviewNote ?? `KYC submission ${dto.decision.toLowerCase()} by admin`,
          ipAddress: ipAddress ?? null,
        },
        tx,
      );

      return updatedSubmission;
    });
  }
}
