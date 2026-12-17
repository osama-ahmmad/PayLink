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
import {
  buildElectroCoCanonicalString,
  computeElectroCoSignature,
  egpToPositivePiasters,
  ELECTROCO_SIGNATURE_HEADER,
  ELECTROCO_TIMESTAMP_HEADER,
  extractElectroCoRejectionReason,
  mapElectroCoPaymentStatus,
  piastersToEgp,
} from './electroco-v2.util.js';

const PROVIDER_NAME = 'ElectroCo';
const BASE_URL_ENV = 'ELECTROCO_BASE_URL';
const API_KEY_ENV = 'ELECTROCO_API_KEY';
const SIGNING_SECRET_ENV = 'ELECTROCO_SIGNING_SECRET';

/**
 * ElectroCo external biller adapter — REST/JSON synchronous protocol (API v2)
 * (FR-08, FR-13, FR-15, US-11, BR-BIL-01, BR-FIN-01, NFR-MOD-01, NFR-NUM-01, NFR-RESI-01).
 *
 * - Enforces hard 10-second timeout (`BR-BIL-01`).
 * - Translates internal PayLink EGP decimal strings <-> ElectroCo v2 integer piasters
 *   via exact BigInt math (`electroco-v2.util.ts`, zero IEEE 754 floating-point math).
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

    const { baseUrl, signingSecret, timeoutMs } =
      this.resolveLiveRequestContext(context);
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
    return validateInquiryResult(
      {
        billReference: body.meter_number ?? accountReference,
        outstandingAmount: piastersToEgp(
          body.amount_due_piasters,
          PROVIDER_NAME,
        ),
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

    const { baseUrl, signingSecret, timeoutMs } =
      this.resolveLiveRequestContext(context);
    const amountPiasters = egpToPositivePiasters(
      request.billAmount,
      PROVIDER_NAME,
    );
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
        const reason = await extractElectroCoRejectionReason(
          response,
          `${PROVIDER_NAME} rejected payment (HTTP ${response.status})`,
        );
        return {
          outcome: 'REJECTED',
          reason,
        };
      }

      const body = await parseJsonResponseObject(response, PROVIDER_NAME);
      const outcome = mapElectroCoPaymentStatus(
        body.payment_status,
        body.outcome,
      );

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

    const { baseUrl, signingSecret, timeoutMs } =
      this.resolveLiveRequestContext(context);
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
      const outcome = mapElectroCoPaymentStatus(body.payment_status, 'TIMEOUT');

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

    const { baseUrl, signingSecret, timeoutMs } =
      this.resolveLiveRequestContext(context);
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

  private resolveLiveRequestContext(context?: BillerAdapterRequestContext): {
    baseUrl: string;
    signingSecret: string;
    timeoutMs: number;
  } {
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

    const signingSecret = resolveEnvApiKey(SIGNING_SECRET_ENV);
    if (!signingSecret) {
      throw new BillerIntegrationException(
        BillerIntegrationErrorCode.BILLER_UNAVAILABLE,
        `${PROVIDER_NAME} request signing secret is not configured`,
        HttpStatus.SERVICE_UNAVAILABLE,
      );
    }

    return {
      baseUrl,
      signingSecret,
      timeoutMs: resolveTimeoutMs(context?.endpointConfig),
    };
  }

  private buildSignedHeaders(
    method: string,
    fullUrl: string,
    rawBody: string,
    signingSecret: string,
  ): Record<string, string> {
    const timestamp = Math.floor(Date.now() / 1000).toString();
    const canonical = buildElectroCoCanonicalString(
      timestamp,
      method,
      fullUrl,
      rawBody,
    );
    const signature = computeElectroCoSignature(canonical, signingSecret);

    const headers: Record<string, string> = {
      Accept: 'application/json',
      'Content-Type': 'application/json',
      [ELECTROCO_TIMESTAMP_HEADER]: timestamp,
      [ELECTROCO_SIGNATURE_HEADER]: signature,
    };
    const apiKey = resolveEnvApiKey(API_KEY_ENV);
    if (apiKey) {
      headers['X-API-Key'] = apiKey;
    }
    return headers;
  }
}
