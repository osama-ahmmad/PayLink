/**
 * Centralized negative payloads and expected PostgreSQL error patterns
 * for CHECK constraint and immutability trigger verification suites.
 */

export const CHECK_CONSTRAINT_TEST_DATA = {
  kycSelfReview: {
    documentType: 'NATIONAL_ID',
    documentReference: 'ID-SELF',
    status: 'APPROVED',
    expectedConstraint: /kyc_submissions_reviewer_rule_chk/i,
  },
  limitBoundsInverted: {
    verificationTier: 'BASIC',
    dailyLimit: '5000.00',
    minSinglePayment: '100.00',
    maxSinglePayment: '50.00',
    expectedConstraint: /limit_configurations_bounds_chk/i,
  },
  auditMissingHumanActor: {
    actorType: 'ADMIN',
    action: 'MISSING_ACTOR_TEST',
    entityType: 'Wallet',
    expectedConstraint: /audit_logs_actor_user_chk/i,
  },
  ledgerAccountBucketMismatch: {
    currency: 'EGP',
    expectedConstraint: /ledger_accounts_wallet_bucket_chk/i,
  },
  journalDualSource: {
    transactionType: 'PAYMENT_HOLD',
    expectedConstraint: /journal_transactions_single_source_chk/i,
  },
  ledgerEntryNonPositive: {
    zeroAmount: '0.00',
    negativeAmount: '-10.00',
    expectedConstraint: /ledger_entries_positive_amount_chk/i,
  },
  fundingSelfTransfer: {
    transactionType: 'AGENT_CASH',
    amount: '100.00',
    expectedConstraint: /wallet_funding_transactions_source_wallet_chk/i,
  },
  billInquiryTotalMismatch: {
    billReference: 'MTR-1',
    outstandingAmount: '100.00',
    feeAmount: '2.50',
    invalidTotalDue: '105.00',
    expectedConstraint: /bill_inquiries_amounts_chk/i,
  },
  paymentTotalMismatch: {
    billReference: 'MTR-1',
    billAmount: '100.00',
    serviceFee: '2.50',
    agentCommission: '0.00',
    invalidTotalAmount: '999.00',
    expectedConstraint: /payments_amounts_chk/i,
  },
  refundNonPositive: {
    invalidAmount: '0.00',
    reason: 'Invalid zero refund',
    expectedConstraint: /refund_transactions_positive_amount_chk/i,
  },
  promotionInvertedWindow: {
    promoFeeOverride: '0.00',
    expectedConstraint: /promotions_window_chk/i,
  },
} as const;

export const IMMUTABILITY_ERROR_PATTERNS = {
  financialImmutability: /Financial immutability violation/i,
  auditImmutability: /Audit immutability violation/i,
  primaryKeyImmutability: /Primary-key update violation/i,
  foreignKeyRestrict: /foreign key constraint/i,
  activeRefundUnique: /refund_transactions_active_payment_uidx|Unique constraint/i,
} as const;
