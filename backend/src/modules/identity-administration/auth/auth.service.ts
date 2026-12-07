import { randomBytes } from 'node:crypto';
import {
  HttpStatus,
  Injectable,
  Logger,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AccountStatus } from '../../../common/enums/domain.enums.js';
import {
  DomainErrorCode,
  DomainException,
} from '../../../common/exceptions/domain.exception.js';
import type { TokenVerifier } from '../../../common/interfaces/token-verifier.interface.js';
import type { AuthenticatedUser } from '../../../common/types/authenticated-user.interface.js';
import type { UserProfileDto } from '../users/dto/user-account.dto.js';
import { UsersService } from '../users/users.service.js';
import { verifyPassword } from '../users/utils/password-hasher.util.js';
import type { LoginCredentialsDto } from './dto/login.dto.js';
import {
  signAccessToken,
  verifyAccessTokenSignature,
} from './utils/jwt.util.js';

const DEFAULT_JWT_EXPIRES_IN_SECONDS = 3600;

export interface AuthLoginResult {
  readonly accessToken: string;
  readonly tokenType: 'Bearer';
  readonly expiresIn: number;
  readonly user: UserProfileDto;
}

/**
 * Authentication domain service (FR-01, ASM-07, AMB-06, NFR-SEC-01).
 *
 * Group 1 — Identity & Administration (Owner: Shimaa).
 * Implements the shared TokenVerifier contract consumed by BearerAuthGuard.
 */
@Injectable()
export class AuthService implements TokenVerifier {
  private readonly logger = new Logger(AuthService.name);
  private ephemeralDevSecret: string | null = null;

  constructor(
    private readonly usersService: UsersService,
    private readonly configService: ConfigService,
  ) {}

  private resolveJwtSecret(): string {
    const configured = this.configService.get<string>('JWT_SECRET')?.trim();
    if (configured && configured.length >= 32) {
      return configured;
    }

    const nodeEnv = this.configService.get<string>('NODE_ENV') ?? 'development';
    if (nodeEnv === 'production') {
      throw new Error(
        'JWT_SECRET environment variable must be configured with at least 32 characters in production.',
      );
    }

    if (!this.ephemeralDevSecret) {
      this.ephemeralDevSecret = randomBytes(32).toString('hex');
      this.logger.warn(
        `JWT_SECRET is not set in ${nodeEnv} environment; using a runtime-generated ephemeral signing key. Set JWT_SECRET in your local .env for persistent sessions.`,
      );
    }

    return this.ephemeralDevSecret;
  }

  private resolveExpiresInSeconds(): number {
    const configured = this.configService.get<number>('JWT_EXPIRES_IN_SECONDS');
    if (typeof configured === 'number' && Number.isInteger(configured)) {
      return configured;
    }
    return DEFAULT_JWT_EXPIRES_IN_SECONDS;
  }

  /**
   * Verifies phoneNumber + password credentials and issues a signed HS256 JWT.
   * Rejects invalid credentials with 401 and deactivated accounts with 403.
   */
  async authenticate(
    credentials: LoginCredentialsDto,
  ): Promise<AuthLoginResult> {
    const credentialRecord =
      await this.usersService.findCredentialsByPhoneNumber(
        credentials.phoneNumber,
      );

    if (!credentialRecord) {
      throw new UnauthorizedException('Invalid phone number or password');
    }

    const passwordMatches = await verifyPassword(
      credentials.password,
      credentialRecord.passwordHash,
    );
    if (!passwordMatches) {
      throw new UnauthorizedException('Invalid phone number or password');
    }

    if (
      credentialRecord.status === AccountStatus.DEACTIVATED ||
      credentialRecord.deletedAt !== null
    ) {
      throw new DomainException(
        DomainErrorCode.ACCOUNT_BLOCKED,
        'This account has been deactivated',
        HttpStatus.FORBIDDEN,
      );
    }

    const user = await this.usersService.getProfileById(credentialRecord.id);
    const expiresIn = this.resolveExpiresInSeconds();
    const accessToken = signAccessToken({
      userId: user.id,
      role: user.role,
      phoneNumber: user.phoneNumber,
      secret: this.resolveJwtSecret(),
      expiresInSeconds: expiresIn,
    });

    return {
      accessToken,
      tokenType: 'Bearer',
      expiresIn,
      user,
    };
  }

  /**
   * Verifies a Bearer JWT signature, expiration, and active user account status,
   * returning the live AuthenticatedUser principal (ASM-07, NFR-SEC-01).
   */
  async verifyAccessToken(token: string): Promise<AuthenticatedUser> {
    let payload: ReturnType<typeof verifyAccessTokenSignature>;
    try {
      payload = verifyAccessTokenSignature(token, this.resolveJwtSecret());
    } catch {
      throw new UnauthorizedException('Invalid or expired access token');
    }

    const userId = BigInt(payload.sub);
    const user = await this.usersService.findById(userId);
    if (
      !user ||
      user.status === AccountStatus.DEACTIVATED ||
      user.deletedAt !== null
    ) {
      throw new UnauthorizedException('Account is deactivated or unavailable');
    }

    return {
      userId: user.id,
      role: user.role,
      phoneNumber: user.phoneNumber,
    };
  }
}
