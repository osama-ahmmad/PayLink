import { HttpStatus } from '@nestjs/common';
import { vi } from 'vitest';
import {
  AccountStatus,
  BalanceBucket,
  EntrySide,
  KycStatus,
  LedgerAccountType,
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
import { UsersService } from './users.service.js';

describe('UsersService', () => {
  const now = new Date('2026-12-07T00:00:00.000Z');

  function makeDbRow(overrides: Record<string, unknown> = {}) {
    return {
      id: 10n,
      phoneNumber: '01012345678',
      email: 'customer@example.com',
      fullName: 'Shimaa Customer',
      role: UserRole.CUSTOMER,
      verificationTier: VerificationTier.BASIC,
      status: AccountStatus.ACTIVE,
      kycStatus: KycStatus.UNVERIFIED,
      velocityBlockedUntil: null,
      deletedAt: null,
      createdAt: now,
      updatedAt: now,
      wallet: { id: 100n },
      ...overrides,
    };
  }

  function createHarness() {
    const tx = {
      user: {
        findUnique: vi.fn(),
        findMany: vi.fn(),
        count: vi.fn(),
        create: vi.fn(),
        update: vi.fn(),
        updateMany: vi.fn(),
        delete: vi.fn(),
      },
      wallet: {
        findUnique: vi.fn(),
        create: vi.fn(),
      },
      ledgerAccount: {
        createMany: vi.fn(),
      },
    };

    const prisma = {
      ...tx,
      runInTransaction: vi.fn(
        async <T>(op: (client: typeof tx) => Promise<T>): Promise<T> => op(tx),
      ),
    } as unknown as PrismaService;

    const auditService = {
      record: vi.fn().mockResolvedValue(undefined),
    } as unknown as AuditService & { record: ReturnType<typeof vi.fn> };

    const service = new UsersService(prisma, auditService);
    return { service, tx, prisma, auditService };
  }

  it('registers a customer with BASIC tier, hashed password, EGP wallet, and AVAILABLE/HELD ledger accounts', async () => {
    const { service, tx, auditService } = createHarness();
    tx.user.findUnique.mockResolvedValue(null);
    tx.user.create.mockResolvedValue(makeDbRow({ wallet: null }));
    tx.wallet.findUnique.mockResolvedValue(null);
    tx.wallet.create.mockResolvedValue({ id: 100n });
    tx.ledgerAccount.createMany.mockResolvedValue({ count: 2 });

    const profile = await service.registerCustomer({
      phoneNumber: ' 01012345678 ',
      fullName: ' Shimaa Customer ',
      password: 'Password123!',
      email: 'Customer@Example.com',
    });

    expect(profile.role).toBe(UserRole.CUSTOMER);
    expect(profile.verificationTier).toBe(VerificationTier.BASIC);
    expect(profile.status).toBe(AccountStatus.ACTIVE);
    expect(profile.kycStatus).toBe(KycStatus.UNVERIFIED);
    expect(profile.walletId).toBe(100n);
    expect('passwordHash' in profile).toBe(false);

    const createData = tx.user.create.mock.calls[0][0].data;
    expect(createData.passwordHash).toMatch(/^scrypt\$/u);
    expect(createData.passwordHash).not.toBe('Password123!');
    expect(createData.email).toBe('customer@example.com');
    expect(createData.role).toBe(UserRole.CUSTOMER);

    expect(tx.ledgerAccount.createMany).toHaveBeenCalledWith({
      data: [
        {
          walletId: 100n,
          accountCode: 'WALLET_100_AVAILABLE',
          accountType: LedgerAccountType.LIABILITY,
          normalSide: EntrySide.CREDIT,
          currency: 'EGP',
          balanceBucket: BalanceBucket.AVAILABLE,
        },
        {
          walletId: 100n,
          accountCode: 'WALLET_100_HELD',
          accountType: LedgerAccountType.LIABILITY,
          normalSide: EntrySide.CREDIT,
          currency: 'EGP',
          balanceBucket: BalanceBucket.HELD,
        },
      ],
    });
    expect(auditService.record).toHaveBeenCalledTimes(1);
  });

  it('rejects duplicate phone numbers with 409 CONFLICT', async () => {
    const { service, tx } = createHarness();
    tx.user.findUnique.mockResolvedValueOnce({ id: 99n });

    try {
      await service.registerCustomer({
        phoneNumber: '01012345678',
        fullName: 'Duplicate User',
        password: 'Password123!',
      });
      expect.unreachable('Expected registerCustomer to throw');
    } catch (error) {
      expect(error).toBeInstanceOf(DomainException);
      expect((error as DomainException).code).toBe(DomainErrorCode.CONFLICT);
      expect((error as DomainException).getStatus()).toBe(HttpStatus.CONFLICT);
    }
  });

  it('prevents IDOR when a customer requests another user profile', async () => {
    const { service, tx } = createHarness();
    const customer: AuthenticatedUser = {
      userId: 10n,
      role: UserRole.CUSTOMER,
      phoneNumber: '01012345678',
    };

    await expect(service.getUserByIdForRequester(11n, customer)).rejects.toThrow(
      DomainException,
    );
    expect(tx.user.findUnique).not.toHaveBeenCalled();

    tx.user.findUnique.mockResolvedValueOnce(makeDbRow({ id: 10n }));
    const own = await service.getUserByIdForRequester(10n, customer);
    expect(own.id).toBe(10n);
  });

  it('allows ADMIN to provision SUPPORT user without creating a wallet and rejects non-ADMIN callers', async () => {
    const { service, tx } = createHarness();
    const admin: AuthenticatedUser = {
      userId: 1n,
      role: UserRole.ADMIN,
      phoneNumber: '01000000001',
    };
    const customer: AuthenticatedUser = {
      userId: 10n,
      role: UserRole.CUSTOMER,
      phoneNumber: '01012345678',
    };

    await expect(
      service.createUserByAdmin(
        {
          phoneNumber: '01022223333',
          fullName: 'Support User',
          password: 'Password123!',
          role: UserRole.SUPPORT,
        },
        customer,
      ),
    ).rejects.toMatchObject({
      code: DomainErrorCode.FORBIDDEN,
    });

    tx.user.findUnique.mockResolvedValue(null);
    tx.user.create.mockResolvedValue(
      makeDbRow({ id: 20n, role: UserRole.SUPPORT, wallet: null }),
    );

    const created = await service.createUserByAdmin(
      {
        phoneNumber: '01022223333',
        fullName: 'Support User',
        password: 'Password123!',
        role: UserRole.SUPPORT,
      },
      admin,
    );

    expect(created.role).toBe(UserRole.SUPPORT);
    expect(created.walletId).toBeNull();
    expect(tx.wallet.create).not.toHaveBeenCalled();
  });

  it('enforces manual block rules for SUPPORT vs ADMIN and writes audit entries', async () => {
    const { service, tx, auditService } = createHarness();

    // SUPPORT cannot block ADMIN
    tx.user.findUnique.mockResolvedValueOnce(
      makeDbRow({ id: 1n, role: UserRole.ADMIN }),
    );
    await expect(
      service.setManualBlock(
        1n,
        { blocked: true, rationale: 'Attempting to block admin' },
        5n,
        UserRole.SUPPORT,
      ),
    ).rejects.toMatchObject({
      code: DomainErrorCode.FORBIDDEN,
    });

    // Self-block forbidden
    await expect(
      service.setManualBlock(
        5n,
        { blocked: true, rationale: 'Self block attempt' },
        5n,
        UserRole.SUPPORT,
      ),
    ).rejects.toMatchObject({
      code: DomainErrorCode.FORBIDDEN,
    });

    // SUPPORT can block CUSTOMER
    tx.user.findUnique.mockResolvedValueOnce(
      makeDbRow({ id: 10n, role: UserRole.CUSTOMER, status: AccountStatus.ACTIVE }),
    );
    tx.user.update.mockResolvedValueOnce(
      makeDbRow({
        id: 10n,
        role: UserRole.CUSTOMER,
        status: AccountStatus.MANUALLY_BLOCKED,
      }),
    );

    const blocked = await service.setManualBlock(
      10n,
      { blocked: true, rationale: 'Suspected fraud activity reported' },
      5n,
      UserRole.SUPPORT,
    );

    expect(blocked.status).toBe(AccountStatus.MANUALLY_BLOCKED);
    expect(auditService.record).toHaveBeenCalledTimes(1);
  });

  it('soft-deactivates users without physical deletion and prevents self-deactivation', async () => {
    const { service, tx, auditService } = createHarness();
    const admin: AuthenticatedUser = {
      userId: 1n,
      role: UserRole.ADMIN,
      phoneNumber: '01000000001',
    };

    await expect(
      service.deactivateUser(1n, admin, 'Self deactivation attempt'),
    ).rejects.toMatchObject({
      code: DomainErrorCode.FORBIDDEN,
    });

    tx.user.findUnique.mockResolvedValueOnce(makeDbRow({ id: 10n }));
    tx.user.update.mockResolvedValueOnce(
      makeDbRow({
        id: 10n,
        status: AccountStatus.DEACTIVATED,
        deletedAt: now,
      }),
    );
    const deactivated = await service.deactivateUser(
      10n,
      admin,
      'Customer closed account',
    );

    expect(deactivated.status).toBe(AccountStatus.DEACTIVATED);
    expect(deactivated.deletedAt).toBeInstanceOf(Date);
    expect(tx.user.delete).not.toHaveBeenCalled();
    expect(auditService.record).toHaveBeenCalledTimes(1);

    // Mandatory audit failures must propagate to roll back the enclosing transaction
    tx.user.findUnique.mockResolvedValueOnce(makeDbRow({ id: 11n }));
    tx.user.update.mockResolvedValueOnce(
      makeDbRow({
        id: 11n,
        status: AccountStatus.DEACTIVATED,
        deletedAt: now,
      }),
    );
    auditService.record.mockRejectedValueOnce(new Error('Audit DB write failed'));

    await expect(
      service.deactivateUser(11n, admin, 'Audit failure rollback check'),
    ).rejects.toThrow('Audit DB write failed');
  });

  it('prevents administrators from changing their own role', async () => {
    const { service } = createHarness();
    const admin: AuthenticatedUser = {
      userId: 1n,
      role: UserRole.ADMIN,
      phoneNumber: '01000000001',
    };

    await expect(
      service.updateUserRole(
        1n,
        { role: UserRole.SUPPORT, rationale: 'Self downgrade attempt' },
        admin,
      ),
    ).rejects.toMatchObject({
      code: DomainErrorCode.FORBIDDEN,
    });
  });

  it('applies VELOCITY_BLOCKED atomically with audit record and never downgrades MANUALLY_BLOCKED', async () => {
    const { service, tx, auditService } = createHarness();
    const blockedUntil = new Date('2026-12-07T00:10:00.000Z');

    tx.user.findUnique
      .mockResolvedValueOnce(makeDbRow({ id: 10n, status: AccountStatus.ACTIVE }))
      .mockResolvedValueOnce(
        makeDbRow({
          id: 10n,
          status: AccountStatus.VELOCITY_BLOCKED,
          velocityBlockedUntil: blockedUntil,
        }),
      );
    tx.user.updateMany.mockResolvedValueOnce({ count: 1 });

    const blocked = await service.applyVelocityBlock(
      10n,
      blockedUntil,
      'More than 5 payment attempts within 60 seconds',
    );

    expect(blocked?.status).toBe(AccountStatus.VELOCITY_BLOCKED);
    expect(blocked?.velocityBlockedUntil?.toISOString()).toBe(
      blockedUntil.toISOString(),
    );
    expect(tx.user.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          id: 10n,
          deletedAt: null,
          status: {
            in: [AccountStatus.ACTIVE, AccountStatus.VELOCITY_BLOCKED],
          },
        }),
      }),
    );
    expect(auditService.record).toHaveBeenCalledWith(
      expect.objectContaining({
        actorUserId: null,
        action: 'USER_VELOCITY_BLOCKED',
        entityType: 'User',
        entityId: 10n,
      }),
      tx,
    );

    // If account is MANUALLY_BLOCKED, conditional updateMany matches 0 rows and writes no velocity audit
    tx.user.findUnique
      .mockResolvedValueOnce(
        makeDbRow({ id: 11n, status: AccountStatus.MANUALLY_BLOCKED }),
      )
      .mockResolvedValueOnce(
        makeDbRow({ id: 11n, status: AccountStatus.MANUALLY_BLOCKED }),
      );
    tx.user.updateMany.mockResolvedValueOnce({ count: 0 });
    auditService.record.mockClear();

    const untouched = await service.applyVelocityBlock(
      11n,
      blockedUntil,
      'Velocity attempt on manually blocked user',
    );
    expect(untouched?.status).toBe(AccountStatus.MANUALLY_BLOCKED);
    expect(auditService.record).not.toHaveBeenCalled();
  });

  it('clears expired VELOCITY_BLOCKED atomically with audit record while never clearing MANUALLY_BLOCKED', async () => {
    const { service, tx, auditService } = createHarness();
    const expiredAt = new Date('2026-12-06T23:55:00.000Z');

    tx.user.findUnique
      .mockResolvedValueOnce(
        makeDbRow({
          id: 10n,
          status: AccountStatus.VELOCITY_BLOCKED,
          velocityBlockedUntil: expiredAt,
        }),
      )
      .mockResolvedValueOnce(
        makeDbRow({
          id: 10n,
          status: AccountStatus.ACTIVE,
          velocityBlockedUntil: null,
        }),
      );
    tx.user.updateMany.mockResolvedValueOnce({ count: 1 });

    const unblocked = await service.clearExpiredVelocityBlock(10n, now);

    expect(unblocked?.status).toBe(AccountStatus.ACTIVE);
    expect(unblocked?.velocityBlockedUntil).toBeNull();
    expect(tx.user.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          id: 10n,
          deletedAt: null,
          status: AccountStatus.VELOCITY_BLOCKED,
        }),
      }),
    );
    expect(auditService.record).toHaveBeenCalledWith(
      expect.objectContaining({
        actorUserId: null,
        action: 'USER_VELOCITY_BLOCK_EXPIRED',
        entityType: 'User',
        entityId: 10n,
      }),
      tx,
    );
  });
});
