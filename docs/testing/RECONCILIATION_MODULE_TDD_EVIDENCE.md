# PayLink — ReconciliationModule TDD Evidence & Verification Record

**Module:** `ReconciliationModule` (`backend/src/modules/wallet-financial/reconciliation/`)  
**Owner:** Ahmed  
**Branch:** `feat/reconciliation-module`  
**Requirements:** `FR-26`, `US-27`, `UC-07`, `FR-11`, `FR-13`, `FR-25`, `BR-FIN-01`, `BR-PAY-05`, `ASM-08`, Hard Case #7  
**Date:** 2026-12-12  

---

## 1. TDD Commit Sequence (Git Evidence)

| Phase | Commit Hash | Commit Message | Outcome Recorded |
| :--- | :--- | :--- | :--- |
| **RED** | `ff2edc179b3c107d0fa8f580478e8c4974e7edb5` | `test(reconciliation): add failing TDD tests for PAID-vs-FAILED mismatch, matching, and safety invariants` | Executed `npx vitest run src/modules/wallet-financial/reconciliation/reconciliation.service.spec.ts` → **8/8 failed** (`NotImplementedException: ReconciliationService.ingestAndReconcile is ready for sprint implementation`). |
| **GREEN** | `332ee3c6370fc4027eff032faa96f14eff89df00` | `feat(reconciliation): implement settlement ingestion, discrepancy classification, atomic persistence, and Support query API` | Added public read-only and state-machine-enforced contracts on `PaymentsService` (`findPaymentsForReconciliation`, `resolvePaymentFromReconciliation`), implemented `ReconciliationService`, `ReconciliationController`, and DTOs; executed `vitest` + `tsc` + `eslint` → **3 files, 20/20 passed**, 0 typecheck errors, 0 lint errors. |
| **REFACTOR** | `40c6961b75ac2d17c0330499547dcfc0361748f0` | `refactor(reconciliation): extract settlement parsers, matching/classification engine, safe storage port, and event consumer` | Separated provider-boundary CSV parsing (`parsers/settlement-csv.parser.ts` reusing `NetCoAdapter.parseBatchResultCsv` via `BillerAdapterFactory`), pure matching/classification/summary engine (`engine/reconciliation-matcher.util.ts`), path-traversal-safe `LocalSettlementFileStorage` (`storage/local-settlement-file.storage.ts`), and acyclic `ReconciliationEventConsumer` / `OutboxOnlyReconciliationEventPublisher`; executed `vitest` + `tsc` + `eslint` → **7 files, 35/35 passed** (including `AppModule` acyclic DI graph). |
| **INTEGRATION / E2E** | `bec5a14bed8a402fa674d97d8464bc3df3b566cd` | `test(reconciliation): add PostgreSQL integration, duplicate-file, RBAC, and Hard Case #7 E2E tests` | Added unmocked PostgreSQL 17 suite `backend/test/reconciliation.e2e-spec.ts` (8 tests covering Hard Case #7, duplicate-file protection, `UNKNOWN` resolution vs missing-`UNKNOWN` safety, NetCo `BATCH_CSV`, invalid-file atomicity, `ON DELETE RESTRICT`, RBAC, event consumer idempotency, and DB rollback), expanded `reconciliation.service.spec.ts` to 11 tests (**91.44%** line coverage), and hardened `NetCoSettlementParser` DI fallback for partial `BillerAdapterFactory` overrides in existing E2E suites. |

---

## 2. File-Format, Schema, and Cross-Module Decisions

### Schema Changes
- **Zero schema changes and zero migrations modified or added.** Reused all existing foundation models and enums verbatim: `SettlementFile` (`fileChecksum @unique`), `ReconciliationReport` (`settlementFileId @unique`, `summaryJson`), `ReconciliationEntry` (`paymentId`, `billerTransactionRef`, `billerStatus`, `internalStatus`, `billerAmount`, `internalAmount`, `matchResult`, `resolutionAction`), `SettlementFileStatus`, `ReconciliationReportStatus`, `ReconciliationMatchResult`, `OutboxEvent`, and `AuditLog`.

### File-Format & Domain Rules Grounded in Existing Contracts
1. **NetCo (`BATCH_CSV`):** Reuses Ahmed's existing `NetCoAdapter.parseBatchResultCsv` (`payment_reference,bill_reference,amount,status[,external_ref]`) via `NetCoSettlementParser`.
2. **Standard Biller CSV Baseline (`StandardBillerSettlementCsvParser`):** Header-driven RFC-4180 CSV parser isolated behind `SettlementFileParser` / `SettlementParserRegistry` aligned with `Payment` & `ReconciliationEntry` columns (`payment_reference` / `external_transaction_reference`, `amount` / `bill_amount`, `status` / `biller_status`, optional `bill_reference`, `currency` strictly `EGP`, `settled_at`, `settlement_record_id`).
3. **Unique File Identifier:** `settlement_files.file_checksum` (`@unique`); SHA-256 computed automatically if omitted, verified against content when a 64-hex SHA-256 digest is supplied.
4. **Stable Matching Key:** Strictly scoped to `billerId`; primary match on trimmed `Payment.paymentReference`, secondary match on unique `Payment.externalTransactionReference` (ambiguous external references flagged `CRITICAL_DISCREPANCY`).
5. **Exact Monetary Comparison & Currency:** Strictly `EGP` (`docs/requirements.md` §3.2) compared against `Payment.billAmount` (biller-settled principal excluding PayLink `serviceFee`) using exact `Prisma.Decimal(18, 2)` (`BR-FIN-01`, `DEC-01`).
6. **Timezone & Date Semantics:** Strict UTC calendar dates (`YYYY-MM-DD` → `T00:00:00.000Z`, `ASM-08`, `DATABASE_DESIGN.md` §2).
7. **Safety & Module Boundaries:**
   - `ReconciliationService` never reads or writes `payments` via Prisma; it calls `PaymentsService.findPaymentsForReconciliation` and `PaymentsService.resolvePaymentFromReconciliation` (which enforces `PaymentStateMachine` and rejects `FAILED`/`REFUNDED`/`COMPLETED`/`REJECTED`).
   - Hard Case #7 (`PAID` vs `FAILED` / `REFUNDED`) creates `ReconciliationEntry(CRITICAL_DISCREPANCY)` for Support review without overwriting payment state or issuing a refund.
   - `UNKNOWN` payments missing from a settlement file are flagged `MISSING_IN_BILLER` with `resolutionAction = 'AWAITING_BILLER_CONFIRMATION_NO_AUTO_REFUND'` and are **never** automatically refunded.

### Open Decisions Requiring Team / Stakeholder Confirmation
1. **Vendor-Specific Settlement File Columns (`OQ-01` / `DEC-16`):** External vendor CSV header names, file naming convention, and timestamp formats for ElectroCo, AquaCo, TopUpNet, and NetCo remain unfinalized in the Student Brief. The `SettlementParserRegistry` strategy boundary isolates per-biller parsers so vendor-specific schemas can be added without modifying core reconciliation logic.
2. **Operational Cutoff Timezone (`UC-07` vs `ASM-08`):** `UC-07` cites `02:00 Cairo Time` as an illustrative batch window while `ASM-08` standardizes backend persistence and rolling windows to UTC. `businessDate` / `reportDate` currently evaluate strictly on UTC `YYYY-MM-DD` boundaries until an official Cairo-vs-UTC settlement cutoff policy is confirmed.
3. **Phase 2 Broker Binding (Coordinate with Osama):** `ReconciliationModule` persists durable `OutboxEvent` rows (`reconciliation.report.generated`, `reconciliation.discrepancy.detected`), exposes `RECONCILIATION_EVENT_PUBLISHER` (default `OutboxOnlyReconciliationEventPublisher`), and exposes `ReconciliationEventConsumer.handleSettlementFileReceived` (`reconciliation.settlement_file.received`). Wiring to the chosen Phase 2 message broker (RabbitMQ / Redis Streams) awaits team ADR approval and Osama's broker/outbox publisher setup.
4. **`PaymentsService` Cross-Module Contract Review (Coordinate with Osama):** Added additive `findPaymentsForReconciliation` and `resolvePaymentFromReconciliation` methods on `PaymentsService` reusing private `applyBillerExecutionOutcome`; Osama should review and approve these contracts in PR review.
5. **Module Placement & Ownership (`MODULE_CATALOG.md`):** Preserved `ReconciliationModule` under `backend/src/modules/wallet-financial/reconciliation/` to maintain zero breaking import churn while recording Ahmed as Phase 2 owner.

---

## 3. Executed Verification Results

Executed inside `node:26-alpine` (`paylink-app:latest`, Node `v26.14.0`) against live PostgreSQL 17 (`paylink-db-1`, isolated database `paylink_test`):

| Check | Command | Actual Result |
| :--- | :--- | :--- |
| Schema validation | `npm run db:validate` | **PASSED** (`prisma/schema.prisma` valid) |
| Migrations | `npm run db:migrate:deploy` | **PASSED** (4/4 applied; 0 new/modified migrations) |
| Typecheck | `npm run typecheck` | **PASSED** (0 errors) |
| Lint | `npm run lint` | **PASSED** (0 errors, 0 warnings across `src/**/*.ts` & `test/**/*.ts`) |
| Build | `npm run build` | **PASSED** (`nest build` clean) |
| All Unit Tests | `npx vitest run --testTimeout=20000` | **PASSED** — **42/42 files, 244/244 tests** |
| ReconciliationModule Coverage | `npx vitest run --coverage --coverage.include="src/modules/wallet-financial/reconciliation/**/*.ts" src/modules/wallet-financial/reconciliation/` | **PASSED** — **91.44% lines** (`reconciliation.service.ts` 89.02%, `reconciliation.controller.ts` 100%, `reconciliation-matcher.util.ts` 92.40%, `settlement-csv.parser.ts` 96.07%, `reconciliation-event.consumer.ts` 90.00%, `outbox-reconciliation-event.publisher.ts` 100%, `local-settlement-file.storage.ts` 88.23%) |
| All PostgreSQL 17 E2E Suites | `npx vitest run --config ./vitest.config.e2e.ts --testTimeout=30000 --maxWorkers=2` | **PASSED** — **8/8 files, 64/64 tests** (including **8/8** in `test/reconciliation.e2e-spec.ts`) |
