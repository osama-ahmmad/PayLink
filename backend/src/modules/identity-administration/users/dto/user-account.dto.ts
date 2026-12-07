import {
  IsBoolean,
  IsEmail,
  IsEnum,
  IsOptional,
  IsString,
  Length,
} from 'class-validator';
import { PaginationQueryDto } from '../../../../common/dto/pagination-query.dto.js';
import {
  AccountStatus,
  KycStatus,
  UserRole,
  VerificationTier,
} from '../../../../common/enums/domain.enums.js';

/**
 * Safe public/API projection of a PayLink User account.
 * Never exposes passwordHash or internal security fields.
 */
export interface UserProfileDto {
  readonly id: bigint;
  readonly phoneNumber: string;
  readonly email: string | null;
  readonly fullName: string;
  readonly role: UserRole;
  readonly verificationTier: VerificationTier;
  readonly status: AccountStatus;
  readonly kycStatus: KycStatus;
  readonly velocityBlockedUntil: Date | null;
  readonly deletedAt: Date | null;
  readonly walletId: bigint | null;
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

/**
 * Validated input DTO for customer self-registration (FR-01, US-01, UC-08).
 */
export class RegisterCustomerDto {
  @IsString()
  @Length(10, 20)
  phoneNumber!: string;

  @IsString()
  @Length(2, 120)
  fullName!: string;

  @IsString()
  @Length(8, 128)
  password!: string;

  @IsOptional()
  @IsEmail()
  email?: string;
}

/**
 * Validated input DTO for authenticated self-service profile updates.
 * Strictly excludes privileged fields (role, status, verificationTier, kycStatus).
 */
export class UpdateOwnProfileDto {
  @IsOptional()
  @IsString()
  @Length(2, 120)
  fullName?: string;

  @IsOptional()
  @IsEmail()
  email?: string;
}

/**
 * Validated input DTO for ADMIN provisioning of internal staff or user accounts
 * (STK-04, docs/requirements.md §1.5).
 */
export class CreateUserByAdminDto {
  @IsString()
  @Length(10, 20)
  phoneNumber!: string;

  @IsString()
  @Length(2, 120)
  fullName!: string;

  @IsString()
  @Length(8, 128)
  password!: string;

  @IsEnum(UserRole)
  role!: UserRole;

  @IsOptional()
  @IsEmail()
  email?: string;
}

/**
 * Validated input DTO for ADMIN role updates on existing accounts (STK-04).
 */
export class UpdateUserRoleDto {
  @IsEnum(UserRole)
  role!: UserRole;

  @IsString()
  @Length(5, 500)
  rationale!: string;
}

/**
 * Validated input DTO for support/admin manual account block or unblock (FR-21, US-29).
 */
export class UpdateAccountBlockDto {
  @IsBoolean()
  blocked!: boolean;

  @IsString()
  @Length(5, 500)
  rationale!: string;
}

/**
 * Optional body DTO when an ADMIN deactivates (soft-deletes) a user account
 * (APR-03, DEC-07).
 */
export class DeactivateUserDto {
  @IsOptional()
  @IsString()
  @Length(5, 500)
  rationale?: string;
}

/**
 * Validated query parameters for paginated user listing by ADMIN / SUPPORT.
 */
export class ListUsersQueryDto extends PaginationQueryDto {
  @IsOptional()
  @IsEnum(UserRole)
  role?: UserRole;

  @IsOptional()
  @IsEnum(AccountStatus)
  status?: AccountStatus;

  @IsOptional()
  @IsEnum(VerificationTier)
  verificationTier?: VerificationTier;

  @IsOptional()
  @IsEnum(KycStatus)
  kycStatus?: KycStatus;
}
