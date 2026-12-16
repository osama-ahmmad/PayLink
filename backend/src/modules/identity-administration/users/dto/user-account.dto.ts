import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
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
  @ApiProperty({
    description: 'Unique customer mobile phone number',
    minLength: 10,
    maxLength: 20,
    example: '01012345678',
  })
  @IsString()
  @Length(10, 20)
  phoneNumber!: string;

  @ApiProperty({
    description: 'Customer full legal name',
    minLength: 2,
    maxLength: 120,
    example: 'Amira Hassan',
  })
  @IsString()
  @Length(2, 120)
  fullName!: string;

  @ApiProperty({
    description: 'Account password',
    minLength: 8,
    maxLength: 128,
    format: 'password',
    example: 'StrongPass!123',
  })
  @IsString()
  @Length(8, 128)
  password!: string;

  @ApiPropertyOptional({
    description: 'Optional customer email address',
    format: 'email',
    example: 'amira.hassan@paylink.eg',
  })
  @IsOptional()
  @IsEmail()
  email?: string;
}

/**
 * Validated input DTO for authenticated self-service profile updates.
 * Strictly excludes privileged fields (role, status, verificationTier, kycStatus).
 */
export class UpdateOwnProfileDto {
  @ApiPropertyOptional({
    description: 'Updated full name',
    minLength: 2,
    maxLength: 120,
    example: 'Amira M. Hassan',
  })
  @IsOptional()
  @IsString()
  @Length(2, 120)
  fullName?: string;

  @ApiPropertyOptional({
    description: 'Updated email address',
    format: 'email',
    example: 'amira.updated@paylink.eg',
  })
  @IsOptional()
  @IsEmail()
  email?: string;
}

/**
 * Validated input DTO for ADMIN provisioning of internal staff or user accounts
 * (STK-04, docs/requirements.md §1.5).
 */
export class CreateUserByAdminDto {
  @ApiProperty({
    description: 'Unique account mobile phone number',
    minLength: 10,
    maxLength: 20,
    example: '01112345678',
  })
  @IsString()
  @Length(10, 20)
  phoneNumber!: string;

  @ApiProperty({
    description: 'Full name of the provisioned user',
    minLength: 2,
    maxLength: 120,
    example: 'Omar Support',
  })
  @IsString()
  @Length(2, 120)
  fullName!: string;

  @ApiProperty({
    description: 'Initial account password',
    minLength: 8,
    maxLength: 128,
    format: 'password',
    example: 'AdminProv!123',
  })
  @IsString()
  @Length(8, 128)
  password!: string;

  @ApiProperty({
    description: 'RBAC role assigned to the account',
    enum: UserRole,
    enumName: 'UserRole',
    example: UserRole.AGENT,
  })
  @IsEnum(UserRole)
  role!: UserRole;

  @ApiPropertyOptional({
    description: 'Optional email address',
    format: 'email',
    example: 'omar.support@paylink.eg',
  })
  @IsOptional()
  @IsEmail()
  email?: string;
}

/**
 * Validated input DTO for ADMIN role updates on existing accounts (STK-04).
 */
export class UpdateUserRoleDto {
  @ApiProperty({
    description: 'Target RBAC role',
    enum: UserRole,
    enumName: 'UserRole',
    example: UserRole.SUPPORT,
  })
  @IsEnum(UserRole)
  role!: UserRole;

  @ApiProperty({
    description: 'Audit justification rationale for the role change',
    minLength: 5,
    maxLength: 500,
    example: 'Promoted to tier-2 customer support specialist',
  })
  @IsString()
  @Length(5, 500)
  rationale!: string;
}

/**
 * Validated input DTO for support/admin manual account block or unblock (FR-21, US-29).
 */
export class UpdateAccountBlockDto {
  @ApiProperty({
    description: 'true to manually block the account; false to unblock',
    example: true,
  })
  @IsBoolean()
  blocked!: boolean;

  @ApiProperty({
    description: 'Audit justification rationale for blocking or unblocking',
    minLength: 5,
    maxLength: 500,
    example: 'Suspected unauthorized account activity under review',
  })
  @IsString()
  @Length(5, 500)
  rationale!: string;
}

/**
 * Optional body DTO when an ADMIN deactivates (soft-deletes) a user account
 * (APR-03, DEC-07).
 */
export class DeactivateUserDto {
  @ApiPropertyOptional({
    description: 'Optional audit rationale for account soft-deactivation',
    minLength: 5,
    maxLength: 500,
    example: 'Employee offboarded per HR ticket #412',
  })
  @IsOptional()
  @IsString()
  @Length(5, 500)
  rationale?: string;
}

/**
 * Validated query parameters for paginated user listing by ADMIN / SUPPORT.
 */
export class ListUsersQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional({
    description: 'Filter users by RBAC role',
    enum: UserRole,
    enumName: 'UserRole',
  })
  @IsOptional()
  @IsEnum(UserRole)
  role?: UserRole;

  @ApiPropertyOptional({
    description: 'Filter users by account status',
    enum: AccountStatus,
    enumName: 'AccountStatus',
  })
  @IsOptional()
  @IsEnum(AccountStatus)
  status?: AccountStatus;

  @ApiPropertyOptional({
    description: 'Filter users by verification tier',
    enum: VerificationTier,
    enumName: 'VerificationTier',
  })
  @IsOptional()
  @IsEnum(VerificationTier)
  verificationTier?: VerificationTier;

  @ApiPropertyOptional({
    description: 'Filter users by KYC status',
    enum: KycStatus,
    enumName: 'KycStatus',
  })
  @IsOptional()
  @IsEnum(KycStatus)
  kycStatus?: KycStatus;
}
