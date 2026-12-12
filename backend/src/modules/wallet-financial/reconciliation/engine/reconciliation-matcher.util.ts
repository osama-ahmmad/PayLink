import {
  BillerProtocol,
  PaymentStatus,
  ReconciliationMatchResult,
} from '../../../../common/enums/domain.enums.js';
import type { DecimalAmountString } from '../../../../common/types/shared-contracts.interface.js';
import { sumMoneyAmounts } from '../../../../common/utils/serialization.util.js';
import { Prisma } from '../../../../generated/prisma/client.js';
import type { ReconciliationPaymentSnapshot } from '../../../payment-processing/payments/payments.service.js';
import type { ReconciliationReportSummaryJson } from '../dto/reconciliation.dto.js';
import type { NormalizedSettlementRecord } from '../interfaces/reconciliation-contracts.interface.js';

export type ReconciliationBreakdownCategory =
  | 'reconciled'
  | 'reconciledLate'
  | 'reconciledRefunded'
  | 'criticalDiscrepancies'
  | 'amountMismatches'
  | 'missingInBiller'
  | 'duplicateRows'
  | 'unexpectedRecords'
  | 'unknownStatusRows';

export interface ClassifiedReconciliationEntry {
  readonly paymentId: bigint | null;
  readonly billerTransactionRef: string;
  readonly billerStatus: string;
  readonly internalStatus: PaymentStatus | null;
  readonly billerAmount: DecimalAmountString;
  readonly internalAmount: DecimalAmountString | null;
  readonly matchResult: ReconciliationMatchResult;
  readonly resolutionAction: string | null;
  readonly category: ReconciliationBreakdownCategory;
}

export interface PaymentResolutionDirective {
  readonly paymentId: bigint;
  readonly outcome: 'PAID' | 'REJECTED';
  readonly externalTransactionReference: string;
  readonly reason: string;
}

export interface MatchClassificationOutcome {
  readonly entry: ClassifiedReconciliationEntry;
  readonly resolutionDirective?: PaymentResolutionDirective;
}

export interface PaymentLookupIndex {
  readonly byPaymentRef: ReadonlyMap<string, ReconciliationPaymentSnapshot>;
  readonly byExternalRef: ReadonlyMap<
    string,
    readonly ReconciliationPaymentSnapshot[]
  >;
}

export const DISCREPANCY_MATCH_RESULTS: readonly ReconciliationMatchResult[] = [
  ReconciliationMatchResult.CRITICAL_DISCREPANCY,
  ReconciliationMatchResult.AMOUNT_MISMATCH,
  ReconciliationMatchResult.MISSING_IN_BILLER,
];

export const MATCHED_RESULTS = new Set<ReconciliationMatchResult>([
  ReconciliationMatchResult.RECONCILED,
  ReconciliationMatchResult.RECONCILED_LATE,
  ReconciliationMatchResult.RECONCILED_REFUNDED,
]);

export function normalizeMatchingKey(value: string): string {
  return value.trim();
}

export function buildPaymentLookupIndex(
  payments: readonly ReconciliationPaymentSnapshot[],
): PaymentLookupIndex {
  const byPaymentRef = new Map<string, ReconciliationPaymentSnapshot>();
  const byExternalRef = new Map<string, ReconciliationPaymentSnapshot[]>();

  for (const payment of payments) {
    byPaymentRef.set(normalizeMatchingKey(payment.paymentReference), payment);
    if (payment.externalTransactionReference) {
      const key = normalizeMatchingKey(payment.externalTransactionReference);
      const bucket = byExternalRef.get(key) ?? [];
      bucket.push(payment);
      byExternalRef.set(key, bucket);
    }
  }

  return { byPaymentRef, byExternalRef };
}

export function matchSettlementRecordToPayment(
  record: NormalizedSettlementRecord,
  index: PaymentLookupIndex,
): {
  payment: ReconciliationPaymentSnapshot | null;
  ambiguousExternalRef: boolean;
} {
  if (record.paymentReference) {
    const direct = index.byPaymentRef.get(
      normalizeMatchingKey(record.paymentReference),
    );
    if (direct) {
      return { payment: direct, ambiguousExternalRef: false };
    }
  }

  const extCandidates =
    index.byExternalRef.get(
      normalizeMatchingKey(record.billerTransactionRef),
    ) ?? [];
  if (extCandidates.length === 1) {
    return { payment: extCandidates[0], ambiguousExternalRef: false };
  }
  if (extCandidates.length > 1) {
    return { payment: null, ambiguousExternalRef: true };
  }

  return { payment: null, ambiguousExternalRef: false };
}

export function areMoneyAmountsExactEqual(
  left: DecimalAmountString,
  right: DecimalAmountString,
): boolean {
  return new Prisma.Decimal(left).eq(new Prisma.Decimal(right));
}

/**
 * Pure deterministic classification function for a matched settlement row and
 * internal payment snapshot. Emits an optional `resolutionDirective` ONLY when
 * authoritative settlement evidence permits resolving `UNKNOWN` (or `BATCH_CSV`
 * `SENT_TO_BILLER`) with exact amount equality.
 */
export function classifyMatchedSettlementRecord(
  record: NormalizedSettlementRecord,
  payment: ReconciliationPaymentSnapshot,
  billerProtocol: BillerProtocol,
): MatchClassificationOutcome {
  if (record.normalizedStatus === 'UNKNOWN_STATUS') {
    return {
      entry: {
        paymentId: payment.id,
        billerTransactionRef: record.billerTransactionRef,
        billerStatus: record.rawBillerStatus,
        internalStatus: payment.status,
        billerAmount: record.amount,
        internalAmount: payment.billAmount,
        matchResult: ReconciliationMatchResult.CRITICAL_DISCREPANCY,
        resolutionAction: 'SUPPORT_REVIEW_UNKNOWN_BILLER_STATUS',
        category: 'unknownStatusRows',
      },
    };
  }

  const amountsEqual = areMoneyAmountsExactEqual(
    record.amount,
    payment.billAmount,
  );

  if (record.normalizedStatus === 'PAID') {
    if (payment.status === PaymentStatus.COMPLETED) {
      if (!amountsEqual) {
        return {
          entry: {
            paymentId: payment.id,
            billerTransactionRef: record.billerTransactionRef,
            billerStatus: record.rawBillerStatus,
            internalStatus: payment.status,
            billerAmount: record.amount,
            internalAmount: payment.billAmount,
            matchResult: ReconciliationMatchResult.AMOUNT_MISMATCH,
            resolutionAction: 'SUPPORT_REVIEW_AMOUNT_MISMATCH',
            category: 'amountMismatches',
          },
        };
      }
      return {
        entry: {
          paymentId: payment.id,
          billerTransactionRef: record.billerTransactionRef,
          billerStatus: record.rawBillerStatus,
          internalStatus: payment.status,
          billerAmount: record.amount,
          internalAmount: payment.billAmount,
          matchResult: ReconciliationMatchResult.RECONCILED,
          resolutionAction: null,
          category: 'reconciled',
        },
      };
    }

    // Hard Case #7: Settlement says PAID while PayLink says FAILED / REFUNDED / REJECTED
    if (
      payment.status === PaymentStatus.FAILED ||
      payment.status === PaymentStatus.REFUNDED ||
      payment.status === PaymentStatus.REJECTED
    ) {
      return {
        entry: {
          paymentId: payment.id,
          billerTransactionRef: record.billerTransactionRef,
          billerStatus: record.rawBillerStatus,
          internalStatus: payment.status,
          billerAmount: record.amount,
          internalAmount: payment.billAmount,
          matchResult: ReconciliationMatchResult.CRITICAL_DISCREPANCY,
          resolutionAction: amountsEqual
            ? 'SUPPORT_REVIEW_PAID_VS_FAILED_MISMATCH'
            : 'SUPPORT_REVIEW_PAID_VS_FAILED_AND_AMOUNT_MISMATCH',
          category: 'criticalDiscrepancies',
        },
      };
    }

    const canResolvePending =
      payment.status === PaymentStatus.UNKNOWN ||
      (payment.status === PaymentStatus.SENT_TO_BILLER &&
        billerProtocol === BillerProtocol.BATCH_CSV);

    if (canResolvePending) {
      if (!amountsEqual) {
        return {
          entry: {
            paymentId: payment.id,
            billerTransactionRef: record.billerTransactionRef,
            billerStatus: record.rawBillerStatus,
            internalStatus: payment.status,
            billerAmount: record.amount,
            internalAmount: payment.billAmount,
            matchResult: ReconciliationMatchResult.AMOUNT_MISMATCH,
            resolutionAction: 'SUPPORT_REVIEW_AMOUNT_MISMATCH_ON_PENDING_PAYMENT',
            category: 'amountMismatches',
          },
        };
      }

      return {
        entry: {
          paymentId: payment.id,
          billerTransactionRef: record.billerTransactionRef,
          billerStatus: record.rawBillerStatus,
          internalStatus: payment.status,
          billerAmount: record.amount,
          internalAmount: payment.billAmount,
          matchResult: ReconciliationMatchResult.RECONCILED_LATE,
          resolutionAction: 'PAYMENT_SETTLED_VIA_RECONCILIATION',
          category: 'reconciledLate',
        },
        resolutionDirective: {
          paymentId: payment.id,
          outcome: 'PAID',
          externalTransactionReference: record.billerTransactionRef,
          reason: `Authoritative settlement file confirmed PAID (ref: ${record.billerTransactionRef})`,
        },
      };
    }

    return {
      entry: {
        paymentId: payment.id,
        billerTransactionRef: record.billerTransactionRef,
        billerStatus: record.rawBillerStatus,
        internalStatus: payment.status,
        billerAmount: record.amount,
        internalAmount: payment.billAmount,
        matchResult: ReconciliationMatchResult.CRITICAL_DISCREPANCY,
        resolutionAction: 'SUPPORT_REVIEW_UNEXPECTED_INTERNAL_STATUS',
        category: 'criticalDiscrepancies',
      },
    };
  }

  if (record.normalizedStatus === 'FAILED') {
    if (
      payment.status === PaymentStatus.FAILED ||
      payment.status === PaymentStatus.REFUNDED ||
      payment.status === PaymentStatus.REJECTED
    ) {
      if (!amountsEqual) {
        return {
          entry: {
            paymentId: payment.id,
            billerTransactionRef: record.billerTransactionRef,
            billerStatus: record.rawBillerStatus,
            internalStatus: payment.status,
            billerAmount: record.amount,
            internalAmount: payment.billAmount,
            matchResult: ReconciliationMatchResult.AMOUNT_MISMATCH,
            resolutionAction: 'SUPPORT_REVIEW_AMOUNT_MISMATCH',
            category: 'amountMismatches',
          },
        };
      }
      return {
        entry: {
          paymentId: payment.id,
          billerTransactionRef: record.billerTransactionRef,
          billerStatus: record.rawBillerStatus,
          internalStatus: payment.status,
          billerAmount: record.amount,
          internalAmount: payment.billAmount,
          matchResult: ReconciliationMatchResult.RECONCILED,
          resolutionAction: 'CONFIRMED_FAILED_MATCH',
          category: 'reconciled',
        },
      };
    }

    if (payment.status === PaymentStatus.COMPLETED) {
      return {
        entry: {
          paymentId: payment.id,
          billerTransactionRef: record.billerTransactionRef,
          billerStatus: record.rawBillerStatus,
          internalStatus: payment.status,
          billerAmount: record.amount,
          internalAmount: payment.billAmount,
          matchResult: ReconciliationMatchResult.CRITICAL_DISCREPANCY,
          resolutionAction: 'SUPPORT_REVIEW_FAILED_VS_COMPLETED_MISMATCH',
          category: 'criticalDiscrepancies',
        },
      };
    }

    const canResolvePending =
      payment.status === PaymentStatus.UNKNOWN ||
      (payment.status === PaymentStatus.SENT_TO_BILLER &&
        billerProtocol === BillerProtocol.BATCH_CSV);

    if (canResolvePending) {
      if (!amountsEqual) {
        return {
          entry: {
            paymentId: payment.id,
            billerTransactionRef: record.billerTransactionRef,
            billerStatus: record.rawBillerStatus,
            internalStatus: payment.status,
            billerAmount: record.amount,
            internalAmount: payment.billAmount,
            matchResult: ReconciliationMatchResult.AMOUNT_MISMATCH,
            resolutionAction: 'SUPPORT_REVIEW_AMOUNT_MISMATCH_ON_PENDING_PAYMENT',
            category: 'amountMismatches',
          },
        };
      }

      return {
        entry: {
          paymentId: payment.id,
          billerTransactionRef: record.billerTransactionRef,
          billerStatus: record.rawBillerStatus,
          internalStatus: payment.status,
          billerAmount: record.amount,
          internalAmount: payment.billAmount,
          matchResult: ReconciliationMatchResult.RECONCILED_REFUNDED,
          resolutionAction: 'PAYMENT_REFUNDED_VIA_RECONCILIATION',
          category: 'reconciledRefunded',
        },
        resolutionDirective: {
          paymentId: payment.id,
          outcome: 'REJECTED',
          externalTransactionReference: record.billerTransactionRef,
          reason: `Authoritative settlement file confirmed ${record.rawBillerStatus} (ref: ${record.billerTransactionRef})`,
        },
      };
    }
  }

  // REVERSED status from biller
  if (
    (payment.status === PaymentStatus.REFUNDED ||
      payment.status === PaymentStatus.FAILED) &&
    amountsEqual
  ) {
    return {
      entry: {
        paymentId: payment.id,
        billerTransactionRef: record.billerTransactionRef,
        billerStatus: record.rawBillerStatus,
        internalStatus: payment.status,
        billerAmount: record.amount,
        internalAmount: payment.billAmount,
        matchResult: ReconciliationMatchResult.RECONCILED,
        resolutionAction: 'CONFIRMED_REVERSAL_MATCH',
        category: 'reconciled',
      },
    };
  }

  return {
    entry: {
      paymentId: payment.id,
      billerTransactionRef: record.billerTransactionRef,
      billerStatus: record.rawBillerStatus,
      internalStatus: payment.status,
      billerAmount: record.amount,
      internalAmount: payment.billAmount,
      matchResult: ReconciliationMatchResult.CRITICAL_DISCREPANCY,
      resolutionAction: 'SUPPORT_REVIEW_BILLER_REVERSAL',
      category: 'criticalDiscrepancies',
    },
  };
}

/**
 * Identifies internal PayLink payments expected on `businessDate` that were
 * omitted from the biller's settlement file.
 *
 * SAFETY INVARIANT (Brief §2.5): Never automatically refunds `UNKNOWN` merely
 * because a settlement record has not arrived; flags `MISSING_IN_BILLER` with
 * `AWAITING_BILLER_CONFIRMATION_NO_AUTO_REFUND` instead.
 */
export function classifyMissingInternalPayments(
  payments: readonly ReconciliationPaymentSnapshot[],
  matchedPaymentIds: ReadonlySet<bigint>,
  billerProtocol: BillerProtocol,
): ClassifiedReconciliationEntry[] {
  const missingEntries: ClassifiedReconciliationEntry[] = [];

  for (const payment of payments) {
    if (matchedPaymentIds.has(payment.id)) {
      continue;
    }

    const expectedInSettlement =
      payment.status === PaymentStatus.COMPLETED ||
      payment.status === PaymentStatus.UNKNOWN ||
      (payment.status === PaymentStatus.SENT_TO_BILLER &&
        billerProtocol === BillerProtocol.BATCH_CSV);

    if (!expectedInSettlement) {
      continue;
    }

    missingEntries.push({
      paymentId: payment.id,
      billerTransactionRef:
        payment.externalTransactionReference ?? payment.paymentReference,
      billerStatus: 'MISSING_IN_SETTLEMENT_FILE',
      internalStatus: payment.status,
      billerAmount: '0.00',
      internalAmount: payment.billAmount,
      matchResult: ReconciliationMatchResult.MISSING_IN_BILLER,
      resolutionAction:
        payment.status === PaymentStatus.UNKNOWN
          ? 'AWAITING_BILLER_CONFIRMATION_NO_AUTO_REFUND'
          : 'SUPPORT_REVIEW_MISSING_IN_SETTLEMENT',
      category: 'missingInBiller',
    });
  }

  return missingEntries;
}

/**
 * Computes exact-decimal report totals and discrepancy counts using
 * `Prisma.Decimal` (`sumMoneyAmounts`) — zero floating-point arithmetic.
 */
export function buildReconciliationSummary(
  entries: readonly ClassifiedReconciliationEntry[],
  meta: {
    billerId: bigint;
    billerCode: string;
    businessDate: Date;
    fileName: string;
    fileChecksum: string;
  },
): {
  totalRecords: number;
  matchedRecords: number;
  discrepancyRecords: number;
  summaryJson: ReconciliationReportSummaryJson;
} {
  const breakdown = {
    reconciled: 0,
    reconciledLate: 0,
    reconciledRefunded: 0,
    criticalDiscrepancies: 0,
    amountMismatches: 0,
    missingInBiller: 0,
    duplicateRows: 0,
    unexpectedRecords: 0,
    unknownStatusRows: 0,
  };

  const matchedEntries: ClassifiedReconciliationEntry[] = [];
  const discrepancyEntries: ClassifiedReconciliationEntry[] = [];

  for (const entry of entries) {
    breakdown[entry.category] += 1;
    if (MATCHED_RESULTS.has(entry.matchResult)) {
      matchedEntries.push(entry);
    } else {
      discrepancyEntries.push(entry);
    }
  }

  const totalBillerAmount =
    entries.length > 0
      ? sumMoneyAmounts(...entries.map((entry) => entry.billerAmount))
      : '0.00';
  const totalMatchedAmount =
    matchedEntries.length > 0
      ? sumMoneyAmounts(...matchedEntries.map((entry) => entry.billerAmount))
      : '0.00';
  const totalDiscrepancyBillerAmount =
    discrepancyEntries.length > 0
      ? sumMoneyAmounts(
          ...discrepancyEntries.map((entry) => entry.billerAmount),
        )
      : '0.00';

  return {
    totalRecords: entries.length,
    matchedRecords: matchedEntries.length,
    discrepancyRecords: discrepancyEntries.length,
    summaryJson: {
      currency: 'EGP',
      billerId: meta.billerId.toString(),
      billerCode: meta.billerCode,
      businessDate: meta.businessDate.toISOString().slice(0, 10),
      fileName: meta.fileName,
      fileChecksum: meta.fileChecksum,
      totalBillerAmount,
      totalMatchedAmount,
      totalDiscrepancyBillerAmount,
      breakdown,
    },
  };
}
