import { randomBytes, randomInt, scryptSync, timingSafeEqual } from 'node:crypto';

const OTP_KEY_LENGTH = 32;
const OTP_SALT_BYTES = 16;

/**
 * Generates a cryptographically random 6-digit numeric OTP (`UC-02` Mode 2).
 */
export function generateSixDigitOtp(): string {
  return String(randomInt(0, 1_000_000)).padStart(6, '0');
}

/**
 * Hashes an OTP with a per-approval random salt via scrypt so plaintext OTPs
 * are never stored in `agent_payment_approvals.otp_hash`.
 */
export function hashOtp(otp: string): string {
  const salt = randomBytes(OTP_SALT_BYTES).toString('hex');
  const derived = scryptSync(otp, salt, OTP_KEY_LENGTH).toString('hex');
  return `${salt}:${derived}`;
}

/**
 * Constant-time verification of a submitted OTP against its stored hash.
 */
export function verifyOtpHash(otp: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 2) {
    return false;
  }
  const [salt, expectedHex] = parts;
  if (!salt || !expectedHex) {
    return false;
  }

  const expected = Buffer.from(expectedHex, 'hex');
  const actual = scryptSync(otp, salt, expected.length);
  if (actual.length !== expected.length) {
    return false;
  }
  return timingSafeEqual(actual, expected);
}
