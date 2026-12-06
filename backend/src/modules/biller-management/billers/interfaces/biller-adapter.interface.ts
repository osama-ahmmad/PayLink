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

export interface BillerAdapter {
  supports(billerCode: string): boolean;
  inquireBill(accountReference: string): Promise<BillerInquiryResult>;
  executePayment(
    request: BillerPaymentExecutionRequest,
  ): Promise<BillerPaymentResponse>;
  queryPaymentStatus(paymentReference: string): Promise<BillerPaymentResponse>;
  notifyCancellation(paymentReference: string): Promise<boolean>;
}
