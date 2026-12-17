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

---

## 4. Phase 2 Broker Evolution TDD Evidence (`2026-12-17`)

**Branch:** `feat/reconciliation-broker-evolution`
**Owner:** Shimaa (Reconciliation Event-Driven Broker Evolution)
**Requirements:** Brief §3.4 / §5.1 (Phase 2 Event-Driven Architecture Evolution), `ADR-002`, `FR-26`, `NFR-CORR-01`, `NFR-RESI-01`, `NFR-MOD-01`, `RISK-06`

### 4.1 TDD Commit Sequence

| Phase | Commit Hash | Commit Message | Outcome Recorded |
| :--- | :--- | :--- | :--- |
| **RED** | `4d5a520` | `test(reconciliation): add failing RED tests for Redis Streams broker, outbox relay, retries, and restart recovery` | Executed `npx vitest run src/common/broker/redis-streams.client.spec.ts src/modules/wallet-financial/reconciliation/broker/redis-streams-reconciliation.broker.spec.ts src/modules/wallet-financial/reconciliation/events/reconciliation-outbox-relay.service.spec.ts` → **3/3 test files failed** (missing modules before implementation). |
| **GREEN** | `6afe6cd` | `feat(reconciliation): extract shared RedisStreamsClient and implement durable Reconciliation broker, publisher, consumer, and outbox relay` | Extracted domain-agnostic `common/broker/redis-streams.client.ts`, refactored `RedisStreamsNotificationBroker` onto it, implemented `RedisStreamsReconciliationBroker`, `InMemoryReconciliationBroker`, `BrokerReconciliationEventPublisher`, `ReconciliationOutboxRelayService`, enhanced `ReconciliationEventConsumer`, preserved strict transactional outbox in `ReconciliationService`, and wired `ReconciliationModule` (`OnModuleDestroy`). Executed `vitest` (15/15 files, 64/64 tests), `typecheck` (0 errors), and `lint` (0 errors). |
| **WORKER & COMPOSE** | `5a38e54` | `feat(reconciliation): add standalone reconciliation-worker, env validation, and Docker Compose integration` | Added `backend/src/worker/reconciliation.worker.ts`, reconciliation env validation + unit tests (`env.validation.ts`/`env.validation.spec.ts`), `app.module.spec.ts` acyclic DI verification, `reconciliation-worker` service in `docker-compose.yml` (reusing existing `redis:7-alpine`), and `.env.example` documentation. Verified `docker compose config --quiet`, `env.validation.spec.ts` (13/13), `app.module.spec.ts` (1/1), and `npm run build` (`dist/worker/reconciliation.worker.js` + `dist/worker/notifications.worker.js`). |
| **E2E (PostgreSQL + Live Redis)** | `9c54af6` | `test(reconciliation): add PostgreSQL 17 and live Redis 7 Streams E2E tests for reconciliation broker evolution` | Added `backend/test/reconciliation-broker.e2e-spec.ts` (6 tests: 3 PostgreSQL transactional outbox/relay tests + 3 live Redis 7 Streams E2E tests covering full inbound→outbox→Redis→consume→`XACK` loop, duplicate delivery idempotency, real TCP broker outage/recovery, and crash/restart PEL recovery via `XREADGROUP ... 0` & `XAUTOCLAIM`). Executed with `REQUIRE_LIVE_REDIS=true` against live PostgreSQL 17 and Redis 7 → **6/6 passed**. |

### 4.2 Executed Verification Results (Phase 2 Broker Evolution)

Executed on Windows host against live Docker PostgreSQL 17 (`paylink-db-1`, port `5433`) and live Docker Redis 7 (`paylink-redis-1`, `redis:7-alpine --appendonly yes`, port `6379`):

| Check | Command | Actual Result |
| :--- | :--- | :--- |
| Schema validation | `npm run db:validate` | **PASSED** (`prisma/schema.prisma` valid; 0 schema/migration changes) |
| Typecheck | `npm run typecheck` | **PASSED** (0 errors) |
| Lint | `npm run lint` | **PASSED** (0 errors, 0 warnings across `src/**/*.ts` & `test/**/*.ts`) |
| Build | `npm run build` | **PASSED** (`dist/main.js`, `dist/worker/notifications.worker.js`, `dist/worker/reconciliation.worker.js` built cleanly) |
| All Unit Tests | `npx vitest run --maxWorkers=4 --testTimeout=20000` | **PASSED** — **69/69 files, 348/348 tests** (including `app.module.spec.ts` acyclic DI check, `redis-streams.client.spec.ts`, `redis-streams-reconciliation.broker.spec.ts`, `reconciliation-outbox-relay.service.spec.ts`, and all Notifications tests) |
| Broker & Reconciliation Line Coverage | `npx vitest run --coverage --coverage.include="src/common/broker/**/*.ts" --coverage.include="src/modules/wallet-financial/reconciliation/**/*.ts" src/common/broker/ src/modules/wallet-financial/reconciliation/` | **PASSED** — **88.38% lines** (`reconciliation-outbox-relay.service.ts` **100%**, `broker-reconciliation-event.publisher.ts` **100%**, `reconciliation-event.consumer.ts` **83.33%**, `redis-streams.client.ts` **82.32%**, `in-memory-reconciliation.broker.ts` **91.30%**, `reconciliation.service.ts` **89.30%**, `reconciliation.controller.ts` **100%**) |
| Live PostgreSQL 17 + Redis 7 E2E Suites | `REQUIRE_LIVE_REDIS=true REDIS_URL=redis://127.0.0.1:6379 npx vitest run --config ./vitest.config.e2e.ts --testTimeout=30000 --maxWorkers=2` + `test/notifications.e2e-spec.ts --hookTimeout=30000` | **PASSED** — **44/44 E2E suites, 151/151 tests** (including **6/6** in `test/reconciliation-broker.e2e-spec.ts`, **8/8** in `test/reconciliation.e2e-spec.ts`, and **3/3** in `test/notifications.e2e-spec.ts`) |
| Docker Compose Integration Smoke Test | `docker compose up -d --build` + live `reconciliation.settlement_file.received` event published to `paylink:reconciliation:events` via `paylink-app-1` → consumed by `paylink-reconciliation-worker-1` | **PASSED** — All 8 containers running (`app`, `db`, `redis`, 3 mock billers healthy; `notification-worker` & `reconciliation-worker` running against shared `redis:7-alpine`); `reconciliation-worker-1` consumed inbound event (`consumed=1`), persisted `settlement_files#35` (`PROCESSED`) & `reconciliation_reports#35`, published outbox `#426` (`reconciliation.report.generated`) & `#427` (`reconciliation.discrepancy.detected`) to Redis and marked both `PUBLISHED`, consumed & `XACK`ed both (`XINFO GROUPS` confirmed `pending=0, lag=0`), and `GET /health/db` returned `{"status":"ok","database":"up"}` |
