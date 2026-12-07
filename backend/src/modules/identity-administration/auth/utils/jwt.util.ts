import { createHmac, timingSafeEqual } from 'node:crypto';
import { UserRole } from '../../../../common/enums/domain.enums.js';
import { POSITIVE_BIGINT_STRING_PATTERN } from '../../../../common/types/shared-contracts.interface.js';

export interface AccessTokenPayload {
  readonly sub: string;
  readonly role: UserRole;
  readonly phoneNumber: string;
  readonly iss: string;
  readonly iat: number;
  readonly exp: number;
}

export interface SignAccessTokenInput {
  readonly userId: bigint;
  readonly role: UserRole;
  readonly phoneNumber: string;
  readonly secret: string;
  readonly expiresInSeconds: number;
  readonly nowSeconds?: number;
}

const JWT_ISSUER = 'paylink';
const VALID_ROLES = new Set<string>(Object.values(UserRole));

function encodeBase64Url(input: string | Buffer): string {
  const buffer = typeof input === 'string' ? Buffer.from(input, 'utf8') : input;
  return buffer
    .toString('base64')
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replace(/=+$/u, '');
}

function decodeBase64Url(segment: string): Buffer | null {
  if (!/^[A-Za-z0-9_-]+$/u.test(segment)) {
    return null;
  }
  const normalized = segment.replaceAll('-', '+').replaceAll('_', '/');
  const paddingLength = (4 - (normalized.length % 4)) % 4;
  return Buffer.from(`${normalized}${'='.repeat(paddingLength)}`, 'base64');
}

function computeHs256Signature(signingInput: string, secret: string): Buffer {
  return createHmac('sha256', secret).update(signingInput).digest();
}

/**
 * Signs an RFC 7519 HS256 JWT access token carrying user ID, role, and phone number
 * (ASM-07, AMB-06, NFR-SEC-01).
 */
export function signAccessToken(input: SignAccessTokenInput): string {
  const nowSeconds = input.nowSeconds ?? Math.floor(Date.now() / 1000);
  const header = encodeBase64Url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const payload: AccessTokenPayload = {
    sub: input.userId.toString(),
    role: input.role,
    phoneNumber: input.phoneNumber,
    iss: JWT_ISSUER,
    iat: nowSeconds,
    exp: nowSeconds + input.expiresInSeconds,
  };
  const encodedPayload = encodeBase64Url(JSON.stringify(payload));
  const signingInput = `${header}.${encodedPayload}`;
  const signature = encodeBase64Url(
    computeHs256Signature(signingInput, input.secret),
  );
  return `${signingInput}.${signature}`;
}

/**
 * Verifies an HS256 JWT access token using constant-time signature validation,
 * strict algorithm enforcement (rejecting `alg: none` or unexpected algorithms),
 * issuer verification, and expiration checks.
 */
export function verifyAccessTokenSignature(
  token: string,
  secret: string,
  nowSeconds: number = Math.floor(Date.now() / 1000),
): AccessTokenPayload {
  if (typeof token !== 'string' || token.length === 0) {
    throw new Error('Empty access token');
  }

  const segments = token.split('.');
  if (segments.length !== 3) {
    throw new Error('Malformed JWT structure');
  }

  const [encodedHeader, encodedPayload, encodedSignature] = segments;
  if (!encodedHeader || !encodedPayload || !encodedSignature) {
    throw new Error('Malformed JWT segments');
  }

  const headerBytes = decodeBase64Url(encodedHeader);
  const payloadBytes = decodeBase64Url(encodedPayload);
  const signatureBytes = decodeBase64Url(encodedSignature);

  if (!headerBytes || !payloadBytes || !signatureBytes) {
    throw new Error('Invalid base64url encoding');
  }

  let parsedHeader: Record<string, unknown>;
  let parsedPayload: Record<string, unknown>;
  try {
    parsedHeader = JSON.parse(headerBytes.toString('utf8')) as Record<
      string,
      unknown
    >;
    parsedPayload = JSON.parse(payloadBytes.toString('utf8')) as Record<
      string,
      unknown
    >;
  } catch {
    throw new Error('Malformed JWT JSON');
  }

  if (parsedHeader.alg !== 'HS256' || parsedHeader.typ !== 'JWT') {
    throw new Error('Unsupported JWT algorithm or type');
  }

  const expectedSignature = computeHs256Signature(
    `${encodedHeader}.${encodedPayload}`,
    secret,
  );
  if (
    signatureBytes.length !== expectedSignature.length ||
    !timingSafeEqual(signatureBytes, expectedSignature)
  ) {
    throw new Error('Invalid JWT signature');
  }

  const { sub, role, phoneNumber, iss, iat, exp } = parsedPayload;
  if (
    typeof sub !== 'string' ||
    !POSITIVE_BIGINT_STRING_PATTERN.test(sub) ||
    typeof role !== 'string' ||
    !VALID_ROLES.has(role) ||
    typeof phoneNumber !== 'string' ||
    phoneNumber.length === 0 ||
    iss !== JWT_ISSUER ||
    typeof iat !== 'number' ||
    !Number.isInteger(iat) ||
    typeof exp !== 'number' ||
    !Number.isInteger(exp)
  ) {
    throw new Error('Invalid JWT claims');
  }

  if (exp <= nowSeconds) {
    throw new Error('JWT expired');
  }

  return {
    sub,
    role: role as UserRole,
    phoneNumber,
    iss,
    iat,
    exp,
  };
}
