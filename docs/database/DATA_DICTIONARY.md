# PayLink — Database Data Dictionary

**Document date:** 2026-12-06  
**Source:** Finalized `backend/prisma/schema.prisma` & `backend/prisma/migrations/20261206204110_init_paylink_schema/migration.sql`.

**Precision Standard (`DEC-01`):**
- All EGP monetary amounts and fees: `DECIMAL(18, 2)`.
- All percentage rates (`fee_configurations.percentage_rate`): `DECIMAL(5, 2)` in **explicit percentage points** (`1.50` = `1.5%`, `2.20` = `2.2%`, `40.00` = `40%`).
- All timestamps: UTC `TIMESTAMPTZ(6)`.

---

## 1. PostgreSQL Enumerations (29 Enums)

| Prisma / PostgreSQL Enum | Allowed Values | Source / Classification |
| :--- | :--- | :--- |
| `UserRole` | `CUSTOMER`, `AGENT`, `SUPPORT`, `ADMIN` | Source-approved (`ASM-07`) |
| `VerificationTier` | `BASIC`, `VERIFIED` | Source-approved (`BR-PAY-02`) |
| `KycStatus` | `UNVERIFIED`, `PENDING_REVIEW`, `VERIFIED`, `REJECTED` | Source-approved (`US-02`, `US-03`) |
| `KycSubmissionStatus` | `PENDING`, `APPROVED`, `REJECTED` | Source-approved (`APR-09`) |
| `AccountStatus` | `ACTIVE`, `VELOCITY_BLOCKED`, `MANUALLY_BLOCKED`, `DEACTIVATED` | Source-approved + `DEC-07` |
| `EntrySide` | `DEBIT`, `CREDIT` | Source-approved (`BR-FIN-02`) |
| `LedgerAccountType` | `ASSET`, `LIABILITY`, `REVENUE`, `EXPENSE`, `CLEARING` | Technical interim default (`DEC-02`) |
| `BalanceBucket` | `AVAILABLE`, `HELD`, `SYSTEM` | Technical interim default (`DEC-02`, `DEC-05`) |
| `JournalTransactionType` | `TOP_UP_CARD`, `TOP_UP_AGENT_CASH`, `PAYMENT_HOLD`, `PAYMENT_SETTLEMENT`, `PAYMENT_HOLD_RELEASE`, `FEE_INCOME`, `AGENT_COMMISSION`, `DISPUTE_REFUND` | Technical interim default (`DEC-02`) |
| `JournalStatus` | `POSTED`, `VOIDED` | Technical interim default (`DEC-02`) |
| `WalletFundingType` | `SIMULATED_CARD`, `AGENT_CASH` | Technical interim default (`DEC-02`, `UC-03`) |
| `WalletFundingStatus` | `INITIATED`, `COMPLETED`, `FAILED` | Technical interim default (`DEC-02`) |
| `BillerStatus` | `ACTIVE`, `DISABLED` | Source-approved (`FR-06`) |
| `BillerProtocol` | `REST_SYNC`, `SOAP_XML`, `REST_ASYNC`, `BATCH_CSV` | Source-approved (`FR-15`) |
| `BillInquiryStatus` | `ACTIVE`, `CONSUMED`, `EXPIRED`, `FAILED` | Technical interim default (`DEC-02`) |
| `PaymentStatus` | `INITIATED`, `FUNDS_HELD`, `SENT_TO_BILLER`, `COMPLETED`, `FAILED`, `UNKNOWN`, `REFUNDED`, `REJECTED` | Source-approved (`FR-11`, State Machine) |
| `ActorType` | `CUSTOMER`, `AGENT`, `SUPPORT`, `ADMIN`, `SYSTEM`, `BILLER_CALLBACK` | Technical interim default (`DEC-02`) |
| `CallbackProcessingStatus` | `RECEIVED`, `PROCESSED`, `DUPLICATE_IGNORED`, `FAILED`, `INVALID_SIGNATURE` | Technical interim default (`DEC-02`) |
| `ApprovalStatus` | `PENDING`, `VERIFIED`, `EXPIRED`, `LOCKED` | Technical interim default (`DEC-02`) |
| `DisputeStatus` | `PENDING_SUPPORT_REVIEW`, `APPROVED`, `REJECTED` | Source-approved (`class_diagram.md`, `UC-06`) |
| `RefundStatus` | `INITIATED`, `COMPLETED`, `FAILED` | Technical interim default (`DEC-02`) |
| `BillerCancellationStatus` | `NOT_SENT`, `SENT`, `CONFIRMED`, `REJECTED_BY_BILLER` | Technical interim default (`DEC-02`) |
| `FeeType` | `FIXED`, `PERCENTAGE`, `TIERED` | Source-approved (`FR-16`) |
| `NotificationChannel` | `SMS`, `PUSH`, `EMAIL` | Source-approved (`FR-22`) |
| `NotificationStatus` | `PENDING`, `SENT`, `FAILED`, `UNDELIVERED` | Source-approved (`FR-23`) |
| `OutboxEventStatus` | `PENDING`, `PUBLISHED`, `FAILED` | Technical interim default (`DEC-02`) |
| `SettlementFileStatus` | `RECEIVED`, `PROCESSING`, `PROCESSED`, `FAILED` | Technical interim default (`DEC-02`) |
| `ReconciliationReportStatus` | `GENERATED`, `IN_REVIEW`, `RESOLVED` | Technical interim default (`DEC-02`) |
| `ReconciliationMatchResult` | `RECONCILED`, `RECONCILED_LATE`, `RECONCILED_REFUNDED`, `CRITICAL_DISCREPANCY`, `MISSING_IN_BILLER`, `AMOUNT_MISMATCH` | Requirements-grounded (`UC-07`, `DEC-02`) |

---

## 2. Table Summary & Key Column Specifications (25 Tables)

| # | PostgreSQL Table (`Prisma Model`) | Primary Module | Monetary / Rate Columns | Key Constraints & Checks |
| :--- | :--- | :--- | :--- | :--- |
| 1 | `users` (`User`) | `users` | — | `UNIQUE(email)`, `UNIQUE(phone_number)`, soft-delete `deleted_at` + `AccountStatus.DEACTIVATED` |
| 2 | `kyc_submissions` (`KycSubmission`) | `kyc` | — | `RESTRICT` FKs to `users`; `kyc_submissions_reviewer_rule_chk` (`APR-09`) |
| 3 | `wallets` (`Wallet`) | `wallets` | *(Derived from ledger)* | `UNIQUE(user_id)`, `currency DEFAULT 'EGP'` |
| 4 | `limit_configurations` (`LimitConfiguration`) | `limits` *(Group 1 — Shimaa)* | `daily_payment_limit`, `min_single_payment`, `max_single_payment` `DECIMAL(18,2)` | `UNIQUE(verification_tier)`, `limit_configurations_bounds_chk` |
| 5 | `ledger_accounts` (`LedgerAccount`) | `ledger` | — | `UNIQUE(account_code)`, `UNIQUE(wallet_id, balance_bucket)`, `ledger_accounts_wallet_bucket_chk` |
| 6 | `journal_transactions` (`JournalTransaction`) | `ledger` | — | `UNIQUE(reference_number)`, `journal_transactions_single_source_chk` |
| 7 | `ledger_entries` (`LedgerEntry`) | `ledger` | `amount DECIMAL(18,2)` | Append-only (`created_at` only), `ledger_entries_positive_amount_chk` |
| 8 | `wallet_funding_transactions` (`WalletFundingTransaction`) | `wallets` | `amount DECIMAL(18,2)` | `UNIQUE(reference_number)`, `UNIQUE(idempotency_key)`, `source_wallet_id` FK (`DEC-08`), `wallet_funding_transactions_source_wallet_chk` |
| 9 | `billers` (`Biller`) | `billers` | — | `UNIQUE(code)`, `endpoint_config JSONB`, `BillerProtocol` & `BillerStatus` |
| 10 | `biller_service_schemas` (`BillerServiceSchema`) | `billers` | — | `UNIQUE(biller_id, field_name)` |
| 11 | `bill_inquiries` (`BillInquiry`) | `bill-inquiries` | `outstanding_amount`, `fee_amount`, `total_due` `DECIMAL(18,2)` | Mandatory `biller_id` (`APR-07`), `UNIQUE(inquiry_reference)`, `bill_inquiries_amounts_chk` |
| 12 | `payments` (`Payment`) | `payments` | `bill_amount`, `service_fee`, `agent_commission`, `total_amount` `DECIMAL(18,2)` | `UNIQUE(idempotency_key)`, `UNIQUE(payment_reference)`, `UNIQUE(bill_inquiry_id)`, optional `agent_wallet_id` (`APR-06`), `payments_amounts_chk` |
| 13 | `payment_state_history` (`PaymentStateHistory`) | `payments` | — | Append-only transition audit (`payment_id, changed_at` index) |
| 14 | `payment_callbacks` (`PaymentCallback`) | `payments` | — | `UNIQUE(external_event_id)` for webhook deduplication (`BR-BIL-04`) |
| 15 | `agent_payment_approvals` (`AgentPaymentApproval`) | `payments` | — | Hashed OTP (`otp_hash`), `ApprovalStatus`, expiry & attempt tracking |
| 16 | `dispute_tickets` (`DisputeTicket`) | `disputes` | — | Independent entity (`APR-04`), `UNIQUE(payment_id)`, `DisputeStatus` |
| 17 | `refund_transactions` (`RefundTransaction`) | `refunds` | `refund_amount DECIMAL(18,2)` | `UNIQUE(dispute_ticket_id)`, `refund_transactions_positive_amount_chk` |
| 18 | `fee_configurations` (`FeeConfiguration`) | `fees` | `fixed_amount`, `min_fee`, `tier_threshold`, `tier_low_fee`, `tier_high_fee` `DECIMAL(18,2)`; `percentage_rate DECIMAL(5,2)` | `FeeType` (`FIXED`/`PERCENTAGE`/`TIERED`), `biller_id` index |
| 19 | `promotions` (`Promotion`) | `promotions` | `promo_fee_override DECIMAL(18,2)` | Independent entity (`APR-08`), `promotions_window_chk` |
| 20 | `audit_logs` (`AuditLog`) | `audit` | — | Append-only, nullable `actor_user_id` & `UNIQUE(ledger_entry_id)` (`DEC-06`), `audit_logs_actor_user_chk` |
| 21 | `notifications` (`Notification`) | `notifications` | — | `NotificationChannel`, `NotificationStatus`, optional `outbox_event_id` (`ON DELETE SET NULL`) |
| 22 | `outbox_events` (`OutboxEvent`) | `notifications` | — | `OutboxEventStatus`, `(status, next_attempt_at)` worker index |
| 23 | `settlement_files` (`SettlementFile`) | `reconciliation` | — | `UNIQUE(file_checksum)`, `business_date DATE` |
| 24 | `reconciliation_reports` (`ReconciliationReport`) | `reconciliation` | — | `UNIQUE(settlement_file_id)`, `report_date DATE`, `summary_json JSONB` |
| 25 | `reconciliation_entries` (`ReconciliationEntry`) | `reconciliation` | `biller_amount`, `internal_amount` `DECIMAL(18,2)` | Nullable `payment_id`, `ReconciliationMatchResult` |

*(For exact per-column SQL definitions, inspect `backend/prisma/migrations/20261206204110_init_paylink_schema/migration.sql`.)*
