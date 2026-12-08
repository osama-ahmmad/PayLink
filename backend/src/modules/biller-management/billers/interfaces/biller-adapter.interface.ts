import type { BillerProtocol } from '../../../../common/enums/domain.enums.js';

/**
 * Hexagonal port for external utility biller adapters (FR-15, NFR-MOD-01, NFR-RESI-01).
 *
 * Concrete protocol adapters (ElectroCo REST sync, AquaCo SOAP/XML,
 * TopUpNet REST async, NetCo batch CSV) implement this contract without leaking
 * protocol details into core payment or ledger modules.
 */
export interface BillerInquiryResult {
  readonly billReference: string;
  readonly outstandingAmount: string;
  readonly rawData: Record<string, unknown>;
}

export interface BillerPaymentExecutionRequest {
  readonly paymentReference: string;
  readonly billReference: string;
  readonly billAmount: string;
  readonly idempotencyKey: string;
}

export interface BillerPaymentResponse {
  readonly outcome: 'PAID' | 'ACCEPTED_ASYNC' | 'REJECTED' | 'TIMEOUT';
  readonly externalTransactionReference?: string;
  readonly reason?: string;
}

export interface BillerAdapterRequestContext {
  readonly billerCode?: string;
  readonly protocol?: BillerProtocol;
  readonly endpointConfig?: Record<string, unknown>;
  readonly parameters?: Record<string, string | number | boolean>;
}

export interface BillerHttpResponse {
  readonly ok: boolean;
  readonly status: number;
  readonly text: () => Promise<string>;
}

export interface BillerHttpTransport {
  fetch(
    url: string,
    init: {
      method: string;
      headers?: Record<string, string>;
      body?: string;
      signal?: AbortSignal;
    },
  ): Promise<BillerHttpResponse>;
}

export const BILLER_HTTP_TRANSPORT = Symbol('BILLER_HTTP_TRANSPORT');

export interface BillerAdapter {
  readonly protocol?: BillerProtocol;
  supports(billerCode: string): boolean;
  inquireBill(
    accountReference: string,
    context?: BillerAdapterRequestContext,
  ): Promise<BillerInquiryResult>;
  executePayment(
    request: BillerPaymentExecutionRequest,
    context?: BillerAdapterRequestContext,
  ): Promise<BillerPaymentResponse>;
  queryPaymentStatus(
    paymentReference: string,
    context?: BillerAdapterRequestContext,
  ): Promise<BillerPaymentResponse>;
  notifyCancellation(
    paymentReference: string,
    context?: BillerAdapterRequestContext,
  ): Promise<boolean>;
}
