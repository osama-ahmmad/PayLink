import { createHmac, timingSafeEqual } from 'node:crypto';
import { Injectable, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { ProcessBillerCallbackDto } from '../payments/dto/payment.dto.js';
import type { PaymentBillerContext } from './payment-biller.gateway.js';

export const PAYMENT_CALLBACK_SIGNATURE_VERIFIER = Symbol(
  'PAYMENT_CALLBACK_SIGNATURE_VERIFIER',
);

export const BILLER_CALLBACK_SIGNATURE_HEADER = 'x-biller-signature';

export interface CallbackSignatureVerificationInput {
  readonly biller: PaymentBillerContext;
  readonly dto: ProcessBillerCallbackDto;
  readonly headers: Readonly<Record<string, string | string[] | undefined>>;
}

export interface SignableCallbackPayload {
  readonly billerCode: string;
  readonly externalEventId: string;
  readonly externalTransactionReference: string;
  readonly eventType: string;
  readonly payload: Record<string, unknown>;
}

const HEX_SHA256_PATTERN = /^[0-9a-f]{64}$/i;

function canonicalizeJsonValue(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map((item) => canonicalizeJsonValue(item));
  }
  if (typeof value === 'object' && value !== null) {
    const sorted: Record<string, unknown> = {};
    for (const key of Object.keys(value as Record<string, unknown>).sort()) {
      const entry = (value as Record<string, unknown>)[key];
      if (entry !== undefined) {
        sorted[key] = canonicalizeJsonValue(entry);
      }
    }
    return sorted;
  }
  return value;
}

/**
 * Deterministic canonical JSON representation of a biller callback body for
 * HMAC-SHA256 signing/verification (DEF-07, FR-14, BR-BIL-04).
 */
export function canonicalizeCallbackPayload(
  input: SignableCallbackPayload,
): string {
  return JSON.stringify(
    canonicalizeJsonValue({
      billerCode: input.billerCode.trim().toUpperCase(),
      externalEventId: input.externalEventId,
      externalTransactionReference: input.externalTransactionReference,
      eventType: input.eventType,
      payload: input.payload,
    }),
  );
}

/**
 * Computes the lowercase hex HMAC-SHA256 signature for a biller callback payload.
 */
export function computeBillerCallbackSignature(
  input: SignableCallbackPayload,
  secret: string,
): string {
  const canonicalBody = canonicalizeCallbackPayload(input);
  return createHmac('sha256', secret)
    .update(canonicalBody, 'utf8')
    .digest('hex');
}

export function buildBillerCallbackSecretEnvKey(billerCode: string): string {
  const normalized = billerCode
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '_');
  return `BILLER_CALLBACK_SECRET_${normalized}`;
}

/**
 * Pluggable webhook signature authenticity verifier (FR-14, BR-BIL-04, DEF-07).
 *
 * Verifies the `X-Biller-Signature` header using HMAC-SHA256 over the canonical
 * JSON callback payload with a server-side secret (`BILLER_CALLBACK_SECRET_<CODE>`,
 * falling back to `BILLER_CALLBACK_SECRET`). Never trusts client-supplied body
 * flags and fails closed when the secret or signature is missing or malformed.
 */
export interface PaymentCallbackSignatureVerifier {
  verify(input: CallbackSignatureVerificationInput): boolean;
}

@Injectable()
export class DefaultPaymentCallbackSignatureVerifier implements PaymentCallbackSignatureVerifier {
  constructor(
    @Optional()
    private readonly configService?: ConfigService,
  ) {}

  private readEnvSecret(envKey: string): string | null {
    const fromConfig = this.configService?.get<string>(envKey);
    const raw =
      typeof fromConfig === 'string' && fromConfig.trim().length > 0
        ? fromConfig
        : process.env[envKey];
    if (typeof raw === 'string' && raw.trim().length > 0) {
      return raw.trim();
    }
    return null;
  }

  private resolveSecret(billerCode: string): string | null {
    const perBillerKey = buildBillerCallbackSecretEnvKey(billerCode);
    return (
      this.readEnvSecret(perBillerKey) ??
      this.readEnvSecret('BILLER_CALLBACK_SECRET')
    );
  }

  private extractHeaderSignature(
    headers: Readonly<Record<string, string | string[] | undefined>>,
  ): string | null {
    for (const [key, value] of Object.entries(headers)) {
      if (key.toLowerCase() === BILLER_CALLBACK_SIGNATURE_HEADER) {
        const raw = Array.isArray(value) ? value[0] : value;
        if (typeof raw !== 'string') {
          return null;
        }
        const trimmed = raw.trim();
        const withoutPrefix = trimmed.toLowerCase().startsWith('sha256=')
          ? trimmed.slice(7).trim()
          : trimmed;
        return HEX_SHA256_PATTERN.test(withoutPrefix)
          ? withoutPrefix.toLowerCase()
          : null;
      }
    }
    return null;
  }

  verify(input: CallbackSignatureVerificationInput): boolean {
    const secret = this.resolveSecret(input.biller.code);
    if (!secret) {
      return false;
    }

    const providedHex = this.extractHeaderSignature(input.headers);
    if (!providedHex) {
      return false;
    }

    const expectedHex = computeBillerCallbackSignature(
      {
        billerCode: input.biller.code,
        externalEventId: input.dto.externalEventId,
        externalTransactionReference: input.dto.externalTransactionReference,
        eventType: input.dto.eventType,
        payload: input.dto.payload,
      },
      secret,
    );

    const providedBytes = Buffer.from(providedHex, 'hex');
    const expectedBytes = Buffer.from(expectedHex, 'hex');
    if (providedBytes.length !== expectedBytes.length) {
      return false;
    }

    return timingSafeEqual(providedBytes, expectedBytes);
  }
}
