import { Injectable, NotImplementedException } from '@nestjs/common';
import type { TokenVerifier } from '../../../common/interfaces/token-verifier.interface.js';
import type { AuthenticatedUser } from '../../../common/types/authenticated-user.interface.js';
import { UsersService } from '../users/users.service.js';
import type { LoginCredentialsDto } from './dto/login.dto.js';

/**
 * Authentication domain service (FR-01, ASM-07, NFR-SEC-01).
 *
 * Group 1 — Identity & Administration (Owner: Shimaa).
 * Implements the shared TokenVerifier contract consumed by BearerAuthGuard.
 */
@Injectable()
export class AuthService implements TokenVerifier {
  constructor(private readonly usersService: UsersService) {}

  async authenticate(
    _credentials: LoginCredentialsDto,
  ): Promise<{ accessToken: string }> {
    throw new NotImplementedException(
      'AuthService.authenticate is ready for sprint implementation (requires JWT config)',
    );
  }

  async verifyAccessToken(_token: string): Promise<AuthenticatedUser> {
    throw new NotImplementedException(
      'AuthService.verifyAccessToken is ready for sprint implementation (requires JWT config)',
    );
  }
}
