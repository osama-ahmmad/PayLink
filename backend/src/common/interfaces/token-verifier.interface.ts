import type { AuthenticatedUser } from '../types/authenticated-user.interface.js';

/**
 * DI token for the shared Bearer token verification contract (Section 4.I).
 *
 * Implemented and exported by Identity & Administration (`AuthModule` / `AuthService`)
 * and consumed by `BearerAuthGuard` across all domain modules without tight
 * coupling to JWT library internals.
 */
export const TOKEN_VERIFIER = Symbol('PAYLINK_TOKEN_VERIFIER');

export interface TokenVerifier {
  verifyAccessToken(token: string): Promise<AuthenticatedUser>;
}
