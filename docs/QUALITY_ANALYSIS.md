# PayLink — Architecture Quality Attribute Analysis

**Date:** 2026-12-17 | **Baseline:** `main` (`9c8197f`) | **Related ADRs:** [ADR-001](adr/ADR-001-architecture-style.md), [ADR-002](adr/ADR-002-notification-broker-and-outbox-worker.md), [ADR-003](adr/ADR-003-data-ownership-and-ledger.md)

> **Measurement vs. Design Expectation Rule:** Every claim below explicitly separates **verified measurements** executed in this repository from **design expectations / unexecuted targets**. No availability SLA percentage or unexecuted throughput/latency guarantee is claimed.

---

## 1. Performance (`NFR-PERF-01`, `RISK-05`)

- **Scenario:** Month-end utility payment spike targeting `NFR-PERF-01` (**100 payments/sec sustained for 60 seconds, p95 ≤ 200 ms** against sub-second mock billers) alongside concurrent wallet reads and background notification/reconciliation traffic.
- **Relevant Architectural Mechanisms:**
  - **Async side-effect offloading (`ADR-002`):** SMS/Push/Email dispatch and settlement reconciliation run in standalone `notification-worker` and `reconciliation-worker` containers via Redis Streams, removing notification retries and CSV ingestion from the synchronous `POST /api/v1/payments` HTTP path.
  - **Database indexing & locking (`ADR-003`):** 88 PostgreSQL indexes (including `(ledger_account_id, created_at)`, `(payer_wallet_id, created_at)`, unique `idempotency_key`) and narrow row-level locks (`SELECT "id" FROM "wallets" ... ORDER BY "id" ASC FOR UPDATE`, `PrismaService.runInTransaction` `maxWait=5s`, `timeout=15s`).
  - **Bounded external I/O:** Hard 10-second `AbortController` timeout (`BR-BIL-01`) prevents hanging sockets from exhausting HTTP connections.
- **Strengths (Measured vs. Expected):**
  - *Measured:* Database index/precision and concurrency race-condition E2E tests pass deterministically against PostgreSQL 17 (`44/44` E2E suites, `152` tests), and k6/JMeter benchmark harnesses (`backend/test/performance/`) are implemented and unit-validated.
  - *Design expectation:* Non-overlapping customer wallets execute concurrently without cross-wallet lock contention; offloading async workers keeps the API event loop focused on short HTTP transactions.
- **Limitations:**
  - **Not yet measured at target load:** No executed 60-second `100 req/s` k6 or JMeter report is committed in `backend/test/performance/jmeter/reports/` yet; actual p95 latency and peak RPS on this deployment remain **unverified** until the load suite is executed against the live Docker Compose stack.
  - Dynamic balance derivation (`SUM` over `ledger_entries`) grows with per-account entry count, and all writes against a single hot wallet (e.g., a busy retail agent) serialize on `SELECT ... FOR UPDATE`.
- **Remaining Risks:** Single-instance `app` + PostgreSQL connection-pool saturation or slow biller adapters (e.g., AquaCo 2–4s latency) holding Node/HTTP connections under peak load (`RISK-02`, `RISK-05`). Mitigation: run `npm run perf:k6:payments` against Docker Compose, tune `pg` pool size, and add periodic ledger snapshots if hot-wallet histories grow large.

---

## 2. Availability & Fault Isolation (`NFR-RESI-01`, `BR-BIL-01`, `BR-NOT-01`)

- **Scenario:** An external biller (`AquaCo` or `ElectroCo`), an SMS/Push gateway, or the Redis broker experiences slowness, 5xx errors, or total outage while customers continue paying bills to healthy billers.
- **Relevant Architectural Mechanisms:**
  - **Per-call biller timeouts & safe degradation (`BR-BIL-01`):** `sendRequestWithTimeout` caps live biller calls at `10,000 ms`; timeouts and transient 5xx/network errors normalize to `UNKNOWN` (`HTTP 202`), keep funds safely in `HELD`, and schedule automated retries at `+1m`, `+5m`, `+15m` (with nightly reconciliation fallback) instead of failing or prematurely refunding.
  - **Transactional Outbox + Redis Streams (`ADR-002`):** Committed payments write `outbox_events` in PostgreSQL; SMS/Push/Email outages retry up to 3 times with exponential backoff → `UNDELIVERED` without ever rolling back a payment (`Hard Case #5`), and Redis outages leave outbox rows `PENDING` in PostgreSQL for automatic relay recovery.
  - **Crash-safe worker recovery & health probes:** `docker-compose.yml` defines healthchecks for `db`, `redis`, `app` (`GET /`, `GET /health/db`), and all mock billers; Redis consumer groups recover unacknowledged messages (`XREADGROUP ... 0`, `XAUTOCLAIM`).
- **Strengths (Measured vs. Expected):**
  - *Measured:* Automated PostgreSQL 17 E2E suites verify ElectroCo timeouts/5xx → `UNKNOWN` + retry resolution (`biller-mock-servers.e2e-spec.ts`), SMS provider failure leaving payments `COMPLETED` (`notifications.e2e-spec.ts`), duplicate TopUpNet callbacks ignored idempotently (`Hard Case #6`), and Redis broker failure/restart recovery (`reconciliation-broker.e2e-spec.ts`).
  - *Design expectation:* Outage in one external biller does not block transactions to operational billers (`NFR-RESI-01`); chaos k6 suite `05-resilience-chaos` is prepared to measure this under load.
- **Limitations:**
  - **No measured uptime SLA:** No production availability percentage is claimed; the deployment is a single-node Docker Compose stack (`1` `app`, `1` `db`, `1` `redis`, `1` worker per domain).
  - No circuit breaker or per-biller HTTP connection bulkhead is implemented yet beyond the 10-second timeout.
- **Remaining Risks:** Single-point-of-failure on `postgres:17-alpine` and `app`; sustained slowness on one biller under high concurrency could consume shared outbound sockets before hitting the 10s timeout. Mitigation: add per-biller circuit breakers/concurrency limits and multi-replica `app` + managed PostgreSQL HA for production.

---

## 3. Modifiability (`NFR-MOD-01`, `FR-06`, `FR-15`, `FR-24`)

- **Scenario:** A utility provider introduces a breaking API upgrade (Phase 2 **ElectroCo API v2**: renamed fields, EGP ↔ integer piaster conversion, HMAC-SHA256 request signing), an administrator onboards a new biller (`Hard Case #8`), or fee/limit rules change dynamically.
- **Relevant Architectural Mechanisms:**
  - **Hexagonal Ports & Design Patterns (`ADR-001`):** `BillerAdapter` + `BillerAdapterFactory` isolate protocol dialects (`ElectroCo` REST v2, `AquaCo` SOAP/XML, `TopUpNet` REST async, `NetCo` Batch CSV); `FeeStrategy` isolates fee formulas; `FraudCheckHandler` Chain of Responsibility isolates risk rules; `SettlementParserRegistry` isolates vendor CSV formats; `NotificationEventBroker` / `ReconciliationEventBroker` + shared `RedisStreamsClient` isolate messaging transport.
  - **Database-driven configuration:** Billers, dynamic input schemas (`biller_service_schemas`), fee rules (`fee_configurations`), promotions (`promotions`), and tier limits (`limit_configurations`) update via Admin REST APIs without code redeployment (`FR-06`, `FR-24`).
- **Strengths (Measured):**
  - *Measured (`ElectroCo API v2`, PR #56):* `git diff --stat main` proved **zero source modifications** outside the ElectroCo adapter (`electroco.adapter.ts`, `electroco-v2.util.ts`), `mock-billers/electroco/server.mjs`, ElectroCo env/Compose config, ElectroCo tests, and docs — `PaymentsModule`, `WalletsModule`, `LedgerModule`, `FeesModule`, `BillInquiriesModule`, and other adapters required **0 lines changed**.
  - *Measured (`Hard Case #8` & Acyclic Graph):* Onboarding a brand-new `REST_SYNC` biller executes end-to-end with zero code edits (`biller-mock-servers.e2e-spec.ts`), and `app.module.spec.ts` enforces zero circular dependencies across all 17 domain modules.
- **Limitations:**
  - All 17 modules and both workers still build from one NestJS repository (`AppModule`) and share one PostgreSQL schema (`ADR-003`), so schema migrations and shared contracts (`src/common/`) require cross-team coordination.
  - A few direct read-only cross-table queries (`PaymentsService` → `wallets`, `FraudModule` → `payments`, `WalletsService` → `ledger_entries`) couple those services to specific Prisma column shapes.
- **Remaining Risks:** Accidental cross-module table writes or circular imports as the team adds features. Mitigation: preserve `app.module.spec.ts` CI gate, enforce `git diff --stat` reviews on integration PRs, and route remaining direct wallet reads through `WalletsService` in future cleanup.
