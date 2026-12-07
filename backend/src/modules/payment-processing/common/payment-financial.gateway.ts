import { Injectable, NotImplementedException } from '@nestjs/common';
import type { DecimalAmountString } from '../../../common/types/shared-contracts.interface.js';
import type { PrismaTransactionClient } from '../../../prisma/prisma.types.js';
import { FeesService } from '../../wallet-financial/fees/fees.service.js';
import type { FeeBreakdown } from '../../wallet-financial/fees/interfaces/fee-strategy.interface.js';
import type { DerivedWalletBalance } from '../../wallet-financial/ledger/interfaces/ledger-posting.interface.js';
import { LedgerService } from '../../wallet-financial/ledger/ledger.service.js';

export const PAYMENT_FINANCIAL_GATEWAY = Symbol('PAYMENT_FINANCIAL_GATEWAY');

export interface HoldPaymentFundsInput {
  readonly paymentId: bigint;
  readonly paymentReference: string;
  readonly idempotencyKey: string;
  readonly payerWalletId: bigint;
  readonly totalAmount: DecimalAmountString;
}

export interface SettlePaymentHoldInput {
  readonly paymentId: bigint;
  readonly paymentReference: string;
  readonly payerWalletId: bigint;
  readonly agentWalletId: bigint | null;
  readonly billerId: bigint;
  readonly billAmount: DecimalAmountString;
  readonly serviceFee: DecimalAmountString;
  readonly agentCommission: DecimalAmountString;
  readonly totalAmount: DecimalAmountString;
}

export interface ReleasePaymentHoldInput {
  readonly paymentId: bigint;
  readonly paymentReference: string;
  readonly payerWalletId: bigint;
  readonly totalAmount: DecimalAmountString;
  readonly reason: string;
}

export interface PostCompletedPaymentRefundInput {
  readonly refundTransactionId: bigint;
  readonly paymentId: bigint;
  readonly paymentReference: string;
  readonly payerWalletId: bigint;
  readonly refundAmount: DecimalAmountString;
  readonly retainedServiceFee: DecimalAmountString;
  readonly retainedAgentCommission: DecimalAmountString;
  readonly reason: string;
}

export interface FinancialPostingResult {
  readonly journalReference: string;
}

/**
 * Hexagonal port consumed by Group 4 (Payment Processing) to coordinate with
 * Group 3 (Wallet & Financial Management — Mohammed).
 *
 * Strict boundary rules:
 * - Payment Processing NEVER writes directly to `wallets`, `ledger_accounts`,
 *   `journal_transactions`, `ledger_entries`, or `wallet_funding_transactions`.
 * - Payment Processing NEVER calculates fees or constructs ledger entries
 *   directly; `FeesService` and `LedgerService` remain the authoritative
 *   sources of truth.
 * - Missing high-level Ledger/Wallet posting contracts (`holdFunds`, `settleHold`,
 *   `releaseHold`, `postCompletedPaymentRefund`) are tracked for Mohammed's sprint
 *   and must never be faked as successful.
 */
export interface PaymentFinancialGateway {
  calculateFeeBreakdown(
    billerId: bigint,
    billAmount: DecimalAmountString,
    isAgentAssisted: boolean,
  ): Promise<FeeBreakdown>;

  computeWalletBalance(
    walletId: bigint,
    tx?: PrismaTransactionClient,
  ): Promise<DerivedWalletBalance>;

  holdFunds(
    input: HoldPaymentFundsInput,
    tx: PrismaTransactionClient,
  ): Promise<FinancialPostingResult>;

  settleHold(
    input: SettlePaymentHoldInput,
    tx: PrismaTransactionClient,
  ): Promise<FinancialPostingResult>;

  releaseHold(
    input: ReleasePaymentHoldInput,
    tx: PrismaTransactionClient,
  ): Promise<FinancialPostingResult>;

  postCompletedPaymentRefund(
    input: PostCompletedPaymentRefundInput,
    tx: PrismaTransactionClient,
  ): Promise<FinancialPostingResult>;
}

@Injectable()
export class DefaultPaymentFinancialGateway implements PaymentFinancialGateway {
  constructor(
    private readonly feesService: FeesService,
    private readonly ledgerService: LedgerService,
  ) {}

  calculateFeeBreakdown(
    billerId: bigint,
    billAmount: DecimalAmountString,
    isAgentAssisted: boolean,
  ): Promise<FeeBreakdown> {
    return this.feesService.calculateFeeBreakdown(
      billerId,
      billAmount,
      isAgentAssisted,
    );
  }

  computeWalletBalance(
    walletId: bigint,
    tx?: PrismaTransactionClient,
  ): Promise<DerivedWalletBalance> {
    return this.ledgerService.computeWalletBalance(walletId, tx);
  }

  holdFunds(
    _input: HoldPaymentFundsInput,
    _tx: PrismaTransactionClient,
  ): Promise<FinancialPostingResult> {
    return Promise.reject(
      new NotImplementedException(
        'Wallet/Financial contract for PAYMENT_HOLD (holdFunds) is pending Group 3 (Wallet & Financial) implementation',
      ),
    );
  }

  settleHold(
    _input: SettlePaymentHoldInput,
    _tx: PrismaTransactionClient,
  ): Promise<FinancialPostingResult> {
    return Promise.reject(
      new NotImplementedException(
        'Wallet/Financial contract for PAYMENT_SETTLEMENT / FEE_INCOME / AGENT_COMMISSION (settleHold) is pending Group 3 (Wallet & Financial) implementation',
      ),
    );
  }

  releaseHold(
    _input: ReleasePaymentHoldInput,
    _tx: PrismaTransactionClient,
  ): Promise<FinancialPostingResult> {
    return Promise.reject(
      new NotImplementedException(
        'Wallet/Financial contract for PAYMENT_HOLD_RELEASE (releaseHold) is pending Group 3 (Wallet & Financial) implementation',
      ),
    );
  }

  postCompletedPaymentRefund(
    _input: PostCompletedPaymentRefundInput,
    _tx: PrismaTransactionClient,
  ): Promise<FinancialPostingResult> {
    return Promise.reject(
      new NotImplementedException(
        'Wallet/Financial contract for DISPUTE_REFUND (postCompletedPaymentRefund) is pending Group 3 (Wallet & Financial) implementation',
      ),
    );
  }
}
