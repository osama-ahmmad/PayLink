import type { UserRole } from '../enums/domain.enums.js';

/**
 * Verified authenticated principal attached to the HTTP request by the Auth
 * guard/strategy (ASM-07, NFR-SEC-01).
 *
 * Security rule: Domain services must derive actor identity strictly from this
 * verified principal — never from client-supplied userId fields.
 */
export interface AuthenticatedUser {
  readonly userId: bigint;
  readonly role: UserRole;
  readonly phoneNumber: string;
}

export interface RequestWithUser {
  user?: AuthenticatedUser;
  ip?: string;
  headers: Record<string, string | string[] | undefined>;
}
