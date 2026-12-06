import type {
  EntrySide,
  JournalTransactionType,
} from '../../../../common/enums/domain.enums.js';
import type { DecimalAmountString } from '../../../../common/types/shared-contracts.interface.js';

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
}

export interface DerivedWalletBalance {
  readonly walletId: bigint;
  readonly currency: string;
  readonly availableBalance: DecimalAmountString;
  readonly heldBalance: DecimalAmountString;
}
