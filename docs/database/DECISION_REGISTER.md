# PayLink — Database & Architecture Decision Register

**Document date:** 2026-12-06  
**Branch:** `feat/paylink-foundation`  
**PR Target:** `main`  
**Status:** Finalized Foundation Baseline (Initial Migration Created & Applied)

This register documents:
1. **Approved team decisions (`APR-01`–`APR-13`)** grounded directly in `docs/requirements.md`, the Database Design Agreement, `docs/design/paylink-erd.md`, `docs/design/class_diagram.md`, and `docs/design/payment-state-machine.md`.
2. **Finalized technical & interim schema decisions (`DEC-01`–`DEC-08`)** implemented in `backend/prisma/schema.prisma` and the initial PostgreSQL migration so all four developers can start implementing their Core Modules immediately without waiting on further database preparation.
3. **Remaining business / Phase 2 assumptions (`DEC-09`–`DEC-16`)** kept adaptable without blocking development.

---

## Evidence Hierarchy Applied

1. Explicitly approved team decisions (`APR-01`–`APR-13`).
2. Functional requirements & documented business rules (`docs/requirements.md` — `PAYLINK-REQ-SPEC-V1.0`).
3. Approved ERD relationships & cardinalities (`docs/design/paylink-erd.md`).
4. Consolidated Class Diagram (`docs/design/class_diagram.md`).
5. Existing backend implementation (`backend/src/`).
6. Established fintech security and PostgreSQL integrity best practices.

---

## 1. Explicitly Approved Decisions (`APR-01`–`APR-13`)

| ID | Topic | Approved Decision | Source | Status |
| :--- | :--- | :--- | :--- | :--- |
| **APR-01** | Primary keys & naming | Auto-increment `BigInt` PKs (`@id @default(autoincrement())`), `PascalCase` Prisma models, `camelCase` fields, `snake_case` PostgreSQL tables/columns, no PK updates. | Agreement §4.A; `paylink-erd.md` | **Approved & Implemented** |
| **APR-02** | Core data types | Exact `Decimal` for money/fees/percentages (never IEEE 754 float), UTC `TIMESTAMPTZ` for timestamps, PostgreSQL `ENUM` for status/type fields, boolean per semantics. | `BR-FIN-01`, `NFR-NUM-01`, `ASM-08`; Agreement §4.B | **Approved & Implemented** |
| **APR-03** | Referential integrity & deletion | Soft-delete/deactivation for users; `RESTRICT` on financial, ledger, and audit FKs; `SET NULL` only on genuinely optional non-financial FKs (`notifications.outbox_event_id`); zero `CASCADE` on financial history. | Agreement §4.C; `paylink-erd.md` | **Approved & Implemented** |
| **APR-04** | Dispute tickets | `DisputeTicket` (`dispute_tickets`) is independent from `RefundTransaction` (`refund_transactions`). | Agreement §5.1; `UC-06`, `FR-27`, `AMB-01` | **Approved & Implemented** |
| **APR-05** | Ledger accounts | `LedgerAccount` (`ledger_accounts`) is an independent entity; `LedgerEntry` references `ledger_account_id` without duplicating `account_code` or `balance_bucket`. | Agreement §5.2; `paylink-erd.md` | **Approved & Implemented** |
| **APR-06** | Agent wallet on payments | Optional `payments.agent_wallet_id` separate from `payments.payer_wallet_id`. | Agreement §5.3; `FR-17`, `UC-02` | **Approved & Implemented** |
| **APR-07** | Bill inquiries & billers | Mandatory `bill_inquiries.biller_id` (`NOT NULL`); one `Biller` can have multiple `BillInquiry` records. | Agreement §5.4; `paylink-erd.md` | **Approved & Implemented** |
| **APR-08** | Promotions | `Promotion` (`promotions`) is an independent entity separated from `Biller` and `FeeConfiguration`. | Agreement §5.5; `FR-16`, `US-31`, `BR-FEE-04` | **Approved & Implemented** |
| **APR-09** | KYC reviewer rules | `PENDING` => `reviewed_by_user_id IS NULL`; `APPROVED`/`REJECTED` => Admin ID (`reviewed_by_user_id <> user_id`). Enforced in both PostgreSQL `CHECK` constraint and `assertKycReviewerInvariant`. | Agreement §5.6; `paylink-erd.md` | **Approved & Implemented** |
| **APR-10** | Ledger account–wallet mapping | `ledger_accounts.wallet_id` is nullable depending on account type (`AVAILABLE`/`HELD` require `wallet_id`; `SYSTEM` requires `NULL`). Enforced via PostgreSQL `CHECK` constraint. | Agreement §5.7; `paylink-erd.md` | **Approved & Implemented** |
| **APR-11** | Audit logs | Follow ERD's `audit_logs` design; immutable and never automatically deleted. | Agreement §5.8; `FR-25`, `NFR-AUD-01` | **Approved & Implemented** |
| **APR-12** | Completed payment immutability | `COMPLETED`, `REJECTED`, `REFUNDED` are terminal. Support-approved completed-payment refunds create a separate `RefundTransaction` refunding bill amount only. | `AMB-01`, `BR-PAY-05`, `BR-REF-01`, `UC-06` | **Approved & Implemented** |
| **APR-13** | Stack & Prisma 7 | Node.js 26, NestJS 12, TypeScript 6 (ESM), PostgreSQL 17, Prisma 7.10.1 (`@prisma/adapter-pg`, `prisma7.config.ts`). | `ASM-01`, `ASM-02`, `AMB-07` | **Approved & Implemented** |

---

## 2. Finalized Decisions (`DEC-01`–`DEC-08` — Implemented in Schema & Migration)

### DEC-01 — Monetary & Percentage Precision, Scale, and Rounding Standard
- **Classification:** Technical Decision — **Resolved & Implemented**
- **Decision:**
  - **All EGP monetary & fee columns:** `@db.Decimal(18, 2)` — exact piaster precision (`5000.00`, `30000.00`, up to `9,999,999,999,999,999.99 EGP`). Zero IEEE 754 floats anywhere in schema or calculations.
  - **Percentage rate column (`fee_configurations.percentage_rate`):** `@db.Decimal(5, 2)` storing **explicit percentage points** (`1.50` = `1.5%`, `2.20` = `2.2%`, `40.00` = `40%`).
  - **Conversion & Calculation Standard:** Always divide percentage points by `100` using exact decimal math (`Prisma.Decimal`):
    - Example: `billAmount = 350.00`, `percentageRate = 1.50` → `fee = 350.00 * (1.50 / 100) = 5.25 EGP`.
    - Example: `billAmount = 50.00`, `percentageRate = 1.50`, `minFee = 1.00` → `max(0.75, 1.00) = 1.00 EGP`.
    - Example: `agentCommission = serviceFee * (40.00 / 100)` (`40% * 2.50 = 1.00 EGP`).
    - **Rounding rule:** `ROUND_HALF_UP` to 2 decimal places (`0.01 EGP`) at fee and commission calculation boundaries so every double-entry ledger journal balances in exact piasters.
- **Adaptability:** Safe for all EGP requirements (`BR-FIN-01`, `NFR-NUM-01`).

### DEC-02 — Complete PostgreSQL Enum Definitions
- **Classification:** Technical + Requirements-Grounded Interim Defaults — **Resolved & Implemented**
- **Decision:** All 29 categorical status/type columns use PostgreSQL `ENUM` types in `backend/prisma/schema.prisma`:
  - **Source-Approved Enums (13):** `UserRole`, `VerificationTier`, `KycStatus`, `KycSubmissionStatus`, `AccountStatus` (plus `DEACTIVATED` per `DEC-07`), `EntrySide`, `BillerStatus`, `BillerProtocol`, `PaymentStatus`, `DisputeStatus` (`PENDING_SUPPORT_REVIEW`, `APPROVED`, `REJECTED` from `class_diagram.md` & `UC-06`), `FeeType`, `NotificationChannel`, `NotificationStatus`.
  - **Conservative Technical Interim Enums (16, extendable via `ALTER TYPE ... ADD VALUE`):** `LedgerAccountType`, `BalanceBucket`, `JournalTransactionType`, `JournalStatus`, `WalletFundingType`, `WalletFundingStatus`, `BillInquiryStatus`, `ActorType`, `CallbackProcessingStatus`, `ApprovalStatus`, `RefundStatus`, `BillerCancellationStatus`, `OutboxEventStatus`, `SettlementFileStatus`, `ReconciliationReportStatus`, `ReconciliationMatchResult`.
  - **Intentionally kept as `TEXT` (`String`):** `payment_callbacks.event_type` (external biller-owned event names), `billers.category`, and `biller_service_schemas.field_type` (dynamic catalog extensibility per `FR-06` / `NFR-MOD-01`).
- **Remaining Assumption:** Enum literal additions during module sprints should be coordinated via additive Prisma migrations.

### DEC-03 — `limit_configurations` Table Design
- **Classification:** Technical + Requirements-Grounded — **Resolved & Implemented**
- **Decision:** `limit_configurations` is a tier-keyed configuration table (`verification_tier VerificationTier @unique`) with no per-user FK, storing `daily_payment_limit` (`5000.00` / `30000.00`), `min_single_payment` (default `5.00`), and `max_single_payment` (default `10000.00`) — matching `BR-PAY-01`, `BR-PAY-02`, `FR-24`, and `FraudGuardService.updateDynamicLimits` in `class_diagram.md`. Enforced by PostgreSQL `CHECK (daily_payment_limit > 0 AND min_single_payment > 0 AND max_single_payment >= min_single_payment)`.

### DEC-04 — `journal_transactions` Originating Transaction Links
- **Classification:** Technical Decision — **Resolved & Implemented**
- **Decision:** Three separate nullable FKs (`wallet_funding_transaction_id`, `payment_id`, `refund_transaction_id`, all `onDelete: Restrict`) paired with PostgreSQL `CHECK (num_nonnulls(wallet_funding_transaction_id, payment_id, refund_transaction_id) <= 1)`. Preserves full referential integrity, prevents dual-parent corruption, and allows system/opening-balance journals without blocking `ledger` development.

### DEC-05 — `ledger_accounts.wallet_id` Nullability & Account Taxonomy
- **Classification:** Technical + Requirements-Grounded — **Resolved & Implemented**
- **Decision:** Each `Wallet` maps to two `LedgerAccount` rows (`balance_bucket = 'AVAILABLE'` and `balance_bucket = 'HELD'`) enforced via `UNIQUE (wallet_id, balance_bucket)`. System/clearing/revenue/expense accounts use `balance_bucket = 'SYSTEM'` and `wallet_id IS NULL`. Enforced via PostgreSQL `CHECK ((balance_bucket IN ('AVAILABLE', 'HELD') AND wallet_id IS NOT NULL) OR (balance_bucket = 'SYSTEM' AND wallet_id IS NULL))`.

### DEC-06 — `audit_logs` Non-Financial Admin & System Actions
- **Classification:** Technical + Requirements-Grounded (`FR-25`) — **Resolved & Implemented**
- **Decision:** Both `actor_user_id` and `ledger_entry_id` (`@unique`) are nullable (`onDelete: Restrict`). Preserves the ERD's 1:1 trace for financial ledger entries while allowing non-financial admin/support actions (`FR-06`, `FR-21`, `FR-24`, `FR-25`) and automated `SYSTEM`/`BILLER_CALLBACK` actions. Enforced via PostgreSQL `CHECK ((actor_type IN ('SYSTEM', 'BILLER_CALLBACK')) OR (actor_user_id IS NOT NULL))`.

### DEC-07 — User Soft-Delete / Deactivation Representation
- **Classification:** Technical Decision — **Resolved & Implemented**
- **Decision:** Combined `AccountStatus.DEACTIVATED` + nullable `users.deleted_at TIMESTAMPTZ` (indexed). Preserves all historical financial and audit FKs (`onDelete: Restrict`) while giving queries a fast status check and exact deactivation timestamp.

### DEC-08 — Agent Wallet Ownership Across `payments` and `wallet_funding_transactions`
- **Classification:** Technical + Requirements-Grounded (`FR-17`, `UC-02`, `UC-03`, `ASM-05`) — **Resolved & Implemented**
- **Decision:**
  - On `payments`: `payer_wallet_id` (required, debited wallet) and `agent_wallet_id` (nullable, agent commission recipient — equals `payer_wallet_id` in `UC-02` Mode 1, differs in `UC-02` Mode 2, `NULL` for customer self-service).
  - On `wallet_funding_transactions`: `wallet_id` (required, destination credited customer wallet) and `source_wallet_id` (nullable, agent debited wallet for `AGENT_CASH` top-ups per `ASM-05`/`AMB-04`; `NULL` for `SIMULATED_CARD`). Enforced via PostgreSQL `CHECK ((transaction_type = 'AGENT_CASH' AND source_wallet_id IS NOT NULL AND source_wallet_id <> wallet_id) OR (transaction_type = 'SIMULATED_CARD' AND source_wallet_id IS NULL))`.

---

## 3. Provisional Business Decisions & Phase 2 Items (Non-Blocking)

> [!NOTE]
> Where source requirements (`docs/requirements.md`, `docs/design/paylink-erd.md`, `docs/design/class_diagram.md`) do not specify a final business rule, each entry below is explicitly marked **Provisional** rather than promoted to an approved business rule. None of these items block Core Module development.

| ID | Topic | Status | Provisional Safe Design Implemented | What Requires Team / Stakeholder Confirmation |
| :--- | :--- | :--- | :--- | :--- |
| **DEC-09** | Dispute cardinality, reopening & eligibility window | **Provisional** | `dispute_tickets.payment_id` is `UNIQUE` (`0..1` per payment matching ERD); no hard-coded eligibility timeframe in DB (`UC-06` "e.g., within 30 days" is illustrative). | Confirm whether a rejected dispute may be reopened (`0..N`) and approve an official eligibility window. |
| **DEC-10** | Promotion per-biller overlap & scope | **Provisional** | `Biller 1 -- N Promotion` (`biller_id` FK); DB enforces `promo_ends_at > promo_starts_at`; no stacking or eligibility rules invented. | Confirm whether overlapping active promotions for the same biller are forbidden or prioritized. |
| **DEC-11** | Reviewer role reconciliation (KYC & Disputes) | **Provisional** | DB FKs point to `users(id)`. KYC review policy enforces `ADMIN` (`APR-09` / Agreement §5.6); `DisputeTicket` uses `DisputeStatus.PENDING_SUPPORT_REVIEW` (`UC-06` / `class_diagram.md`). | Reconcile `FR-02`/`ASM-06` (Support or Admin for KYC) vs `APR-09` (Admin only), and confirm Support vs Admin for Disputes. |
| **DEC-12** | Financial & audit retention policy | **Provisional** | Zero physical deletion (`RESTRICT` across all financial/ledger/audit FKs; no automated purge jobs). | Approve formal retention duration when compliance policy is defined. |
| **DEC-13** | `user_preferences` (`OQ-02`) | **Deferred (Phase 2)** | Excluded from initial migration per `docs/requirements.md` §12.2 `OQ-02`. | Revisit in Phase 2 sprint planning. |
| **DEC-14** | PostgreSQL identity column mode | **Provisional** | Standard Prisma `@id @default(autoincrement())` (`BIGSERIAL`); PK updates prohibited by application policy. | Confirm if SQL-standard `GENERATED ALWAYS AS IDENTITY` is ever required. |
| **DEC-15** | REST API prefix & versioning | **Resolved & Implemented** | Configured globally in `backend/src/app.setup.ts`: business routes use `/api/v1/...`, while `GET /` and `GET /health/db` are excluded; standard `{ success, data, meta? }` and `{ success: false, error, timestamp, path }` envelopes implemented. | Implemented; see `docs/backend/API_STANDARDS.md`. |
| **DEC-16** | Phase 2 requirements open questions | **Partially Resolved (`OQ-03` Resolved; `OQ-01` Open)** | **`OQ-03` resolved (`feat/electroco-v2`):** ElectroCo API v2 uses HMAC-SHA256 hex request signing (`X-ElectroCo-Timestamp` + `X-ElectroCo-Signature` over `${ts}.${METHOD}.${pathAndQuery}.${rawBody}`) with `ELECTROCO_SIGNING_SECRET`, constant-time `crypto.timingSafeEqual`, and ±300s timestamp window; exact `BigInt` EGP ↔ integer piaster conversion isolates currency changes inside `ElectroCoAdapter`. **`OQ-01` remains open:** NetCo vendor CSV naming isolated behind `SettlementParserRegistry`. | Confirm external NetCo production CSV filename format when vendor spec is received (`OQ-01`). |
