import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';

const SCRYPT_N = 16384;
const SCRYPT_R = 8;
const SCRYPT_P = 1;
const KEY_LENGTH = 64;
const SALT_BYTES = 16;
const HASH_PREFIX = 'scrypt';

function deriveScryptKey(
  password: string,
  saltHex: string,
  n: number,
  r: number,
  p: number,
  keyLength: number,
): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(
      password,
      Buffer.from(saltHex, 'hex'),
      keyLength,
      { N: n, r, p },
      (error, derivedKey) => {
        if (error) {
          reject(error);
          return;
        }
        resolve(derivedKey);
      },
    );
  });
}

/**
 * Hashes a plaintext password using Node.js built-in memory-hard scrypt KDF
 * with a cryptographically random 128-bit salt.
 *
 * Output format: `scrypt$<N>$<r>$<p>$<saltHex>$<derivedKeyHex>`
 */
export async function hashPassword(password: string): Promise<string> {
  const saltHex = randomBytes(SALT_BYTES).toString('hex');
  const derivedKey = await deriveScryptKey(
    password,
    saltHex,
    SCRYPT_N,
    SCRYPT_R,
    SCRYPT_P,
    KEY_LENGTH,
  );
  return `${HASH_PREFIX}$${SCRYPT_N}$${SCRYPT_R}$${SCRYPT_P}$${saltHex}$${derivedKey.toString('hex')}`;
}

/**
 * Verifies a plaintext password against a stored scrypt hash using
 * constant-time comparison to prevent timing side-channel attacks.
 */
export async function verifyPassword(
  password: string,
  storedHash: string,
): Promise<boolean> {
  if (typeof storedHash !== 'string' || storedHash.length === 0) {
    return false;
  }

  const parts = storedHash.split('$');
  if (parts.length !== 6 || parts[0] !== HASH_PREFIX) {
    return false;
  }

  const n = Number(parts[1]);
  const r = Number(parts[2]);
  const p = Number(parts[3]);
  const saltHex = parts[4];
  const expectedHashHex = parts[5];

  if (
    !Number.isInteger(n) ||
    !Number.isInteger(r) ||
    !Number.isInteger(p) ||
    n <= 1 ||
    r <= 0 ||
    p <= 0 ||
    !saltHex ||
    !expectedHashHex ||
    expectedHashHex.length % 2 !== 0
  ) {
    return false;
  }

  const expectedBuffer = Buffer.from(expectedHashHex, 'hex');
  if (expectedBuffer.length === 0) {
    return false;
  }

  try {
    const derivedBuffer = await deriveScryptKey(
      password,
      saltHex,
      n,
      r,
      p,
      expectedBuffer.length,
    );
    if (derivedBuffer.length !== expectedBuffer.length) {
      return false;
    }
    return timingSafeEqual(derivedBuffer, expectedBuffer);
  } catch {
    return false;
  }
}
