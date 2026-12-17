import { createHmac } from 'node:crypto';
import { HttpStatus, Inject, Injectable, Optional } from '@nestjs/common';
import { BillerProtocol } from '../../../../common/enums/domain.enums.js';
import {
  BillerIntegrationErrorCode,
  BillerIntegrationException,
} from '../../common/biller-integration.exception.js';
import {
  BILLER_HTTP_TRANSPORT,
  type BillerAdapter,
  type BillerAdapterRequestContext,
  type BillerHttpResponse,
  type BillerHttpTransport,
  type BillerInquiryResult,
  type BillerPaymentExecutionRequest,
  type BillerPaymentResponse,
} from '../interfaces/biller-adapter.interface.js';
import {
  defaultBillerHttpTransport,
  isExplicitMockMode,
  isTransientHttpStatus,
  normalizeTransientAdapterError,
  parseJsonResponseObject,
  resolveConfiguredBaseUrl,
  resolveEnvApiKey,
  resolveTimeoutMs,
  runMockInquiry,
  runMockPayment,
  sendRequestWithTimeout,
  validateInquiryResult,
  validatePaymentOutcome,
} from './biller-adapter.helpers.js';

const PROVIDER_NAME = 'ElectroCo';
const BASE_URL_ENV = 'ELECTROCO_BASE_URL';
const API_KEY_ENV = 'ELECTROCO_API_KEY';
const SIGNING_SECRET_ENV = 'ELECTROCO_SIGNING_SECRET';
const SIGNATURE_HEADER = 'X-ElectroCo-Signature';
const TIMESTAMP_HEADER = 'X-ElectroCo-Timestamp';
const EGP_DECIMAL_PATTERN = /^\d+(?:\.\d{1,2})?$/;
const MAX_SAFE_PIASTERS = BigInt(Number.MAX_SAFE_INTEGER);

/**
 * ElectroCo external biller adapter — REST/JSON synchronous protocol (API v2)
 * (FR-08, FR-13, FR-15, US-11, BR-BIL-01, BR-FIN-01, NFR-MOD-01, NFR-NUM-01, NFR-RESI-01).
 *
 * - Enforces hard 10-second timeout (`BR-BIL-01`).
 * - Translates internal PayLink EGP decimal strings <-> ElectroCo v2 integer piasters
 *   using exact BigInt arithmetic (zero IEEE 754 floating-point operations).
 * - Maps ElectroCo v2 renamed request/response fields strictly inside the adapter boundary.
 * - Signs every live v2 HTTP request with HMAC-SHA256 (`X-ElectroCo-Timestamp` +
 *   `X-ElectroCo-Signature`) using `ELECTROCO_SIGNING_SECRET` (never logged).
 * - Uses explicit `mode: 'MOCK'` test-double behavior when no live sandbox is configured.
 */
@Injectable()
export class ElectroCoAdapter implements BillerAdapter {
  readonly protocol = BillerProtocol.REST_SYNC;

  private readonly transport: BillerHttpTransport;

  constructor(
    @Optional()
    @Inject(BILLER_HTTP_TRANSPORT)
    transport?: BillerHttpTransport,
  ) {
    this.transport = transport ?? defaultBillerHttpTransport;
  }

  supports(billerCode: string): boolean {
    return billerCode.trim().toUpperCase() === 'ELECTROCO';
  }

  async inquireBill(
    accountReference: string,
    context?: BillerAdapterRequestContext,
  ): Promise<BillerInquiryResult> {
    if (isExplicitMockMode(context?.endpointConfig)) {
      return runMockInquiry(
        PROVIDER_NAME,
        this.protocol,
        accountReference,
        context,
      );
    }

    const baseUrl = this.requireBaseUrl(context);
    const signingSecret = this.requireSigningSecret();
    const timeoutMs = resolveTimeoutMs(context?.endpointConfig);
    const url = `${baseUrl}/v2/bills/inquire?meter_number=${encodeURIComponent(accountReference)}`;

    const response = await sendRequestWithTimeout(
      this.transport,
      url,
      {
        method: 'GET',
        headers: this.buildSignedHeaders('GET', url, '', signingSecret),
      },
      timeoutMs,
      PROVIDER_NAME,
    );

    if (response.status === 401 || response.status === 403) {
      throw new BillerIntegrationException(
        BillerIntegrationErrorCode.BILLER_UNAVAILABLE,
        `${PROVIDER_NAME} rejected request signature or authentication (HTTP ${response.status})`,
        HttpStatus.BAD_GATEWAY,
      );
    }

    if (response.status >= 400 && response.status < 500) {
      throw new BillerIntegrationException(
        BillerIntegrationErrorCode.BILLER_REJECTED,
        `${PROVIDER_NAME} rejected the bill inquiry (HTTP ${response.status})`,
        HttpStatus.UNPROCESSABLE_ENTITY,
      );
    }

    if (!response.ok) {
      throw new BillerIntegrationException(
        BillerIntegrationErrorCode.BILLER_UNAVAILABLE,
        `${PROVIDER_NAME} returned an upstream server error (HTTP ${response.status})`,
        HttpStatus.BAD_GATEWAY,
      );
    }

    const body = await parseJsonResponseObject(response, PROVIDER_NAME);
    const outstandingAmount = this.piastersToEgp(body.amount_due_piasters);
    return validateInquiryResult(
      {
        billReference: body.meter_number ?? accountReference,
        outstandingAmount,
        rawData: body,
      },
      PROVIDER_NAME,
    );
  }

  async executePayment(
    request: BillerPaymentExecutionRequest,
    context?: BillerAdapterRequestContext,
  ): Promise<BillerPaymentResponse> {
    if (isExplicitMockMode(context?.endpointConfig)) {
      return runMockPayment(
        PROVIDER_NAME,
        'PAID',
        request.paymentReference,
        context,
      );
    }

    const baseUrl = this.requireBaseUrl(context);
    const signingSecret = this.requireSigningSecret();
    const amountPiasters = this.egpToPositivePiasters(request.billAmount);
    const timeoutMs = resolveTimeoutMs(context?.endpointConfig);
    const url = `${baseUrl}/v2/payments`;
    const rawBody = JSON.stringify({
      merchant_tx_id: request.paymentReference,
      meter_number: request.billReference,
      amount_piasters: amountPiasters,
    });

    try {
      const response = await sendRequestWithTimeout(
        this.transport,
        url,
        {
          method: 'POST',
          headers: {
            ...this.buildSignedHeaders('POST', url, rawBody, signingSecret),
            'Idempotency-Key': request.idempotencyKey,
          },
          body: rawBody,
        },
        timeoutMs,
        PROVIDER_NAME,
      );

      if (isTransientHttpStatus(response.status)) {
        return {
          outcome: 'TIMEOUT',
          reason: `${PROVIDER_NAME} transient upstream error (HTTP ${response.status})`,
        };
      }

      if (response.status >= 400 && response.status < 500) {
        const reason = await this.extractRejectionReason(
          response,
          `${PROVIDER_NAME} rejected payment (HTTP ${response.status})`,
        );
        return {
          outcome: 'REJECTED',
          reason,
        };
      }

      const body = await parseJsonResponseObject(response, PROVIDER_NAME);
      const rawStatus =
        typeof body.payment_status === 'string'
          ? body.payment_status.toUpperCase()
          : '';
      const outcome =
        rawStatus === 'PAID' || rawStatus === 'CONFIRMED_PAID'
          ? 'PAID'
          : rawStatus === 'REJECTED' || rawStatus === 'FAILED'
            ? 'REJECTED'
            : body.outcome;

      return validatePaymentOutcome(
        outcome,
        body.provider_tx_id,
        body.failure_reason,
        PROVIDER_NAME,
      );
    } catch (error) {
      const normalized = normalizeTransientAdapterError(error);
      if (normalized) {
        return normalized;
      }
      throw error;
    }
  }

  async queryPaymentStatus(
    paymentReference: string,
    context?: BillerAdapterRequestContext,
  ): Promise<BillerPaymentResponse> {
    if (isExplicitMockMode(context?.endpointConfig)) {
      return runMockPayment(PROVIDER_NAME, 'PAID', paymentReference, context);
    }

    const baseUrl = this.requireBaseUrl(context);
    const signingSecret = this.requireSigningSecret();
    const timeoutMs = resolveTimeoutMs(context?.endpointConfig);
    const url = `${baseUrl}/v2/payments/${encodeURIComponent(paymentReference)}`;

    try {
      const response = await sendRequestWithTimeout(
        this.transport,
        url,
        {
          method: 'GET',
          headers: this.buildSignedHeaders('GET', url, '', signingSecret),
        },
        timeoutMs,
        PROVIDER_NAME,
      );

      if (response.status === 404) {
        return {
          outcome: 'REJECTED',
          reason: `${PROVIDER_NAME} has no record of this payment`,
        };
      }

      if (!response.ok) {
        return {
          outcome: 'TIMEOUT',
          reason: `${PROVIDER_NAME} status query unavailable (HTTP ${response.status})`,
        };
      }

      const body = await parseJsonResponseObject(response, PROVIDER_NAME);
      const rawStatus =
        typeof body.payment_status === 'string'
          ? body.payment_status.toUpperCase()
          : '';
      const outcome =
        rawStatus === 'PAID' || rawStatus === 'CONFIRMED_PAID'
          ? 'PAID'
          : rawStatus === 'FAILED' || rawStatus === 'REJECTED'
            ? 'REJECTED'
            : 'TIMEOUT';

      return validatePaymentOutcome(
        outcome,
        body.provider_tx_id,
        body.failure_reason,
        PROVIDER_NAME,
      );
    } catch (error) {
      const normalized = normalizeTransientAdapterError(error);
      if (normalized) {
        return normalized;
      }
      throw error;
    }
  }

  async notifyCancellation(
    paymentReference: string,
    context?: BillerAdapterRequestContext,
  ): Promise<boolean> {
    if (isExplicitMockMode(context?.endpointConfig)) {
      const behavior = String(
        context?.endpointConfig?.mockBehavior ?? 'SUCCESS',
      ).toUpperCase();
      return behavior !== 'REJECT' && behavior !== 'UNAVAILABLE';
    }

    const baseUrl = this.requireBaseUrl(context);
    const signingSecret = this.requireSigningSecret();
    const timeoutMs = resolveTimeoutMs(context?.endpointConfig);
    const url = `${baseUrl}/v2/payments/${encodeURIComponent(paymentReference)}/cancel`;

    const response = await sendRequestWithTimeout(
      this.transport,
      url,
      {
        method: 'POST',
        headers: this.buildSignedHeaders('POST', url, '', signingSecret),
      },
      timeoutMs,
      PROVIDER_NAME,
    );

    return response.ok;
  }

  private requireBaseUrl(context?: BillerAdapterRequestContext): string {
    const baseUrl = resolveConfiguredBaseUrl(
      context?.endpointConfig,
      BASE_URL_ENV,
    );
    if (!baseUrl) {
      throw new BillerIntegrationException(
        BillerIntegrationErrorCode.BILLER_UNAVAILABLE,
        `${PROVIDER_NAME} integration endpoint is not configured`,
        HttpStatus.SERVICE_UNAVAILABLE,
      );
    }
    return baseUrl;
  }

  private requireSigningSecret(): string {
    const secret = resolveEnvApiKey(SIGNING_SECRET_ENV);
    if (!secret) {
      throw new BillerIntegrationException(
        BillerIntegrationErrorCode.BILLER_UNAVAILABLE,
        `${PROVIDER_NAME} request signing secret is not configured`,
        HttpStatus.SERVICE_UNAVAILABLE,
      );
    }
    return secret;
  }

  private egpToPositivePiasters(amountEgp: string): number {
    const trimmed = typeof amountEgp === 'string' ? amountEgp.trim() : '';
    if (!EGP_DECIMAL_PATTERN.test(trimmed)) {
      throw new BillerIntegrationException(
        BillerIntegrationErrorCode.BILLER_INVALID_RESPONSE,
        `${PROVIDER_NAME} payment amount must be a valid EGP decimal with at most 2 decimal places`,
        HttpStatus.BAD_GATEWAY,
      );
    }

    const [wholePart, fractionalPart = ''] = trimmed.split('.');
    const piasters =
      BigInt(wholePart) * 100n + BigInt(fractionalPart.padEnd(2, '0'));
    if (piasters <= 0n || piasters > MAX_SAFE_PIASTERS) {
      throw new BillerIntegrationException(
        BillerIntegrationErrorCode.BILLER_INVALID_RESPONSE,
        `${PROVIDER_NAME} payment amount must be a positive safe piaster integer`,
        HttpStatus.BAD_GATEWAY,
      );
    }

    return Number(piasters);
  }

  private piastersToEgp(rawPiasters: unknown): string {
    if (
      typeof rawPiasters !== 'number' ||
      !Number.isSafeInteger(rawPiasters) ||
      rawPiasters < 0
    ) {
      throw new BillerIntegrationException(
        BillerIntegrationErrorCode.BILLER_INVALID_RESPONSE,
        `${PROVIDER_NAME} returned an invalid integer piaster amount`,
        HttpStatus.BAD_GATEWAY,
      );
    }

    const piasters = BigInt(rawPiasters);
    const whole = piasters / 100n;
    const fractional = (piasters % 100n).toString().padStart(2, '0');
    return `${whole.toString()}.${fractional}`;
  }

  private buildSignedHeaders(
    method: string,
    fullUrl: string,
    rawBody: string,
    signingSecret: string,
  ): Record<string, string> {
    const parsedUrl = new URL(fullUrl);
    const pathAndQuery = `${parsedUrl.pathname}${parsedUrl.search}`;
    const timestamp = Math.floor(Date.now() / 1000).toString();
    const canonical = `${timestamp}.${method.toUpperCase()}.${pathAndQuery}.${rawBody}`;
    const signature = createHmac('sha256', signingSecret)
      .update(canonical, 'utf8')
      .digest('hex');

    const headers: Record<string, string> = {
      Accept: 'application/json',
      'Content-Type': 'application/json',
      [TIMESTAMP_HEADER]: timestamp,
      [SIGNATURE_HEADER]: signature,
    };
    const apiKey = resolveEnvApiKey(API_KEY_ENV);
    if (apiKey) {
      headers['X-API-Key'] = apiKey;
    }
    return headers;
  }

  private async extractRejectionReason(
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
}
