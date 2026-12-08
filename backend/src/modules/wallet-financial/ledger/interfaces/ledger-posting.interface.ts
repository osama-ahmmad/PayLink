import type {
  ActorType,
  BalanceBucket,
  EntrySide,
  JournalStatus,
  JournalTransactionType,
  LedgerAccountType,
} from '../../../../common/enums/domain.enums.js';
import type { DecimalAmountString } from '../../../../common/types/shared-contracts.interface.js';

/**
 * Approved system-level ledger account codes grounded in docs/requirements.md
 * (UC-01, UC-02, UC-03, UC-06) and DEC-05 (`balanceBucket = SYSTEM`, `walletId = NULL`).
 */
export const SystemLedgerAccountCode = {
  EXTERNAL_CARD_CLEARING: 'SYS_EXTERNAL_CARD_CLEARING',
  BILLER_SETTLEMENT_CLEARING: 'SYS_BILLER_SETTLEMENT_CLEARING',
  FEE_REVENUE: 'SYS_FEE_REVENUE',
  AGENT_COMMISSION_EXPENSE: 'SYS_AGENT_COMMISSION_EXPENSE',
  REFUND_EXPENSE: 'SYS_REFUND_EXPENSE',
} as const;

export type SystemLedgerAccountCode =
  (typeof SystemLedgerAccountCode)[keyof typeof SystemLedgerAccountCode];

/**
 * Cross-module contract for balanced double-entry journal postings (FR-05, BR-FIN-02, APR-05).
 */
export interface LedgerEntryLineInput {
  readonly ledgerAccountId: bigint;
  readonly entrySide: EntrySide;
  /** Positive exact decimal string matching DECIMAL(18, 2) (DEC-01, BR-FIN-01). */
  readonly amount: DecimalAmountString;
}

export interface PostJournalTransactionInput {
  readonly referenceNumber: string;
  readonly transactionType: JournalTransactionType;
  readonly description?: string;
  readonly walletFundingTransactionId?: bigint | null;
  readonly paymentId?: bigint | null;
  readonly refundTransactionId?: bigint | null;
  readonly entries: readonly LedgerEntryLineInput[];
  readonly actorUserId?: bigint | null;
  readonly actorType?: ActorType;
  readonly correlationId?: string | null;
  readonly ipAddress?: string | null;
}

export interface DerivedWalletBalance {
  readonly walletId: bigint;
  readonly currency: string;
  readonly availableBalance: DecimalAmountString;
  readonly heldBalance: DecimalAmountString;
}

export interface LedgerAccountSummary {
  readonly id: bigint;
  readonly walletId: bigint | null;
  readonly accountCode: string;
  readonly accountType: LedgerAccountType;
  readonly normalSide: EntrySide;
  readonly currency: string;
  readonly balanceBucket: BalanceBucket;
}

export interface WalletLedgerAccountsPair {
  readonly walletId: bigint;
  readonly currency: string;
  readonly availableAccount: LedgerAccountSummary;
  readonly heldAccount: LedgerAccountSummary;
}

export interface PostedLedgerEntryDto {
  readonly id: bigint;
  readonly ledgerAccountId: bigint;
  readonly accountCode: string;
  readonly balanceBucket: BalanceBucket;
  readonly entrySide: EntrySide;
  readonly amount: DecimalAmountString;
  readonly createdAt: Date;
}

export interface PostedJournalTransaction {
  readonly id: bigint;
  readonly referenceNumber: string;
  readonly transactionType: JournalTransactionType;
  readonly status: JournalStatus;
  readonly description: string | null;
  readonly walletFundingTransactionId: bigint | null;
  readonly paymentId: bigint | null;
  readonly refundTransactionId: bigint | null;
  readonly totalDebits: DecimalAmountString;
  readonly totalCredits: DecimalAmountString;
  readonly entries: readonly PostedLedgerEntryDto[];
  readonly createdAt: Date;
}

export interface WalletLedgerEntryView {
  readonly entryId: bigint;
  readonly journalTransactionId: bigint;
  readonly referenceNumber: string;
  readonly transactionType: JournalTransactionType;
  readonly journalStatus: JournalStatus;
  readonly description: string | null;
  readonly ledgerAccountId: bigint;
  readonly accountCode: string;
  readonly balanceBucket: BalanceBucket;
  readonly entrySide: EntrySide;
  readonly amount: DecimalAmountString;
  readonly currency: string;
  readonly walletFundingTransactionId: bigint | null;
  readonly paymentId: bigint | null;
  readonly refundTransactionId: bigint | null;
  readonly createdAt: Date;
}

/**
 * Public financial posting contracts consumed by Payment Processing (Osama)
 * so payments and refunds never write directly to wallet or ledger tables.
 */
export interface HoldPaymentFundsInput {
  readonly paymentId: bigint;
  readonly payerWalletId: bigint;
  readonly totalAmount: DecimalAmountString;
  readonly referenceNumber: string;
  readonly description?: string;
  readonly actorUserId?: bigint | null;
  readonly actorType?: ActorType;
  readonly correlationId?: string | null;
}

export interface SettlePaymentHoldInput {
  readonly paymentId: bigint;
  readonly payerWalletId: bigint;
  readonly billAmount: DecimalAmountString;
  readonly serviceFee: DecimalAmountString;
  readonly agentWalletId?: bigint | null;
  readonly agentCommission?: DecimalAmountString;
  readonly referenceNumber: string;
  readonly commissionReferenceNumber?: string;
  readonly description?: string;
  readonly actorUserId?: bigint | null;
  readonly actorType?: ActorType;
  readonly correlationId?: string | null;
}

export interface ReleasePaymentHoldInput {
  readonly paymentId: bigint;
  readonly payerWalletId: bigint;
  readonly totalAmount: DecimalAmountString;
  readonly referenceNumber: string;
  readonly reason?: string;
  readonly actorUserId?: bigint | null;
  readonly actorType?: ActorType;
  readonly correlationId?: string | null;
}

export interface PostDisputeRefundInput {
  readonly refundTransactionId: bigint;
  readonly recipientWalletId: bigint;
  readonly refundAmount: DecimalAmountString;
  readonly referenceNumber: string;
  readonly sourceAccountCode?:
    | typeof SystemLedgerAccountCode.BILLER_SETTLEMENT_CLEARING
    | typeof SystemLedgerAccountCode.REFUND_EXPENSE;
  readonly reason?: string;
  readonly actorUserId?: bigint | null;
  readonly actorType?: ActorType;
  readonly correlationId?: string | null;
}

export interface PaymentFinancialPostingResult {
  readonly journal: PostedJournalTransaction;
  readonly walletBalance: DerivedWalletBalance;
  readonly idempotentReplay: boolean;
}

export interface PaymentSettlementPostingResult {
  readonly settlementJournal: PostedJournalTransaction;
  readonly commissionJournal: PostedJournalTransaction | null;
  readonly payerWalletBalance: DerivedWalletBalance;
  readonly agentWalletBalance: DerivedWalletBalance | null;
  readonly idempotentReplay: boolean;
}

export interface DailyBillerOperationalSummary {
  readonly billerId: bigint;
  readonly billerCode: string;
  readonly billerName: string;
  readonly totalPayments: number;
  readonly completedCount: number;
  readonly failedCount: number;
  readonly refundedCount: number;
  readonly rejectedCount: number;
  readonly totalBillAmount: DecimalAmountString;
  readonly totalServiceFees: DecimalAmountString;
  readonly totalAgentCommissions: DecimalAmountString;
}

export interface DailyOperationalTotals {
  readonly date: string;
  readonly currency: string;
  readonly totals: {
    readonly paymentCount: number;
    readonly completedPaymentCount: number;
    readonly failedPaymentCount: number;
    readonly refundedPaymentCount: number;
    readonly rejectedPaymentCount: number;
    readonly totalPaymentVolume: DecimalAmountString;
    readonly totalFeesEarned: DecimalAmountString;
    readonly totalAgentCommissionsPaid: DecimalAmountString;
    readonly totalCardTopUps: DecimalAmountString;
    readonly totalAgentCashTopUps: DecimalAmountString;
    readonly totalDisputeRefunds: DecimalAmountString;
    readonly ledgerIntegrity: {
      readonly totalDebits: DecimalAmountString;
      readonly totalCredits: DecimalAmountString;
      readonly balanced: boolean;
    };
  };
  readonly byBiller: readonly DailyBillerOperationalSummary[];
}
