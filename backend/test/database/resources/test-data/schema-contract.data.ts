/**
 * Centralized PostgreSQL schema contract test data for PayLink.
 *
 * Single source of truth shared by static migration unit tests and live
 * PostgreSQL E2E metadata verification suites.
 */

export const EXPECTED_APPLIED_MIGRATIONS = [
  '20261206204110_init_paylink_schema',
  '20261207120000_financial_ledger_immutability_triggers',
  '20261211223000_active_refund_unique_index',
  '20261211235500_audit_logs_immutability_trigger',
] as const;

export const EXPECTED_DOMAIN_TABLES = [
  'agent_payment_approvals',
  'audit_logs',
  'bill_inquiries',
  'biller_service_schemas',
  'billers',
  'dispute_tickets',
  'fee_configurations',
  'journal_transactions',
  'kyc_submissions',
  'ledger_accounts',
  'ledger_entries',
  'limit_configurations',
  'notifications',
  'outbox_events',
  'payment_callbacks',
  'payment_state_history',
  'payments',
  'promotions',
  'reconciliation_entries',
  'reconciliation_reports',
  'refund_transactions',
  'settlement_files',
  'users',
  'wallet_funding_transactions',
  'wallets',
] as const;

export const EXPECTED_ENUM_COUNT = 29;

export const EXPECTED_FOREIGN_KEY_SUMMARY = {
  totalCount: 39,
  restrictCount: 38,
  setNullCount: 1,
  cascadeCount: 0,
  setNullConstraint: {
    table_name: 'notifications',
    conname: 'notifications_outbox_event_id_fkey',
  },
} as const;

export const EXPECTED_CHECK_CONSTRAINTS = [
  'audit_logs_actor_user_chk',
  'bill_inquiries_amounts_chk',
  'journal_transactions_single_source_chk',
  'kyc_submissions_reviewer_rule_chk',
  'ledger_accounts_wallet_bucket_chk',
  'ledger_entries_positive_amount_chk',
  'limit_configurations_bounds_chk',
  'payments_amounts_chk',
  'promotions_window_chk',
  'refund_transactions_positive_amount_chk',
  'wallet_funding_transactions_source_wallet_chk',
] as const;

export const EXPECTED_TRIGGERS = [
  {
    tableName: 'audit_logs',
    triggerName: 'trg_audit_logs_immutable',
    events: ['DELETE', 'UPDATE'],
  },
  {
    tableName: 'fee_configurations',
    triggerName: 'trg_fee_configurations_pk_immutable',
    events: ['UPDATE'],
  },
  {
    tableName: 'journal_transactions',
    triggerName: 'trg_journal_transactions_immutable',
    events: ['DELETE', 'UPDATE'],
  },
  {
    tableName: 'ledger_accounts',
    triggerName: 'trg_ledger_accounts_pk_immutable',
    events: ['UPDATE'],
  },
  {
    tableName: 'ledger_entries',
    triggerName: 'trg_ledger_entries_immutable',
    events: ['DELETE', 'UPDATE'],
  },
  {
    tableName: 'wallet_funding_transactions',
    triggerName: 'trg_wallet_funding_transactions_immutable',
    events: ['DELETE', 'UPDATE'],
  },
  {
    tableName: 'wallets',
    triggerName: 'trg_wallets_pk_immutable',
    events: ['UPDATE'],
  },
] as const;

export const EXPECTED_PARTIAL_UNIQUE_INDEXES = [
  {
    indexname: 'refund_transactions_active_payment_uidx',
    tablename: 'refund_transactions',
  },
] as const;

export const EXPECTED_HOT_QUERY_INDEXES = {
  ledgerEntriesByAccountCreatedAt:
    'ledger_entries_ledger_account_id_created_at_idx',
  paymentsByPayerWalletCreatedAt: 'payments_payer_wallet_id_created_at_idx',
} as const;
