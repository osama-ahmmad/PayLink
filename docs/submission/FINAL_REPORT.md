# PayLink — Phase 2 Final Technical Report

**Course:** Advanced Software Engineering — Year Work Project (Phase 2 Final Submission)
**System:** PayLink — Digital Wallet & Utility Bill-Payment Backend
**Submission Date:** December 17, 2026 | **Repository:** `PayLink` (`backend/`, `mock-billers/`, `scripts/`, `docs/`)

---

## 1. Project Overview

**PayLink** is a backend financial platform enabling Egyptian customers and retail agents to pay utility bills (electricity, water, mobile top-ups, and internet) from EGP digital wallets. Because PayLink custodies user funds, its core engineering goals are **zero double-charges**, **zero negative balances**, **exact fixed-point decimal accounting**, **protocol isolation for external billers**, **full auditability**, and **reproducible automated deployment**.

### Core Capabilities & Technology Stack
- **Runtime & Framework:** Node.js `26.13.1`, NestJS `12` (TypeScript 6 ESM), Prisma `7.10.1` (`@prisma/adapter-pg`), PostgreSQL `17`, Redis `7` Streams, Vitest `5` (`@vitest/coverage-v8`), Supertest, Grafana k6, Docker Compose v2, GitHub Actions.
- **API Surface:** **78 REST endpoints across 17 NestJS controllers** (65 paths, 104 component schemas) documented via live Swagger UI (`/api/docs`), live OpenAPI JSON (`/api/docs-json`), and static snapshot (`docs/openapi.json`).
- **Domain Coverage (17 Modules):** Identity & Administration (`auth`, `users`, `kyc`, `limits`), Biller Management (`billers`, `bill-inquiries`), Wallet & Financial (`wallets`, `ledger`, `fees`, `reconciliation`), Payment Processing (`payments`, `refunds`, `disputes`), and Supporting (`audit`, `fraud`, `notifications`, `promotions`).
- **Database Schema:** 25 relational tables, 4 versioned SQL migrations, 29 domain enums, 39 foreign keys, 11 `CHECK` constraints, and PostgreSQL immutability triggers (`trg_audit_logs_immutable`, ledger/journal/funding protection).

---

## 2. Architecture & Architecture Decision Records (ADRs)

PayLink implements a **Layered / Hexagonal Modular Monolith** evolved with **event-driven asynchronous workers** via the PostgreSQL Transactional Outbox pattern and Redis Streams.

| ADR | Decision | Alternatives Compared | Key Trade-off & Rationale |
|---|---|---|---|
| **ADR-001** (`docs/adr/ADR-001-architecture-style.md`) | Layered / Hexagonal Modular Monolith + Async Workers | Pure monolith vs. full microservices | Preserves single-transaction ACID atomicity across wallet holds, fraud checks, ledger journals, and outbox writes while avoiding distributed-saga complexity. |
| **ADR-002** (`docs/adr/ADR-002-notification-broker-and-outbox-worker.md`) | Transactional Outbox + Redis Streams (`notification-worker`, `reconciliation-worker`) | Synchronous HTTP calls vs. RabbitMQ/Kafka | Guarantees at-least-once delivery with consumer groups (`XREADGROUP`, `XAUTOCLAIM`), crash recovery, and zero payment rollbacks when SMS/email gateways fail. |
| **ADR-003** (`docs/adr/ADR-003-data-ownership-and-ledger.md`) | Shared PostgreSQL with Module Ownership & Double-Entry Ledger | Separate DBs per module vs. mutable balance column | Balances (`AVAILABLE`, `HELD`, `COMMISSION`) are derived from immutable append-only `ledger_entries` (`SUM(DEBIT) == SUM(CREDIT)`) with ascending wallet-ID `SELECT ... FOR UPDATE` locks. |

### Quality Attribute Summary (`docs/QUALITY_ANALYSIS.md`)
- **Performance (`NFR-PERF-01`):** Async side-effect offloading via Redis Streams, 88 PostgreSQL indexes, and narrow row locks keep synchronous payment transactions short. Local mixed-load k6 runs reached **133.38 req/s** at **p95 = 41.23 ms** (see §5).
- **Availability & Fault Isolation (`NFR-RESI-01`):** Hard 10-second `AbortController` timeout (`BR-BIL-01`) normalizes slow/failing billers to `UNKNOWN` (`HTTP 202`) with funds safely `HELD` and retries at `+1m/+5m/+15m`; SMS outages never fail payments (`Hard Case #5`). Single-node Docker Compose remains a single point of failure outside cloud HA.
- **Modifiability (`NFR-MOD-01`):** Hexagonal ports (`BillerAdapter`, `FeeStrategy`, `FraudCheckHandler`, `SettlementParserRegistry`) allowed ElectroCo API v2 to ship with **zero edits** outside the ElectroCo integration (§6). `app.module.spec.ts` enforces an acyclic module dependency graph across all 17 modules.

---

## 3. Five Design Patterns Catalogue & AI Refactoring Critique

*(Full code-level analysis and prompts are provided in `docs/submission/DESIGN_PATTERNS_CATALOGUE.md`.)*

| # | Pattern | Main Classes / Interfaces | Repository Directory | Core Responsibility |
|---|---|---|---|---|
| 1 | **Adapter** | `BillerAdapter`, `ElectroCoAdapter`, `AquaCoAdapter`, `TopUpNetAdapter`, `NetCoAdapter` | `backend/src/modules/biller-management/billers/adapters/` | Isolates REST v2 (HMAC + piasters), SOAP/XML, async webhook, and batch CSV dialects behind one domain interface. |
| 2 | **Factory** | `BillerAdapterFactory` | `backend/src/modules/biller-management/billers/adapters/` | Resolves adapters by biller code or protocol fallback so new admin-configured billers work with zero code changes (`Hard Case #8`). |
| 3 | **Strategy** | `FeeStrategy`, `FixedFeeStrategy`, `PercentageFeeStrategy`, `TieredFeeStrategy`, `PromoZeroFeeStrategy` | `backend/src/modules/wallet-financial/fees/strategies/` | Encapsulates exact `Prisma.Decimal` fee and promo rules (`FR-16`, `FR-24`, `NFR-NUM-01`). |
| 4 | **State** | `PaymentStateMachine` | `backend/src/modules/payment-processing/payments/state/` | Enforces all 9 valid transitions from Brief §2.5 and terminal immutability (`COMPLETED`, `REJECTED`, `REFUNDED`). |
| 5 | **Chain of Responsibility** | `FraudCheckHandler`, `AccountStatusFraudCheck`, `SinglePaymentLimitFraudCheck`, `RollingDailyLimitFraudCheck`, `VelocityLimitFraudCheck` | `backend/src/modules/supporting/fraud/handlers/` | Runs ordered pre-hold risk checks inside the wallet-locked DB transaction (`FR-18`, `FR-19`). |
| *6* | *Observer (Bonus)* | `NotificationEventBus`, `PaymentLifecycleNotificationObserver` | `backend/src/modules/supporting/notifications/observers/` | Decouples payment/refund/dispute events from SMS/Push/Email delivery & 3x retries (`Hard Case #5`). |

### Key Critical AI Refactoring Findings (Human Corrections)
1. **Adapter (ElectroCo v2):** Rejected AI's floating-point `Number(amount) * 100` piaster conversion (drift risk on `19.99`) and `===` HMAC comparison; enforced exact string/BigInt conversion (`electroco-v2.util.ts`) and `crypto.timingSafeEqual`. Corrected biller `502`/`503`/`504` mapping from `REJECTED` to `UNKNOWN` so funds remain held.
2. **Factory:** Rejected AI's dynamic runtime `import()` proposal as unsafe under ESM/SWC; used explicit NestJS DI plus protocol-level fallback to satisfy `Hard Case #8`.
3. **Strategy:** Fixed AI's fractional percentage rate (`0.015` instead of `1.50` percentage points per `DEC-01`), preventing 100× fee errors, and removed direct `prisma.promotion` reads in favor of `PromotionsService`.
4. **State:** Fixed AI's mutation of `COMPLETED → REFUNDED` on Support disputes, enforcing `APR-04` (separate `RefundTransaction` while `Payment.status` remains `COMPLETED`) plus atomic conditional DB updates under concurrency.
5. **Chain of Responsibility:** Moved fraud checks inside the wallet `SELECT ... FOR UPDATE` transaction to eliminate TOCTOU race conditions, and decoupled `VELOCITY_BLOCKED` persistence so the 10-minute cooldown is not rolled back when payment throws `422`.

---

## 4. Testing, Coverage & All 8 Hard Cases Verification

### Automated Test & Coverage Summary (Verified Independently)
- **Total Executed:** **122 test files, 557 automated tests — 557 Passed, 0 Failed, 0 Skipped** (plus **19/19** DevOps script tests in `scripts/devops-scripts.test.mjs` & `scripts/verify-client.test.mjs`).
- **Suites:** `unit` (72 files, 377 tests), `api-e2e` (16 files, 32 tests — **78/78 endpoints covered**), `security` (3 files, 13 tests — 4-role RBAC matrix, expired/forged/`alg:none`/revoked JWTs, cross-user IDOR, privilege escalation, HMAC callback security), `e2e-workflows` (1 file, 3 end-to-end financial lifecycle tests), `e2e-core` (29 files, 127 tests — DB constraints, triggers, ACID concurrency, OpenAPI, fraud, audit, notifications, reconciliation), `integration` (1 file, 5 live Docker Compose tests across API + DB + Redis + workers + all 3 mock billers).
- **Verified V8 Coverage (`npm run test:cov`):** **74.69% Lines** (`3,545 / 4,746`), **74.48% Statements**, **74.87% Functions**, **63.11% Branches** — exceeding the **> 70% line coverage requirement** and enforced automatically in `backend/vitest.config.ts` (`thresholds: { lines: 70 }`) and GitHub Actions.
- **Security Defect Found & Fixed During QA:** `SEC-QA-01` — `PaymentsService.receiveBillerCallback` previously checked duplicate `externalEventId` before verifying `X-Biller-Signature`, allowing unauthenticated replays to return `200 OK`. Fixed by enforcing HMAC verification before deduplication.
- **TDD Commit History:** Verified `test:` (RED) → `feat:` (GREEN) → `refactor:` commit sequences across Audit, Reconciliation, Biller Runtime, Fraud, Notifications, Reconciliation Broker Evolution (`4d5a520 → 6afe6cd → 5a38e54`), and ElectroCo API v2 (`5b618c0 → 359ea44 → 37ac000`).

### Verification of All 8 Hard Cases (Student Brief §2.7)

| # | Hard Case Scenario | Required Outcome | Automated Test Evidence | Result |
|---|---|---|---|---|
| 1 | Mobile app sends same payment twice (slow network) | One payment, one charge; 2nd returns 1st result | `payment-processing.e2e-spec.ts`, `complete-endpoint-coverage.e2e-spec.ts` | **PASS** |
| 2 | ElectroCo takes 12s to answer (>10s timeout) | `UNKNOWN` (`202`), money stays `HELD`, retries scheduled | `biller-mock-servers.e2e-spec.ts`, `stack-integration.e2e-spec.ts` (`TC-INT-03`) | **PASS** |
| 3 | AquaCo refuses payment with error code | `FAILED → REFUNDED`, hold released, SMS reason sent | `biller-mock-servers.e2e-spec.ts`, `notifications.e2e-spec.ts` | **PASS** |
| 4 | Two concurrent payments exceed wallet balance | One succeeds, other rejected; balance never negative | `test/database/e2e/acid-and-concurrency/overdraft-race-protection.e2e-spec.ts` | **PASS** |
| 5 | SMS provider is down when payment completes | Payment stays `COMPLETED`; SMS retried 3× → `UNDELIVERED` | `notifications.e2e-spec.ts`, `outbox-relay.service.spec.ts` | **PASS** |
| 6 | TopUpNet sends duplicate `success` callback | Payment completes once; duplicate ignored & logged | `stack-integration.e2e-spec.ts` (`TC-INT-04`), `payments.service.spec.ts` | **PASS** |
| 7 | Settlement CSV lists payment PayLink has as `FAILED` | Flagged as discrepancy in reconciliation report | `reconciliation.e2e-spec.ts`, `financial-lifecycle.e2e-spec.ts` (`TC-E2E-FIN-03`) | **PASS** |
| 8 | A brand-new biller is added | Only adapter/configuration added; core modules unchanged | `biller-mock-servers.e2e-spec.ts` (zero-code REST biller) + ElectroCo v2 diff | **PASS** |

---

## 5. Performance Testing (Grafana k6)

All five standard k6 profiles (`smoke`, `load`, `stress`, `spike`, `soak`) plus NFR suites (`02-read-baseline`, `03-payments-throughput`, `04-concurrency-stress`, `05-resilience-chaos`) are implemented under `backend/test/performance/k6/suites/` with unified JSON reporting (`reports/qa/k6/*.json`).

| Profile | Workload (Isolated `app-test:3100`) | Requests | Throughput | p50 (ms) | p95 (ms) | p99 (ms) | HTTP Errors | Checks | Thresholds |
|---|---|---:|---:|---:|---:|---:|---:|---:|---|
| **Smoke** (`perf:smoke`) | 3 VUs, 10s (`health`, `wallets`, `billers`, `fees`) | 229 | 21.83 req/s | 11.59 | 22.65 | 30.93 | 0.00% | 343/343 (100%) | **PASS** |
| **Load** (`perf:load`) | Staged 0→10→0 VUs, 25s mixed API workload | 3,356 | **133.38 req/s** | 18.32 | **41.23** | 69.32 | 0.00% | 6,040/6,040 (100%) | **PASS** |
| **Spike** (`perf:spike`) | Burst 3→15→3→0 VUs, 16s | 3,725 | **231.23 req/s** | 9.95 | **25.74** | 32.49 | 0.00% | 6,518/6,518 (100%) | **PASS** |
| **Stress** (`perf:stress`) | Progressive 20→50→80→5 VUs | *Guarded* | — | — | — | — | — | — | Manual opt-in (`ALLOW_STRESS_TEST=true`) |
| **Soak** (`perf:soak`) | Sustained 15 VUs, 5m endurance | *Guarded* | — | — | — | — | — | — | Manual opt-in (`ALLOW_SOAK_TEST=true`) |

**Environment Limitations:** Observed metrics were measured on a single local Docker host against sub-second mock billers and represent a **development baseline, not a guaranteed production capacity SLA**. Full 60-second `100 req/s` write-heavy `POST /api/v1/payments` benchmarking (`NFR-PERF-01`) requires seeding ≥1,200 unique funded users (`PERF_USER_COUNT=1200`) to stay within `FraudModule`'s 5-payments-per-60s velocity cap (`BR-FRD-01`).

---

## 6. ElectroCo API v2 Change Request (Modifiability Proof)

Per Student Brief §2.4, ElectroCo announced a breaking API v2 upgrade: (1) renamed request/response fields (`meter_number`, `amount_piasters`, `merchant_tx_id`, `provider_tx_id`), (2) monetary amounts converted from EGP pounds to integer piasters using exact BigInt/string math (`19.99 EGP ↔ 1999`), and (3) mandatory HMAC-SHA256 request signing (`X-ElectroCo-Timestamp` + `X-ElectroCo-Signature` with 300s replay window and constant-time verification).

### Verified Git Diff Isolation (`git diff --stat 9bd599c..9c8197f` — PR #56)
- **Changed Files (15 total):**
  - **ElectroCo Adapter & Utility (2):** `backend/src/modules/biller-management/billers/adapters/electroco.adapter.ts`, `electroco-v2.util.ts`
  - **ElectroCo Mock Server (1):** `mock-billers/electroco/server.mjs`
  - **Configuration & Env Validation (4):** `.env.example`, `backend/.env.example`, `docker-compose.yml`, `backend/src/config/env.validation.ts`
  - **Tests & Docs (8):** `electroco-v2.util.spec.ts`, `biller-adapters.spec.ts`, `env.validation.spec.ts`, `biller-mock-servers.e2e-spec.ts`, `DECISION_REGISTER.md`, `prompt-log.md`, `BILLER_RUNTIME_INTEGRATION_TDD_EVIDENCE.md`, `EXTERNAL_INTEGRATION_TEST_CHECKLIST.md`
- **Unchanged Core Modules (`0` lines modified):** `PaymentsModule`, `WalletsModule`, `LedgerModule`, `FeesModule`, `BillInquiriesModule`, `FraudModule`, `NotificationsModule`, `ReconciliationModule`, `AquaCoAdapter`, `TopUpNetAdapter`, `NetCoAdapter`.

---

## 7. CI/CD Pipeline, Migrations, Local Deployment & Rollback

```text
Push / PR ──► [backend-ci: Prisma validate/generate → Lint → Typecheck → Build →
               Unit Coverage (>=70% V8 gate) → DevOps Script Tests →
               PG+Redis Migrations → API + Security + E2E → Unified QA Report]
                     │
                     ▼
              [docker-images: compose config → Build Backend, Migrator,
               ElectroCo, AquaCo, TopUpNet Images]
                     │ (on main push)
                     ├──► [main-full-stack-integration: Isolated docker-compose.test.yml]
                     └──► [deploy-local.yml: Full Compose deploy + health check +
                           opt-in self-hosted local deploy]
```

- **Workflows:** `.github/workflows/ci.yml`, `deploy-local.yml`, `performance-manual.yml`, `performance-scheduled.yml`.
- **Database Migrations:** `backend/Dockerfile` defines a `migrator` stage (`npx prisma migrate deploy`) run by the one-shot `migrate` service in `docker-compose.yml`. `app`, `notification-worker`, and `reconciliation-worker` depend on `migrate: condition: service_completed_successfully`, preventing startup if migrations fail and preserving existing volumes on upgrades.
- **Health Checks:** `app` probes `GET /health/db` (`SELECT 1`, returning `200` or `503` without leaking credentials). `scripts/health-check.mjs` verifies all 9 Compose services and live HTTP probes.
- **Local Deployment & Safe Rollback:** `scripts/deploy-local.mjs --tag <tag> --auto-rollback` builds versioned tags (`PAYLINK_IMAGE_TAG`), migrates, deploys, and runs post-deploy health checks. `scripts/rollback-local.mjs --to <prev-tag>` restores previous application images **without running destructive DB resets** (irreversible SQL migrations follow expand-and-contract forward compatibility; see `docs/DEPLOYMENT_ROLLBACK.md`).
- **Live Verification:** `node scripts/verify-upgrade-rollback.mjs` executed all **8 live scenarios** (clean deploy `v1-smoke`, `migrate` exit=0, HTTP probes, persisted customer baseline, upgrade to `v2-smoke`, manual rollback to `v1-smoke`, and simulated health-failure `--auto-rollback`) and **PASSED 8/8** with persisted customer/wallet data intact.

---

## 8. Deployment Options Comparison (Summary)

*(Full citations & assumptions in `docs/submission/DEPLOYMENT_COMPARISON.md`, AWS `us-east-1` On-Demand 730 hrs/mo.)*

| Criterion | Local Docker Compose | Cloud Option A: AWS EC2 + RDS | Cloud Option B: AWS ECS Fargate + RDS + ElastiCache |
|---|---|---|---|
| **Est. Monthly Cost** | **$0/mo** cloud spend | **~$30–$35/mo** fixed (`t3.small` ~$15.18 + RDS `t4g.micro` ~$11.68 + EBS/storage) | **~$80–$115/mo** (Fargate 1 vCPU/2 GB ~$36.04 + ALB ~$16–$22 + RDS ~$14–$28 + Redis ~$12) |
| **Scaling & HA** | Single laptop SPoF; vertical only | Single-AZ VM SPoF; manual vertical resize | Auto-scaling stateless API & workers; Multi-AZ HA failover |
| **Maintenance & Security** | Full local manual ops | Team patches OS/SSH/TLS; AWS patches RDS | Minimal ops (serverless containers + managed DB/Redis + IAM) |
| **Operational Risks** | Laptop sleep/crash, no public webhooks | VM exhaustion/downtime on upgrade | Higher cost / autoscaling bill spikes; IaC complexity |

**Recommendation:** Keep **Local Docker Compose** for zero-cost academic/local workflows; adopt **Cloud Option B (AWS ECS Fargate + Multi-AZ RDS + ElastiCache)** for production PayLink workloads to protect financial ledger durability and scale API/workers independently during month-end utility bursts.

---

## 9. AI Usage & Lessons Learned (`docs/prompt-log.md`)

- **Recorded Prompt Metrics:** **19 total structured prompts** across the project (**7 Phase 1** + **12 Phase 2**). Verdicts: **5 Accepted** (all in Phase 1 diagrams), **14 Fixed** (2 in Phase 1 + **12 in Phase 2** — every Phase 2 AI output required human verification and targeted fixes).
- **Concrete AI Bugs Caught & Corrected by the Team:**
  1. **Financial Precision:** AI initially used JS floating-point multiplication for ElectroCo v2 piasters and fractional `0.015` rates instead of `DEC-01` percentage points — caught via unit/domain invariant tests.
  2. **Concurrency & Transaction Boundaries:** AI initially placed fraud checks outside wallet `FOR UPDATE` locks and rolled back `VELOCITY_BLOCKED` updates on payment rejection — fixed by architectural review and concurrent race tests.
  3. **Security & Webhook Ordering:** AI-generated callback deduplication ran before HMAC verification (`SEC-QA-01`), allowing unauthenticated replays — caught by our automated security suite (`TC-SEC-CALLBACK-01`) and fixed.
  4. **CI Reliability:** AI's initial post-upgrade verification script suffered Node `undici` Keep-Alive socket reuse (`fetch failed`) across container restarts — fixed via `Connection: close`, bounded readiness polling, and 8 regression tests (`verify-client.test.mjs`).
- **Key Lesson:** Structured prompts with explicit constraints accelerate boilerplate and test scaffolding dramatically, but **AI never replaces human verification** — strict TDD (`RED → GREEN → REFACTOR`), PostgreSQL immutability constraints, and automated security/integration gates were essential to guarantee financial correctness.

---

## 10. Team Role Rotation (Phase 1 → Phase 2)

Actual team members recorded across repository commits, module ownership (`README.md`, `MODULE_CATALOG.md`), and `docs/prompt-log.md`: **Ahmed**, **Mohamed (Mohammed)**, **Osama**, and **Shimaa**.

| Leadership Role (Brief §7) | Phase 1 Lead | Phase 2 Lead | Key Recorded Module / Deliverable Contributions |
|---|---|---|---|
| **Requirements & Product Lead** | Mohamed *(Requirements Prompt #01)* | *[Confirm before final upload]* | Requirements spec (`docs/requirements.md`), Wallet/Ledger/Fees (`WalletsModule`, `LedgerModule`, `FeesModule`), State diagram |
| **Architecture Lead** | Shimaa / Ahmed *(Class, Use Case, ERD, Sequence diagrams)* | Ahmed *(ADRs, Quality Analysis, ElectroCo v2)* | Biller Management (`BillersModule`, `BillInquiriesModule`), Reconciliation, ElectroCo v2, `ADR-001..003`, `QUALITY_ANALYSIS.md` |
| **Quality & DevOps Lead** | *[Confirm before final upload]* | Osama *(CI/CD, Deployment/Rollback, Notifications, QA Automation)* | Payment Processing (`PaymentsModule`, `RefundsModule`, `DisputesModule`), `NotificationsModule`, CI/CD & Rollback scripts, QA Automation |
| **Security, Governance & Platform Lead** | Shimaa *(Use Case & Class Design)* | Shimaa *(Identity/Admin, Audit, Fraud, OpenAPI, Reconciliation Broker)* | `Auth`, `Users`, `Kyc`, `Limits`, `AuditModule`, `FraudModule`, Swagger/OpenAPI, Redis Streams Reconciliation Broker |

> *Note:* Cells marked `*[Confirm before final upload]*` were not explicitly recorded as formal Phase 1/Phase 2 rotation titles in Git metadata and should be confirmed by the team before uploading the final PDF.

---

## 11. Conclusion

PayLink delivers a complete, verified digital wallet and utility bill-payment backend meeting every Phase 2 functional, non-functional, architectural, and DevOps requirement: **78 OpenAPI-documented REST endpoints**, **17 domain modules**, **25-table immutable double-entry PostgreSQL ledger**, **5+ design patterns with critical AI evaluation**, **Redis Streams async workers**, **isolated ElectroCo API v2 upgrade**, **557/557 passing automated tests with 74.69% line coverage (>70% CI gate)**, **controlled k6 baselines**, and a **verified two-command Docker Compose deployment with automated migrations, health checks, and safe rollback**. Remaining limitations (single-node local Compose SPoF, lack of per-biller circuit breakers, and manual team confirmation of demo video + role rotation table) are transparently documented for production evolution.
