-- CreateEnum
CREATE TYPE "UserRole" AS ENUM ('CUSTOMER', 'AGENT', 'SUPPORT', 'ADMIN');

-- CreateEnum
CREATE TYPE "VerificationTier" AS ENUM ('BASIC', 'VERIFIED');

-- CreateEnum
CREATE TYPE "KycStatus" AS ENUM ('UNVERIFIED', 'PENDING_REVIEW', 'VERIFIED', 'REJECTED');

-- CreateEnum
CREATE TYPE "KycSubmissionStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED');

-- CreateEnum
CREATE TYPE "AccountStatus" AS ENUM ('ACTIVE', 'VELOCITY_BLOCKED', 'MANUALLY_BLOCKED', 'DEACTIVATED');

-- CreateEnum
CREATE TYPE "EntrySide" AS ENUM ('DEBIT', 'CREDIT');

-- CreateEnum
CREATE TYPE "LedgerAccountType" AS ENUM ('ASSET', 'LIABILITY', 'REVENUE', 'EXPENSE', 'CLEARING');

-- CreateEnum
CREATE TYPE "BalanceBucket" AS ENUM ('AVAILABLE', 'HELD', 'SYSTEM');

-- CreateEnum
CREATE TYPE "JournalTransactionType" AS ENUM ('TOP_UP_CARD', 'TOP_UP_AGENT_CASH', 'PAYMENT_HOLD', 'PAYMENT_SETTLEMENT', 'PAYMENT_HOLD_RELEASE', 'FEE_INCOME', 'AGENT_COMMISSION', 'DISPUTE_REFUND');

-- CreateEnum
CREATE TYPE "JournalStatus" AS ENUM ('POSTED', 'VOIDED');

-- CreateEnum
CREATE TYPE "WalletFundingType" AS ENUM ('SIMULATED_CARD', 'AGENT_CASH');

-- CreateEnum
CREATE TYPE "WalletFundingStatus" AS ENUM ('INITIATED', 'COMPLETED', 'FAILED');

-- CreateEnum
CREATE TYPE "BillerStatus" AS ENUM ('ACTIVE', 'DISABLED');

-- CreateEnum
CREATE TYPE "BillerProtocol" AS ENUM ('REST_SYNC', 'SOAP_XML', 'REST_ASYNC', 'BATCH_CSV');

-- CreateEnum
CREATE TYPE "BillInquiryStatus" AS ENUM ('ACTIVE', 'CONSUMED', 'EXPIRED', 'FAILED');

-- CreateEnum
CREATE TYPE "PaymentStatus" AS ENUM ('INITIATED', 'FUNDS_HELD', 'SENT_TO_BILLER', 'COMPLETED', 'FAILED', 'UNKNOWN', 'REFUNDED', 'REJECTED');

-- CreateEnum
CREATE TYPE "ActorType" AS ENUM ('CUSTOMER', 'AGENT', 'SUPPORT', 'ADMIN', 'SYSTEM', 'BILLER_CALLBACK');

-- CreateEnum
CREATE TYPE "CallbackProcessingStatus" AS ENUM ('RECEIVED', 'PROCESSED', 'DUPLICATE_IGNORED', 'FAILED', 'INVALID_SIGNATURE');

-- CreateEnum
CREATE TYPE "ApprovalStatus" AS ENUM ('PENDING', 'VERIFIED', 'EXPIRED', 'LOCKED');

-- CreateEnum
CREATE TYPE "DisputeStatus" AS ENUM ('PENDING_SUPPORT_REVIEW', 'APPROVED', 'REJECTED');

-- CreateEnum
CREATE TYPE "RefundStatus" AS ENUM ('INITIATED', 'COMPLETED', 'FAILED');

-- CreateEnum
CREATE TYPE "BillerCancellationStatus" AS ENUM ('NOT_SENT', 'SENT', 'CONFIRMED', 'REJECTED_BY_BILLER');

-- CreateEnum
CREATE TYPE "FeeType" AS ENUM ('FIXED', 'PERCENTAGE', 'TIERED');

-- CreateEnum
CREATE TYPE "NotificationChannel" AS ENUM ('SMS', 'PUSH', 'EMAIL');

-- CreateEnum
CREATE TYPE "NotificationStatus" AS ENUM ('PENDING', 'SENT', 'FAILED', 'UNDELIVERED');

-- CreateEnum
CREATE TYPE "OutboxEventStatus" AS ENUM ('PENDING', 'PUBLISHED', 'FAILED');

-- CreateEnum
CREATE TYPE "SettlementFileStatus" AS ENUM ('RECEIVED', 'PROCESSING', 'PROCESSED', 'FAILED');

-- CreateEnum
CREATE TYPE "ReconciliationReportStatus" AS ENUM ('GENERATED', 'IN_REVIEW', 'RESOLVED');

-- CreateEnum
CREATE TYPE "ReconciliationMatchResult" AS ENUM ('RECONCILED', 'RECONCILED_LATE', 'RECONCILED_REFUNDED', 'CRITICAL_DISCREPANCY', 'MISSING_IN_BILLER', 'AMOUNT_MISMATCH');

-- CreateTable
CREATE TABLE "users" (
    "id" BIGSERIAL NOT NULL,
    "email" TEXT,
    "phone_number" TEXT NOT NULL,
    "password_hash" TEXT NOT NULL,
    "full_name" TEXT NOT NULL,
    "role" "UserRole" NOT NULL DEFAULT 'CUSTOMER',
    "verification_tier" "VerificationTier" NOT NULL DEFAULT 'BASIC',
    "status" "AccountStatus" NOT NULL DEFAULT 'ACTIVE',
    "kyc_status" "KycStatus" NOT NULL DEFAULT 'UNVERIFIED',
    "velocity_blocked_until" TIMESTAMPTZ(6),
    "deleted_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "users_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "kyc_submissions" (
    "id" BIGSERIAL NOT NULL,
    "user_id" BIGINT NOT NULL,
    "reviewed_by_user_id" BIGINT,
    "document_type" TEXT NOT NULL,
    "document_reference" TEXT NOT NULL,
    "status" "KycSubmissionStatus" NOT NULL DEFAULT 'PENDING',
    "review_note" TEXT,
    "submitted_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "reviewed_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "kyc_submissions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "wallets" (
    "id" BIGSERIAL NOT NULL,
    "user_id" BIGINT NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'EGP',
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "wallets_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "limit_configurations" (
    "id" BIGSERIAL NOT NULL,
    "verification_tier" "VerificationTier" NOT NULL,
    "daily_payment_limit" DECIMAL(18,2) NOT NULL,
    "min_single_payment" DECIMAL(18,2) NOT NULL DEFAULT 5.00,
    "max_single_payment" DECIMAL(18,2) NOT NULL DEFAULT 10000.00,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "limit_configurations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ledger_accounts" (
    "id" BIGSERIAL NOT NULL,
    "wallet_id" BIGINT,
    "account_code" TEXT NOT NULL,
    "account_type" "LedgerAccountType" NOT NULL,
    "normal_side" "EntrySide" NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'EGP',
    "balance_bucket" "BalanceBucket" NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "ledger_accounts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "journal_transactions" (
    "id" BIGSERIAL NOT NULL,
    "reference_number" TEXT NOT NULL,
    "transaction_type" "JournalTransactionType" NOT NULL,
    "status" "JournalStatus" NOT NULL DEFAULT 'POSTED',
    "description" TEXT,
    "wallet_funding_transaction_id" BIGINT,
    "payment_id" BIGINT,
    "refund_transaction_id" BIGINT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "journal_transactions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ledger_entries" (
    "id" BIGSERIAL NOT NULL,
    "ledger_account_id" BIGINT NOT NULL,
    "journal_transaction_id" BIGINT NOT NULL,
    "entry_side" "EntrySide" NOT NULL,
    "amount" DECIMAL(18,2) NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ledger_entries_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "wallet_funding_transactions" (
    "id" BIGSERIAL NOT NULL,
    "wallet_id" BIGINT NOT NULL,
    "source_wallet_id" BIGINT,
    "initiated_by_user_id" BIGINT NOT NULL,
    "reference_number" TEXT NOT NULL,
    "idempotency_key" TEXT NOT NULL,
    "transaction_type" "WalletFundingType" NOT NULL,
    "amount" DECIMAL(18,2) NOT NULL,
    "status" "WalletFundingStatus" NOT NULL DEFAULT 'INITIATED',
    "external_reference" TEXT,
    "completed_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "wallet_funding_transactions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "billers" (
    "id" BIGSERIAL NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "protocol" "BillerProtocol" NOT NULL,
    "status" "BillerStatus" NOT NULL DEFAULT 'ACTIVE',
    "endpoint_config" JSONB NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "billers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "biller_service_schemas" (
    "id" BIGSERIAL NOT NULL,
    "biller_id" BIGINT NOT NULL,
    "field_name" TEXT NOT NULL,
    "field_label" TEXT NOT NULL,
    "field_type" TEXT NOT NULL,
    "is_required" BOOLEAN NOT NULL DEFAULT true,
    "validation_regex" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "biller_service_schemas_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "bill_inquiries" (
    "id" BIGSERIAL NOT NULL,
    "biller_id" BIGINT NOT NULL,
    "requested_by_user_id" BIGINT NOT NULL,
    "inquiry_reference" TEXT NOT NULL,
    "bill_reference" TEXT NOT NULL,
    "inquiry_data" JSONB NOT NULL,
    "outstanding_amount" DECIMAL(18,2) NOT NULL,
    "fee_amount" DECIMAL(18,2) NOT NULL,
    "total_due" DECIMAL(18,2) NOT NULL,
    "status" "BillInquiryStatus" NOT NULL DEFAULT 'ACTIVE',
    "expires_at" TIMESTAMPTZ(6) NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "bill_inquiries_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payments" (
    "id" BIGSERIAL NOT NULL,
    "bill_inquiry_id" BIGINT,
    "biller_id" BIGINT NOT NULL,
    "initiated_by_user_id" BIGINT NOT NULL,
    "payer_wallet_id" BIGINT NOT NULL,
    "agent_wallet_id" BIGINT,
    "idempotency_key" TEXT NOT NULL,
    "payment_reference" TEXT NOT NULL,
    "bill_reference" TEXT NOT NULL,
    "bill_amount" DECIMAL(18,2) NOT NULL,
    "service_fee" DECIMAL(18,2) NOT NULL,
    "agent_commission" DECIMAL(18,2) NOT NULL DEFAULT 0.00,
    "total_amount" DECIMAL(18,2) NOT NULL,
    "status" "PaymentStatus" NOT NULL DEFAULT 'INITIATED',
    "external_transaction_reference" TEXT,
    "retry_count" INTEGER NOT NULL DEFAULT 0,
    "next_retry_at" TIMESTAMPTZ(6),
    "completed_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "payments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payment_state_history" (
    "id" BIGSERIAL NOT NULL,
    "payment_id" BIGINT NOT NULL,
    "from_status" "PaymentStatus",
    "to_status" "PaymentStatus" NOT NULL,
    "actor_type" "ActorType" NOT NULL,
    "actor_id" BIGINT,
    "reason" TEXT,
    "changed_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "payment_state_history_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payment_callbacks" (
    "id" BIGSERIAL NOT NULL,
    "payment_id" BIGINT NOT NULL,
    "external_event_id" TEXT NOT NULL,
    "external_transaction_reference" TEXT NOT NULL,
    "event_type" TEXT NOT NULL,
    "payload" JSONB NOT NULL,
    "signature_valid" BOOLEAN NOT NULL,
    "processing_status" "CallbackProcessingStatus" NOT NULL DEFAULT 'RECEIVED',
    "received_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "processed_at" TIMESTAMPTZ(6),

    CONSTRAINT "payment_callbacks_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "agent_payment_approvals" (
    "id" BIGSERIAL NOT NULL,
    "payment_id" BIGINT NOT NULL,
    "otp_hash" TEXT NOT NULL,
    "status" "ApprovalStatus" NOT NULL DEFAULT 'PENDING',
    "attempt_count" INTEGER NOT NULL DEFAULT 0,
    "expires_at" TIMESTAMPTZ(6) NOT NULL,
    "verified_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "agent_payment_approvals_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "dispute_tickets" (
    "id" BIGSERIAL NOT NULL,
    "payment_id" BIGINT NOT NULL,
    "requested_by_user_id" BIGINT NOT NULL,
    "reviewed_by_user_id" BIGINT,
    "reason" TEXT NOT NULL,
    "status" "DisputeStatus" NOT NULL DEFAULT 'PENDING_SUPPORT_REVIEW',
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "resolved_at" TIMESTAMPTZ(6),
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "dispute_tickets_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "refund_transactions" (
    "id" BIGSERIAL NOT NULL,
    "payment_id" BIGINT NOT NULL,
    "dispute_ticket_id" BIGINT,
    "refund_amount" DECIMAL(18,2) NOT NULL,
    "status" "RefundStatus" NOT NULL DEFAULT 'INITIATED',
    "reason" TEXT NOT NULL,
    "biller_cancellation_status" "BillerCancellationStatus" NOT NULL DEFAULT 'NOT_SENT',
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "refund_transactions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "fee_configurations" (
    "id" BIGSERIAL NOT NULL,
    "biller_id" BIGINT NOT NULL,
    "fee_type" "FeeType" NOT NULL,
    "fixed_amount" DECIMAL(18,2),
    "percentage_rate" DECIMAL(5,2),
    "min_fee" DECIMAL(18,2),
    "tier_threshold" DECIMAL(18,2),
    "tier_low_fee" DECIMAL(18,2),
    "tier_high_fee" DECIMAL(18,2),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "fee_configurations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "promotions" (
    "id" BIGSERIAL NOT NULL,
    "biller_id" BIGINT NOT NULL,
    "is_promo_active" BOOLEAN NOT NULL DEFAULT false,
    "promo_fee_override" DECIMAL(18,2) NOT NULL DEFAULT 0.00,
    "promo_starts_at" TIMESTAMPTZ(6) NOT NULL,
    "promo_ends_at" TIMESTAMPTZ(6) NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "promotions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "audit_logs" (
    "id" BIGSERIAL NOT NULL,
    "actor_user_id" BIGINT,
    "ledger_entry_id" BIGINT,
    "actor_type" "ActorType" NOT NULL,
    "action" TEXT NOT NULL,
    "entity_type" TEXT NOT NULL,
    "entity_id" BIGINT NOT NULL,
    "before_state" JSONB,
    "after_state" JSONB,
    "rationale" TEXT,
    "ip_address" TEXT,
    "correlation_id" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "audit_logs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "notifications" (
    "id" BIGSERIAL NOT NULL,
    "user_id" BIGINT NOT NULL,
    "payment_id" BIGINT,
    "outbox_event_id" BIGINT,
    "channel" "NotificationChannel" NOT NULL,
    "destination" TEXT NOT NULL,
    "message_body" TEXT NOT NULL,
    "status" "NotificationStatus" NOT NULL DEFAULT 'PENDING',
    "retry_count" INTEGER NOT NULL DEFAULT 0,
    "next_retry_at" TIMESTAMPTZ(6),
    "last_error" TEXT,
    "sent_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "notifications_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "outbox_events" (
    "id" BIGSERIAL NOT NULL,
    "aggregate_type" TEXT NOT NULL,
    "aggregate_id" BIGINT NOT NULL,
    "event_type" TEXT NOT NULL,
    "payload" JSONB NOT NULL,
    "status" "OutboxEventStatus" NOT NULL DEFAULT 'PENDING',
    "retry_count" INTEGER NOT NULL DEFAULT 0,
    "next_attempt_at" TIMESTAMPTZ(6),
    "published_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "outbox_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "settlement_files" (
    "id" BIGSERIAL NOT NULL,
    "biller_id" BIGINT NOT NULL,
    "file_name" TEXT NOT NULL,
    "file_checksum" TEXT NOT NULL,
    "business_date" DATE NOT NULL,
    "storage_key" TEXT NOT NULL,
    "status" "SettlementFileStatus" NOT NULL DEFAULT 'RECEIVED',
    "record_count" INTEGER NOT NULL DEFAULT 0,
    "received_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "processed_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "settlement_files_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "reconciliation_reports" (
    "id" BIGSERIAL NOT NULL,
    "settlement_file_id" BIGINT NOT NULL,
    "report_date" DATE NOT NULL,
    "total_records" INTEGER NOT NULL DEFAULT 0,
    "matched_records" INTEGER NOT NULL DEFAULT 0,
    "discrepancy_records" INTEGER NOT NULL DEFAULT 0,
    "status" "ReconciliationReportStatus" NOT NULL DEFAULT 'GENERATED',
    "summary_json" JSONB NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "reconciliation_reports_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "reconciliation_entries" (
    "id" BIGSERIAL NOT NULL,
    "reconciliation_report_id" BIGINT NOT NULL,
    "payment_id" BIGINT,
    "biller_transaction_ref" TEXT NOT NULL,
    "biller_status" TEXT NOT NULL,
    "internal_status" "PaymentStatus",
    "biller_amount" DECIMAL(18,2) NOT NULL,
    "internal_amount" DECIMAL(18,2),
    "match_result" "ReconciliationMatchResult" NOT NULL,
    "resolution_action" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "reconciliation_entries_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "users_email_key" ON "users"("email");

-- CreateIndex
CREATE UNIQUE INDEX "users_phone_number_key" ON "users"("phone_number");

-- CreateIndex
CREATE INDEX "users_role_status_idx" ON "users"("role", "status");

-- CreateIndex
CREATE INDEX "users_deleted_at_idx" ON "users"("deleted_at");

-- CreateIndex
CREATE INDEX "kyc_submissions_user_id_status_idx" ON "kyc_submissions"("user_id", "status");

-- CreateIndex
CREATE INDEX "kyc_submissions_reviewed_by_user_id_idx" ON "kyc_submissions"("reviewed_by_user_id");

-- CreateIndex
CREATE UNIQUE INDEX "wallets_user_id_key" ON "wallets"("user_id");

-- CreateIndex
CREATE UNIQUE INDEX "limit_configurations_verification_tier_key" ON "limit_configurations"("verification_tier");

-- CreateIndex
CREATE UNIQUE INDEX "ledger_accounts_account_code_key" ON "ledger_accounts"("account_code");

-- CreateIndex
CREATE INDEX "ledger_accounts_wallet_id_idx" ON "ledger_accounts"("wallet_id");

-- CreateIndex
CREATE INDEX "ledger_accounts_account_type_balance_bucket_idx" ON "ledger_accounts"("account_type", "balance_bucket");

-- CreateIndex
CREATE UNIQUE INDEX "ledger_accounts_wallet_id_balance_bucket_key" ON "ledger_accounts"("wallet_id", "balance_bucket");

-- CreateIndex
CREATE UNIQUE INDEX "journal_transactions_reference_number_key" ON "journal_transactions"("reference_number");

-- CreateIndex
CREATE INDEX "journal_transactions_wallet_funding_transaction_id_idx" ON "journal_transactions"("wallet_funding_transaction_id");

-- CreateIndex
CREATE INDEX "journal_transactions_payment_id_idx" ON "journal_transactions"("payment_id");

-- CreateIndex
CREATE INDEX "journal_transactions_refund_transaction_id_idx" ON "journal_transactions"("refund_transaction_id");

-- CreateIndex
CREATE INDEX "journal_transactions_transaction_type_created_at_idx" ON "journal_transactions"("transaction_type", "created_at");

-- CreateIndex
CREATE INDEX "ledger_entries_ledger_account_id_created_at_idx" ON "ledger_entries"("ledger_account_id", "created_at");

-- CreateIndex
CREATE INDEX "ledger_entries_journal_transaction_id_idx" ON "ledger_entries"("journal_transaction_id");

-- CreateIndex
CREATE UNIQUE INDEX "wallet_funding_transactions_reference_number_key" ON "wallet_funding_transactions"("reference_number");

-- CreateIndex
CREATE UNIQUE INDEX "wallet_funding_transactions_idempotency_key_key" ON "wallet_funding_transactions"("idempotency_key");

-- CreateIndex
CREATE INDEX "wallet_funding_transactions_wallet_id_created_at_idx" ON "wallet_funding_transactions"("wallet_id", "created_at");

-- CreateIndex
CREATE INDEX "wallet_funding_transactions_source_wallet_id_idx" ON "wallet_funding_transactions"("source_wallet_id");

-- CreateIndex
CREATE INDEX "wallet_funding_transactions_initiated_by_user_id_idx" ON "wallet_funding_transactions"("initiated_by_user_id");

-- CreateIndex
CREATE UNIQUE INDEX "billers_code_key" ON "billers"("code");

-- CreateIndex
CREATE INDEX "billers_status_category_idx" ON "billers"("status", "category");

-- CreateIndex
CREATE UNIQUE INDEX "biller_service_schemas_biller_id_field_name_key" ON "biller_service_schemas"("biller_id", "field_name");

-- CreateIndex
CREATE UNIQUE INDEX "bill_inquiries_inquiry_reference_key" ON "bill_inquiries"("inquiry_reference");

-- CreateIndex
CREATE INDEX "bill_inquiries_biller_id_created_at_idx" ON "bill_inquiries"("biller_id", "created_at");

-- CreateIndex
CREATE INDEX "bill_inquiries_requested_by_user_id_created_at_idx" ON "bill_inquiries"("requested_by_user_id", "created_at");

-- CreateIndex
CREATE INDEX "bill_inquiries_status_expires_at_idx" ON "bill_inquiries"("status", "expires_at");

-- CreateIndex
CREATE UNIQUE INDEX "payments_bill_inquiry_id_key" ON "payments"("bill_inquiry_id");

-- CreateIndex
CREATE UNIQUE INDEX "payments_idempotency_key_key" ON "payments"("idempotency_key");

-- CreateIndex
CREATE UNIQUE INDEX "payments_payment_reference_key" ON "payments"("payment_reference");

-- CreateIndex
CREATE INDEX "payments_payer_wallet_id_created_at_idx" ON "payments"("payer_wallet_id", "created_at");

-- CreateIndex
CREATE INDEX "payments_initiated_by_user_id_created_at_idx" ON "payments"("initiated_by_user_id", "created_at");

-- CreateIndex
CREATE INDEX "payments_biller_id_status_idx" ON "payments"("biller_id", "status");

-- CreateIndex
CREATE INDEX "payments_status_next_retry_at_idx" ON "payments"("status", "next_retry_at");

-- CreateIndex
CREATE INDEX "payment_state_history_payment_id_changed_at_idx" ON "payment_state_history"("payment_id", "changed_at");

-- CreateIndex
CREATE UNIQUE INDEX "payment_callbacks_external_event_id_key" ON "payment_callbacks"("external_event_id");

-- CreateIndex
CREATE INDEX "payment_callbacks_payment_id_received_at_idx" ON "payment_callbacks"("payment_id", "received_at");

-- CreateIndex
CREATE INDEX "agent_payment_approvals_payment_id_status_idx" ON "agent_payment_approvals"("payment_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "dispute_tickets_payment_id_key" ON "dispute_tickets"("payment_id");

-- CreateIndex
CREATE INDEX "dispute_tickets_requested_by_user_id_status_idx" ON "dispute_tickets"("requested_by_user_id", "status");

-- CreateIndex
CREATE INDEX "dispute_tickets_reviewed_by_user_id_idx" ON "dispute_tickets"("reviewed_by_user_id");

-- CreateIndex
CREATE UNIQUE INDEX "refund_transactions_dispute_ticket_id_key" ON "refund_transactions"("dispute_ticket_id");

-- CreateIndex
CREATE INDEX "refund_transactions_payment_id_idx" ON "refund_transactions"("payment_id");

-- CreateIndex
CREATE INDEX "fee_configurations_biller_id_idx" ON "fee_configurations"("biller_id");

-- CreateIndex
CREATE INDEX "promotions_biller_id_is_promo_active_promo_starts_at_promo__idx" ON "promotions"("biller_id", "is_promo_active", "promo_starts_at", "promo_ends_at");

-- CreateIndex
CREATE UNIQUE INDEX "audit_logs_ledger_entry_id_key" ON "audit_logs"("ledger_entry_id");

-- CreateIndex
CREATE INDEX "audit_logs_entity_type_entity_id_created_at_idx" ON "audit_logs"("entity_type", "entity_id", "created_at");

-- CreateIndex
CREATE INDEX "audit_logs_actor_user_id_created_at_idx" ON "audit_logs"("actor_user_id", "created_at");

-- CreateIndex
CREATE INDEX "audit_logs_correlation_id_idx" ON "audit_logs"("correlation_id");

-- CreateIndex
CREATE INDEX "notifications_user_id_created_at_idx" ON "notifications"("user_id", "created_at");

-- CreateIndex
CREATE INDEX "notifications_status_next_retry_at_idx" ON "notifications"("status", "next_retry_at");

-- CreateIndex
CREATE INDEX "outbox_events_status_next_attempt_at_idx" ON "outbox_events"("status", "next_attempt_at");

-- CreateIndex
CREATE INDEX "outbox_events_aggregate_type_aggregate_id_idx" ON "outbox_events"("aggregate_type", "aggregate_id");

-- CreateIndex
CREATE UNIQUE INDEX "settlement_files_file_checksum_key" ON "settlement_files"("file_checksum");

-- CreateIndex
CREATE INDEX "settlement_files_biller_id_business_date_idx" ON "settlement_files"("biller_id", "business_date");

-- CreateIndex
CREATE UNIQUE INDEX "reconciliation_reports_settlement_file_id_key" ON "reconciliation_reports"("settlement_file_id");

-- CreateIndex
CREATE INDEX "reconciliation_reports_report_date_idx" ON "reconciliation_reports"("report_date");

-- CreateIndex
CREATE INDEX "reconciliation_entries_reconciliation_report_id_match_resul_idx" ON "reconciliation_entries"("reconciliation_report_id", "match_result");

-- CreateIndex
CREATE INDEX "reconciliation_entries_payment_id_idx" ON "reconciliation_entries"("payment_id");

-- AddForeignKey
ALTER TABLE "kyc_submissions" ADD CONSTRAINT "kyc_submissions_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "kyc_submissions" ADD CONSTRAINT "kyc_submissions_reviewed_by_user_id_fkey" FOREIGN KEY ("reviewed_by_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "wallets" ADD CONSTRAINT "wallets_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ledger_accounts" ADD CONSTRAINT "ledger_accounts_wallet_id_fkey" FOREIGN KEY ("wallet_id") REFERENCES "wallets"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "journal_transactions" ADD CONSTRAINT "journal_transactions_wallet_funding_transaction_id_fkey" FOREIGN KEY ("wallet_funding_transaction_id") REFERENCES "wallet_funding_transactions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "journal_transactions" ADD CONSTRAINT "journal_transactions_payment_id_fkey" FOREIGN KEY ("payment_id") REFERENCES "payments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "journal_transactions" ADD CONSTRAINT "journal_transactions_refund_transaction_id_fkey" FOREIGN KEY ("refund_transaction_id") REFERENCES "refund_transactions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ledger_entries" ADD CONSTRAINT "ledger_entries_ledger_account_id_fkey" FOREIGN KEY ("ledger_account_id") REFERENCES "ledger_accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ledger_entries" ADD CONSTRAINT "ledger_entries_journal_transaction_id_fkey" FOREIGN KEY ("journal_transaction_id") REFERENCES "journal_transactions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "wallet_funding_transactions" ADD CONSTRAINT "wallet_funding_transactions_wallet_id_fkey" FOREIGN KEY ("wallet_id") REFERENCES "wallets"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "wallet_funding_transactions" ADD CONSTRAINT "wallet_funding_transactions_source_wallet_id_fkey" FOREIGN KEY ("source_wallet_id") REFERENCES "wallets"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "wallet_funding_transactions" ADD CONSTRAINT "wallet_funding_transactions_initiated_by_user_id_fkey" FOREIGN KEY ("initiated_by_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "biller_service_schemas" ADD CONSTRAINT "biller_service_schemas_biller_id_fkey" FOREIGN KEY ("biller_id") REFERENCES "billers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bill_inquiries" ADD CONSTRAINT "bill_inquiries_biller_id_fkey" FOREIGN KEY ("biller_id") REFERENCES "billers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bill_inquiries" ADD CONSTRAINT "bill_inquiries_requested_by_user_id_fkey" FOREIGN KEY ("requested_by_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payments" ADD CONSTRAINT "payments_bill_inquiry_id_fkey" FOREIGN KEY ("bill_inquiry_id") REFERENCES "bill_inquiries"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payments" ADD CONSTRAINT "payments_biller_id_fkey" FOREIGN KEY ("biller_id") REFERENCES "billers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payments" ADD CONSTRAINT "payments_initiated_by_user_id_fkey" FOREIGN KEY ("initiated_by_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payments" ADD CONSTRAINT "payments_payer_wallet_id_fkey" FOREIGN KEY ("payer_wallet_id") REFERENCES "wallets"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payments" ADD CONSTRAINT "payments_agent_wallet_id_fkey" FOREIGN KEY ("agent_wallet_id") REFERENCES "wallets"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payment_state_history" ADD CONSTRAINT "payment_state_history_payment_id_fkey" FOREIGN KEY ("payment_id") REFERENCES "payments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payment_callbacks" ADD CONSTRAINT "payment_callbacks_payment_id_fkey" FOREIGN KEY ("payment_id") REFERENCES "payments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "agent_payment_approvals" ADD CONSTRAINT "agent_payment_approvals_payment_id_fkey" FOREIGN KEY ("payment_id") REFERENCES "payments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dispute_tickets" ADD CONSTRAINT "dispute_tickets_payment_id_fkey" FOREIGN KEY ("payment_id") REFERENCES "payments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dispute_tickets" ADD CONSTRAINT "dispute_tickets_requested_by_user_id_fkey" FOREIGN KEY ("requested_by_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dispute_tickets" ADD CONSTRAINT "dispute_tickets_reviewed_by_user_id_fkey" FOREIGN KEY ("reviewed_by_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "refund_transactions" ADD CONSTRAINT "refund_transactions_payment_id_fkey" FOREIGN KEY ("payment_id") REFERENCES "payments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "refund_transactions" ADD CONSTRAINT "refund_transactions_dispute_ticket_id_fkey" FOREIGN KEY ("dispute_ticket_id") REFERENCES "dispute_tickets"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fee_configurations" ADD CONSTRAINT "fee_configurations_biller_id_fkey" FOREIGN KEY ("biller_id") REFERENCES "billers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "promotions" ADD CONSTRAINT "promotions_biller_id_fkey" FOREIGN KEY ("biller_id") REFERENCES "billers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "audit_logs" ADD CONSTRAINT "audit_logs_actor_user_id_fkey" FOREIGN KEY ("actor_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "audit_logs" ADD CONSTRAINT "audit_logs_ledger_entry_id_fkey" FOREIGN KEY ("ledger_entry_id") REFERENCES "ledger_entries"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_payment_id_fkey" FOREIGN KEY ("payment_id") REFERENCES "payments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_outbox_event_id_fkey" FOREIGN KEY ("outbox_event_id") REFERENCES "outbox_events"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "settlement_files" ADD CONSTRAINT "settlement_files_biller_id_fkey" FOREIGN KEY ("biller_id") REFERENCES "billers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "reconciliation_reports" ADD CONSTRAINT "reconciliation_reports_settlement_file_id_fkey" FOREIGN KEY ("settlement_file_id") REFERENCES "settlement_files"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "reconciliation_entries" ADD CONSTRAINT "reconciliation_entries_reconciliation_report_id_fkey" FOREIGN KEY ("reconciliation_report_id") REFERENCES "reconciliation_reports"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "reconciliation_entries" ADD CONSTRAINT "reconciliation_entries_payment_id_fkey" FOREIGN KEY ("payment_id") REFERENCES "payments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ============================================================================
-- PayLink Domain & Financial Integrity CHECK Constraints
-- (APR-09, APR-10, DEC-03, DEC-04, DEC-05, DEC-06, DEC-08, BR-FIN-01)
-- ============================================================================

-- APR-09: KYC PENDING requires NULL reviewer; APPROVED/REJECTED require non-self reviewer
ALTER TABLE "kyc_submissions"
  ADD CONSTRAINT "kyc_submissions_reviewer_rule_chk"
  CHECK (
    ("status" = 'PENDING' AND "reviewed_by_user_id" IS NULL AND "reviewed_at" IS NULL)
    OR ("status" IN ('APPROVED', 'REJECTED') AND "reviewed_by_user_id" IS NOT NULL AND "reviewed_by_user_id" <> "user_id")
  );

-- DEC-03: Tier limit configuration bounds must be positive and well-ordered
ALTER TABLE "limit_configurations"
  ADD CONSTRAINT "limit_configurations_bounds_chk"
  CHECK (
    "daily_payment_limit" > 0
    AND "min_single_payment" > 0
    AND "max_single_payment" >= "min_single_payment"
  );

-- APR-10 / DEC-05: Wallet-scoped ledger accounts require wallet_id; SYSTEM accounts require NULL
ALTER TABLE "ledger_accounts"
  ADD CONSTRAINT "ledger_accounts_wallet_bucket_chk"
  CHECK (
    ("balance_bucket" IN ('AVAILABLE', 'HELD') AND "wallet_id" IS NOT NULL)
    OR ("balance_bucket" = 'SYSTEM' AND "wallet_id" IS NULL)
  );

-- DEC-04: A journal transaction links to at most one originating financial record
ALTER TABLE "journal_transactions"
  ADD CONSTRAINT "journal_transactions_single_source_chk"
  CHECK (
    num_nonnulls("wallet_funding_transaction_id", "payment_id", "refund_transaction_id") <= 1
  );

-- BR-FIN-02: Ledger entry line amounts are strictly positive (direction is entry_side)
ALTER TABLE "ledger_entries"
  ADD CONSTRAINT "ledger_entries_positive_amount_chk"
  CHECK ("amount" > 0);

-- DEC-08 / ASM-05: Agent cash top-up requires a distinct source agent wallet; card top-up has NULL source
ALTER TABLE "wallet_funding_transactions"
  ADD CONSTRAINT "wallet_funding_transactions_source_wallet_chk"
  CHECK (
    "amount" > 0
    AND (
      ("transaction_type" = 'AGENT_CASH' AND "source_wallet_id" IS NOT NULL AND "source_wallet_id" <> "wallet_id")
      OR ("transaction_type" = 'SIMULATED_CARD' AND "source_wallet_id" IS NULL)
    )
  );

-- Bill inquiry totals must be non-negative and exact
ALTER TABLE "bill_inquiries"
  ADD CONSTRAINT "bill_inquiries_amounts_chk"
  CHECK (
    "outstanding_amount" >= 0
    AND "fee_amount" >= 0
    AND "total_due" = "outstanding_amount" + "fee_amount"
  );

-- Payment amounts must be consistent and non-negative
ALTER TABLE "payments"
  ADD CONSTRAINT "payments_amounts_chk"
  CHECK (
    "bill_amount" > 0
    AND "service_fee" >= 0
    AND "agent_commission" >= 0
    AND "total_amount" = "bill_amount" + "service_fee"
  );

-- Refund amounts must be strictly positive
ALTER TABLE "refund_transactions"
  ADD CONSTRAINT "refund_transactions_positive_amount_chk"
  CHECK ("refund_amount" > 0);

-- Promotions must have non-negative override and valid time window
ALTER TABLE "promotions"
  ADD CONSTRAINT "promotions_window_chk"
  CHECK ("promo_fee_override" >= 0 AND "promo_ends_at" > "promo_starts_at");

-- DEC-06: Human actor audit entries require actor_user_id; SYSTEM / BILLER_CALLBACK allow NULL
ALTER TABLE "audit_logs"
  ADD CONSTRAINT "audit_logs_actor_user_chk"
  CHECK (
    "actor_type" IN ('SYSTEM', 'BILLER_CALLBACK')
    OR "actor_user_id" IS NOT NULL
  );
