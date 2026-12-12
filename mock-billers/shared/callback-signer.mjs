import { createHmac } from 'node:crypto';

export const BILLER_CALLBACK_SIGNATURE_HEADER = 'x-biller-signature';

function canonicalizeJsonValue(value) {
  if (Array.isArray(value)) {
    return value.map((item) => canonicalizeJsonValue(item));
  }
  if (typeof value === 'object' && value !== null) {
    const sorted = {};
    for (const key of Object.keys(value).sort()) {
      const entry = value[key];
      if (entry !== undefined) {
        sorted[key] = canonicalizeJsonValue(entry);
      }
    }
    return sorted;
  }
  return value;
}

/**
 * Deterministic canonical JSON payload matching PayLink's
 * `DefaultPaymentCallbackSignatureVerifier` (`payment-callback-signature.verifier.ts`).
 */
export function canonicalizeCallbackPayload(input) {
  return JSON.stringify(
    canonicalizeJsonValue({
      billerCode: String(input.billerCode).trim().toUpperCase(),
      externalEventId: input.externalEventId,
      externalTransactionReference: input.externalTransactionReference,
      eventType: input.eventType,
      payload: input.payload,
    }),
  );
}

export function computeBillerCallbackSignature(input, secret) {
  const canonicalBody = canonicalizeCallbackPayload(input);
  return createHmac('sha256', secret)
    .update(canonicalBody, 'utf8')
    .digest('hex');
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Delivers an HMAC-SHA256 signed webhook callback to PayLink with deterministic
 * retry on transient 5xx or network failures.
 */
export async function deliverSignedCallbackWithRetry({
  callbackUrl,
  billerCode,
  externalEventId,
  externalTransactionReference,
  eventType,
  payload,
  secret,
  maxAttempts = 3,
  retryDelayMs = 100,
  fetchImpl = globalThis.fetch,
}) {
  const body = {
    billerCode,
    externalEventId,
    externalTransactionReference,
    eventType,
    payload,
  };

  const signature = secret
    ? computeBillerCallbackSignature(body, secret)
    : undefined;

  const attempts = [];
  const totalAttempts = Math.max(1, Number(maxAttempts) || 1);

  for (let attempt = 1; attempt <= totalAttempts; attempt += 1) {
    try {
      const headers = {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      };
      if (signature) {
        headers[BILLER_CALLBACK_SIGNATURE_HEADER] = signature;
      }

      const response = await fetchImpl(callbackUrl, {
        method: 'POST',
        headers,
        body: JSON.stringify(body),
      });

      const responseText = await response.text();
      attempts.push({
        attempt,
        status: response.status,
        ok: response.ok,
        body: responseText,
      });

      if (response.ok || (response.status >= 400 && response.status < 500)) {
        return {
          delivered: response.ok,
          finalStatus: response.status,
          attempts,
        };
      }
    } catch (error) {
      attempts.push({
        attempt,
        status: null,
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      });
    }

    if (attempt < totalAttempts && retryDelayMs > 0) {
      await sleep(retryDelayMs * attempt);
    }
  }

  return {
    delivered: false,
    finalStatus: attempts.at(-1)?.status ?? null,
    attempts,
  };
}
