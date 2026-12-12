import { HttpStatus } from '@nestjs/common';
import { DECIMAL_AMOUNT_PATTERN } from '../../../../common/types/shared-contracts.interface.js';
import { toMoneyString } from '../../../../common/utils/serialization.util.js';
import { Prisma } from '../../../../generated/prisma/client.js';
import {
  BillerIntegrationErrorCode,
  BillerIntegrationException,
} from '../../common/biller-integration.exception.js';
import type {
  BillerAdapterRequestContext,
  BillerHttpResponse,
  BillerHttpTransport,
  BillerInquiryResult,
  BillerPaymentResponse,
} from '../interfaces/biller-adapter.interface.js';

/**
 * Hard timeout threshold for live external biller calls (BR-BIL-01, RISK-02).
 */
export const DEFAULT_BILLER_TIMEOUT_MS = 10_000;

export const defaultBillerHttpTransport: BillerHttpTransport = {
  async fetch(url, init) {
    const response = await globalThis.fetch(url, init);
    return {
      ok: response.ok,
      status: response.status,
      text: () => response.text(),
    };
  },
};

export function resolveTimeoutMs(
  endpointConfig?: Record<string, unknown>,
): number {
  const configured = endpointConfig?.timeoutMs;
  if (
    typeof configured === 'number' &&
    Number.isInteger(configured) &&
    configured >= 100 &&
    configured <= DEFAULT_BILLER_TIMEOUT_MS
  ) {
    return configured;
  }
  return DEFAULT_BILLER_TIMEOUT_MS;
}

export function isExplicitMockMode(
  endpointConfig?: Record<string, unknown>,
): boolean {
  const mode = endpointConfig?.mode;
  return typeof mode === 'string' && mode.trim().toUpperCase() === 'MOCK';
}

export function resolveConfiguredBaseUrl(
  endpointConfig: Record<string, unknown> | undefined,
  envVarName: string,
): string | null {
  const configUrl = endpointConfig?.baseUrl;
  if (typeof configUrl === 'string' && configUrl.trim().length > 0) {
    return configUrl.trim().replace(/\/+$/, '');
  }

  const envUrl = process.env[envVarName];
  if (typeof envUrl === 'string' && envUrl.trim().length > 0) {
    return envUrl.trim().replace(/\/+$/, '');
  }

  return null;
}

export function resolveEnvApiKey(envVarName: string): string | null {
  const value = process.env[envVarName];
  if (typeof value === 'string' && value.trim().length > 0) {
    return value.trim();
  }
  return null;
}

export function isTransientHttpStatus(status: number): boolean {
  return status === 408 || status === 429 || status >= 500;
}

export function normalizeTransientAdapterError(
  error: unknown,
): BillerPaymentResponse | null {
  if (
    error instanceof BillerIntegrationException &&
    (error.code === BillerIntegrationErrorCode.BILLER_TIMEOUT ||
      error.code === BillerIntegrationErrorCode.BILLER_UNAVAILABLE)
  ) {
    return {
      outcome: 'TIMEOUT',
      reason: error.message,
    };
  }
  return null;
}

export async function parseJsonResponseObject(
  response: Pick<BillerHttpResponse, 'text'>,
  providerLabel: string,
): Promise<Record<string, unknown>> {
  const text = await response.text();
  try {
    const parsed: unknown = JSON.parse(text);
    if (
      typeof parsed !== 'object' ||
      parsed === null ||
      Array.isArray(parsed)
    ) {
      throw new Error('Expected JSON object');
    }
    return parsed as Record<string, unknown>;
  } catch {
    throw new BillerIntegrationException(
      BillerIntegrationErrorCode.BILLER_INVALID_RESPONSE,
      `${providerLabel} returned malformed JSON`,
      HttpStatus.BAD_GATEWAY,
    );
  }
}

export function isAbortOrTimeoutError(error: unknown): boolean {
  if (!(error instanceof Error)) {
    return false;
  }
  return (
    error.name === 'AbortError' ||
    error.name === 'TimeoutError' ||
    error.message.toLowerCase().includes('timeout') ||
    error.message.toLowerCase().includes('aborted')
  );
}

export async function sendRequestWithTimeout(
  transport: BillerHttpTransport,
  url: string,
  init: {
    method: string;
    headers?: Record<string, string>;
    body?: string;
  },
  timeoutMs: number,
  providerLabel: string,
): Promise<BillerHttpResponse> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    return await transport.fetch(url, {
      ...init,
      signal: controller.signal,
    });
  } catch (error) {
    if (isAbortOrTimeoutError(error)) {
      throw new BillerIntegrationException(
        BillerIntegrationErrorCode.BILLER_TIMEOUT,
        `${providerLabel} did not respond within ${timeoutMs}ms`,
        HttpStatus.GATEWAY_TIMEOUT,
      );
    }
    throw new BillerIntegrationException(
      BillerIntegrationErrorCode.BILLER_UNAVAILABLE,
      `${providerLabel} service is currently unreachable`,
      HttpStatus.BAD_GATEWAY,
    );
  } finally {
    clearTimeout(timer);
  }
}

export function validateInquiryResult(
  raw: {
    billReference?: unknown;
    outstandingAmount?: unknown;
    rawData?: unknown;
  },
  providerLabel: string,
): BillerInquiryResult {
  if (
    typeof raw.billReference !== 'string' ||
    raw.billReference.trim().length === 0
  ) {
    throw new BillerIntegrationException(
      BillerIntegrationErrorCode.BILLER_INVALID_RESPONSE,
      `${providerLabel} returned an invalid bill reference`,
      HttpStatus.BAD_GATEWAY,
    );
  }

  const amountStr =
    typeof raw.outstandingAmount === 'string'
      ? raw.outstandingAmount.trim()
      : '';
  if (!DECIMAL_AMOUNT_PATTERN.test(amountStr)) {
    throw new BillerIntegrationException(
      BillerIntegrationErrorCode.BILLER_INVALID_RESPONSE,
      `${providerLabel} returned an invalid monetary amount format`,
      HttpStatus.BAD_GATEWAY,
    );
  }

  const decimalAmount = new Prisma.Decimal(amountStr);
  if (decimalAmount.lt(0)) {
    throw new BillerIntegrationException(
      BillerIntegrationErrorCode.BILLER_INVALID_RESPONSE,
      `${providerLabel} returned a negative outstanding amount`,
      HttpStatus.BAD_GATEWAY,
    );
  }

  const rawData =
    typeof raw.rawData === 'object' &&
    raw.rawData !== null &&
    !Array.isArray(raw.rawData)
      ? (raw.rawData as Record<string, unknown>)
      : {};

  return {
    billReference: raw.billReference.trim(),
    outstandingAmount: toMoneyString(decimalAmount),
    rawData,
  };
}

export function validatePaymentOutcome(
  rawOutcome: unknown,
  externalTransactionReference: unknown,
  reason: unknown,
  providerLabel: string,
): BillerPaymentResponse {
  if (
    rawOutcome !== 'PAID' &&
    rawOutcome !== 'ACCEPTED_ASYNC' &&
    rawOutcome !== 'REJECTED' &&
    rawOutcome !== 'TIMEOUT'
  ) {
    throw new BillerIntegrationException(
      BillerIntegrationErrorCode.BILLER_INVALID_RESPONSE,
      `${providerLabel} returned an unsupported payment outcome`,
      HttpStatus.BAD_GATEWAY,
    );
  }

  return {
    outcome: rawOutcome,
    ...(typeof externalTransactionReference === 'string' &&
    externalTransactionReference.trim().length > 0
      ? { externalTransactionReference: externalTransactionReference.trim() }
      : {}),
    ...(typeof reason === 'string' && reason.trim().length > 0
      ? { reason: reason.trim() }
      : {}),
  };
}

/**
 * Deterministic test-double inquiry handler invoked ONLY when `endpointConfig.mode === 'MOCK'`.
 *
 * Explicitly tags `rawData.source = 'MOCK_ADAPTER'` so callers and tests never
 * mistake a test-double response for live external provider connectivity.
 */
export function runMockInquiry(
  providerLabel: string,
  protocol: string,
  accountReference: string,
  context?: BillerAdapterRequestContext,
): BillerInquiryResult {
  const config = context?.endpointConfig ?? {};
  const behavior =
    typeof config.mockBehavior === 'string'
      ? config.mockBehavior.trim().toUpperCase()
      : 'SUCCESS';

  if (behavior === 'TIMEOUT') {
    throw new BillerIntegrationException(
      BillerIntegrationErrorCode.BILLER_TIMEOUT,
      `${providerLabel} mock adapter simulated a timeout exceeding ${resolveTimeoutMs(config)}ms`,
      HttpStatus.GATEWAY_TIMEOUT,
    );
  }

  if (behavior === 'UNAVAILABLE') {
    throw new BillerIntegrationException(
      BillerIntegrationErrorCode.BILLER_UNAVAILABLE,
      `${providerLabel} mock adapter simulated an upstream outage`,
      HttpStatus.BAD_GATEWAY,
    );
  }

  if (behavior === 'REJECT' || behavior === 'NOT_FOUND') {
    throw new BillerIntegrationException(
      BillerIntegrationErrorCode.BILLER_REJECTED,
      `${providerLabel} rejected the bill inquiry for the supplied account reference`,
      HttpStatus.UNPROCESSABLE_ENTITY,
    );
  }

  if (behavior === 'INVALID_RESPONSE') {
    return validateInquiryResult(
      {
        billReference: accountReference,
        outstandingAmount: 'not-a-decimal',
        rawData: {},
      },
      providerLabel,
    );
  }

  const configuredAmount =
    typeof config.mockOutstandingAmount === 'string' &&
    DECIMAL_AMOUNT_PATTERN.test(config.mockOutstandingAmount.trim())
      ? toMoneyString(config.mockOutstandingAmount.trim())
      : '350.00';

  return validateInquiryResult(
    {
      billReference: accountReference,
      outstandingAmount: configuredAmount,
      rawData: {
        source: 'MOCK_ADAPTER',
        provider: providerLabel,
        protocol,
        liveConnectivityVerified: false,
      },
    },
    providerLabel,
  );
}

/**
 * Deterministic test-double payment handler invoked ONLY when `endpointConfig.mode === 'MOCK'`.
 */
export function runMockPayment(
  providerLabel: string,
  defaultSuccessOutcome: 'PAID' | 'ACCEPTED_ASYNC',
  paymentReference: string,
  context?: BillerAdapterRequestContext,
): BillerPaymentResponse {
  const config = context?.endpointConfig ?? {};
  const behavior =
    typeof config.mockBehavior === 'string'
      ? config.mockBehavior.trim().toUpperCase()
      : 'SUCCESS';

  if (behavior === 'TIMEOUT' || behavior === 'UNAVAILABLE') {
    return {
      outcome: 'TIMEOUT',
      reason:
        behavior === 'UNAVAILABLE'
          ? `${providerLabel} mock adapter simulated transient unavailability`
          : `${providerLabel} mock adapter simulated a 10-second timeout`,
    };
  }

  if (behavior === 'REJECT') {
    return {
      outcome: 'REJECTED',
      reason: `${providerLabel} mock adapter simulated payment rejection`,
    };
  }

  return {
    outcome: defaultSuccessOutcome,
    externalTransactionReference: `MOCK-${providerLabel.toUpperCase()}-${paymentReference}`,
  };
}
