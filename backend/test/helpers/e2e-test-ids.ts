import { randomBytes, randomInt } from 'node:crypto';

let globalSequence = 0;

function nextSequence(): number {
  globalSequence += 1;
  return globalSequence;
}

function sanitizeLower(value: string, maxLength: number): string {
  const cleaned = value
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return (cleaned || 'test').slice(0, maxLength);
}

function sanitizeUpperCode(value: string, maxLength: number): string {
  const cleaned = value
    .toUpperCase()
    .replace(/[^A-Z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '');
  return (cleaned || 'ID').slice(0, maxLength);
}

export interface E2eTestIdGenerator {
  /** 10-character uppercase hex token (40-bit CSPRNG) unique to this suite run. */
  readonly runToken: string;

  /**
   * Generates a unique 18-digit numeric phone number starting with `01`.
   * Compatible with PayLink DTO rules (`@Length(10, 20)` and non-whitespace >= 10).
   */
  phoneNumber(): string;

  /**
   * Generates a unique lowercase email address compatible with `@IsEmail()`.
   */
  email(label: string): string;

  /**
   * Generates a unique biller code strictly matching `/^[A-Z0-9_-]{2,32}$/`.
   */
  billerCode(prefix: string): string;

  /**
   * Generates a unique idempotency key for wallet funding and payment requests.
   */
  idempotencyKey(label: string): string;

  /**
   * Generates a unique reference string for inquiries, payments, journals, callbacks, or KYC docs.
   */
  reference(prefix: string): string;
}

/**
 * Creates a collision-resistant E2E test identifier generator scoped to a test suite.
 *
 * Uniqueness is guaranteed across:
 * - Separate test suites (distinct suite tags + CSPRNG entropy)
 * - Parallel Vitest workers (independent OS CSPRNG bytes per worker/invocation)
 * - Repeated test executions against a persistent PostgreSQL database
 */
export function createE2eTestIds(suitePrefix: string): E2eTestIdGenerator {
  const suiteLower = sanitizeLower(suitePrefix, 8);
  const suiteUpper = sanitizeUpperCode(suitePrefix, 4);
  const runToken = randomBytes(5).toString('hex').toUpperCase();
  const runTokenLower = runToken.toLowerCase();

  return {
    runToken,

    phoneNumber(): string {
      const partA = String(randomInt(0, 10_000_000)).padStart(7, '0');
      const partB = String(randomInt(0, 10_000_000)).padStart(7, '0');
      const seq = String(nextSequence() % 100).padStart(2, '0');
      return `01${partA}${partB}${seq}`;
    },

    email(label: string): string {
      const cleanLabel = sanitizeLower(label, 20);
      const seq = String(nextSequence()).padStart(2, '0');
      return `${suiteLower}.${cleanLabel}.${runTokenLower}.${seq}@paylink.test`;
    },

    billerCode(prefix: string): string {
      const seqHex = (nextSequence() & 0xff)
        .toString(16)
        .toUpperCase()
        .padStart(2, '0');
      const suffix = `_${suiteUpper}_${runToken}${seqHex}`;
      const maxPrefixLen = Math.max(2, 32 - suffix.length);
      const cleanPrefix = sanitizeUpperCode(prefix, maxPrefixLen);
      return `${cleanPrefix}${suffix}`;
    },

    idempotencyKey(label: string): string {
      const cleanLabel = sanitizeLower(label, 36);
      const seq = String(nextSequence()).padStart(3, '0');
      return `${suiteLower}-${cleanLabel}-${runTokenLower}-${seq}`;
    },

    reference(prefix: string): string {
      const cleanPrefix = sanitizeUpperCode(prefix, 24);
      const seq = String(nextSequence()).padStart(3, '0');
      return `${cleanPrefix}-${suiteUpper}-${runToken}-${seq}`;
    },
  };
}
