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

const PROVIDER_NAME = 'TopUpNet';
const BASE_URL_ENV = 'TOPUPNET_BASE_URL';
const API_KEY_ENV = 'TOPUPNET_API_KEY';

/**
 * TopUpNet external biller adapter — REST/JSON asynchronous protocol
 * (FR-08, FR-14, FR-15, US-19, BR-BIL-04, NFR-RESI-01, class_diagram.md).
 *
 * - Payment execution maps HTTP 202 / `accepted` responses to `ACCEPTED_ASYNC`.
 * - Final asynchronous settlement callbacks are processed by Osama's `PaymentsModule`
 *   using idempotent `payment_callbacks.external_event_id` deduplication (`BR-BIL-04`).
 */
@Injectable()
export class TopUpNetAdapter implements BillerAdapter {
  readonly protocol = BillerProtocol.REST_ASYNC;

  private readonly transport: BillerHttpTransport;

  constructor(
    @Optional()
    @Inject(BILLER_HTTP_TRANSPORT)
    transport?: BillerHttpTransport,
  ) {
    this.transport = transport ?? defaultBillerHttpTransport;
  }

  supports(billerCode: string): boolean {
    return billerCode.trim().toUpperCase() === 'TOPUPNET';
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
    const url = `${baseUrl}/inquiries?phoneNumber=${encodeURIComponent(accountReference)}`;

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
        `${PROVIDER_NAME} rejected the inquiry (HTTP ${response.status})`,
        HttpStatus.UNPROCESSABLE_ENTITY,
      );
    }

    if (!response.ok) {
      throw new BillerIntegrationException(
        BillerIntegrationErrorCode.BILLER_UNAVAILABLE,
        `${PROVIDER_NAME} upstream error (HTTP ${response.status})`,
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
        'ACCEPTED_ASYNC',
        request.paymentReference,
        context,
      );
    }

    const baseUrl = this.requireBaseUrl(context);
    const timeoutMs = resolveTimeoutMs(context?.endpointConfig);
    const url = `${baseUrl}/recharges`;
    const callbackUrl = this.resolveCallbackUrl(context);
    const requestPayload: Record<string, unknown> = {
      paymentReference: request.paymentReference,
      billReference: request.billReference,
      billAmount: request.billAmount,
      ...(callbackUrl ? { callbackUrl } : {}),
    };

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
          body: JSON.stringify(requestPayload),
        },
        timeoutMs,
        PROVIDER_NAME,
      );

      if (
        response.status === 408 ||
        response.status === 429 ||
        response.status >= 500
      ) {
        return {
          outcome: 'TIMEOUT',
          reason: `${PROVIDER_NAME} transient upstream error (HTTP ${response.status})`,
        };
      }

      if (response.status >= 400 && response.status < 500) {
        return {
          outcome: 'REJECTED',
          reason: `${PROVIDER_NAME} rejected recharge request (HTTP ${response.status})`,
        };
      }

      const body = await this.parseJsonObject(response);
      const rawStatus =
        typeof body.status === 'string' ? body.status.toUpperCase() : '';
      const outcome =
        response.status === 202 ||
        rawStatus === 'ACCEPTED' ||
        rawStatus === 'ACCEPTED_ASYNC' ||
        rawStatus === 'PENDING'
          ? 'ACCEPTED_ASYNC'
          : rawStatus === 'PAID' || rawStatus === 'SUCCESS'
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
        (error.code === BillerIntegrationErrorCode.BILLER_TIMEOUT ||
          error.code === BillerIntegrationErrorCode.BILLER_UNAVAILABLE)
      ) {
        return { outcome: 'TIMEOUT', reason: error.message };
      }
      throw error;
    }
  }

  async queryPaymentStatus(
    paymentReference: string,
    context?: BillerAdapterRequestContext,
  ): Promise<BillerPaymentResponse> {
    if (isExplicitMockMode(context?.endpointConfig)) {
      return runMockPayment(
        PROVIDER_NAME,
        'ACCEPTED_ASYNC',
        paymentReference,
        context,
      );
    }

    const baseUrl = this.requireBaseUrl(context);
    const timeoutMs = resolveTimeoutMs(context?.endpointConfig);
    const url = `${baseUrl}/recharges/${encodeURIComponent(paymentReference)}`;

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
          reason: `${PROVIDER_NAME} has no record of this recharge`,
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
        rawStatus === 'SUCCESS' || rawStatus === 'PAID'
          ? 'PAID'
          : rawStatus === 'ACCEPTED' || rawStatus === 'PENDING'
            ? 'ACCEPTED_ASYNC'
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
    const url = `${baseUrl}/recharges/${encodeURIComponent(paymentReference)}/cancel`;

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
        `${PROVIDER_NAME} async REST endpoint is not configured`,
        HttpStatus.SERVICE_UNAVAILABLE,
      );
    }
    return baseUrl;
  }

  private resolveCallbackUrl(
    context?: BillerAdapterRequestContext,
  ): string | null {
    const configured = context?.endpointConfig?.callbackUrl;
    if (typeof configured === 'string' && configured.trim().length > 0) {
      return configured.trim();
    }
    const envUrl = process.env.TOPUPNET_CALLBACK_URL;
    if (typeof envUrl === 'string' && envUrl.trim().length > 0) {
      return envUrl.trim();
    }
    return null;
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
