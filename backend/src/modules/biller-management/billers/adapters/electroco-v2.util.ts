import { createHmac, timingSafeEqual } from 'node:crypto';
import { HttpStatus } from '@nestjs/common';
import {
  BillerIntegrationErrorCode,
  BillerIntegrationException,
} from '../../common/biller-integration.exception.js';
import type { BillerHttpResponse } from '../interfaces/biller-adapter.interface.js';

export const ELECTROCO_SIGNATURE_HEADER = 'X-ElectroCo-Signature';
export const ELECTROCO_TIMESTAMP_HEADER = 'X-ElectroCo-Timestamp';

const EGP_DECIMAL_PATTERN = /^\d+(?:\.\d{1,2})?$/;
const HEX_64_PATTERN = /^[0-9a-f]{64}$/i;
const MAX_SAFE_PIASTERS = BigInt(Number.MAX_SAFE_INTEGER);

/**
 * Converts a PayLink exact EGP decimal string (e.g., "19.99", "350.00") into
 * a positive safe integer piaster count using BigInt arithmetic only (zero IEEE 754 float math).
 */
export function egpToPositivePiasters(
  amountEgp: string,
  providerLabel = 'ElectroCo',
): number {
  const trimmed = typeof amountEgp === 'string' ? amountEgp.trim() : '';
  if (!EGP_DECIMAL_PATTERN.test(trimmed)) {
    throw new BillerIntegrationException(
      BillerIntegrationErrorCode.BILLER_INVALID_RESPONSE,
      `${providerLabel} payment amount must be a valid EGP decimal with at most 2 decimal places`,
      HttpStatus.BAD_GATEWAY,
    );
  }

  const [wholePart, fractionalPart = ''] = trimmed.split('.');
  const piasters =
    BigInt(wholePart) * 100n + BigInt(fractionalPart.padEnd(2, '0'));
  if (piasters <= 0n || piasters > MAX_SAFE_PIASTERS) {
    throw new BillerIntegrationException(
      BillerIntegrationErrorCode.BILLER_INVALID_RESPONSE,
      `${providerLabel} payment amount must be a positive safe piaster integer`,
      HttpStatus.BAD_GATEWAY,
    );
  }

  return Number(piasters);
}

/**
 * Converts an ElectroCo v2 non-negative safe integer piaster count (e.g., 35050)
 * into an exact 2-decimal EGP string ("350.50") using BigInt division/modulo only.
 */
export function piastersToEgp(
  rawPiasters: unknown,
  providerLabel = 'ElectroCo',
): string {
  if (
    typeof rawPiasters !== 'number' ||
    !Number.isSafeInteger(rawPiasters) ||
    rawPiasters < 0
  ) {
    throw new BillerIntegrationException(
      BillerIntegrationErrorCode.BILLER_INVALID_RESPONSE,
      `${providerLabel} returned an invalid integer piaster amount`,
      HttpStatus.BAD_GATEWAY,
    );
  }

  const piasters = BigInt(rawPiasters);
  const whole = piasters / 100n;
  const fractional = (piasters % 100n).toString().padStart(2, '0');
  return `${whole.toString()}.${fractional}`;
}

/**
 * Builds the deterministic ElectroCo v2 signing payload:
 * `${timestamp}.${METHOD}.${pathAndQuery}.${rawBody}`.
 */
export function buildElectroCoCanonicalString(
  timestamp: string,
  method: string,
  fullUrl: string,
  rawBody: string,
): string {
  const parsedUrl = new URL(fullUrl);
  const pathAndQuery = `${parsedUrl.pathname}${parsedUrl.search}`;
  return `${timestamp}.${method.toUpperCase()}.${pathAndQuery}.${rawBody}`;
}

/**
 * Computes lowercase 64-char hex HMAC-SHA256 digest for an ElectroCo v2 request.
 * Never logs or returns the secret.
 */
export function computeElectroCoSignature(
  canonicalPayload: string,
  signingSecret: string,
): string {
  return createHmac('sha256', signingSecret)
    .update(canonicalPayload, 'utf8')
    .digest('hex');
}

/**
 * Constant-time HMAC-SHA256 verification helper for ElectroCo v2 signatures.
 */
export function verifyElectroCoSignature(
  canonicalPayload: string,
  providedSignature: string,
  signingSecret: string,
): boolean {
  const trimmed = providedSignature.trim();
  if (!signingSecret || !HEX_64_PATTERN.test(trimmed)) {
    return false;
  }
  const expectedHex = computeElectroCoSignature(canonicalPayload, signingSecret);
  const expectedBuf = Buffer.from(expectedHex, 'hex');
  const providedBuf = Buffer.from(trimmed.toLowerCase(), 'hex');
  if (expectedBuf.length !== providedBuf.length) {
    return false;
  }
  return timingSafeEqual(expectedBuf, providedBuf);
}

/**
 * Maps ElectroCo v2 `payment_status` strings to PayLink's normalized adapter outcome.
 */
export function mapElectroCoPaymentStatus(
  rawStatus: unknown,
  fallbackOutcome?: unknown,
): unknown {
  const normalized =
    typeof rawStatus === 'string' ? rawStatus.trim().toUpperCase() : '';
  if (normalized === 'PAID' || normalized === 'CONFIRMED_PAID') {
    return 'PAID';
  }
  if (normalized === 'REJECTED' || normalized === 'FAILED') {
    return 'REJECTED';
  }
  return fallbackOutcome;
}

/**
 * Safely extracts v2 `{ error_code, failure_reason }` rejection details from a 4xx body
 * without throwing on non-JSON responses or exposing sensitive credentials.
 */
export async function extractElectroCoRejectionReason(
  response: BillerHttpResponse,
  fallback: string,
): Promise<string> {
  try {
    const text = await response.text();
    const parsed: unknown = JSON.parse(text);
    if (
      typeof parsed === 'object' &&
      parsed !== null &&
      !Array.isArray(parsed)
    ) {
      const record = parsed as Record<string, unknown>;
      const code =
        typeof record.error_code === 'string' &&
        record.error_code.trim().length > 0
          ? record.error_code.trim()
          : null;
      const reason =
        typeof record.failure_reason === 'string' &&
        record.failure_reason.trim().length > 0
          ? record.failure_reason.trim()
          : null;
      if (code && reason) {
        return `${code}: ${reason}`;
      }
      if (reason) {
        return reason;
      }
      if (code) {
        return code;
      }
    }
  } catch {
    // Non-JSON rejection body falls back cleanly to HTTP status reason.
  }
  return fallback;
}
