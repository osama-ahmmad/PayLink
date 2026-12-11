# PayLink — Database Design Specification

**Document date:** 2026-12-06  
**Database Engine:** PostgreSQL 17 (`postgres:17-alpine`)  
**ORM / Schema Tooling:** Prisma `7.10.1` (`prisma-client` ESM generator + `@prisma/adapter-pg` + `pg`)  
**Prisma Schema:** `backend/prisma/schema.prisma`  
**Initial Migration:** `backend/prisma/migrations/20261206204110_init_paylink_schema/migration.sql` *(Created & Applied)*  
**Prisma CLI Config:** `backend/prisma7.config.ts`  
**Decision Register:** `docs/database/DECISION_REGISTER.md`  
**Data Dictionary:** `docs/database/DATA_DICTIONARY.md`  

---

## 1. Architecture & Configuration Overview

PayLink uses **PostgreSQL 17** as its single relational source of truth (`ASM-02`, `AMB-07`) with **25 relational tables**, **29 PostgreSQL enums**, **39 foreign keys**, **88 indexes**, and **11 domain `CHECK` constraints** organized into five bounded groups matching `docs/design/paylink-erd.md`:

1. **Identity, KYC & Limits (4 tables):** `users`, `kyc_submissions`, `wallets`, `limit_configurations`
2. **Wallet & Double-Entry Ledger (4 tables):** `ledger_accounts`, `journal_transactions`, `ledger_entries`, `wallet_funding_transactions`
3. **Billers, Inquiries, Payments, Disputes & Refunds (9 tables):** `billers`, `biller_service_schemas`, `bill_inquiries`, `payments`, `payment_state_history`, `payment_callbacks`, `agent_payment_approvals`, `dispute_tickets`, `refund_transactions`
4. **Fees, Promotions, Audit, Notifications & Outbox Events (5 tables):** `fee_configurations`, `promotions`, `audit_logs`, `notifications`, `outbox_events`
5. **Settlement & Reconciliation (3 tables):** `settlement_files`, `reconciliation_reports`, `reconciliation_entries`

### Prisma 7 Runtime & CLI Separation
- **CLI Configuration (`backend/prisma7.config.ts`):** Loads `.env` via `dotenv/config` and passes `DATABASE_URL` to Prisma CLI commands (`validate`, `generate`, `migrate`).
- **Runtime Connection (`backend/src/prisma/prisma.service.ts`):** Extends the generated ESM `PrismaClient` (`backend/src/generated/prisma/client.js`, git-ignored) using `@prisma/adapter-pg` (`PrismaPg`) fed by NestJS `ConfigService`, and exposes `runInTransaction(fn, options)` for atomic multi-module financial writes.
- **Migration History Protection:** Root `.gitignore` negates `!backend/prisma/migrations/**/*.sql` so Prisma migration SQL files are version-controlled in Git.

---

## 2. Schema Conventions, Precision & Core Invariants

| Convention | Finalized Standard | Reference |
| :--- | :--- | :--- |
| Primary Keys | `BigInt` auto-increment (`@id @default(autoincrement())`); primary-key updates are prohibited | `APR-01` |
| Naming | Prisma models: `PascalCase`; Prisma fields: `camelCase`; PostgreSQL tables & columns: `snake_case` via `@@map` / `@map` | `APR-01` |
| Monetary & Fee Types | Exact `DECIMAL(18, 2)` (`@db.Decimal(18, 2)`); zero IEEE 754 floats; `ROUND_HALF_UP` at calculation boundaries | `APR-02`, `DEC-01`, `BR-FIN-01` |
| Percentage Rates | Exact `DECIMAL(5, 2)` (`@db.Decimal(5, 2)`) stored as **explicit percentage points** (`1.50` = `1.5%`, `2.20` = `2.2%`, `40.00` = `40%`); divide by `100` in exact decimal math | `DEC-01` |
| Timestamps | UTC `TIMESTAMPTZ` (`@db.Timestamptz(6)`); calendar dates (`business_date`, `report_date`) use `@db.Date` | `APR-02`, `ASM-08` |
| Double-Entry Ledger | `wallets` stores **no** mutable balance columns; `available_balance` and `held_balance` are derived from immutable `ledger_entries` via `AVAILABLE` / `HELD` `ledger_accounts` | `FR-05`, `BR-FIN-02`, `APR-05`, `DEC-05` |
| Concurrency | Financial writes execute inside `prisma.runInTransaction(...)` with row-level locks (`SELECT ... FOR UPDATE`) to guarantee zero negative balances and strict idempotency | `NFR-CORR-01`, `BR-FIN-03` |
| Terminal Immutability | `COMPLETED`, `REJECTED`, and `REFUNDED` are terminal. Support-approved completed-payment refunds create separate `refund_transactions` refunding bill amount only | `APR-12`, `AMB-01` |

---

## 3. Foreign Keys, Referential Actions & Database CHECK Constraints

Every relation follows `APR-03`: **38 FKs use `RESTRICT`, 1 optional non-financial FK (`notifications.outbox_event_id`) uses `SET NULL`, and 0 FKs use `CASCADE`.** User deletion uses `AccountStatus.DEACTIVATED` + `users.deleted_at`.

### Why Zero `CASCADE` Foreign Keys Are Used (39-FK Deletion Audit)
- **User references (11 FKs):** All `RESTRICT` because users are deactivated/soft-deleted (`AccountStatus.DEACTIVATED` + `deleted_at`), never physically deleted, preserving financial, KYC, and audit history.
- **Financial, ledger, and audit references (23 FKs):** All `RESTRICT` so financial transactions, double-entry ledger lines, disputes, refunds, reconciliation records, and immutable audit logs can never be cascade-deleted.
- **Operational messaging optional FK (1 FK):** `notifications.outbox_event_id` uses `SET NULL` so archiving published `outbox_events` never erases customer notification delivery history.
- **Candidate dependent tables audited and intentionally kept `RESTRICT` (4 FKs):** `biller_service_schemas` (billers are disabled via `BillerStatus.DISABLED`, not deleted), `agent_payment_approvals` (OTP authorization audit proof), `payment_callbacks` (external webhook deduplication & audit proof), and `payment_state_history` (immutable lifecycle trail). This matches `docs/design/paylink-erd.md`: *"CASCADE only where the dependent data is disposable and non-financial; none of the relationships above is designated for cascade deletion."*

### Database-Level `CHECK` Constraints (Enforced in Initial Migration)
1. `kyc_submissions_reviewer_rule_chk` (`APR-09`): `PENDING` requires `reviewed_by_user_id IS NULL AND reviewed_at IS NULL`; `APPROVED`/`REJECTED` require `reviewed_by_user_id IS NOT NULL AND reviewed_by_user_id <> user_id`.
2. `limit_configurations_bounds_chk` (`DEC-03`): `daily_payment_limit > 0 AND min_single_payment > 0 AND max_single_payment >= min_single_payment`.
3. `ledger_accounts_wallet_bucket_chk` (`APR-10`, `DEC-05`): `AVAILABLE`/`HELD` accounts require `wallet_id IS NOT NULL`; `SYSTEM` accounts require `wallet_id IS NULL`.
4. `journal_transactions_single_source_chk` (`DEC-04`): `num_nonnulls(wallet_funding_transaction_id, payment_id, refund_transaction_id) <= 1`.
5. `ledger_entries_positive_amount_chk` (`BR-FIN-02`): `amount > 0`.
6. `wallet_funding_transactions_source_wallet_chk` (`DEC-08`, `ASM-05`): `amount > 0` and `AGENT_CASH` requires distinct `source_wallet_id <> wallet_id`, while `SIMULATED_CARD` requires `source_wallet_id IS NULL`.
7. `bill_inquiries_amounts_chk`: `outstanding_amount >= 0 AND fee_amount >= 0 AND total_due = outstanding_amount + fee_amount`.
8. `payments_amounts_chk`: `bill_amount > 0 AND service_fee >= 0 AND agent_commission >= 0 AND total_amount = bill_amount + service_fee`.
9. `refund_transactions_positive_amount_chk`: `refund_amount > 0`.
10. `promotions_window_chk`: `promo_fee_override >= 0 AND promo_ends_at > promo_starts_at`.
11. `audit_logs_actor_user_chk` (`DEC-06`): `actor_type IN ('SYSTEM', 'BILLER_CALLBACK') OR actor_user_id IS NOT NULL`.

### Financial Immutability Triggers (Additive Migration `20261207120000_financial_ledger_immutability_triggers`)
The initial migration contained no triggers. This additive migration (the applied initial migration is untouched) adds:
1. `trg_ledger_entries_immutable`: rejects every `UPDATE`/`DELETE` on `ledger_entries` (append-only).
2. `trg_journal_transactions_immutable`: rejects `DELETE`, primary-key updates, and any update of a `POSTED` journal.
3. `trg_wallet_funding_transactions_immutable`: rejects `DELETE`, primary-key updates, and any update once status is `COMPLETED`/`FAILED` (`INITIATED → COMPLETED/FAILED` remains allowed).
4. `trg_wallets_pk_immutable`, `trg_ledger_accounts_pk_immutable`, `trg_fee_configurations_pk_immutable`: reject primary-key updates.

Verified against an isolated PostgreSQL 17 test database by `backend/test/wallet-financial.e2e-spec.ts`.

### Audit Trail Immutability Trigger (Additive Migration `20261211235500_audit_logs_immutability_trigger`)
Preserving all applied migrations untouched, this additive migration enforces `APR-01`, `APR-03`, `APR-11`, `FR-25`, and `NFR-AUD-01` at the PostgreSQL layer:
1. `trg_audit_logs_immutable` (`prevent_audit_log_mutation()`): rejects every `UPDATE` (including primary-key updates on `audit_logs.id`) and every `DELETE` on `audit_logs` with `ERRCODE = '23000'`.

Verified against an isolated PostgreSQL 17 test database by `backend/test/audit.e2e-spec.ts`.

---

## 4. Primary Model Responsibilities by Ownership Group

> Listed models denote **primary domain responsibilities**, not exclusive database ownership. Cross-module coordination uses exported services and shared contracts (`PrismaTransactionClient` for atomic transactions).

| Ownership Group (Owner) | Backend Module | Primary Prisma Models | PostgreSQL Tables |
| :--- | :--- | :--- | :--- |
| Group 1 — Identity & Admin (**Shimaa**) | `users` | `User` | `users` |
| Group 1 — Identity & Admin (**Shimaa**) | `kyc` | `KycSubmission` | `kyc_submissions` |
| Group 1 — Identity & Admin (**Shimaa**) | `limits` | `LimitConfiguration` | `limit_configurations` |
| Group 1 — Identity & Admin (**Shimaa**) | `auth` | *(Consumes `UsersService`)* | — |
| Group 2 — Biller Management (**Ahmed**) | `billers` | `Biller`, `BillerServiceSchema` | `billers`, `biller_service_schemas` |
| Group 2 — Biller Management (**Ahmed**) | `bill-inquiries` | `BillInquiry` | `bill_inquiries` |
| Group 3 — Wallet & Financial (**Mohammed**) | `wallets` | `Wallet`, `WalletFundingTransaction` | `wallets`, `wallet_funding_transactions` |
| Group 3 — Wallet & Financial (**Mohammed**) | `ledger` | `LedgerAccount`, `JournalTransaction`, `LedgerEntry` | `ledger_accounts`, `journal_transactions`, `ledger_entries` |
| Group 3 — Wallet & Financial (**Mohammed**) | `fees` | `FeeConfiguration` | `fee_configurations` |
| Group 3 — Wallet & Financial (**Mohammed**, *Provisional*) | `reconciliation` | `SettlementFile`, `ReconciliationReport`, `ReconciliationEntry` | `settlement_files`, `reconciliation_reports`, `reconciliation_entries` |
| Group 4 — Payment Processing (**Osama**) | `payments` | `Payment`, `PaymentStateHistory`, `PaymentCallback`, `AgentPaymentApproval` | `payments`, `payment_state_history`, `payment_callbacks`, `agent_payment_approvals` |
| Group 4 — Payment Processing (**Osama**) | `refunds` | `RefundTransaction` | `refund_transactions` |
| Group 4 — Payment Processing (**Osama**) | `disputes` | `DisputeTicket` | `dispute_tickets` |
| Supporting (**Shimaa**) | `audit` | `AuditLog` | `audit_logs` |
| Supporting (*Pending Assignment*) | `fraud` | *(Cross-cutting risk/velocity evaluator; reads `LimitsService`)* | — |
| Supporting (*Pending Assignment*) | `notifications` | `Notification`, `OutboxEvent` | `notifications`, `outbox_events` |
| Supporting (*Pending Assignment*) | `promotions` | `Promotion` | `promotions` |

---

## 5. Prisma 7 Commands & Safe Migration Workflow

Run all commands from `backend/`:

| Action | Command | Notes |
| :--- | :--- | :--- |
| Validate schema | `npm run db:validate` | Loads `prisma7.config.ts` |
| Generate Prisma Client | `npm run db:generate` | Outputs ESM client to `src/generated/prisma` (git-ignored) |
| Check migration status | `npx prisma migrate status` | Non-destructive verification against target DB |
| Deploy migrations (local/CI) | `npm run db:migrate:deploy` | Reproducible non-destructive application of `prisma/migrations/` |
| Create new additive migration | `npx prisma migrate dev --create-only --name <change>` | Review generated SQL before applying |
| Inspect DB visually | `npm run db:studio` | Local Prisma Studio |

Never run `prisma migrate reset`, `prisma db push` in place of migration history, or destructive SQL against shared/production databases.
