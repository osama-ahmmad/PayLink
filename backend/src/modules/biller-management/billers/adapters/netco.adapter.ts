import { HttpStatus, Inject, Injectable, Optional } from '@nestjs/common';
import { BillerProtocol } from '../../../../common/enums/domain.enums.js';
import { DECIMAL_AMOUNT_PATTERN } from '../../../../common/types/shared-contracts.interface.js';
import { toMoneyString } from '../../../../common/utils/serialization.util.js';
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
} from './biller-adapter.helpers.js';

const PROVIDER_NAME = 'NetCo';
const BASE_URL_ENV = 'NETCO_BASE_URL';
const API_KEY_ENV = 'NETCO_API_KEY';

export interface NetCoBatchResultRow {
  readonly paymentReference: string;
  readonly billReference: string;
  readonly amount: string;
  readonly status: 'PAID' | 'FAILED';
  readonly externalTransactionReference?: string;
}

function escapeCsvCell(value: string): string {
  if (/[",\r\n]/.test(value)) {
    return `"${value.replaceAll('"', '""')}"`;
  }
  return value;
}

/**
 * NetCo external biller adapter — Daily Batch CSV exchange protocol
 * (FR-15, US-20, ASM-03, UC-07, class_diagram.md).
 *
 * - Payment execution returns `ACCEPTED_ASYNC` for inclusion in the daily batch
 *   export and next-morning result ingestion.
 * - File naming conventions remain open under `OQ-01` (`DEC-16`), so this adapter
 *   provides pure CSV formatting and parsing helpers without hardcoding file paths.
 */
@Injectable()
export class NetCoAdapter implements BillerAdapter {
  readonly protocol = BillerProtocol.BATCH_CSV;

  private readonly transport: BillerHttpTransport;

  constructor(
    @Optional()
    @Inject(BILLER_HTTP_TRANSPORT)
    transport?: BillerHttpTransport,
  ) {
    this.transport = transport ?? defaultBillerHttpTransport;
  }

  supports(billerCode: string): boolean {
    return billerCode.trim().toUpperCase() === 'NETCO';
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
        `${PROVIDER_NAME} upstream error (HTTP ${response.status})`,
        HttpStatus.BAD_GATEWAY,
      );
    }

    const text = await response.text();
    let parsed: Record<string, unknown>;
    try {
      const json: unknown = JSON.parse(text);
      if (typeof json !== 'object' || json === null || Array.isArray(json)) {
        throw new Error('Expected JSON object');
      }
      parsed = json as Record<string, unknown>;
    } catch {
      throw new BillerIntegrationException(
        BillerIntegrationErrorCode.BILLER_INVALID_RESPONSE,
        `${PROVIDER_NAME} returned malformed JSON`,
        HttpStatus.BAD_GATEWAY,
      );
    }

    return validateInquiryResult(
      {
        billReference: parsed.billReference ?? accountReference,
        outstandingAmount:
          parsed.outstandingAmount !== undefined
            ? String(parsed.outstandingAmount)
            : undefined,
        rawData: parsed,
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

    return {
      outcome: 'ACCEPTED_ASYNC',
      externalTransactionReference: `NETCO-BATCH-${request.paymentReference}`,
      reason: 'Queued for daily NetCo CSV batch settlement (ASM-03)',
    };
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

    return {
      outcome: 'ACCEPTED_ASYNC',
      reason: 'Awaiting next-morning NetCo CSV settlement result file (US-20)',
    };
  }

  async notifyCancellation(
    _paymentReference: string,
    context?: BillerAdapterRequestContext,
  ): Promise<boolean> {
    if (isExplicitMockMode(context?.endpointConfig)) {
      const behavior = String(
        context?.endpointConfig?.mockBehavior ?? 'SUCCESS',
      ).toUpperCase();
      return behavior !== 'REJECT' && behavior !== 'UNAVAILABLE';
    }
    return true;
  }

  /**
   * Formats payment records into a NetCo batch CSV payload (US-20, ASM-03).
   */
  formatBatchCsv(
    requests: readonly BillerPaymentExecutionRequest[],
  ): string {
    const header = 'payment_reference,bill_reference,bill_amount,idempotency_key';
    const rows = requests.map((req) =>
      [
        escapeCsvCell(req.paymentReference),
        escapeCsvCell(req.billReference),
        escapeCsvCell(toMoneyString(req.billAmount)),
        escapeCsvCell(req.idempotencyKey),
      ].join(','),
    );
    return [header, ...rows].join('\n');
  }

  /**
   * Parses and validates a NetCo morning result CSV file (UC-07 Alt 1a).
   */
  parseBatchResultCsv(csvContent: string): NetCoBatchResultRow[] {
    const lines = csvContent
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line.length > 0);

    if (lines.length < 2) {
      throw new BillerIntegrationException(
        BillerIntegrationErrorCode.BILLER_INVALID_RESPONSE,
        'NetCo batch result CSV must include a header and at least one data row',
        HttpStatus.BAD_REQUEST,
      );
    }

    const header = lines[0].toLowerCase();
    if (!header.includes('payment_reference') || !header.includes('status')) {
      throw new BillerIntegrationException(
        BillerIntegrationErrorCode.BILLER_INVALID_RESPONSE,
        'NetCo batch result CSV is missing required header columns',
        HttpStatus.BAD_REQUEST,
      );
    }

    const results: NetCoBatchResultRow[] = [];
    for (let index = 1; index < lines.length; index++) {
      const cols = lines[index].split(',').map((cell) => cell.trim());
      if (cols.length < 4) {
        throw new BillerIntegrationException(
          BillerIntegrationErrorCode.BILLER_INVALID_RESPONSE,
          `Malformed NetCo batch CSV row at line ${index + 1}`,
          HttpStatus.BAD_REQUEST,
        );
      }

      const [paymentReference, billReference, rawAmount, rawStatus, externalRef] =
        cols;
      if (
        !paymentReference ||
        !billReference ||
        !DECIMAL_AMOUNT_PATTERN.test(rawAmount)
      ) {
        throw new BillerIntegrationException(
          BillerIntegrationErrorCode.BILLER_INVALID_RESPONSE,
          `Invalid NetCo batch CSV values at line ${index + 1}`,
          HttpStatus.BAD_REQUEST,
        );
      }

      const normalizedStatus = rawStatus.toUpperCase();
      if (normalizedStatus !== 'PAID' && normalizedStatus !== 'FAILED') {
        throw new BillerIntegrationException(
          BillerIntegrationErrorCode.BILLER_INVALID_RESPONSE,
          `Unsupported NetCo batch status "${rawStatus}" at line ${index + 1}`,
          HttpStatus.BAD_REQUEST,
        );
      }

      results.push({
        paymentReference,
        billReference,
        amount: toMoneyString(rawAmount),
        status: normalizedStatus,
        ...(externalRef ? { externalTransactionReference: externalRef } : {}),
      });
    }

    return results;
  }

  private buildHeaders(): Record<string, string> {
    const headers: Record<string, string> = {
      Accept: 'application/json',
    };
    const apiKey = resolveEnvApiKey(API_KEY_ENV);
    if (apiKey) {
      headers['X-API-Key'] = apiKey;
    }
    return headers;
  }
}
