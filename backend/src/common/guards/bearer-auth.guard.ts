import {
  Inject,
  Injectable,
  UnauthorizedException,
  type CanActivate,
  type ExecutionContext,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { IS_PUBLIC_KEY } from '../decorators/public.decorator.js';
import {
  TOKEN_VERIFIER,
  type TokenVerifier,
} from '../interfaces/token-verifier.interface.js';
import type { RequestWithUser } from '../types/authenticated-user.interface.js';

/**
 * Shared Bearer authentication guard (Section 4.I, ASM-07, NFR-SEC-01).
 *
 * - Allows routes decorated with `@Public()`.
 * - Extracts `Authorization: Bearer <token>`.
 * - Delegates cryptographic verification to `TOKEN_VERIFIER` (owned by AuthModule).
 * - Attaches the verified `AuthenticatedUser` principal onto `request.user`.
 * - Never bypasses authentication or trusts client-supplied user IDs.
 */
@Injectable()
export class BearerAuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    @Inject(TOKEN_VERIFIER)
    private readonly tokenVerifier: TokenVerifier,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);

    if (isPublic) {
      return true;
    }

    const request = context.switchToHttp().getRequest<RequestWithUser>();
    const rawHeader = request.headers['authorization'];
    const authHeader = Array.isArray(rawHeader) ? rawHeader[0] : rawHeader;

    if (!authHeader) {
      throw new UnauthorizedException('Missing Authorization header');
    }

    const [scheme, token, ...rest] = authHeader.trim().split(/\s+/);
    if (scheme !== 'Bearer' || !token || rest.length > 0) {
      throw new UnauthorizedException(
        'Authorization header must use Bearer <token> format',
      );
    }

    try {
      request.user = await this.tokenVerifier.verifyAccessToken(token);
      return true;
    } catch (error) {
      if (error instanceof UnauthorizedException) {
        throw error;
      }
      throw new UnauthorizedException('Invalid or expired access token');
    }
  }
}
