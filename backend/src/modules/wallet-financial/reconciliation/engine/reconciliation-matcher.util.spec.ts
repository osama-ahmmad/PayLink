import {
  BillerProtocol,
  PaymentStatus,
  ReconciliationMatchResult,
} from '../../../../common/enums/domain.enums.js';
import type { ReconciliationPaymentSnapshot } from '../../../payment-processing/payments/payments.service.js';
import type { NormalizedSettlementRecord } from '../interfaces/reconciliation-contracts.interface.js';
import {
  areMoneyAmountsExactEqual,
  buildPaymentLookupIndex,
  buildReconciliationSummary,
  classifyMatchedSettlementRecord,
  classifyMissingInternalPayments,
  matchSettlementRecordToPayment,
  normalizeMatchingKey,
} from './reconciliation-matcher.util.js';

function makeRecord(
  overrides: Partial<NormalizedSettlementRecord> = {},
): NormalizedSettlementRecord {
  return {
    rowNumber: 2,
    settlementRecordId: 'PAY-1',
    paymentReference: 'PAY-1',
    billerTransactionRef: 'EC-TX-1',
    billReference: 'MTR-1',
    amount: '350.00',
    currency: 'EGP',
    rawBillerStatus: 'PAID',
    normalizedStatus: 'PAID',
    settledAt: null,
    ...overrides,
  };
}

function makePayment(
  overrides: Partial<ReconciliationPaymentSnapshot> = {},
): ReconciliationPaymentSnapshot {
  return {
    id: 1n,
    billerId: 10n,
    paymentReference: 'PAY-1',
    billReference: 'MTR-1',
    externalTransactionReference: 'EC-TX-1',
    billAmount: '350.00',
    serviceFee: '2.50',
    totalAmount: '352.50',
    status: PaymentStatus.COMPLETED,
    createdAt: new Date('2026-12-12T08:00:00.000Z'),
    completedAt: new Date('2026-12-12T08:00:01.000Z'),
    ...overrides,
  };
}

describe('Reconciliation Matcher & Classification Engine', () => {
  it('normalizes matching keys and matches by primary paymentReference then unique externalTransactionReference', () => {
    expect(normalizeMatchingKey('  PAY-123  ')).toBe('PAY-123');

    const p1 = makePayment({
      id: 1n,
      paymentReference: 'PAY-1',
      externalTransactionReference: 'EC-1',
    });
    const p2 = makePayment({
      id: 2n,
      paymentReference: 'PAY-2',
      externalTransactionReference: 'DUP-EXT',
    });
    const p3 = makePayment({
      id: 3n,
      paymentReference: 'PAY-3',
      externalTransactionReference: 'DUP-EXT',
    });

    const index = buildPaymentLookupIndex([p1, p2, p3]);

    expect(
      matchSettlementRecordToPayment(
        makeRecord({ paymentReference: '  PAY-1  ', billerTransactionRef: 'OTHER' }),
        index,
      ),
    ).toEqual({ payment: p1, ambiguousExternalRef: false });

    expect(
      matchSettlementRecordToPayment(
        makeRecord({ paymentReference: null, billerTransactionRef: ' EC-1 ' }),
        index,
      ),
    ).toEqual({ payment: p1, ambiguousExternalRef: false });

    expect(
      matchSettlementRecordToPayment(
        makeRecord({ paymentReference: null, billerTransactionRef: 'DUP-EXT' }),
        index,
      ),
    ).toEqual({ payment: null, ambiguousExternalRef: true });
  });

  it('compares exact decimal amounts without floating-point drift', () => {
    expect(areMoneyAmountsExactEqual('350.00', '350.00')).toBe(true);
    expect(areMoneyAmountsExactEqual('350.0', '350.00')).toBe(true);
    expect(areMoneyAmountsExactEqual('350.00', '350.01')).toBe(false);
    expect(areMoneyAmountsExactEqual('0.30', '0.30')).toBe(true);
  });

  it('classifies Hard Case #7 (PAID vs FAILED / REFUNDED) as CRITICAL_DISCREPANCY with zero resolution directive', () => {
    const failedOutcome = classifyMatchedSettlementRecord(
      makeRecord({ normalizedStatus: 'PAID', rawBillerStatus: 'PAID' }),
      makePayment({ status: PaymentStatus.FAILED }),
      BillerProtocol.REST_SYNC,
    );
    expect(failedOutcome.entry.matchResult).toBe(
      ReconciliationMatchResult.CRITICAL_DISCREPANCY,
    );
    expect(failedOutcome.entry.resolutionAction).toBe(
      'SUPPORT_REVIEW_PAID_VS_FAILED_MISMATCH',
    );
    expect(failedOutcome.resolutionDirective).toBeUndefined();

    const failedAndAmountOutcome = classifyMatchedSettlementRecord(
      makeRecord({ amount: '355.00', normalizedStatus: 'PAID' }),
      makePayment({ billAmount: '350.00', status: PaymentStatus.REFUNDED }),
      BillerProtocol.REST_SYNC,
    );
    expect(failedAndAmountOutcome.entry.matchResult).toBe(
      ReconciliationMatchResult.CRITICAL_DISCREPANCY,
    );
    expect(failedAndAmountOutcome.entry.resolutionAction).toBe(
      'SUPPORT_REVIEW_PAID_VS_FAILED_AND_AMOUNT_MISMATCH',
    );
    expect(failedAndAmountOutcome.resolutionDirective).toBeUndefined();
  });

  it('emits resolutionDirective for UNKNOWN confirmed PAID or explicitly FAILED only when amount matches exactly', () => {
    const latePaid = classifyMatchedSettlementRecord(
      makeRecord({ amount: '350.00', normalizedStatus: 'PAID' }),
      makePayment({ id: 42n, billAmount: '350.00', status: PaymentStatus.UNKNOWN }),
      BillerProtocol.REST_SYNC,
    );
    expect(latePaid.entry.matchResult).toBe(
      ReconciliationMatchResult.RECONCILED_LATE,
    );
    expect(latePaid.resolutionDirective).toMatchObject({
      paymentId: 42n,
      outcome: 'PAID',
    });

    const latePaidWrongAmount = classifyMatchedSettlementRecord(
      makeRecord({ amount: '349.99', normalizedStatus: 'PAID' }),
      makePayment({ id: 42n, billAmount: '350.00', status: PaymentStatus.UNKNOWN }),
      BillerProtocol.REST_SYNC,
    );
    expect(latePaidWrongAmount.entry.matchResult).toBe(
      ReconciliationMatchResult.AMOUNT_MISMATCH,
    );
    expect(latePaidWrongAmount.resolutionDirective).toBeUndefined();

    const explicitFailedUnknown = classifyMatchedSettlementRecord(
      makeRecord({
        amount: '350.00',
        rawBillerStatus: 'FAILED',
        normalizedStatus: 'FAILED',
      }),
      makePayment({ id: 43n, billAmount: '350.00', status: PaymentStatus.UNKNOWN }),
      BillerProtocol.REST_SYNC,
    );
    expect(explicitFailedUnknown.entry.matchResult).toBe(
      ReconciliationMatchResult.RECONCILED_REFUNDED,
    );
    expect(explicitFailedUnknown.resolutionDirective).toMatchObject({
      paymentId: 43n,
      outcome: 'REJECTED',
    });

    // NetCo BATCH_CSV SENT_TO_BILLER resolves on morning result CSV (UC-07 Alt 1a)
    const netCoPaid = classifyMatchedSettlementRecord(
      makeRecord({ amount: '200.00', normalizedStatus: 'PAID' }),
      makePayment({
        id: 44n,
        billAmount: '200.00',
        status: PaymentStatus.SENT_TO_BILLER,
      }),
      BillerProtocol.BATCH_CSV,
    );
    expect(netCoPaid.entry.matchResult).toBe(
      ReconciliationMatchResult.RECONCILED_LATE,
    );
    expect(netCoPaid.resolutionDirective?.outcome).toBe('PAID');
  });

  it('classifies FAILED vs COMPLETED, REVERSED, and UNKNOWN_STATUS safely without mutating state', () => {
    const failedVsCompleted = classifyMatchedSettlementRecord(
      makeRecord({ rawBillerStatus: 'FAILED', normalizedStatus: 'FAILED' }),
      makePayment({ status: PaymentStatus.COMPLETED }),
      BillerProtocol.REST_SYNC,
    );
    expect(failedVsCompleted.entry.matchResult).toBe(
      ReconciliationMatchResult.CRITICAL_DISCREPANCY,
    );
    expect(failedVsCompleted.resolutionDirective).toBeUndefined();

    const reversedOnCompleted = classifyMatchedSettlementRecord(
      makeRecord({ rawBillerStatus: 'REVERSED', normalizedStatus: 'REVERSED' }),
      makePayment({ status: PaymentStatus.COMPLETED }),
      BillerProtocol.REST_SYNC,
    );
    expect(reversedOnCompleted.entry.matchResult).toBe(
      ReconciliationMatchResult.CRITICAL_DISCREPANCY,
    );

    const unknownStatus = classifyMatchedSettlementRecord(
      makeRecord({
        rawBillerStatus: 'WEIRD_STATE',
        normalizedStatus: 'UNKNOWN_STATUS',
      }),
      makePayment({ status: PaymentStatus.COMPLETED }),
      BillerProtocol.REST_SYNC,
    );
    expect(unknownStatus.entry.matchResult).toBe(
      ReconciliationMatchResult.CRITICAL_DISCREPANCY,
    );
    expect(unknownStatus.entry.category).toBe('unknownStatusRows');
  });

  it('flags missing COMPLETED and UNKNOWN payments without triggering auto-refund, while ignoring missing FAILED/REFUNDED', () => {
    const missing = classifyMissingInternalPayments(
      [
        makePayment({ id: 1n, status: PaymentStatus.COMPLETED }),
        makePayment({ id: 2n, status: PaymentStatus.UNKNOWN }),
        makePayment({ id: 3n, status: PaymentStatus.FAILED }),
        makePayment({ id: 4n, status: PaymentStatus.REFUNDED }),
        makePayment({ id: 5n, status: PaymentStatus.COMPLETED }),
      ],
      new Set([5n]),
      BillerProtocol.REST_SYNC,
    );

    expect(missing).toHaveLength(2);
    expect(missing[0]).toMatchObject({
      paymentId: 1n,
      matchResult: ReconciliationMatchResult.MISSING_IN_BILLER,
      resolutionAction: 'SUPPORT_REVIEW_MISSING_IN_SETTLEMENT',
    });
    expect(missing[1]).toMatchObject({
      paymentId: 2n,
      matchResult: ReconciliationMatchResult.MISSING_IN_BILLER,
      resolutionAction: 'AWAITING_BILLER_CONFIRMATION_NO_AUTO_REFUND',
    });
  });

  it('computes exact-decimal report totals and discrepancy counts accurately', () => {
    const summary = buildReconciliationSummary(
      [
        {
          paymentId: 1n,
          billerTransactionRef: 'EC-1',
          billerStatus: 'PAID',
          internalStatus: PaymentStatus.COMPLETED,
          billerAmount: '0.10',
          internalAmount: '0.10',
          matchResult: ReconciliationMatchResult.RECONCILED,
          resolutionAction: null,
          category: 'reconciled',
        },
        {
          paymentId: 2n,
          billerTransactionRef: 'EC-2',
          billerStatus: 'PAID',
          internalStatus: PaymentStatus.UNKNOWN,
          billerAmount: '0.20',
          internalAmount: '0.20',
          matchResult: ReconciliationMatchResult.RECONCILED_LATE,
          resolutionAction: 'PAYMENT_SETTLED_VIA_RECONCILIATION',
          category: 'reconciledLate',
        },
        {
          paymentId: 3n,
          billerTransactionRef: 'EC-3',
          billerStatus: 'PAID',
          internalStatus: PaymentStatus.FAILED,
          billerAmount: '350.00',
          internalAmount: '350.00',
          matchResult: ReconciliationMatchResult.CRITICAL_DISCREPANCY,
          resolutionAction: 'SUPPORT_REVIEW_PAID_VS_FAILED_MISMATCH',
          category: 'criticalDiscrepancies',
        },
      ],
      {
        billerId: 10n,
        billerCode: 'ELECTROCO',
        businessDate: new Date('2026-12-12T00:00:00.000Z'),
        fileName: 'electroco-2026-12-12.csv',
        fileChecksum: 'abc123',
      },
    );

    expect(summary.totalRecords).toBe(3);
    expect(summary.matchedRecords).toBe(2);
    expect(summary.discrepancyRecords).toBe(1);
    expect(summary.summaryJson.currency).toBe('EGP');
    expect(summary.summaryJson.totalBillerAmount).toBe('350.30');
    expect(summary.summaryJson.totalMatchedAmount).toBe('0.30');
    expect(summary.summaryJson.totalDiscrepancyBillerAmount).toBe('350.00');
    expect(summary.summaryJson.breakdown).toMatchObject({
      reconciled: 1,
      reconciledLate: 1,
      criticalDiscrepancies: 1,
    });
  });
});
