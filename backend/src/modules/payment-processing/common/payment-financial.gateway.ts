import { Injectable } from '@nestjs/common';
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

  lockWalletsForUpdate?(
    walletIds: readonly bigint[],
    tx: PrismaTransactionClient,
  ): Promise<void>;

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

  lockWalletsForUpdate(
    walletIds: readonly bigint[],
    tx: PrismaTransactionClient,
  ): Promise<void> {
    return this.ledgerService.lockWalletsForUpdate(walletIds, tx);
  }

  async holdFunds(
    input: HoldPaymentFundsInput,
    tx: PrismaTransactionClient,
  ): Promise<FinancialPostingResult> {
    const result = await this.ledgerService.holdFundsForPayment(
      {
        paymentId: input.paymentId,
        payerWalletId: input.payerWalletId,
        totalAmount: input.totalAmount,
        referenceNumber: `HOLD-${input.paymentReference}`,
        correlationId: input.paymentReference,
      },
      tx,
    );
    return { journalReference: result.journal.referenceNumber };
  }

  async settleHold(
    input: SettlePaymentHoldInput,
    tx: PrismaTransactionClient,
  ): Promise<FinancialPostingResult> {
    const result = await this.ledgerService.settlePaymentHold(
      {
        paymentId: input.paymentId,
        payerWalletId: input.payerWalletId,
        billAmount: input.billAmount,
        serviceFee: input.serviceFee,
        agentWalletId: input.agentWalletId,
        agentCommission: input.agentCommission,
        referenceNumber: `SETTLE-${input.paymentReference}`,
        commissionReferenceNumber: `COMM-${input.paymentReference}`,
        correlationId: input.paymentReference,
      },
      tx,
    );
    return { journalReference: result.settlementJournal.referenceNumber };
  }

  async releaseHold(
    input: ReleasePaymentHoldInput,
    tx: PrismaTransactionClient,
  ): Promise<FinancialPostingResult> {
    const result = await this.ledgerService.releasePaymentHold(
      {
        paymentId: input.paymentId,
        payerWalletId: input.payerWalletId,
        totalAmount: input.totalAmount,
        referenceNumber: `RELEASE-${input.paymentReference}`,
        reason: input.reason,
        correlationId: input.paymentReference,
      },
      tx,
    );
    return { journalReference: result.journal.referenceNumber };
  }

  async postCompletedPaymentRefund(
    input: PostCompletedPaymentRefundInput,
    tx: PrismaTransactionClient,
  ): Promise<FinancialPostingResult> {
    const result = await this.ledgerService.postCompletedPaymentRefund(
      {
        refundTransactionId: input.refundTransactionId,
        recipientWalletId: input.payerWalletId,
        refundAmount: input.refundAmount,
        referenceNumber: `REFUND-PAY-${input.paymentId.toString()}`,
        reason: input.reason,
        correlationId: input.paymentReference,
      },
      tx,
    );
    return { journalReference: result.journal.referenceNumber };
  }
}
