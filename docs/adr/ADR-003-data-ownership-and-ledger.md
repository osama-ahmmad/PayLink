# ADR-003: Data Ownership, Shared Relational Schema Boundaries, and Double-Entry Financial Ledger

- **Status:** Accepted
- **Date:** 2026-12-17
- **Author:** Ahmed (Architecture Documentation & Data Design)
- **Related Requirements:** `FR-03`–`FR-05`, `FR-09`–`FR-12`, `FR-17`, `FR-25`–`FR-28`, `BR-FIN-01`–`03`, `BR-PAY-03`–`05`, `BR-REF-01`, `NFR-CORR-01`, `NFR-AUD-01`, `NFR-NUM-01`, `APR-01`–`12`, `DEC-01`–`08`
- **Related ADRs:** [ADR-001](ADR-001-architecture-style.md) (Architecture Style), [ADR-002](ADR-002-notification-broker-and-outbox-worker.md) (Inter-Module Communication & Broker Evolution)

---

## 1. Context

PayLink manages fiduciary digital wallet balances and utility bill settlements where three financial failure modes are unacceptable (`docs/requirements.md` §1.2, `NFR-CORR-01`, `NFR-NUM-01`):
1. **Negative wallet balances** caused by concurrent payment/top-up race conditions (`BR-FIN-03`, Hard Case #4).
2. **Double charging or unbalanced money creation/destruction** caused by retries, floating-point drift, or mutable balance overwrites (`BR-FIN-01`, `BR-FIN-02`, Hard Case #1).
3. **Tampered or missing audit history** across financial movements and administrative mutations (`FR-25`, `NFR-AUD-01`, `APR-11`).

At the same time, PayLink's 17 domain modules share a single PostgreSQL 17 database (`backend/prisma/schema.prisma`, 25 tables, 29 enums, 39 foreign keys, 4 versioned migrations). We must define explicit, enforceable data ownership and cross-module access rules that match what the codebase **actually enforces** — without claiming fictional isolation boundaries.

---

## 2. Database Schema & Actual Module Data Ownership (Verified from Source Code)

The table below maps all **25 Prisma models** (`backend/prisma/schema.prisma`) to their **primary writing owner** and explicitly records **verified cross-module reads/writes** observed in `backend/src/modules/`:

| Domain Responsibility | Primary Owner Module | Owned PostgreSQL Tables (25 Total) | Verified Cross-Module Access & Transaction Behavior |
| :--- | :--- | :--- | :--- |
| **Identity, Auth, KYC & Tier Limits** | `users`, `kyc`, `limits` (`identity-administration/`) | `users`, `kyc_submissions`, `limit_configurations` | `UsersService` writes `users` **and** atomically creates the initial `wallets` row + 2 `ledger_accounts` (`AVAILABLE`, `HELD`) inside `tx` on `CUSTOMER`/`AGENT` provisioning (`DEC-05`). `AuthService` reads credentials via `UsersService`. `FraudModule` reads limits via `LimitsService` and delegates velocity lock updates to `UsersService`. |
| **Biller Catalog & Inquiries** | `billers`, `bill-inquiries` (`biller-management/`) | `billers`, `biller_service_schemas`, `bill_inquiries` | `FeesService` validates biller existence (reads `billers`). `PaymentsService` validates & atomically marks `bill_inquiries.status = CONSUMED` inside `tx` via `BillInquiriesService` (`DEF-03`). |
| **Wallet & Funding Lifecycle** | `wallets` (`wallet-financial/wallets/`) | `wallets`, `wallet_funding_transactions` | `WalletsService` writes `wallet_funding_transactions`, reads `wallets`, reads `ledger_entries` directly for paginated customer transaction history, and delegates **all** balance postings strictly to `LedgerService.postBalancedJournal`. `PaymentsService` currently performs read-only `prisma.wallet.findUnique` lookups for owner/payer wallet resolution (`payments.service.ts`). |
| **Double-Entry Financial Ledger** | `ledger` (`wallet-financial/ledger/`) | `ledger_accounts`, `journal_transactions`, `ledger_entries` | **Sole writer** to `journal_transactions` and `ledger_entries` (plus lazy creation of `SYSTEM` `ledger_accounts`). Executes `SELECT "id" FROM "wallets" WHERE "id" IN (...) ORDER BY "id" ASC FOR UPDATE` before debit/hold postings. Reads `payments` in `getDailyOperationalTotals(date)` (`FR-28`). |
| **Fees & Promotions** | `fees`, `promotions` | `fee_configurations`, `promotions` | `FeesService` reads active promotions via `PromotionsService.findActivePromotionForBiller`. `BillInquiriesService` and `PaymentsService` call `FeesService.calculateFeeBreakdown`. |
| **Payment Processing, Refunds & Disputes** | `payments`, `refunds`, `disputes` (`payment-processing/`) | `payments`, `payment_state_history`, `payment_callbacks`, `agent_payment_approvals`, `refund_transactions`, `dispute_tickets` | `PaymentsService` delegates all holds/settlements/releases to `LedgerService` via `PAYMENT_FINANCIAL_GATEWAY`. `RefundsService` locks `payments` (`SELECT "id" FROM "payments" WHERE "id" = $1 FOR UPDATE`), reads `dispute_tickets` for validation, and posts bill-only refunds via `LedgerService`. `FraudModule` performs read-only `payments` window queries (`findMany`/`count`) inside the wallet-locked `tx`. |
| **Immutable Audit Trail** | `audit` (`supporting/audit/`) | `audit_logs` | **Sole writer** to `audit_logs` via `AuditService.record(input, tx?)`, accepting caller's `PrismaTransactionClient` so financial/admin mutations and audit entries commit or roll back atomically. |
| **Notifications & Transactional Outbox** | `notifications` (`supporting/notifications/`) | `notifications`, `outbox_events` *(notification event types)* | `NotificationsService` owns `notifications` and `outbox_events` rows matching `ALL_NOTIFICATION_EVENT_TYPES`. Callers enqueue via `NotificationsService.enqueueNotification(payload, tx?)`. |
| **Settlement Reconciliation** | `reconciliation` (`wallet-financial/reconciliation/`) | `settlement_files`, `reconciliation_reports`, `reconciliation_entries`, `outbox_events` *(reconciliation event types)* | `ReconciliationService` & `ReconciliationOutboxRelayService` share `outbox_events` filtered strictly by disjoint `RECONCILIATION_OUTBOX_EVENT_TYPES`. Reads/resolves payments exclusively through `PaymentsService.findPaymentsForReconciliation` and `resolvePaymentFromReconciliation`. |

> **Honesty note on boundaries:** Ownership in PayLink is **logical and service-enforced** within a shared PostgreSQL schema. All financial **writes** to `journal_transactions`, `ledger_entries`, and `audit_logs` are strictly centralized in `LedgerService` and `AuditService`, while a few documented **read-only** cross-table queries exist (`WalletsService` → `ledger_entries`, `PaymentsService` → `wallets`, `FraudModule` → `payments`, `LedgerService` → `payments`, `RefundsService` → `dispute_tickets`) plus initial wallet/ledger-account bootstrap in `UsersService`.

---

## 3. Double-Entry Financial Integrity & Database-Enforced Immutability

1. **Derived Balances Only (`BR-FIN-02`, `APR-05`, `DEC-05`):**
   - `wallets` has **no mutable `balance` column**. Every wallet maps to two `LedgerAccount` rows (`AVAILABLE` and `HELD`, enforced by `UNIQUE (wallet_id, balance_bucket)`), while PayLink clearing/revenue/expense accounts use `balance_bucket = 'SYSTEM'` and `wallet_id IS NULL` (enforced by PostgreSQL `CHECK` constraint).
   - Available and held balances are dynamically derived by `LedgerService.computeWalletBalance(walletId, tx)` as exact fixed-point sums (`Prisma.Decimal`, PostgreSQL `DECIMAL(18, 2)` — zero IEEE 754 floats, `BR-FIN-01`, `DEC-01`).
   - Every `JournalTransaction` posted through `LedgerService.postBalancedJournal` enforces `SUM(DEBIT) === SUM(CREDIT)` in exact piasters across at least two lines before inserting into `ledger_entries`.
2. **Deadlock-Free Pessimistic Concurrency Locking (`BR-FIN-03`, `NFR-CORR-01`):**
   - `LedgerService` locks target wallet rows in strictly ascending ID order via `SELECT "id" FROM "wallets" WHERE "id" IN (...) ORDER BY "id" ASC FOR UPDATE` inside `PrismaService.runInTransaction` (defaults: `maxWait = 5,000 ms`, `timeout = 15,000 ms`).
   - During payment initiation (`PaymentsService`), the payer wallet lock spans **fraud/limit evaluation + velocity counting + balance check + hold posting + inquiry consumption** in a single ACID transaction, preventing concurrent race conditions from causing negative balances or breaching daily/velocity limits (`DEF-04`).
   - During completed-payment refunds (`RefundsService`), `SELECT "id" FROM "payments" WHERE "id" = $1 FOR UPDATE` combined with partial unique index `refund_transactions_active_payment_uidx` prevents concurrent double-refunds (`DEF-05`, `DEF-06`).
3. **Database-Layer Immutability & Referential Integrity (4 Applied Migrations):**
   - **Zero `ON DELETE CASCADE` on financial or audit history (`APR-03`):** All financial, ledger, and audit FKs use `ON DELETE RESTRICT` (`SET NULL` only on optional `notifications.outbox_event_id`).
   - **11 PostgreSQL `CHECK` constraints** (`20261206204110_init_paylink_schema`): enforce positive amounts, `limit_configurations` bounds, `kyc_submissions` non-self reviewer rule (`APR-09`), `journal_transactions` single-parent exclusivity (`DEC-04`), `ledger_accounts` wallet/system bucket mapping (`APR-10`), `wallet_funding_transactions` agent-cash source wallet rule (`DEC-08`), `audit_logs` actor rule (`DEC-06`), and `promotions` date window validity.
   - **7 PostgreSQL immutability & primary-key protection triggers:**
     - `20261207120000_financial_ledger_immutability_triggers`: `trg_ledger_entries_immutable`, `trg_journal_transactions_immutable`, `trg_wallet_funding_transactions_immutable`, `trg_wallets_pk_immutable`, `trg_ledger_accounts_pk_immutable`, `trg_fee_configurations_pk_immutable`.
     - `20261211235500_audit_logs_immutability_trigger`: `trg_audit_logs_immutable` (blocks any `UPDATE` or `DELETE` on `audit_logs`, enforcing `APR-11` even against direct SQL).
   - **1 partial unique index** (`20261211223000_active_refund_unique_index`): `refund_transactions_active_payment_uidx` allows retrying a `FAILED` refund while blocking concurrent duplicate `INITIATED`/`COMPLETED` refunds on the same payment.

---

## 4. Options Considered

### Option A: Shared PostgreSQL 17 Schema with Logical Module Ownership, Centralized Double-Entry Ledger & DB Triggers (**Selected**)
Use a single PostgreSQL 17 database with foreign-key integrity across all 25 tables, logical module write ownership, shared `PrismaTransactionClient` (`tx`) propagation across cooperating services, and DB-level `CHECK` constraints and immutability triggers.

- **Advantages:**
  - True single-database ACID atomicity across `Fraud` + `Wallet Lock` + `Ledger` + `Payment` + `BillInquiry` + `Audit` + `Outbox`.
  - Database-enforced referential integrity (`39` FKs, `11` CHECKs, `7` triggers) catches bugs even if application code has a defect.
  - Zero double-entry drift: balances are mathematically derived from immutable ledger lines (`BR-FIN-02`) and verified by 15 PostgreSQL database E2E suites (`backend/test/database/e2e/`).
- **Disadvantages:**
  - Prisma exposes all 25 models on `PrismaService`, so read-only cross-table access requires discipline and code review rather than physical DB separation.
  - High write contention on a single hot wallet (e.g., one retail agent terminal) serializes on `SELECT ... FOR UPDATE`, and balance derivation scans ledger entries unless indexed (`(ledger_account_id, created_at)`) or snapshotted at high volume.

### Option B: Mutable `wallets.available_balance` / `held_balance` Columns Updated In-Place
Store balances directly as mutable `DECIMAL(18, 2)` columns on `wallets` and update them via `UPDATE wallets SET available_balance = available_balance - $1`.

- **Advantages:**
  - Constant-time `O(1)` balance reads without `SUM()` aggregation over `ledger_entries`.
- **Disadvantages:**
  - Directly violates `FR-05`, `BR-FIN-02` (*"No wallet balance may ever be updated via direct row overwrite"*), and `APR-05`.
  - Risk of silent divergence between cached balance columns and historical ledger entries under partial failures or manual fixes.

### Option C: Physical Database-per-Module (Separate PostgreSQL Schemas/Instances) + Distributed Sagas
Isolate Identity, Wallets/Ledger, Payments, Audit, Notifications, and Reconciliation into physically separate databases with zero cross-module foreign keys and Saga choreography.

- **Advantages:**
  - Physically impossible for `PaymentsService` or `FraudModule` to query another module's tables directly.
  - Independent DB scaling and migration pipelines per service.
- **Disadvantages:**
  - Loses atomic `tx` across payment hold, inquiry consumption, audit logging, and outbox publishing; requires compensating transactions and eventual consistency across money movements.
  - Loses PostgreSQL FK enforcement (`audit_logs.ledger_entry_id`, `journal_transactions.payment_id`, `payments.payer_wallet_id`) and violates the single-database baseline (`ASM-02`, `APR-03`).

---

## 5. Decision & Cross-Module Data Access Rules

Adopt **Option A** with the following explicit governance rules enforced in code and reviews:
1. **Write Exclusivity for Core Financial & Audit Tables:** Only `LedgerService` may insert into `journal_transactions` and `ledger_entries`; only `AuditService` may insert into `audit_logs`; no service may `UPDATE` or `DELETE` immutable ledger/audit rows (enforced by PostgreSQL triggers).
2. **Atomic Transaction Propagation (`tx`):** Orchestrating services (`PaymentsService`, `WalletsService`, `RefundsService`, `DisputesService`, `ReconciliationService`) open `prisma.runInTransaction(async (tx) => ...)` and pass `tx` into `LedgerService`, `AuditService`, `BillInquiriesService`, `FraudService`, and `NotificationsService` so money movements, state transitions, audit logs, and outbox events commit atomically.
3. **Explicit Service Contracts Preferred for Cross-Module Reads:** New cross-module reads must use exported service contracts (`WalletsService`, `UsersService`, `BillersService`, `PaymentsService`). Existing read-only direct queries (`PaymentsService` → `wallets`, `FraudModule` → `payments`, `WalletsService` → `ledger_entries`) are documented as known bounded exceptions rather than hidden.
4. **Disjoint Outbox Partitioning:** `outbox_events` is shared by `NotificationsModule` and `ReconciliationModule` strictly via mutually exclusive `eventType` allow-lists (`ALL_NOTIFICATION_EVENT_TYPES` vs `RECONCILIATION_OUTBOX_EVENT_TYPES`), preventing cross-domain consumption conflicts.

---

## 6. Consequences & Trade-Offs

- **Guaranteed Financial Conservation:** Double-entry `SUM(DEBIT) = SUM(CREDIT)`, `DECIMAL(18, 2)` precision, ascending `FOR UPDATE` locking, and PostgreSQL immutability triggers eliminate negative balances, double-refunds, and silent ledger tampering (verified across `test/database/e2e/` and `test/core-integration.e2e-spec.ts`).
- **Scaling Consideration for Balance Derivation:** Deriving balances from `ledger_entries` is exact and fast for moderate account histories (indexed on `(ledger_account_id, created_at)`), but very high-volume agent accounts will eventually benefit from verified periodic balance checkpoints/materialized snapshots paired with ledger delta aggregation.
- **Tech Debt Visibility:** Consolidating `PaymentsService`'s remaining `prisma.wallet.findUnique` reads behind `WalletsService` and `UsersService`'s initial wallet/ledger bootstrap behind a `WalletsService`/`LedgerService` provisioning helper are clean future refactorings that require zero schema changes.
