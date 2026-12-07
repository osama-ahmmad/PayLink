import { HttpStatus, UnauthorizedException } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import { vi } from 'vitest';
import {
  AccountStatus,
  KycStatus,
  UserRole,
  VerificationTier,
} from '../../../common/enums/domain.enums.js';
import {
  DomainErrorCode,
  DomainException,
} from '../../../common/exceptions/domain.exception.js';
import type { UserProfileDto } from '../users/dto/user-account.dto.js';
import type { UsersService } from '../users/users.service.js';
import { hashPassword } from '../users/utils/password-hasher.util.js';
import { AuthService } from './auth.service.js';
import { signAccessToken, verifyAccessTokenSignature } from './utils/jwt.util.js';

describe('AuthService', () => {
  const jwtSecret = 'test_jwt_secret_key_for_unit_tests_at_least_32_chars';
  const now = new Date('2026-12-07T00:00:00.000Z');

  function createProfile(overrides: Partial<UserProfileDto> = {}): UserProfileDto {
    return {
      id: 10n,
      phoneNumber: '01012345678',
      email: 'customer@example.com',
      fullName: 'Test Customer',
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

  function createConfigService(
    values: Record<string, unknown> = {
      NODE_ENV: 'test',
      JWT_SECRET: jwtSecret,
      JWT_EXPIRES_IN_SECONDS: 3600,
    },
  ): ConfigService {
    return {
      get: vi.fn((key: string) => values[key]),
    } as unknown as ConfigService;
  }

  function createUsersServiceMock() {
    return {
      findCredentialsByPhoneNumber: vi.fn(),
      getProfileById: vi.fn(),
      findById: vi.fn(),
    } as unknown as UsersService & {
      findCredentialsByPhoneNumber: ReturnType<typeof vi.fn>;
      getProfileById: ReturnType<typeof vi.fn>;
      findById: ReturnType<typeof vi.fn>;
    };
  }

  it('authenticates valid credentials and returns a signed JWT without exposing passwordHash', async () => {
    const passwordHash = await hashPassword('SecurePass123!');
    const usersService = createUsersServiceMock();
    const profile = createProfile();

    usersService.findCredentialsByPhoneNumber.mockResolvedValue({
      id: 10n,
      phoneNumber: profile.phoneNumber,
      passwordHash,
      role: UserRole.CUSTOMER,
      status: AccountStatus.ACTIVE,
      deletedAt: null,
    });
    usersService.getProfileById.mockResolvedValue(profile);

    const authService = new AuthService(usersService, createConfigService());
    const result = await authService.authenticate({
      phoneNumber: profile.phoneNumber,
      password: 'SecurePass123!',
    });

    expect(result.tokenType).toBe('Bearer');
    expect(result.expiresIn).toBe(3600);
    expect(result.user).toEqual(profile);
    expect('passwordHash' in result.user).toBe(false);

    const decoded = verifyAccessTokenSignature(result.accessToken, jwtSecret);
    expect(decoded.sub).toBe('10');
    expect(decoded.role).toBe(UserRole.CUSTOMER);
    expect(decoded.phoneNumber).toBe(profile.phoneNumber);
  });

  it('allows VELOCITY_BLOCKED users to log in per BR-FRD-01', async () => {
    const passwordHash = await hashPassword('SecurePass123!');
    const usersService = createUsersServiceMock();
    const profile = createProfile({
      status: AccountStatus.VELOCITY_BLOCKED,
      velocityBlockedUntil: new Date(Date.now() + 600_000),
    });

    usersService.findCredentialsByPhoneNumber.mockResolvedValue({
      id: 10n,
      phoneNumber: profile.phoneNumber,
      passwordHash,
      role: UserRole.CUSTOMER,
      status: AccountStatus.VELOCITY_BLOCKED,
      deletedAt: null,
    });
    usersService.getProfileById.mockResolvedValue(profile);

    const authService = new AuthService(usersService, createConfigService());
    const result = await authService.authenticate({
      phoneNumber: profile.phoneNumber,
      password: 'SecurePass123!',
    });

    expect(result.accessToken).toBeTruthy();
    expect(result.user.status).toBe(AccountStatus.VELOCITY_BLOCKED);
  });

  it('rejects unknown phone numbers and wrong passwords with 401 Unauthorized', async () => {
    const passwordHash = await hashPassword('CorrectPass123!');
    const usersService = createUsersServiceMock();
    const authService = new AuthService(usersService, createConfigService());

    usersService.findCredentialsByPhoneNumber.mockResolvedValueOnce(null);
    await expect(
      authService.authenticate({
        phoneNumber: '01099999999',
        password: 'CorrectPass123!',
      }),
    ).rejects.toThrow(UnauthorizedException);

    usersService.findCredentialsByPhoneNumber.mockResolvedValueOnce({
      id: 10n,
      phoneNumber: '01012345678',
      passwordHash,
      role: UserRole.CUSTOMER,
      status: AccountStatus.ACTIVE,
      deletedAt: null,
    });
    await expect(
      authService.authenticate({
        phoneNumber: '01012345678',
        password: 'WrongPassword!',
      }),
    ).rejects.toThrow(UnauthorizedException);
  });

  it('rejects DEACTIVATED accounts during login with 403 ACCOUNT_BLOCKED', async () => {
    const passwordHash = await hashPassword('CorrectPass123!');
    const usersService = createUsersServiceMock();
    usersService.findCredentialsByPhoneNumber.mockResolvedValue({
      id: 10n,
      phoneNumber: '01012345678',
      passwordHash,
      role: UserRole.CUSTOMER,
      status: AccountStatus.DEACTIVATED,
      deletedAt: now,
    });

    const authService = new AuthService(usersService, createConfigService());
    try {
      await authService.authenticate({
        phoneNumber: '01012345678',
        password: 'CorrectPass123!',
      });
      expect.unreachable('Expected authenticate to throw');
    } catch (error) {
      expect(error).toBeInstanceOf(DomainException);
      expect((error as DomainException).code).toBe(
        DomainErrorCode.ACCOUNT_BLOCKED,
      );
      expect((error as DomainException).getStatus()).toBe(HttpStatus.FORBIDDEN);
    }
  });

  it('verifies a valid access token and returns live DB role/principal', async () => {
    const usersService = createUsersServiceMock();
    usersService.findById.mockResolvedValue(
      createProfile({ id: 25n, role: UserRole.ADMIN, phoneNumber: '01055555555' }),
    );

    const authService = new AuthService(usersService, createConfigService());
    const token = signAccessToken({
      userId: 25n,
      role: UserRole.CUSTOMER, // stale role in token
      phoneNumber: '01055555555',
      secret: jwtSecret,
      expiresInSeconds: 3600,
    });

    const principal = await authService.verifyAccessToken(token);
    expect(principal).toEqual({
      userId: 25n,
      role: UserRole.ADMIN, // reflects live DB role
      phoneNumber: '01055555555',
    });
  });

  it('rejects expired, tampered, wrong-secret, and alg:none tokens with 401', async () => {
    const usersService = createUsersServiceMock();
    const authService = new AuthService(usersService, createConfigService());

    const expiredToken = signAccessToken({
      userId: 10n,
      role: UserRole.CUSTOMER,
      phoneNumber: '01012345678',
      secret: jwtSecret,
      expiresInSeconds: 60,
      nowSeconds: Math.floor(Date.now() / 1000) - 120,
    });
    await expect(authService.verifyAccessToken(expiredToken)).rejects.toThrow(
      UnauthorizedException,
    );

    const wrongSecretToken = signAccessToken({
      userId: 10n,
      role: UserRole.CUSTOMER,
      phoneNumber: '01012345678',
      secret: 'another_secret_key_that_does_not_match_32_chars',
      expiresInSeconds: 3600,
    });
    await expect(
      authService.verifyAccessToken(wrongSecretToken),
    ).rejects.toThrow(UnauthorizedException);

    const algNoneHeader = Buffer.from(
      JSON.stringify({ alg: 'none', typ: 'JWT' }),
    ).toString('base64url');
    const forgedPayload = Buffer.from(
      JSON.stringify({
        sub: '10',
        role: UserRole.ADMIN,
        phoneNumber: '01012345678',
        iss: 'paylink',
        iat: Math.floor(Date.now() / 1000),
        exp: Math.floor(Date.now() / 1000) + 3600,
      }),
    ).toString('base64url');
    await expect(
      authService.verifyAccessToken(`${algNoneHeader}.${forgedPayload}.sig`),
    ).rejects.toThrow(UnauthorizedException);
  });

  it('rejects access tokens belonging to deactivated or missing accounts', async () => {
    const usersService = createUsersServiceMock();
    const authService = new AuthService(usersService, createConfigService());
    const token = signAccessToken({
      userId: 10n,
      role: UserRole.CUSTOMER,
      phoneNumber: '01012345678',
      secret: jwtSecret,
      expiresInSeconds: 3600,
    });

    usersService.findById.mockResolvedValueOnce(
      createProfile({ status: AccountStatus.DEACTIVATED, deletedAt: now }),
    );
    await expect(authService.verifyAccessToken(token)).rejects.toThrow(
      UnauthorizedException,
    );

    usersService.findById.mockResolvedValueOnce(null);
    await expect(authService.verifyAccessToken(token)).rejects.toThrow(
      UnauthorizedException,
    );
  });

  it('refuses to sign or verify in production without configured JWT_SECRET', async () => {
    const usersService = createUsersServiceMock();
    const authService = new AuthService(
      usersService,
      createConfigService({ NODE_ENV: 'production' }),
    );

    await expect(
      authService.verifyAccessToken('a.b.c'),
    ).rejects.toThrow(UnauthorizedException);

    const passwordHash = await hashPassword('SecurePass123!');
    usersService.findCredentialsByPhoneNumber.mockResolvedValue({
      id: 10n,
      phoneNumber: '01012345678',
      passwordHash,
      role: UserRole.CUSTOMER,
      status: AccountStatus.ACTIVE,
      deletedAt: null,
    });
    usersService.getProfileById.mockResolvedValue(createProfile());

    await expect(
      authService.authenticate({
        phoneNumber: '01012345678',
        password: 'SecurePass123!',
      }),
    ).rejects.toThrow('JWT_SECRET environment variable must be configured');
  });
});
