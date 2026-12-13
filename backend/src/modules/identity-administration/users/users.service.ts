import { HttpStatus, Injectable } from '@nestjs/common';
import {
  AccountStatus,
  ActorType,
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
import {
  buildPaginatedResult,
  type PaginatedResult,
  type UserReference,
} from '../../../common/types/shared-contracts.interface.js';
import { PrismaService } from '../../../prisma/prisma.service.js';
import type { PrismaTransactionClient } from '../../../prisma/prisma.types.js';
import { AuditService } from '../../supporting/audit/audit.service.js';
import { recordIdentityAudit } from '../common/safe-audit.util.js';
import type {
  CreateUserByAdminDto,
  ListUsersQueryDto,
  RegisterCustomerDto,
  UpdateAccountBlockDto,
  UpdateOwnProfileDto,
  UpdateUserRoleDto,
  UserProfileDto,
} from './dto/user-account.dto.js';
import { hashPassword } from './utils/password-hasher.util.js';

/**
 * Auth-only credential record returned exclusively to AuthService for login
 * verification. Never exposed on API responses or general UserService queries.
 */
export interface UserAuthCredentialRecord {
  readonly id: bigint;
  readonly phoneNumber: string;
  readonly passwordHash: string;
  readonly role: UserRole;
  readonly status: AccountStatus;
  readonly deletedAt: Date | null;
}

const USER_PROFILE_SELECT = {
  id: true,
  phoneNumber: true,
  email: true,
  fullName: true,
  role: true,
  verificationTier: true,
  status: true,
  kycStatus: true,
  velocityBlockedUntil: true,
  deletedAt: true,
  createdAt: true,
  updatedAt: true,
  wallet: {
    select: {
      id: true,
    },
  },
} as const;

type SelectedUserRow = {
  id: bigint;
  phoneNumber: string;
  email: string | null;
  fullName: string;
  role: UserRole;
  verificationTier: VerificationTier;
  status: AccountStatus;
  kycStatus: KycStatus;
  velocityBlockedUntil: Date | null;
  deletedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
  wallet: { id: bigint } | null;
};

function mapUserToProfile(row: SelectedUserRow): UserProfileDto {
  return {
    id: row.id,
    phoneNumber: row.phoneNumber,
    email: row.email,
    fullName: row.fullName,
    role: row.role,
    verificationTier: row.verificationTier,
    status: row.status,
    kycStatus: row.kycStatus,
    velocityBlockedUntil: row.velocityBlockedUntil,
    deletedAt: row.deletedAt,
    walletId: row.wallet?.id ?? null,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function mapRoleToActorType(role: UserRole): ActorType {
  switch (role) {
    case UserRole.ADMIN:
      return ActorType.ADMIN;
    case UserRole.SUPPORT:
      return ActorType.SUPPORT;
    case UserRole.AGENT:
      return ActorType.AGENT;
    case UserRole.CUSTOMER:
      return ActorType.CUSTOMER;
  }
}

function roleRequiresWallet(role: UserRole): boolean {
  return role === UserRole.CUSTOMER || role === UserRole.AGENT;
}

function normalizePhoneNumber(phoneNumber: string): string {
  const normalized = phoneNumber.trim();
  if (normalized.length < 10) {
    throw new DomainException(
      DomainErrorCode.VALIDATION_ERROR,
      'phoneNumber must contain at least 10 non-whitespace characters',
      HttpStatus.BAD_REQUEST,
    );
  }
  return normalized;
}

function normalizeFullName(fullName: string): string {
  const normalized = fullName.trim();
  if (normalized.length < 2) {
    throw new DomainException(
      DomainErrorCode.VALIDATION_ERROR,
      'fullName must contain at least 2 non-whitespace characters',
      HttpStatus.BAD_REQUEST,
    );
  }
  return normalized;
}

function normalizeEmail(email?: string): string | null {
  if (email === undefined) {
    return null;
  }
  const normalized = email.trim().toLowerCase();
  return normalized.length > 0 ? normalized : null;
}

/**
 * Users & Admin Account Management domain service (FR-01, FR-21, UC-08, US-29, STK-04).
 *
 * Primary model: users.
 * Note: User deletion must always be soft-delete/deactivation (APR-03, DEC-07).
 */
@Injectable()
export class UsersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditService: AuditService,
  ) {}

  private async ensureWalletWithLedgerAccounts(
    userId: bigint,
    tx: PrismaTransactionClient,
  ): Promise<bigint> {
    const existingWallet = await tx.wallet.findUnique({
      where: { userId },
      select: { id: true },
    });
    if (existingWallet) {
      return existingWallet.id;
    }

    const wallet = await tx.wallet.create({
      data: {
        userId,
        currency: 'EGP',
      },
      select: { id: true },
    });

    // DEC-05 / FR-01 / FR-05: Each wallet maps to AVAILABLE & HELD LIABILITY ledger accounts
    // with normal side CREDIT; zero entries yields an exact 0.00 EGP initial balance.
    await tx.ledgerAccount.createMany({
      data: [
        {
          walletId: wallet.id,
          accountCode: `WALLET_${wallet.id.toString()}_AVAILABLE`,
          accountType: LedgerAccountType.LIABILITY,
          normalSide: EntrySide.CREDIT,
          currency: 'EGP',
          balanceBucket: BalanceBucket.AVAILABLE,
        },
        {
          walletId: wallet.id,
          accountCode: `WALLET_${wallet.id.toString()}_HELD`,
          accountType: LedgerAccountType.LIABILITY,
          normalSide: EntrySide.CREDIT,
          currency: 'EGP',
          balanceBucket: BalanceBucket.HELD,
        },
      ],
    });

    return wallet.id;
  }

  private async assertUniqueIdentifiers(
    phoneNumber: string,
    email: string | null,
    tx: PrismaTransactionClient,
    excludeUserId?: bigint,
  ): Promise<void> {
    const existingPhone = await tx.user.findUnique({
      where: { phoneNumber },
      select: { id: true },
    });
    if (existingPhone && existingPhone.id !== excludeUserId) {
      throw new DomainException(
        DomainErrorCode.CONFLICT,
        'A user with this phone number already exists',
        HttpStatus.CONFLICT,
      );
    }

    if (email !== null) {
      const existingEmail = await tx.user.findUnique({
        where: { email },
        select: { id: true },
      });
      if (existingEmail && existingEmail.id !== excludeUserId) {
        throw new DomainException(
          DomainErrorCode.CONFLICT,
          'A user with this email already exists',
          HttpStatus.CONFLICT,
        );
      }
    }
  }

  /**
   * Public customer self-registration (FR-01, US-01, UC-08).
   * Always assigns role=CUSTOMER, verificationTier=BASIC, status=ACTIVE,
   * kycStatus=UNVERIFIED, and initializes an EGP wallet with AVAILABLE/HELD
   * ledger accounts atomically.
   */
  async registerCustomer(
    dto: RegisterCustomerDto,
    ipAddress?: string | null,
  ): Promise<UserProfileDto> {
    const phoneNumber = normalizePhoneNumber(dto.phoneNumber);
    const fullName = normalizeFullName(dto.fullName);
    const email = normalizeEmail(dto.email);
    const passwordHash = await hashPassword(dto.password);

    return this.prisma.runInTransaction(async (tx) => {
      await this.assertUniqueIdentifiers(phoneNumber, email, tx);

      const created = await tx.user.create({
        data: {
          phoneNumber,
          email,
          fullName,
          passwordHash,
          role: UserRole.CUSTOMER,
          verificationTier: VerificationTier.BASIC,
          status: AccountStatus.ACTIVE,
          kycStatus: KycStatus.UNVERIFIED,
        },
        select: USER_PROFILE_SELECT,
      });

      const walletId = await this.ensureWalletWithLedgerAccounts(
        created.id,
        tx,
      );

      await recordIdentityAudit(
        this.auditService,
        {
          actorUserId: created.id,
          actorType: ActorType.CUSTOMER,
          action: 'CUSTOMER_REGISTERED',
          entityType: 'User',
          entityId: created.id,
          beforeState: null,
          afterState: {
            role: created.role,
            verificationTier: created.verificationTier,
            status: created.status,
            kycStatus: created.kycStatus,
            walletId: walletId.toString(),
          },
          rationale: 'Customer self-registration',
          ipAddress: ipAddress ?? null,
        },
        tx,
      );

      return mapUserToProfile({
        ...created,
        wallet: { id: walletId },
      });
    });
  }

  /**
   * Admin-only account provisioning for internal staff (ADMIN, SUPPORT) or
   * AGENT / CUSTOMER accounts (STK-04, docs/requirements.md §1.5).
   */
  async createUserByAdmin(
    dto: CreateUserByAdminDto,
    actor: AuthenticatedUser,
    ipAddress?: string | null,
  ): Promise<UserProfileDto> {
    if (actor.role !== UserRole.ADMIN) {
      throw new DomainException(
        DomainErrorCode.FORBIDDEN,
        'Only administrators may provision user accounts',
        HttpStatus.FORBIDDEN,
      );
    }

    const phoneNumber = normalizePhoneNumber(dto.phoneNumber);
    const fullName = normalizeFullName(dto.fullName);
    const email = normalizeEmail(dto.email);
    const passwordHash = await hashPassword(dto.password);

    return this.prisma.runInTransaction(async (tx) => {
      await this.assertUniqueIdentifiers(phoneNumber, email, tx);

      const created = await tx.user.create({
        data: {
          phoneNumber,
          email,
          fullName,
          passwordHash,
          role: dto.role,
          verificationTier: VerificationTier.BASIC,
          status: AccountStatus.ACTIVE,
          kycStatus: KycStatus.UNVERIFIED,
        },
        select: USER_PROFILE_SELECT,
      });

      let walletId: bigint | null = null;
      if (roleRequiresWallet(dto.role)) {
        walletId = await this.ensureWalletWithLedgerAccounts(created.id, tx);
      }

      await recordIdentityAudit(
        this.auditService,
        {
          actorUserId: actor.userId,
          actorType: ActorType.ADMIN,
          action: 'ADMIN_USER_CREATED',
          entityType: 'User',
          entityId: created.id,
          beforeState: null,
          afterState: {
            role: created.role,
            verificationTier: created.verificationTier,
            status: created.status,
            walletId: walletId ? walletId.toString() : null,
          },
          rationale: `Account provisioned with role ${dto.role}`,
          ipAddress: ipAddress ?? null,
        },
        tx,
      );

      return mapUserToProfile({
        ...created,
        wallet: walletId ? { id: walletId } : null,
      });
    });
  }

  async findById(
    userId: bigint,
    tx?: PrismaTransactionClient,
  ): Promise<UserProfileDto | null> {
    const db = tx ?? this.prisma;
    const row = await db.user.findUnique({
      where: { id: userId },
      select: USER_PROFILE_SELECT,
    });
    return row ? mapUserToProfile(row) : null;
  }

  async findByPhoneNumber(
    phoneNumber: string,
    tx?: PrismaTransactionClient,
  ): Promise<UserProfileDto | null> {
    const db = tx ?? this.prisma;
    const row = await db.user.findUnique({
      where: { phoneNumber: phoneNumber.trim() },
      select: USER_PROFILE_SELECT,
    });
    return row ? mapUserToProfile(row) : null;
  }

  /**
   * Internal credential lookup reserved exclusively for AuthService login verification.
   */
  async findCredentialsByPhoneNumber(
    phoneNumber: string,
  ): Promise<UserAuthCredentialRecord | null> {
    return this.prisma.user.findUnique({
      where: { phoneNumber: phoneNumber.trim() },
      select: {
        id: true,
        phoneNumber: true,
        passwordHash: true,
        role: true,
        status: true,
        deletedAt: true,
      },
    });
  }

  /**
   * Maps a UserProfileDto to the shared lightweight cross-module UserReference.
   */
  toUserReference(user: UserProfileDto): UserReference {
    return {
      userId: user.id,
      phoneNumber: user.phoneNumber,
      role: user.role,
      verificationTier: user.verificationTier,
      status: user.status,
    };
  }

  async getProfileById(userId: bigint): Promise<UserProfileDto> {
    const user = await this.findById(userId);
    if (!user) {
      throw new DomainException(
        DomainErrorCode.RESOURCE_NOT_FOUND,
        'User account not found',
        HttpStatus.NOT_FOUND,
      );
    }
    return user;
  }

  /**
   * Enforces ownership checks to prevent IDOR: CUSTOMER and AGENT may only view
   * their own account, whereas SUPPORT and ADMIN may inspect any user record.
   */
  async getUserByIdForRequester(
    targetUserId: bigint,
    requester: AuthenticatedUser,
  ): Promise<UserProfileDto> {
    const isPrivileged =
      requester.role === UserRole.ADMIN || requester.role === UserRole.SUPPORT;
    if (!isPrivileged && requester.userId !== targetUserId) {
      throw new DomainException(
        DomainErrorCode.FORBIDDEN,
        'You do not have permission to access another user profile',
        HttpStatus.FORBIDDEN,
      );
    }

    return this.getProfileById(targetUserId);
  }

  /**
   * Allows an authenticated user to update only their own non-privileged profile
   * fields (fullName, email).
   */
  async updateOwnProfile(
    userId: bigint,
    dto: UpdateOwnProfileDto,
    ipAddress?: string | null,
  ): Promise<UserProfileDto> {
    if (dto.fullName === undefined && dto.email === undefined) {
      throw new DomainException(
        DomainErrorCode.VALIDATION_ERROR,
        'At least one updatable profile field (fullName or email) must be provided',
        HttpStatus.BAD_REQUEST,
      );
    }

    return this.prisma.runInTransaction(async (tx) => {
      const existing = await tx.user.findUnique({
        where: { id: userId },
        select: USER_PROFILE_SELECT,
      });
      if (!existing) {
        throw new DomainException(
          DomainErrorCode.RESOURCE_NOT_FOUND,
          'User account not found',
          HttpStatus.NOT_FOUND,
        );
      }

      if (
        existing.status === AccountStatus.DEACTIVATED ||
        existing.deletedAt !== null
      ) {
        throw new DomainException(
          DomainErrorCode.ACCOUNT_BLOCKED,
          'Deactivated accounts cannot be updated',
          HttpStatus.FORBIDDEN,
        );
      }

      const nextFullName =
        dto.fullName !== undefined
          ? normalizeFullName(dto.fullName)
          : existing.fullName;
      const nextEmail =
        dto.email !== undefined ? normalizeEmail(dto.email) : existing.email;

      if (nextEmail !== null && nextEmail !== existing.email) {
        const conflict = await tx.user.findUnique({
          where: { email: nextEmail },
          select: { id: true },
        });
        if (conflict && conflict.id !== userId) {
          throw new DomainException(
            DomainErrorCode.CONFLICT,
            'A user with this email already exists',
            HttpStatus.CONFLICT,
          );
        }
      }

      const updated = await tx.user.update({
        where: { id: userId },
        data: {
          fullName: nextFullName,
          email: nextEmail,
        },
        select: USER_PROFILE_SELECT,
      });

      await recordIdentityAudit(
        this.auditService,
        {
          actorUserId: userId,
          actorType: mapRoleToActorType(existing.role),
          action: 'USER_PROFILE_UPDATED',
          entityType: 'User',
          entityId: userId,
          beforeState: {
            fullName: existing.fullName,
            email: existing.email,
          },
          afterState: {
            fullName: updated.fullName,
            email: updated.email,
          },
          rationale: 'Self-service profile update',
          ipAddress: ipAddress ?? null,
        },
        tx,
      );

      return mapUserToProfile(updated);
    });
  }

  /**
   * Paginated user directory for ADMIN and SUPPORT roles.
   */
  async listUsers(
    query: ListUsersQueryDto,
  ): Promise<PaginatedResult<UserProfileDto>> {
    const where = {
      ...(query.role ? { role: query.role } : {}),
      ...(query.status ? { status: query.status } : {}),
      ...(query.verificationTier
        ? { verificationTier: query.verificationTier }
        : {}),
      ...(query.kycStatus ? { kycStatus: query.kycStatus } : {}),
    };

    const skip = (query.page - 1) * query.limit;

    const [rows, totalItems] = await Promise.all([
      this.prisma.user.findMany({
        where,
        select: USER_PROFILE_SELECT,
        orderBy: { id: 'asc' },
        skip,
        take: query.limit,
      }),
      this.prisma.user.count({ where }),
    ]);

    return buildPaginatedResult(
      rows.map(mapUserToProfile),
      totalItems,
      query.page,
      query.limit,
    );
  }

  /**
   * Admin-only role assignment update with self-modification protection and audit logging.
   */
  async updateUserRole(
    targetUserId: bigint,
    dto: UpdateUserRoleDto,
    actor: AuthenticatedUser,
    ipAddress?: string | null,
  ): Promise<UserProfileDto> {
    if (actor.role !== UserRole.ADMIN) {
      throw new DomainException(
        DomainErrorCode.FORBIDDEN,
        'Only administrators may modify user roles',
        HttpStatus.FORBIDDEN,
      );
    }

    if (actor.userId === targetUserId) {
      throw new DomainException(
        DomainErrorCode.FORBIDDEN,
        'Administrators cannot modify their own role',
        HttpStatus.FORBIDDEN,
      );
    }

    const rationale = dto.rationale.trim();
    if (rationale.length < 5) {
      throw new DomainException(
        DomainErrorCode.VALIDATION_ERROR,
        'rationale must contain at least 5 non-whitespace characters',
        HttpStatus.BAD_REQUEST,
      );
    }

    return this.prisma.runInTransaction(async (tx) => {
      const existing = await tx.user.findUnique({
        where: { id: targetUserId },
        select: USER_PROFILE_SELECT,
      });
      if (!existing) {
        throw new DomainException(
          DomainErrorCode.RESOURCE_NOT_FOUND,
          'User account not found',
          HttpStatus.NOT_FOUND,
        );
      }

      if (
        existing.status === AccountStatus.DEACTIVATED ||
        existing.deletedAt !== null
      ) {
        throw new DomainException(
          DomainErrorCode.CONFLICT,
          'Cannot change role of a deactivated user account',
          HttpStatus.CONFLICT,
        );
      }

      const updated = await tx.user.update({
        where: { id: targetUserId },
        data: { role: dto.role },
        select: USER_PROFILE_SELECT,
      });

      let walletId = updated.wallet?.id ?? null;
      if (roleRequiresWallet(dto.role) && walletId === null) {
        walletId = await this.ensureWalletWithLedgerAccounts(targetUserId, tx);
      }

      await recordIdentityAudit(
        this.auditService,
        {
          actorUserId: actor.userId,
          actorType: ActorType.ADMIN,
          action: 'USER_ROLE_UPDATED',
          entityType: 'User',
          entityId: targetUserId,
          beforeState: { role: existing.role },
          afterState: { role: updated.role },
          rationale,
          ipAddress: ipAddress ?? null,
        },
        tx,
      );

      return mapUserToProfile({
        ...updated,
        wallet: walletId ? { id: walletId } : null,
      });
    });
  }

  /**
   * Updates user KYC status and (optionally) verificationTier inside an existing
   * transaction. Used by KycService so KYC transitions remain atomic with User state.
   */
  async updateKycState(
    userId: bigint,
    update: {
      readonly kycStatus: KycStatus;
      readonly verificationTier?: VerificationTier;
    },
    tx?: PrismaTransactionClient,
  ): Promise<UserProfileDto> {
    const db = tx ?? this.prisma;
    const updated = await db.user.update({
      where: { id: userId },
      data: {
        kycStatus: update.kycStatus,
        ...(update.verificationTier !== undefined
          ? { verificationTier: update.verificationTier }
          : {}),
      },
      select: USER_PROFILE_SELECT,
    });
    return mapUserToProfile(updated);
  }

  /**
   * Updates a user's verification tier with audit logging (FR-02).
   */
  async updateVerificationTier(
    userId: bigint,
    tier: VerificationTier,
    actorUserId: bigint,
    tx?: PrismaTransactionClient,
    actorRole: UserRole = UserRole.ADMIN,
    rationale?: string | null,
  ): Promise<UserProfileDto> {
    const execute = async (
      client: PrismaTransactionClient,
    ): Promise<UserProfileDto> => {
      const existing = await client.user.findUnique({
        where: { id: userId },
        select: USER_PROFILE_SELECT,
      });
      if (!existing) {
        throw new DomainException(
          DomainErrorCode.RESOURCE_NOT_FOUND,
          'User account not found',
          HttpStatus.NOT_FOUND,
        );
      }

      if (
        existing.status === AccountStatus.DEACTIVATED ||
        existing.deletedAt !== null
      ) {
        throw new DomainException(
          DomainErrorCode.CONFLICT,
          'Cannot update verification tier for a deactivated account',
          HttpStatus.CONFLICT,
        );
      }

      const updated = await client.user.update({
        where: { id: userId },
        data: {
          verificationTier: tier,
          ...(tier === VerificationTier.VERIFIED
            ? { kycStatus: KycStatus.VERIFIED }
            : {}),
        },
        select: USER_PROFILE_SELECT,
      });

      await recordIdentityAudit(
        this.auditService,
        {
          actorUserId,
          actorType: mapRoleToActorType(actorRole),
          action: 'USER_VERIFICATION_TIER_UPDATED',
          entityType: 'User',
          entityId: userId,
          beforeState: {
            verificationTier: existing.verificationTier,
            kycStatus: existing.kycStatus,
          },
          afterState: {
            verificationTier: updated.verificationTier,
            kycStatus: updated.kycStatus,
          },
          rationale: rationale ?? `Verification tier updated to ${tier}`,
        },
        client,
      );

      return mapUserToProfile(updated);
    };

    if (tx) {
      return execute(tx);
    }
    return this.prisma.runInTransaction(execute);
  }

  /**
   * Manual block/unblock of an account with mandatory rationale and audit trail
   * (FR-21, US-29, FR-25).
   *
   * - SUPPORT may block/unblock CUSTOMER and AGENT accounts only (FR-21).
   * - ADMIN may block/unblock CUSTOMER, AGENT, or SUPPORT accounts (not self).
   * - Deactivated accounts cannot be blocked/unblocked.
   */
  async setManualBlock(
    userId: bigint,
    dto: UpdateAccountBlockDto,
    actorUserId: bigint,
    actorRole: UserRole = UserRole.SUPPORT,
    ipAddress?: string | null,
  ): Promise<UserProfileDto> {
    if (actorRole !== UserRole.SUPPORT && actorRole !== UserRole.ADMIN) {
      throw new DomainException(
        DomainErrorCode.FORBIDDEN,
        'Only SUPPORT or ADMIN users may block or unblock accounts',
        HttpStatus.FORBIDDEN,
      );
    }

    if (actorUserId === userId) {
      throw new DomainException(
        DomainErrorCode.FORBIDDEN,
        'Users cannot manually block or unblock their own account',
        HttpStatus.FORBIDDEN,
      );
    }

    const rationale = dto.rationale.trim();
    if (rationale.length < 5) {
      throw new DomainException(
        DomainErrorCode.VALIDATION_ERROR,
        'rationale must contain at least 5 non-whitespace characters',
        HttpStatus.BAD_REQUEST,
      );
    }

    return this.prisma.runInTransaction(async (tx) => {
      const existing = await tx.user.findUnique({
        where: { id: userId },
        select: USER_PROFILE_SELECT,
      });
      if (!existing) {
        throw new DomainException(
          DomainErrorCode.RESOURCE_NOT_FOUND,
          'User account not found',
          HttpStatus.NOT_FOUND,
        );
      }

      if (
        existing.status === AccountStatus.DEACTIVATED ||
        existing.deletedAt !== null
      ) {
        throw new DomainException(
          DomainErrorCode.CONFLICT,
          'Deactivated accounts cannot be blocked or unblocked',
          HttpStatus.CONFLICT,
        );
      }

      if (
        actorRole === UserRole.SUPPORT &&
        existing.role !== UserRole.CUSTOMER &&
        existing.role !== UserRole.AGENT
      ) {
        throw new DomainException(
          DomainErrorCode.FORBIDDEN,
          'Support employees may only block or unblock CUSTOMER or AGENT accounts',
          HttpStatus.FORBIDDEN,
        );
      }

      if (actorRole === UserRole.ADMIN && existing.role === UserRole.ADMIN) {
        throw new DomainException(
          DomainErrorCode.FORBIDDEN,
          'Administrator accounts cannot be manually blocked via this operation',
          HttpStatus.FORBIDDEN,
        );
      }

      const nextStatus = dto.blocked
        ? AccountStatus.MANUALLY_BLOCKED
        : AccountStatus.ACTIVE;

      const updated = await tx.user.update({
        where: { id: userId },
        data: {
          status: nextStatus,
          ...(dto.blocked ? {} : { velocityBlockedUntil: null }),
        },
        select: USER_PROFILE_SELECT,
      });

      await recordIdentityAudit(
        this.auditService,
        {
          actorUserId,
          actorType: mapRoleToActorType(actorRole),
          action: dto.blocked
            ? 'USER_ACCOUNT_MANUALLY_BLOCKED'
            : 'USER_ACCOUNT_UNBLOCKED',
          entityType: 'User',
          entityId: userId,
          beforeState: {
            status: existing.status,
            velocityBlockedUntil:
              existing.velocityBlockedUntil?.toISOString() ?? null,
          },
          afterState: {
            status: updated.status,
            velocityBlockedUntil:
              updated.velocityBlockedUntil?.toISOString() ?? null,
          },
          rationale,
          ipAddress: ipAddress ?? null,
        },
        tx,
      );

      return mapUserToProfile(updated);
    });
  }

  /**
   * Atomically applies a temporary velocity block (FR-19, BR-FRD-01, UC-09).
   *
   * Conditional update ensures an independent `MANUALLY_BLOCKED` or
   * `DEACTIVATED` status is NEVER downgraded to an auto-expiring velocity block.
   */
  async applyVelocityBlock(
    userId: bigint,
    blockedUntil: Date,
    rationale: string,
    tx?: PrismaTransactionClient,
    ipAddress?: string | null,
  ): Promise<UserProfileDto | null> {
    const execute = async (
      client: PrismaTransactionClient,
    ): Promise<UserProfileDto | null> => {
      const existing = await client.user.findUnique({
        where: { id: userId },
        select: USER_PROFILE_SELECT,
      });
      if (!existing) {
        return null;
      }

      const updated = await client.user.updateMany({
        where: {
          id: userId,
          deletedAt: null,
          status: {
            in: [AccountStatus.ACTIVE, AccountStatus.VELOCITY_BLOCKED],
          },
        },
        data: {
          status: AccountStatus.VELOCITY_BLOCKED,
          velocityBlockedUntil: blockedUntil,
        },
      });

      if (updated.count === 1) {
        await recordIdentityAudit(
          this.auditService,
          {
            actorUserId: null,
            actorType: ActorType.SYSTEM,
            action: 'USER_VELOCITY_BLOCKED',
            entityType: 'User',
            entityId: userId,
            beforeState: {
              status: existing.status,
              velocityBlockedUntil:
                existing.velocityBlockedUntil?.toISOString() ?? null,
            },
            afterState: {
              status: AccountStatus.VELOCITY_BLOCKED,
              velocityBlockedUntil: blockedUntil.toISOString(),
            },
            rationale,
            ipAddress: ipAddress ?? null,
          },
          client,
        );
      }

      const refreshed = await client.user.findUnique({
        where: { id: userId },
        select: USER_PROFILE_SELECT,
      });
      return refreshed ? mapUserToProfile(refreshed) : null;
    };

    if (tx) {
      return execute(tx);
    }
    return this.prisma.runInTransaction(execute);
  }

  /**
   * Automatically clears an expired `VELOCITY_BLOCKED` lock back to `ACTIVE`
   * (FR-19, BR-FRD-01, UC-09).
   *
   * Conditional `WHERE status = 'VELOCITY_BLOCKED'` guarantees that an
   * independent `MANUALLY_BLOCKED` or `DEACTIVATED` account is NEVER cleared
   * by velocity expiry, even under concurrent administrative actions.
   */
  async clearExpiredVelocityBlock(
    userId: bigint,
    now: Date,
    tx?: PrismaTransactionClient,
    ipAddress?: string | null,
  ): Promise<UserProfileDto | null> {
    const execute = async (
      client: PrismaTransactionClient,
    ): Promise<UserProfileDto | null> => {
      const existing = await client.user.findUnique({
        where: { id: userId },
        select: USER_PROFILE_SELECT,
      });
      if (!existing) {
        return null;
      }

      const updated = await client.user.updateMany({
        where: {
          id: userId,
          deletedAt: null,
          status: AccountStatus.VELOCITY_BLOCKED,
          OR: [
            { velocityBlockedUntil: null },
            { velocityBlockedUntil: { lte: now } },
          ],
        },
        data: {
          status: AccountStatus.ACTIVE,
          velocityBlockedUntil: null,
        },
      });

      if (updated.count === 1) {
        await recordIdentityAudit(
          this.auditService,
          {
            actorUserId: null,
            actorType: ActorType.SYSTEM,
            action: 'USER_VELOCITY_BLOCK_EXPIRED',
            entityType: 'User',
            entityId: userId,
            beforeState: {
              status: existing.status,
              velocityBlockedUntil:
                existing.velocityBlockedUntil?.toISOString() ?? null,
            },
            afterState: {
              status: AccountStatus.ACTIVE,
              velocityBlockedUntil: null,
            },
            rationale:
              'Automated 10-minute velocity block expired and account payment rights were restored',
            ipAddress: ipAddress ?? null,
          },
          client,
        );
      }

      const refreshed = await client.user.findUnique({
        where: { id: userId },
        select: USER_PROFILE_SELECT,
      });
      return refreshed ? mapUserToProfile(refreshed) : null;
    };

    if (tx) {
      return execute(tx);
    }
    return this.prisma.runInTransaction(execute);
  }

  /**
   * Soft-deletes / deactivates a user account without physically deleting the
   * row, preserving all financial, ledger, KYC, and audit history (APR-03, DEC-07).
   */
  async deactivateUser(
    targetUserId: bigint,
    actor: AuthenticatedUser,
    rationale?: string,
    ipAddress?: string | null,
  ): Promise<UserProfileDto> {
    if (actor.role !== UserRole.ADMIN) {
      throw new DomainException(
        DomainErrorCode.FORBIDDEN,
        'Only administrators may deactivate user accounts',
        HttpStatus.FORBIDDEN,
      );
    }

    if (actor.userId === targetUserId) {
      throw new DomainException(
        DomainErrorCode.FORBIDDEN,
        'Administrators cannot deactivate their own account',
        HttpStatus.FORBIDDEN,
      );
    }

    return this.prisma.runInTransaction(async (tx) => {
      const existing = await tx.user.findUnique({
        where: { id: targetUserId },
        select: USER_PROFILE_SELECT,
      });
      if (!existing) {
        throw new DomainException(
          DomainErrorCode.RESOURCE_NOT_FOUND,
          'User account not found',
          HttpStatus.NOT_FOUND,
        );
      }

      if (
        existing.status === AccountStatus.DEACTIVATED ||
        existing.deletedAt !== null
      ) {
        throw new DomainException(
          DomainErrorCode.CONFLICT,
          'User account is already deactivated',
          HttpStatus.CONFLICT,
        );
      }

      const deactivatedAt = new Date();
      const updated = await tx.user.update({
        where: { id: targetUserId },
        data: {
          status: AccountStatus.DEACTIVATED,
          deletedAt: deactivatedAt,
        },
        select: USER_PROFILE_SELECT,
      });

      await recordIdentityAudit(
        this.auditService,
        {
          actorUserId: actor.userId,
          actorType: ActorType.ADMIN,
          action: 'USER_ACCOUNT_DEACTIVATED',
          entityType: 'User',
          entityId: targetUserId,
          beforeState: {
            status: existing.status,
            deletedAt: null,
          },
          afterState: {
            status: updated.status,
            deletedAt: deactivatedAt.toISOString(),
          },
          rationale:
            rationale?.trim() || 'User account deactivated by administrator',
          ipAddress: ipAddress ?? null,
        },
        tx,
      );

      return mapUserToProfile(updated);
    });
  }
}
