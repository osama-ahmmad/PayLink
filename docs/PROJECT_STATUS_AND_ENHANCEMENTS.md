# PayLink — Project Status & Enhancement Roadmap

**Latest Update:** 2026-12-17 (Branch `feat/phase2-ci-cd-deployment`, based on `main` `92c3221` / PR #57)
**Historical Baseline Below:** 2026-12-11 (`5c76589`, PR #42)

---

## 0. Phase 2 Progress Update (2026-12-17)

Since the 2026-12-11 baseline below, the team merged **PRs #43–#57** into `main` (`92c3221`), completing nearly all Phase 2 backend, testing, architecture, and integration requirements:

| Phase 2 Area | Status | Evidence |
|---|---|---|
| Core Cross-Module Integration & Concurrency Fixes | **Completed (`main`)** | `PaymentsModule` wired to real `LedgerService`, `BillerAdapterFactory`, `BillInquiriesService`, `FraudService`, `AuditService`, `NotificationsService`; DEF-13 SMS phone resolution merged (PR #55). |
| Supporting Modules (`Audit`, `Fraud`, `Notifications`, `Reconciliation`, `Promotions`) | **Completed (`main`)** | All 17 bounded domain modules implemented & tested; 6+ design patterns in production code (Adapter, Factory, Strategy, State, Chain of Responsibility, Observer/Event-Driven). |
| OpenAPI / Swagger Documentation | **Completed (`main`)** | Live Swagger UI (`/api/docs`), OpenAPI JSON (`/api/docs-json`), and static `docs/openapi.json` (17 controllers, 65 paths, 78 operations, 104 schemas). |
| Mock Biller Servers & ElectroCo API v2 Change Request | **Completed (`main`, PR #56)** | Containerized `mock-electroco` (v2 piasters + HMAC-SHA256), `mock-aquaco` (SOAP/XML), `mock-topupnet` (async + signed callback); `NFR-MOD-01` isolation proved via `git diff --stat`. |
| Event-Driven Broker Evolution (`Notifications` & `Reconciliation`) | **Completed (`main`, PR #54)** | Shared `RedisStreamsClient`, transactional outbox relays, standalone `notification-worker` and `reconciliation-worker` in `docker-compose.yml`. |
| Architecture Deliverables (`ADR-001`..`ADR-003` & Quality Analysis) | **Completed (`main`, PR #57)** | `docs/adr/ADR-001`..`ADR-003`, `docs/QUALITY_ANALYSIS.md`, synchronized `MODULE_CATALOG.md` & `API_ENDPOINT_INVENTORY.md`. |
| **CI/CD Coverage Gate, Docker Migrations, Health Checks, Local CD & Rollback** | **Implemented on `feat/phase2-ci-cd-deployment` (Local Static/Unit Verified; Full Docker/E2E Pending External Verification)** | `.github/workflows/ci.yml` (`>= 70%` V8 coverage gate, PostgreSQL 17 + Redis 7 E2E, all 5 Docker targets), `.github/workflows/deploy-local.yml`, one-shot `migrate` service, `GET /health/db` Compose probe, worker health checks, `scripts/{deploy-local,rollback-local,health-check,coverage-summary,verify-upgrade-rollback}.mjs`, `scripts/devops-scripts.test.mjs`, `docs/DEPLOYMENT_ROLLBACK.md`, `docs/testing/TEAMMATE_DOCKER_VERIFICATION_GUIDE.md`, and rewritten `README.md`. *(Local Windows Docker Desktop hit a BuildKit/bbolt panic during final verification; see Teammate Docker Verification Guide.)* |

### Remaining Student Brief Deliverables Before Final Submission (`final` Tag)
1. **Teammate Docker & E2E Execution:** Execute [TEAMMATE_DOCKER_VERIFICATION_GUIDE.md](testing/TEAMMATE_DOCKER_VERIFICATION_GUIDE.md) on a working Docker host and confirm green GitHub Actions CI + `verify-compose-deployment` runs.
2. **One-Page Deployment Comparison:** Compare local Docker Compose deployment against two cloud options (cost, scaling, risk) (Brief Phase 2 #7).
3. **Design Pattern Catalogue:** Compile problem, code before, AI prompt/answer, critique, final code, and folder mapping for all 5+ patterns (Brief Phase 2 #3).
4. **Performance Benchmark (`NFR-PERF-01`):** Execute and record the 60-second `100 req/s` k6/JMeter load test against the live Compose stack (`backend/test/performance/`).
5. **Final Report (max 15 pages), 8-Minute Demo Video, and `final` Git Tag** (Brief Phase 2 #8–#9).

---

## Historical Baseline Snapshot (2026-12-11 — Commit `5c76589`)

**Document Date:** 2026-12-11
**Baseline:** Repository state as of commit `5c76589` (`Merge pull request #42 from osama-ahmmad/feat/wallet-financial`), audited against the **PayLink Year Work Project — Student Brief** (Phase 2 deadline: **Friday 18 December**; Individual discussions: **Saturday 19 December**).

---

## 1. Executive Summary

PayLink has completed its **Phase 1 deliverables** and merged all **four core backend module groups** (Identity & Administration, Biller Management, Wallet & Financial, Payment Processing) on top of a solid NestJS 12 + TypeScript + Prisma 7 + PostgreSQL 17 foundation.

However, **the system is not yet ready for Phase 2 submission**:
- **Core cross-module integration is currently broken at runtime** (`PaymentsModule` still uses stubbed financial/biller gateways — see [CORE_MODULE_DEPENDENCY_AUDIT.md](testing/CORE_MODULE_DEPENDENCY_AUDIT.md)).
- **Supporting modules** required for Phase 2 (`Notifications`, `Audit`, `Fraud`, `Reconciliation`, `Promotions`) are still unimplemented `NotImplementedException` scaffolds.
- **Required Phase 2 deliverables** — OpenAPI/Swagger, runnable mock biller servers in Docker Compose, event-driven broker evolution for Notifications & Reconciliation, 3 ADRs, ElectroCo v2 change request, TDD commit evidence, CI coverage enforcement, local deployment + rollback, updated README, Phase 2 prompt log entries, final report, and 8-minute demo video — are still pending.

---

## 2. What Is Done Until Now

### 2.1 Phase 1 Deliverables (30 Points)

| Deliverable | Status | Evidence in Repository |
| :--- | :--- | :--- |
| **Requirements Pack** | **Done** | `docs/requirements.md` — problem summary, stakeholders, 28 FRs, 32 user stories (Given/When/Then), 8 measurable NFRs, 12 detailed use cases, MoSCoW priorities, ambiguities & decisions. |
| **Design Pack** | **Done** | `docs/design/` — Mermaid/PlantUML source files: `architecture.md`, `use_case.md`, `class_diagram.md`, `pay_bill_sequence_diagram.md`, `refund_sequence_diagram.md`, `payment-state-machine.md`, `paylink-erd.md`. |
| **Database & Backend Architecture Docs** | **Done (Extra)** | `docs/database/` (`DATABASE_DESIGN.md`, `DATA_DICTIONARY.md`, `DECISION_REGISTER.md`), `docs/backend/` (`BACKEND_ARCHITECTURE.md`, `API_STANDARDS.md`, `MODULE_CATALOG.md`, `MODULE_CONTRACTS.md`, `MODULE_DEPENDENCY_MAP.md`, `TEAM_START_GUIDE.md`). |
| **DevOps Foundation** | **Done** | `backend/Dockerfile`, `docker-compose.yml` (`app` + `db`), `.github/workflows/ci.yml`, `.github/PULL_REQUEST_TEMPLATE.md`, PR-based workflow. *(Verify `phase-1` git tag exists on GitHub remote.)* |
| **Prompt Log (Phase 1)** | **Done** | `docs/prompt-log.md` — 7 Phase 1 entries (2026-11-22 to 2026-11-23), including 2 marked `Fixed`. |

### 2.2 Backend Foundation & Database (PRs #36–#38)

- **Tech Stack:** Node.js 26, NestJS 12, TypeScript (ESM), Prisma 7 (`@prisma/adapter-pg`), PostgreSQL 17, Vitest 5, ESLint, Prettier.
- **Database Schema (`backend/prisma/schema.prisma`):** 25 tables, 29 domain enums, 39 foreign keys, 11 domain `CHECK` constraints (`20261206204110_init_paylink_schema`), and PostgreSQL immutability + primary-key protection triggers on `ledger_entries`, `journal_transactions`, `wallet_funding_transactions`, `wallets`, `ledger_accounts`, and `fee_configurations` (`20261207120000_financial_ledger_immutability_triggers`).
- **Shared Infrastructure (`backend/src/common/`, `src/prisma/`, `src/health/`):**
  - Global `BearerAuthGuard` + `RolesGuard` (`@Public()`, `@Roles(...)`, `@CurrentUser()`).
  - Global `ApiResponseInterceptor` (`{ success: true, data, meta? }` with safe `BigInt`, `Prisma.Decimal`, and `Date` serialization).
  - Global `SafeHttpExceptionFilter` (standard `{ success: false, error: { code, message, details? }, timestamp, path }` envelope + safe Prisma error mapping).
  - Global `AppValidationPipe`, `ParseBigIntPipe`, `DomainException`, exact-decimal utilities (`toMoneyString`, `sumMoneyAmounts`, `applyPercentagePoints`), and `PrismaService.runInTransaction()`.
  - Health endpoint (`GET /health/db`) and root endpoint (`GET /`).
- **API Tooling:** Postman Native Git v3 collections under `backend/postman/` and endpoint inventory in `docs/testing/API_ENDPOINT_INVENTORY.md`.

### 2.3 Implemented Core Modules (PRs #39–#42)

| Group | Modules Implemented | Key Capabilities Built |
| :--- | :--- | :--- |
| **Group 1: Identity & Administration** *(Shimaa, PR #39)* | `UsersModule`, `AuthModule`, `KycModule`, `LimitsModule` | Customer self-registration (`BASIC`, auto wallet + `AVAILABLE`/`HELD` ledger accounts), Admin user provisioning, HS256 JWT login & live DB verification, KYC submission & non-self Admin review (`BASIC` -> `VERIFIED`), tier limit configuration (`5,000` / `30,000` EGP/day, `5`–`10,000` single), manual block/unblock, soft-delete deactivation, IDOR/RBAC enforcement. |
| **Group 2: Biller Management** *(Ahmed, PR #40)* | `BillersModule`, `BillInquiriesModule` | Biller catalog & Admin CRUD/enable/disable, dynamic `BillerServiceSchema` validation (`BillerSchemaValidationService`), 4 protocol adapters (`ElectroCoAdapter` REST sync, `AquaCoAdapter` SOAP/XML, `TopUpNetAdapter` REST async, `NetCoAdapter` batch CSV) + `BillerAdapterFactory`, live bill inquiries with fee preview & payment-handoff contracts (`validateInquiryForPayment`, `markInquiryConsumed`). |
| **Group 3: Wallet & Financial** *(Mohammed, PR #42)* | `WalletsModule`, `LedgerModule`, `FeesModule` | Double-entry ledger (`postBalancedJournal`, ascending wallet-ID `SELECT ... FOR UPDATE` row locks, dynamic balance derivation), payment/refund financial contracts (`holdFundsForPayment`, `settlePaymentHold`, `releasePaymentHold`, `postCompletedPaymentRefund`), simulated card top-up (Luhn + decline simulation), closed-loop agent cash top-up, transaction-based agent wallet summary & commission history, Strategy-based fee engine (`FIXED`, `PERCENTAGE` + `minFee`, `TIERED`, `PromoZeroFeeStrategy`, 40% agent commission), Admin daily operational totals (`GET /api/v1/ledger/daily-totals`). |
| **Group 4: Payment Processing** *(Osama, PR #41)* | `PaymentsModule`, `RefundsModule`, `DisputesModule` | Payment orchestration (`POST /api/v1/payments`), `Idempotency-Key` replay/conflict handling, `PaymentStateMachine`, Mode 1 (agent wallet) & Mode 2 (customer wallet + 6-digit OTP) agent payments, async biller webhook callbacks (`POST /api/v1/payments/callbacks/:billerCode`) with `externalEventId` deduplication, 10s timeout guard & 1/5/15m `UNKNOWN` retry policy, failed hold-release recovery, customer disputes & bill-only completed-payment refunds. |

### 2.4 Design Patterns Implemented So Far (4 of 5 Required)

1. **Adapter** — `ElectroCoAdapter`, `AquaCoAdapter`, `TopUpNetAdapter`, `NetCoAdapter` (`modules/biller-management/billers/adapters/`).
2. **Factory** — `BillerAdapterFactory` (`modules/biller-management/billers/adapters/biller-adapter.factory.ts`).
3. **Strategy** — `FixedFeeStrategy`, `PercentageFeeStrategy`, `TieredFeeStrategy`, `PromoZeroFeeStrategy` (`modules/wallet-financial/fees/strategies/fee-strategies.ts`).
4. **State** — `PaymentStateMachine` (`modules/payment-processing/payments/state/payment-state-machine.ts`).
*(Still needed for ≥5 patterns: **Chain of Responsibility** in `FraudModule` and **Observer / Event-Driven** in `NotificationsModule`.)*

### 2.5 Current Verification Status

- `npm run db:validate` — **Passed**
- `npm run typecheck` — **Passed**
- `npm run lint` — **Passed**
- `npm test` — **Passed (32 test files, 177 unit tests)** including `AppModule` acyclic DI graph verification.
- `npm run test:e2e` — 5 E2E suites exist (`app`, `identity-admin`, `biller-management`, `wallet-financial`, `payment-processing`), configured to run in GitHub Actions against PostgreSQL 17. *(Not executed locally in this environment because local PostgreSQL was not running; see Section 3.1 for critical mocking blind spots in these E2E specs.)*

---

## 3. What Needs Enhancement & Remaining Work for Phase 2

Items are ordered by priority and mapped directly to the **Student Brief** grading rubric (60 pts Phase 2 + 10 pts Individual Discussion).

### 3.1 Priority 1 — Fix Core Module Integration Blockers (Must Do First)

Full technical details and exact file/line references are documented in [CORE_MODULE_DEPENDENCY_AUDIT.md](testing/CORE_MODULE_DEPENDENCY_AUDIT.md).

1. **Wire `DefaultPaymentFinancialGateway` to `LedgerService` (P0):** Replace `NotImplementedException` stubs in `holdFunds`, `settleHold`, `releaseHold`, and `postCompletedPaymentRefund` with real calls to `LedgerService`.
2. **Wire `DefaultPaymentBillerGateway` to `BillerAdapterFactory`, `BillersService`, and `BillInquiriesService` (P0):** Remove `PAYMENT_BILLER_ADAPTERS: []`, resolve adapters via `BillerAdapterFactory`, and pass `BillerAdapterRequestContext` (`billerCode`, `protocol`, `endpointConfig`).
3. **Consume `BillInquiry` Atomically (P1):** Call `BillInquiriesService.markInquiryConsumed(billInquiryId, tx)` on payment creation, align Mode 2 inquiry ownership, and handle `outstandingAmount = "0.00"` cleanly in `BillInquiriesService`.
4. **Fix Concurrency & Recovery Bugs (P1):**
   - Lock payer wallet (`FOR UPDATE`) across rolling 24h limit + velocity + balance hold so concurrent payments cannot exceed daily limits or leave losing payments stuck in `INITIATED`.
   - Lock `Payment` row and add a partial unique index on active `refund_transactions(payment_id)` to prevent concurrent double-refunds.
   - Fix `DisputesService` / `RefundsService` retry deadlock when a refund fails on an approved dispute.
5. **Fix Webhook Security & Error Classification (P1):**
   - Replace client-trusted `signatureValid: true` in `DefaultPaymentCallbackSignatureVerifier` with real server-side HMAC signature verification.
   - Update `classifyBillerError()` to read `HttpException.getStatus()` and treat `BILLER_UNAVAILABLE` + adapter HTTP 502/503/504 as `TIMEOUT` (`UNKNOWN`) rather than `REJECTED`.
6. **Clean Up Boundary & Minor Defects (P2/P3):**
   - Use `WalletsService` instead of direct `prisma.wallet` reads in `PaymentsService`; use `BillersService` in `FeesService`; remove unused imports in `RefundsModule`.
   - Fix SMS `destination` in `RefundsService` and `DisputesService` to use customer `phoneNumber` instead of `userId`.
   - Fix `approveAgentPaymentOtp` to transition `INITIATED -> REJECTED` if the biller was disabled before OTP verification.
   - Include linked `journalTransactions` in support payment lookup (`FR-20`).

### 3.2 Priority 2 — Implement Missing Supporting Modules & 5th+ Design Patterns

| Module | Current State | Required Implementation |
| :--- | :--- | :--- |
| **`AuditModule`** (`FR-25`, `NFR-AUD-01`) | Stub (`NotImplementedException`) | Persist immutable `audit_logs` inside caller's `tx` for 100% of money movements and admin actions + `findByEntity` / admin query endpoint. |
| **`NotificationsModule`** (`FR-22`, `FR-23`, Hard Case #5) | Stub (`NotImplementedException`) | Implement SMS/Push/Email dispatch with templates, transactional `outbox_events` + `notifications`, up to 3 automatic retries -> `UNDELIVERED` without ever failing payments (**Observer / Event-Driven pattern**). |
| **`FraudModule`** (`FR-18`, `FR-19`, `UC-09`) | Stub (`NotImplementedException`) | Implement **Chain of Responsibility pattern** (Account Status Check -> Single-Payment Limit Check -> Rolling 24h Tier Limit Check -> Velocity 5-in-60s Check setting `users.status = VELOCITY_BLOCKED` for 10 minutes with auto-unblock). |
| **`ReconciliationModule`** (`FR-26`, `UC-07`, Hard Case #7) | Stub (`NotImplementedException`) | Ingest daily biller settlement files (CSV), match against PayLink payments, resolve lingering `UNKNOWN` payments, and generate `ReconciliationReport` + `ReconciliationEntry` discrepancy reports for Support. |
| **`PromotionsModule`** (`FR-16`, `FR-24`, `US-31`) | Stub (`NotImplementedException`) | Implement `findActivePromotionForBiller()` and Admin `configurePromotion()` endpoints so `FeesService` no longer falls back to direct Prisma queries. |

### 3.3 Priority 3 — Architecture Evolution, Mock Billers & OpenAPI (Brief Phase 2 Items 1 & 4 — 20 Points)

- **Runnable Mock Biller Servers in `docker-compose.yml`:** Build lightweight containerized mock servers for **ElectroCo** (REST JSON), **AquaCo** (SOAP/XML), and **TopUpNet** (REST async + webhook callback) — plus optional **NetCo** CSV generator — with failure/timeout/rejection toggles for live demos and Hard Cases #2, #3, #6, #7.
- **Event-Driven Evolution (`Notifications` & `Reconciliation`):** Add a message broker (e.g., RabbitMQ or Redis Streams) in `docker-compose.yml` and evolve `Notifications` and `Reconciliation` to consume domain events asynchronously (or run as separate worker services).
- **Architecture Decision Records (`docs/adr/`):** Currently empty. Write **at least 3 ADRs** comparing ≥2 options with trade-offs:
  1. `ADR-001`: Architecture Style (Layered/Hexagonal Modular Monolith + Event-Driven Evolution).
  2. `ADR-002`: Inter-Module Communication (Synchronous Service Contracts vs Event Bus / Broker).
  3. `ADR-003`: Data Ownership & Double-Entry Ledger Model (Shared PostgreSQL with Schema Boundaries & Immutability Triggers).
  - Include a **1-page quality analysis** covering performance, availability, and modifiability.
- **OpenAPI (Swagger) Documentation:** Install `@nestjs/swagger`, annotate controllers/DTOs (covering ≥20 REST endpoints), and expose Swagger UI (`/api/docs`) + downloadable OpenAPI JSON.

### 3.4 Priority 4 — ElectroCo API v2 Change Request (Brief Phase 2 Item 5 — 5 Points)

- Implement **ElectroCo v2** (renamed fields, amounts converted from EGP pounds to integer piasters, signed HTTP requests) inside the ElectroCo adapter + configuration **only**, proving zero modifications to `PaymentsModule`, `LedgerModule`, `WalletsModule`, `FeesModule`, or `BillInquiriesModule`.
- Document the exact `git diff --stat` file list in the final report.

### 3.5 Priority 5 — Tests, TDD Evidence, Coverage & All 8 Hard Cases (Brief Phase 2 Item 2 — 10 Points)

- **Unmocked Cross-Module Integration & Concurrency E2E Suite:** Remove gateway mocks from E2E testing (or add `test/core-integration.e2e-spec.ts`) and verify **all 8 Hard Cases** from Brief §2.7 against real PostgreSQL + mock billers:
  1. Duplicate `Idempotency-Key` -> one charge, original result returned.
  2. ElectroCo 12s timeout -> `UNKNOWN`, funds held, HTTP `202`.
  3. AquaCo refusal -> `FAILED` -> `REFUNDED`, hold released, SMS sent.
  4. Two concurrent payments exceeding balance -> one succeeds, one `REJECTED`, zero negative balance.
  5. SMS provider down -> payment completes, SMS retried 3x -> `UNDELIVERED`.
  6. Duplicate TopUpNet callback -> completes once, duplicate logged & ignored.
  7. Settlement file shows `PAID` when PayLink has `FAILED` -> flagged in reconciliation report.
  8. Adding a new biller -> only Biller Integration + config touched.
- **TDD Commit History Evidence:** For **at least 3 new features** (e.g., `AuditModule`, `FraudModule`, `NotificationsModule`, `ReconciliationModule`, or `ElectroCo v2`), commit in strict **Red (failing test) -> Green (implementation) -> Refactor (cleanup)** commit sequence.
- **Coverage ≥70% in CI:** Update `.github/workflows/ci.yml` to run `npm run test:cov` and report/enforce ≥70% line coverage on domain logic.
- **Performance Benchmark (`NFR-PERF-01`):** Run a 1-minute load test (e.g., `k6` or `autocannon`) targeting 100 payments/sec against mock billers and include results in the report.

### 3.6 Priority 6 — CI/CD Local Deployment, README, Prompt Log, Report & Demo (Brief Phase 2 Items 6–10 — 15 Points)

- **CI/CD Local Deployment + Rollback:** Extend `.github/workflows/ci.yml` so pushes to `main` deploy the full Docker Compose stack locally (self-hosted runner or documented local CD job), run an automated health check (`GET /health/db`), and document a rollback procedure (e.g., previous image tag / `git checkout` + `docker compose up -d`).
- **Deployment Comparison (1 page):** Compare local Docker Compose deployment vs two cloud options (e.g., Cloud VM vs Managed Container Service like Cloud Run / ECS) across cost, scaling, and risk.
- **Update `README.md`:** Replace outdated foundation-stage text ("only 2 endpoints live", "does not connect to DB") with accurate architecture, endpoints, Swagger URL, and a **two-command quickstart** so a stranger can clone and run the entire stack effortlessly.
- **Update `docs/prompt-log.md`:** Add **at least 5 new Phase 2 entries**, including **at least 5 AI suggestions rejected or fixed** with honest explanations.
- **Design Pattern Catalogue:** For all 5+ patterns, document: problem, code before, AI refactoring prompt & answer, critique of the AI answer, final code, and a pattern-to-folder mapping table.
- **Final Report (max 15 pages)** + **8-Minute Demo Video** (pay bill via mock biller -> failed payment refunded -> pipeline deploying) + **`final` Git tag** before **Friday 18 December**.
