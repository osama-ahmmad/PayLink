import { HttpStatus, Inject, Injectable, Optional } from '@nestjs/common';
import { BillerProtocol } from '../../../../common/enums/domain.enums.js';
import { Prisma } from '../../../../generated/prisma/client.js';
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

const PROVIDER_NAME = 'AquaCo';
const BASE_URL_ENV = 'AQUACO_BASE_URL';
const API_KEY_ENV = 'AQUACO_API_KEY';

function escapeXml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;');
}

function extractXmlTag(xml: string, tagName: string): string | null {
  const pattern = new RegExp(
    `<(?:[A-Za-z0-9_-]+:)?${tagName}(?:\\s[^>]*)?>([^<]*)</(?:[A-Za-z0-9_-]+:)?${tagName}>`,
    'i',
  );
  const match = pattern.exec(xml);
  return match ? match[1].trim() : null;
}

/**
 * AquaCo external biller adapter — SOAP/XML over HTTP protocol
 * (FR-08, FR-13, FR-15, US-12, BR-BIL-01, BR-BIL-03, NFR-RESI-01, class_diagram.md).
 *
 * - Formats SOAP/XML envelopes and parses XML tags safely (no DTD/XXE evaluation).
 * - Enforces hard 10-second timeout (`BR-BIL-01`).
 * - Exposes `validateStrictBillAmount(paid, due)` per `BR-BIL-03` & `class_diagram.md`.
 */
@Injectable()
export class AquaCoAdapter implements BillerAdapter {
  readonly protocol = BillerProtocol.SOAP_XML;

  private readonly transport: BillerHttpTransport;

  constructor(
    @Optional()
    @Inject(BILLER_HTTP_TRANSPORT)
    transport?: BillerHttpTransport,
  ) {
    this.transport = transport ?? defaultBillerHttpTransport;
  }

  supports(billerCode: string): boolean {
    return billerCode.trim().toUpperCase() === 'AQUACO';
  }

  /**
   * AquaCo strict amount validation rule (BR-BIL-03, class_diagram.md):
   * rejects any payment whose submitted amount exceeds the outstanding balance due.
   */
  validateStrictBillAmount(paidAmount: string, dueAmount: string): boolean {
    const paid = new Prisma.Decimal(paidAmount);
    const due = new Prisma.Decimal(dueAmount);
    return paid.gt(0) && paid.lte(due);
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
    const soapBody = this.buildSoapEnvelope(
      `<InquireBillRequest><AccountReference>${escapeXml(accountReference)}</AccountReference></InquireBillRequest>`,
    );

    const response = await sendRequestWithTimeout(
      this.transport,
      baseUrl,
      {
        method: 'POST',
        headers: this.buildSoapHeaders('InquireBill'),
        body: soapBody,
      },
      timeoutMs,
      PROVIDER_NAME,
    );

    const xml = await response.text();
    if (xml.includes('Fault') || (response.status >= 400 && response.status < 500)) {
      const faultCode =
        extractXmlTag(xml, 'faultcode') ?? extractXmlTag(xml, 'ErrorCode');
      const faultString = extractXmlTag(xml, 'faultstring');
      const faultDetail = [faultCode, faultString].filter(Boolean).join(': ');
      throw new BillerIntegrationException(
        BillerIntegrationErrorCode.BILLER_REJECTED,
        faultDetail
          ? `${PROVIDER_NAME} rejected the bill inquiry (${faultDetail})`
          : `${PROVIDER_NAME} rejected the bill inquiry (HTTP ${response.status})`,
        HttpStatus.UNPROCESSABLE_ENTITY,
      );
    }

    if (!response.ok) {
      throw new BillerIntegrationException(
        BillerIntegrationErrorCode.BILLER_UNAVAILABLE,
        `${PROVIDER_NAME} returned an upstream SOAP error (HTTP ${response.status})`,
        HttpStatus.BAD_GATEWAY,
      );
    }

    const billReference =
      extractXmlTag(xml, 'BillReference') ??
      extractXmlTag(xml, 'SubscriberNumber') ??
      accountReference;
    const outstandingAmount =
      extractXmlTag(xml, 'OutstandingAmount') ??
      extractXmlTag(xml, 'BalanceDue');

    return validateInquiryResult(
      {
        billReference,
        outstandingAmount: outstandingAmount ?? undefined,
        rawData: {
          protocol: this.protocol,
          billReference,
          outstandingAmount,
        },
      },
      PROVIDER_NAME,
    );
  }

  async executePayment(
    request: BillerPaymentExecutionRequest,
    context?: BillerAdapterRequestContext,
  ): Promise<BillerPaymentResponse> {
    if (isExplicitMockMode(context?.endpointConfig)) {
      const mockDue = context?.endpointConfig?.mockOutstandingAmount;
      if (
        typeof mockDue === 'string' &&
        !this.validateStrictBillAmount(request.billAmount, mockDue)
      ) {
        return {
          outcome: 'REJECTED',
          reason: `${PROVIDER_NAME} rejected payment: submitted amount exceeds outstanding balance (BR-BIL-03)`,
        };
      }
      return runMockPayment(
        PROVIDER_NAME,
        'PAID',
        request.paymentReference,
        context,
      );
    }

    const baseUrl = this.requireBaseUrl(context);
    const timeoutMs = resolveTimeoutMs(context?.endpointConfig);
    const soapBody = this.buildSoapEnvelope(
      `<ExecutePaymentRequest>` +
        `<PaymentReference>${escapeXml(request.paymentReference)}</PaymentReference>` +
        `<BillReference>${escapeXml(request.billReference)}</BillReference>` +
        `<BillAmount>${escapeXml(request.billAmount)}</BillAmount>` +
        `<IdempotencyKey>${escapeXml(request.idempotencyKey)}</IdempotencyKey>` +
        `</ExecutePaymentRequest>`,
    );

    try {
      const response = await sendRequestWithTimeout(
        this.transport,
        baseUrl,
        {
          method: 'POST',
          headers: this.buildSoapHeaders('ExecutePayment'),
          body: soapBody,
        },
        timeoutMs,
        PROVIDER_NAME,
      );

      const xml = await response.text();
      if (
        !xml.includes('Fault') &&
        (response.status === 408 ||
          response.status === 429 ||
          response.status >= 500)
      ) {
        return {
          outcome: 'TIMEOUT',
          reason: `${PROVIDER_NAME} transient upstream error (HTTP ${response.status})`,
        };
      }

      if (xml.includes('Fault') || !response.ok) {
        const faultCode =
          extractXmlTag(xml, 'faultcode') ?? extractXmlTag(xml, 'ErrorCode');
        const faultString = extractXmlTag(xml, 'faultstring');
        const faultDetail = [faultCode, faultString].filter(Boolean).join(': ');
        return {
          outcome: 'REJECTED',
          reason:
            faultDetail ||
            `${PROVIDER_NAME} rejected payment (HTTP ${response.status})`,
        };
      }

      const status = (
        extractXmlTag(xml, 'Status') ??
        extractXmlTag(xml, 'PaymentStatus') ??
        ''
      ).toUpperCase();
      const externalRef =
        extractXmlTag(xml, 'ExternalTransactionReference') ??
        extractXmlTag(xml, 'ReceiptNumber');
      const reason = extractXmlTag(xml, 'Reason');
      const outcome =
        status === 'PAID' || status === 'CONFIRMED_PAID'
          ? 'PAID'
          : status === 'REJECTED' || status === 'FAILED'
            ? 'REJECTED'
            : undefined;

      return validatePaymentOutcome(outcome, externalRef, reason, PROVIDER_NAME);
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
      return runMockPayment(PROVIDER_NAME, 'PAID', paymentReference, context);
    }

    const baseUrl = this.requireBaseUrl(context);
    const timeoutMs = resolveTimeoutMs(context?.endpointConfig);
    const soapBody = this.buildSoapEnvelope(
      `<QueryPaymentStatusRequest><PaymentReference>${escapeXml(paymentReference)}</PaymentReference></QueryPaymentStatusRequest>`,
    );

    try {
      const response = await sendRequestWithTimeout(
        this.transport,
        baseUrl,
        {
          method: 'POST',
          headers: this.buildSoapHeaders('QueryPaymentStatus'),
          body: soapBody,
        },
        timeoutMs,
        PROVIDER_NAME,
      );

      if (!response.ok) {
        return {
          outcome: 'TIMEOUT',
          reason: `${PROVIDER_NAME} status query unavailable (HTTP ${response.status})`,
        };
      }

      const xml = await response.text();
      const status = (extractXmlTag(xml, 'Status') ?? '').toUpperCase();
      const externalRef = extractXmlTag(xml, 'ExternalTransactionReference');
      const reason = extractXmlTag(xml, 'Reason');
      const outcome =
        status === 'PAID' || status === 'CONFIRMED_PAID'
          ? 'PAID'
          : status === 'REJECTED' || status === 'FAILED'
            ? 'REJECTED'
            : 'TIMEOUT';

      return validatePaymentOutcome(outcome, externalRef, reason, PROVIDER_NAME);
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
    const soapBody = this.buildSoapEnvelope(
      `<CancelPaymentRequest><PaymentReference>${escapeXml(paymentReference)}</PaymentReference></CancelPaymentRequest>`,
    );

    const response = await sendRequestWithTimeout(
      this.transport,
      baseUrl,
      {
        method: 'POST',
        headers: this.buildSoapHeaders('CancelPayment'),
        body: soapBody,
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
        `${PROVIDER_NAME} SOAP integration endpoint is not configured`,
        HttpStatus.SERVICE_UNAVAILABLE,
      );
    }
    return baseUrl;
  }

  private buildSoapEnvelope(innerBody: string): string {
    return (
      `<?xml version="1.0" encoding="UTF-8"?>` +
      `<soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/">` +
      `<soapenv:Body>${innerBody}</soapenv:Body>` +
      `</soapenv:Envelope>`
    );
  }

  private buildSoapHeaders(soapAction: string): Record<string, string> {
    const headers: Record<string, string> = {
      'Content-Type': 'text/xml; charset=utf-8',
      SOAPAction: soapAction,
    };
    const apiKey = resolveEnvApiKey(API_KEY_ENV);
    if (apiKey) {
      headers['X-API-Key'] = apiKey;
    }
    return headers;
  }
}
