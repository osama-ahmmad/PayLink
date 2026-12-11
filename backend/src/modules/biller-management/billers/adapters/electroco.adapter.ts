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

/**
 * ElectroCo external biller adapter — REST/JSON synchronous protocol
 * (FR-08, FR-13, FR-15, US-11, BR-BIL-01, NFR-RESI-01, class_diagram.md).
 *
 * - Enforces hard 10-second timeout (`BR-BIL-01`).
 * - Reads endpoint URL and optional API key from biller config / environment variables.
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
    const timeoutMs = resolveTimeoutMs(context?.endpointConfig);
    const url = `${baseUrl}/bills/inquire?accountRef=${encodeURIComponent(accountReference)}`;

    const response = await sendRequestWithTimeout(
      this.transport,
      url,
      {
        method: 'GET',
        headers: this.buildHeaders(),
      },
      timeoutMs,
      PROVIDER_NAME,
    );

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

    const body = await this.parseJsonObject(response);
    return validateInquiryResult(
      {
        billReference: body.billReference ?? accountReference,
        outstandingAmount:
          body.outstandingAmount !== undefined
            ? String(body.outstandingAmount)
            : undefined,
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
    const timeoutMs = resolveTimeoutMs(context?.endpointConfig);
    const url = `${baseUrl}/payments`;

    try {
      const response = await sendRequestWithTimeout(
        this.transport,
        url,
        {
          method: 'POST',
          headers: {
            ...this.buildHeaders(),
            'Idempotency-Key': request.idempotencyKey,
          },
          body: JSON.stringify({
            paymentReference: request.paymentReference,
            billReference: request.billReference,
            billAmount: request.billAmount,
          }),
        },
        timeoutMs,
        PROVIDER_NAME,
      );

      if (
        response.status === 408 ||
        response.status === 429 ||
        response.status === 502 ||
        response.status === 503 ||
        response.status === 504
      ) {
        return {
          outcome: 'TIMEOUT',
          reason: `${PROVIDER_NAME} transient upstream error (HTTP ${response.status})`,
        };
      }

      if (response.status >= 400 && response.status < 500) {
        return {
          outcome: 'REJECTED',
          reason: `${PROVIDER_NAME} rejected payment (HTTP ${response.status})`,
        };
      }

      if (!response.ok) {
        return {
          outcome: 'REJECTED',
          reason: `${PROVIDER_NAME} upstream error (HTTP ${response.status})`,
        };
      }

      const body = await this.parseJsonObject(response);
      const rawStatus =
        typeof body.status === 'string' ? body.status.toUpperCase() : 'PAID';
      const outcome = rawStatus === 'PAID' || rawStatus === 'CONFIRMED_PAID'
        ? 'PAID'
        : rawStatus === 'REJECTED' || rawStatus === 'FAILED'
          ? 'REJECTED'
          : body.outcome;

      return validatePaymentOutcome(
        outcome,
        body.externalTransactionReference ?? body.transactionReference,
        body.reason,
        PROVIDER_NAME,
      );
    } catch (error) {
      if (
        error instanceof BillerIntegrationException &&
        error.code === BillerIntegrationErrorCode.BILLER_TIMEOUT
      ) {
        return {
          outcome: 'TIMEOUT',
          reason: error.message,
        };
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
    const timeoutMs = resolveTimeoutMs(context?.endpointConfig);
    const url = `${baseUrl}/payments/${encodeURIComponent(paymentReference)}`;

    try {
      const response = await sendRequestWithTimeout(
        this.transport,
        url,
        {
          method: 'GET',
          headers: this.buildHeaders(),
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

      const body = await this.parseJsonObject(response);
      const rawStatus =
        typeof body.status === 'string' ? body.status.toUpperCase() : '';
      const outcome =
        rawStatus === 'PAID' || rawStatus === 'CONFIRMED_PAID'
          ? 'PAID'
          : rawStatus === 'FAILED' || rawStatus === 'REJECTED'
            ? 'REJECTED'
            : 'TIMEOUT';

      return validatePaymentOutcome(
        outcome,
        body.externalTransactionReference ?? body.transactionReference,
        body.reason,
        PROVIDER_NAME,
      );
    } catch (error) {
      if (
        error instanceof BillerIntegrationException &&
        error.code === BillerIntegrationErrorCode.BILLER_TIMEOUT
      ) {
        return { outcome: 'TIMEOUT', reason: error.message };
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
    const timeoutMs = resolveTimeoutMs(context?.endpointConfig);
    const url = `${baseUrl}/payments/${encodeURIComponent(paymentReference)}/cancel`;

    const response = await sendRequestWithTimeout(
      this.transport,
      url,
      {
        method: 'POST',
        headers: this.buildHeaders(),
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

  private buildHeaders(): Record<string, string> {
    const headers: Record<string, string> = {
      Accept: 'application/json',
      'Content-Type': 'application/json',
    };
    const apiKey = resolveEnvApiKey(API_KEY_ENV);
    if (apiKey) {
      headers['X-API-Key'] = apiKey;
    }
    return headers;
  }

  private async parseJsonObject(
    response: { text: () => Promise<string> },
  ): Promise<Record<string, unknown>> {
    const text = await response.text();
    try {
      const parsed: unknown = JSON.parse(text);
      if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
        throw new Error('Expected JSON object');
      }
      return parsed as Record<string, unknown>;
    } catch {
      throw new BillerIntegrationException(
        BillerIntegrationErrorCode.BILLER_INVALID_RESPONSE,
        `${PROVIDER_NAME} returned malformed JSON`,
        HttpStatus.BAD_GATEWAY,
      );
    }
  }
}
