import { ForbiddenException, HttpStatus } from '@nestjs/common';
import { vi } from 'vitest';
import {
  AccountStatus,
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
import type { PrismaService } from '../../../prisma/prisma.service.js';
import type { AuditService } from '../../supporting/audit/audit.service.js';
import type { UserProfileDto } from '../users/dto/user-account.dto.js';
import type { UsersService } from '../users/users.service.js';
import { KycService } from './kyc.service.js';

describe('KycService', () => {
  const now = new Date('2026-12-07T00:00:00.000Z');
  const customer: AuthenticatedUser = {
    userId: 10n,
    role: UserRole.CUSTOMER,
    phoneNumber: '01012345678',
  };
  const admin: AuthenticatedUser = {
    userId: 1n,
    role: UserRole.ADMIN,
    phoneNumber: '01000000001',
  };
  const support: AuthenticatedUser = {
    userId: 2n,
    role: UserRole.SUPPORT,
    phoneNumber: '01000000002',
  };

  function makeUser(overrides: Partial<UserProfileDto> = {}): UserProfileDto {
    return {
      id: 10n,
      phoneNumber: '01012345678',
      email: 'cust@example.com',
      fullName: 'Customer One',
      role: UserRole.CUSTOMER,
      verificationTier: VerificationTier.BASIC,
      status: AccountStatus.ACTIVE,
      kycStatus: KycStatus.UNVERIFIED,
      velocityBlockedUntil: null,
      deletedAt: null,
      walletId: 100n,
      createdAt: now,
      updatedAt: now,
      ...overrides,
    };
  }

  function makeSubmission(overrides: Record<string, unknown> = {}) {
    return {
      id: 50n,
      userId: 10n,
      reviewedByUserId: null,
      documentType: 'NATIONAL_ID',
      documentReference: 'kyc/ref/2026/001',
      status: KycSubmissionStatus.PENDING,
      reviewNote: null,
      submittedAt: now,
      reviewedAt: null,
      createdAt: now,
      updatedAt: now,
      ...overrides,
    };
  }

  function createHarness() {
    const tx = {
      kycSubmission: {
        findFirst: vi.fn(),
        findUnique: vi.fn(),
        findUniqueOrThrow: vi.fn(),
        findMany: vi.fn(),
        count: vi.fn(),
        create: vi.fn(),
        updateMany: vi.fn(),
      },
    };

    const prisma = {
      ...tx,
      runInTransaction: vi.fn(
        async <T>(op: (client: typeof tx) => Promise<T>): Promise<T> => op(tx),
      ),
    } as unknown as PrismaService;

    const usersService = {
      findById: vi.fn(),
      updateKycState: vi.fn(),
    } as unknown as UsersService & {
      findById: ReturnType<typeof vi.fn>;
      updateKycState: ReturnType<typeof vi.fn>;
    };

    const auditService = {
      record: vi.fn().mockResolvedValue(undefined),
    } as unknown as AuditService & { record: ReturnType<typeof vi.fn> };

    const service = new KycService(prisma, usersService, auditService);
    return { service, tx, usersService, auditService };
  }

  it('creates a PENDING KYC submission with null reviewedByUserId and updates user to PENDING_REVIEW', async () => {
    const { service, tx, usersService, auditService } = createHarness();
    usersService.findById.mockResolvedValue(makeUser());
    tx.kycSubmission.findFirst.mockResolvedValue(null);
    tx.kycSubmission.create.mockResolvedValue(makeSubmission());
    usersService.updateKycState.mockResolvedValue(
      makeUser({ kycStatus: KycStatus.PENDING_REVIEW }),
    );

    const created = await service.submitDocuments(customer, {
      documentType: 'NATIONAL_ID',
      documentReference: 'kyc/ref/2026/001',
    });

    expect(created.status).toBe(KycSubmissionStatus.PENDING);
    expect(created.reviewedByUserId).toBeNull();
    expect(created.reviewedAt).toBeNull();
    expect(usersService.updateKycState).toHaveBeenCalledWith(
      10n,
      { kycStatus: KycStatus.PENDING_REVIEW },
      tx,
    );
    // Ensure raw documentReference is NOT leaked in audit payload or afterState
    const auditInput = auditService.record.mock.calls[0][0];
    const serializedAuditInput = JSON.stringify(auditInput, (_key, value) =>
      typeof value === 'bigint' ? value.toString() : value,
    );
    expect(serializedAuditInput).not.toContain('kyc/ref/2026/001');
    expect(auditInput.afterState).not.toHaveProperty('documentReference');
  });

  it('rejects duplicate pending submission or already-verified account with 409 CONFLICT', async () => {
    const { service, tx, usersService } = createHarness();

    usersService.findById.mockResolvedValueOnce(
      makeUser({
        verificationTier: VerificationTier.VERIFIED,
        kycStatus: KycStatus.VERIFIED,
      }),
    );
    try {
      await service.submitDocuments(customer, {
        documentType: 'NATIONAL_ID',
        documentReference: 'kyc/ref/002',
      });
      expect.unreachable('Expected submitDocuments to throw');
    } catch (error) {
      expect(error).toBeInstanceOf(DomainException);
      expect((error as DomainException).code).toBe(DomainErrorCode.CONFLICT);
      expect((error as DomainException).getStatus()).toBe(HttpStatus.CONFLICT);
    }

    usersService.findById.mockResolvedValueOnce(makeUser());
    tx.kycSubmission.findFirst.mockResolvedValueOnce({ id: 50n });
    await expect(
      service.submitDocuments(customer, {
        documentType: 'NATIONAL_ID',
        documentReference: 'kyc/ref/003',
      }),
    ).rejects.toMatchObject({
      code: DomainErrorCode.CONFLICT,
    });
  });

  it('approves a PENDING submission by ADMIN, persists reviewedByUserId, and upgrades user to VERIFIED', async () => {
    const { service, tx, usersService, auditService } = createHarness();
    tx.kycSubmission.findUnique.mockResolvedValue(makeSubmission());
    usersService.findById.mockResolvedValue(
      makeUser({ kycStatus: KycStatus.PENDING_REVIEW }),
    );
    tx.kycSubmission.updateMany.mockResolvedValue({ count: 1 });
    usersService.updateKycState.mockResolvedValue(
      makeUser({
        kycStatus: KycStatus.VERIFIED,
        verificationTier: VerificationTier.VERIFIED,
      }),
    );
    tx.kycSubmission.findUniqueOrThrow.mockResolvedValue(
      makeSubmission({
        status: KycSubmissionStatus.APPROVED,
        reviewedByUserId: admin.userId,
        reviewNote: 'National ID verified',
        reviewedAt: now,
      }),
    );

    const reviewed = await service.reviewSubmission(50n, admin, {
      decision: KycSubmissionStatus.APPROVED,
      reviewNote: 'National ID verified',
    });

    expect(reviewed.status).toBe(KycSubmissionStatus.APPROVED);
    expect(reviewed.reviewedByUserId).toBe(admin.userId);
    expect(usersService.updateKycState).toHaveBeenCalledWith(
      10n,
      {
        kycStatus: KycStatus.VERIFIED,
        verificationTier: VerificationTier.VERIFIED,
      },
      tx,
    );
    expect(auditService.record).toHaveBeenCalledTimes(1);
  });

  it('rejects a PENDING submission by ADMIN, persists reviewedByUserId, and keeps BASIC tier', async () => {
    const { service, tx, usersService } = createHarness();
    tx.kycSubmission.findUnique.mockResolvedValue(makeSubmission());
    usersService.findById.mockResolvedValue(
      makeUser({ kycStatus: KycStatus.PENDING_REVIEW }),
    );
    tx.kycSubmission.updateMany.mockResolvedValue({ count: 1 });
    usersService.updateKycState.mockResolvedValue(
      makeUser({
        kycStatus: KycStatus.REJECTED,
        verificationTier: VerificationTier.BASIC,
      }),
    );
    tx.kycSubmission.findUniqueOrThrow.mockResolvedValue(
      makeSubmission({
        status: KycSubmissionStatus.REJECTED,
        reviewedByUserId: admin.userId,
        reviewNote: 'Blurry document',
        reviewedAt: now,
      }),
    );

    const reviewed = await service.reviewSubmission(50n, admin, {
      decision: KycSubmissionStatus.REJECTED,
      reviewNote: 'Blurry document',
    });

    expect(reviewed.status).toBe(KycSubmissionStatus.REJECTED);
    expect(reviewed.reviewedByUserId).toBe(admin.userId);
    expect(usersService.updateKycState).toHaveBeenCalledWith(
      10n,
      { kycStatus: KycStatus.REJECTED },
      tx,
    );
  });

  it('forbids non-ADMIN reviewers (CUSTOMER / SUPPORT) and self-review under APR-09', async () => {
    const { service, tx } = createHarness();

    tx.kycSubmission.findUnique.mockResolvedValueOnce(makeSubmission());
    await expect(
      service.reviewSubmission(50n, customer, {
        decision: KycSubmissionStatus.APPROVED,
      }),
    ).rejects.toThrow(ForbiddenException);

    tx.kycSubmission.findUnique.mockResolvedValueOnce(makeSubmission());
    await expect(
      service.reviewSubmission(50n, support, {
        decision: KycSubmissionStatus.APPROVED,
      }),
    ).rejects.toThrow(ForbiddenException);

    // Admin attempting to review own submission
    tx.kycSubmission.findUnique.mockResolvedValueOnce(
      makeSubmission({ userId: admin.userId }),
    );
    await expect(
      service.reviewSubmission(50n, admin, {
        decision: KycSubmissionStatus.APPROVED,
      }),
    ).rejects.toThrow(ForbiddenException);
  });

  it('rejects reviewing an already reviewed submission or concurrent race with 409 INVALID_STATE_TRANSITION', async () => {
    const { service, tx, usersService } = createHarness();

    tx.kycSubmission.findUnique.mockResolvedValueOnce(
      makeSubmission({
        status: KycSubmissionStatus.APPROVED,
        reviewedByUserId: admin.userId,
        reviewedAt: now,
      }),
    );
    try {
      await service.reviewSubmission(50n, admin, {
        decision: KycSubmissionStatus.REJECTED,
      });
      expect.unreachable('Expected reviewSubmission to throw');
    } catch (error) {
      expect(error).toBeInstanceOf(DomainException);
      expect((error as DomainException).code).toBe(
        DomainErrorCode.INVALID_STATE_TRANSITION,
      );
      expect((error as DomainException).getStatus()).toBe(HttpStatus.CONFLICT);
    }

    // Concurrent race: updateMany returns count 0
    tx.kycSubmission.findUnique.mockResolvedValueOnce(makeSubmission());
    usersService.findById.mockResolvedValueOnce(
      makeUser({ kycStatus: KycStatus.PENDING_REVIEW }),
    );
    tx.kycSubmission.updateMany.mockResolvedValueOnce({ count: 0 });
    try {
      await service.reviewSubmission(50n, admin, {
        decision: KycSubmissionStatus.APPROVED,
      });
      expect.unreachable('Expected reviewSubmission to throw');
    } catch (error) {
      expect(error).toBeInstanceOf(DomainException);
      expect((error as DomainException).code).toBe(
        DomainErrorCode.INVALID_STATE_TRANSITION,
      );
      expect((error as DomainException).getStatus()).toBe(HttpStatus.CONFLICT);
    }
  });

  it('prevents customers from reading another customer KYC submission', async () => {
    const { service, tx } = createHarness();
    tx.kycSubmission.findUnique.mockResolvedValue(
      makeSubmission({ userId: 99n }),
    );

    await expect(
      service.getSubmissionByIdForRequester(50n, customer),
    ).rejects.toMatchObject({
      code: DomainErrorCode.FORBIDDEN,
    });

    const asAdmin = await service.getSubmissionByIdForRequester(50n, admin);
    expect(asAdmin.id).toBe(50n);
  });
});
