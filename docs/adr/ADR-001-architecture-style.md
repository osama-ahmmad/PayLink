# ADR-001: Architecture Style — Layered / Hexagonal Modular Monolith with Event-Driven Worker Evolution

- **Status:** Accepted
- **Date:** 2026-12-17
- **Author:** Ahmed (Architecture Documentation & Biller Integration)
- **Related Requirements:** `FR-01`–`FR-28`, `NFR-CORR-01`, `NFR-PERF-01`, `NFR-RESI-01`, `NFR-MOD-01`, `NFR-AUD-01`, `NFR-TEST-01`, `NFR-SEC-01`, `RISK-06`, Brief §3.4 / §5.1, Phase 2 Deliverable #1 & #4
- **Related ADRs:** [ADR-002](ADR-002-notification-broker-and-outbox-worker.md) (Inter-Module Communication & Broker Evolution), [ADR-003](ADR-003-data-ownership-and-ledger.md) (Data Ownership & Double-Entry Ledger)

---

## 1. Architectural Context

PayLink is an Egyptian digital wallet and utility bill-payment backend built on Node.js 26, NestJS 12, TypeScript 6 (ESM), Prisma 7 (`@prisma/adapter-pg`), PostgreSQL 17, and Redis 7 (`docker-compose.yml`).

The architecture must satisfy two simultaneous, competing pressures defined in `docs/requirements.md` §5.1:
1. **Strict ACID financial correctness (`NFR-CORR-01`, `BR-FIN-01`–`03`, `BR-PAY-03`–`05`):** A single bill payment must atomically evaluate fraud/velocity/daily limits, hold funds in double-entry ledger accounts, prevent negative balances under concurrent race conditions, record immutable audit logs, and transition through the formal `PaymentStateMachine`.
2. **Protocol extensibility & fault isolation (`NFR-RESI-01`, `NFR-MOD-01`, `BR-NOT-01`):** External biller upgrades (such as the ElectroCo API v2 change request) must stay confined to the biller integration boundary, and slow/failing external notification gateways or reconciliation jobs must never degrade or roll back committed synchronous payments.

In addition, Phase 1 required a Layered / Hexagonal Modular Monolith (minimum 6 modules and 5 design patterns), while Phase 2 required evolving **Notifications** and **Reconciliation** to an event-driven / broker-backed runtime running alongside the core API in Docker Compose.

---

## 2. Existing System Structure (Verified from Live Codebase)

Inspecting `backend/src/app.module.ts`, all `*.module.ts` files, `backend/src/worker/`, and `docker-compose.yml` confirms the current system structure:

### 2.1 Four Architectural Layers (`docs/design/architecture.md`)
1. **Presentation Layer:** 17 NestJS HTTP controllers under `/api/v1` (plus infrastructure probes `GET /` and `GET /health/db`), global `BearerAuthGuard`, `RolesGuard`, `AppValidationPipe`, `ApiResponseInterceptor`, `SafeHttpExceptionFilter`, and OpenAPI 3.0 Swagger UI (`/api/docs`, `/api/docs-json`, `docs/openapi.json` — 78 operations across 65 paths).
2. **Application & Domain Layer (`backend/src/modules/`):** **17 bounded NestJS domain modules** organized into 5 ownership folders, registered directly in `AppModule` with a strictly **acyclic DI graph** (0 `forwardRef` usages, verified by `backend/src/app.module.spec.ts`):
   - **Identity & Administration:** `UsersModule` (`Prisma, Audit`), `AuthModule` (`Users`), `KycModule` (`Prisma, Users, Audit`), `LimitsModule` (`Prisma, Audit`).
   - **Biller Management:** `BillersModule` (`Prisma, Audit`), `BillInquiriesModule` (`Prisma, Billers, Fees`).
   - **Wallet & Financial:** `LedgerModule` (`Prisma, Audit`), `WalletsModule` (`Prisma, Users, Ledger, Audit, Notifications`), `FeesModule` (`Prisma, Billers, Promotions, Audit`), `ReconciliationModule` (`Prisma, Billers, Payments, Audit, Notifications`).
   - **Payment Processing:** `PaymentsModule` (`Prisma, Users, Limits, Wallets, Ledger, Billers, BillInquiries, Fees, Fraud, Audit, Notifications`), `RefundsModule` (`Prisma, Payments, Users, Ledger, Billers, Audit, Notifications`), `DisputesModule` (`Prisma, Payments, Refunds, Users, Audit, Notifications`).
   - **Supporting:** `AuditModule` (`Prisma` — pure leaf), `NotificationsModule` (`Prisma` — pure leaf), `FraudModule` (`Prisma, Users, Limits`), `PromotionsModule` (`Prisma, Billers, Audit`).
3. **Infrastructure & Hexagonal Ports/Adapters Layer:**
   - **Biller Adapter & Factory (`BillerAdapter`, `BillerAdapterFactory`):** `ElectroCoAdapter` (REST/JSON API v2 + HMAC-SHA256 + exact `BigInt` piaster conversion), `AquaCoAdapter` (SOAP/XML), `TopUpNetAdapter` (REST async + HMAC callbacks), `NetCoAdapter` (Batch CSV).
   - **Fee Strategy (`FeeStrategy`):** `FixedFeeStrategy`, `PercentageFeeStrategy`, `TieredFeeStrategy`, `PromoZeroFeeStrategy`.
   - **Payment State (`PaymentStateMachine`):** Authoritative transition matrix with terminal immutability.
   - **Fraud Chain of Responsibility (`FraudCheckHandler`):** `AccountStatus` → `SinglePaymentLimit` → `RollingDailyLimit` → `VelocityLimit`.
   - **Notification Observer & Broker Ports (`NOTIFICATION_EVENT_BROKER`, `NOTIFICATION_EVENT_OBSERVERS`, `NotificationAdapterRegistry`):** Redis Streams (`RedisStreamsClient` in `common/broker/`) and `InMemoryNotificationBroker` for unit tests.
   - **Reconciliation Strategy & Broker Ports (`SettlementParserRegistry`, `SETTLEMENT_FILE_STORAGE`, `RECONCILIATION_EVENT_BROKER`):** Redis Streams and `InMemoryReconciliationBroker` for unit tests.
4. **Data, Messaging & Runtime Deployment Layer (`docker-compose.yml` — 8 containers):**
   - `app` (NestJS HTTP API), `notification-worker` (`dist/worker/notifications.worker.js`), `reconciliation-worker` (`dist/worker/reconciliation.worker.js`), `db` (`postgres:17-alpine`), `redis` (`redis:7-alpine --appendonly yes`), and three standalone mock billers (`mock-electroco`, `mock-aquaco`, `mock-topupnet`).

### 2.2 Explicit Dependency Honesty Note
- **Workers are process-isolated, not database-isolated microservices:** Both `backend/src/worker/notifications.worker.ts` and `backend/src/worker/reconciliation.worker.ts` bootstrap via `NestFactory.createApplicationContext(AppModule)` using the same `backend` container image and shared PostgreSQL 17 database.
- **`ReconciliationModule` is not independent of core modules:** It directly imports `BillersModule`, `PaymentsModule`, `AuditModule`, and `NotificationsModule` in-process so it can invoke `PaymentsService.findPaymentsForReconciliation` and `resolvePaymentFromReconciliation` transactionally.
- **`PaymentsModule` is an orchestrator with 11 direct module imports** (all one-way, acyclic); only `AuditModule` and `NotificationsModule` are pure leaf modules with zero domain module dependencies.

---

## 3. Options Considered

### Option A: Layered / Hexagonal Modular Monolith + Selective Event-Driven Worker Evolution (**Selected**)
Keep synchronous core financial orchestration (`Users`, `Limits`, `Fraud`, `Wallets`, `Ledger`, `Fees`, `Billers`, `Payments`, `Refunds`, `Disputes`, `Audit`) inside a single strongly modularized NestJS application backed by PostgreSQL ACID transactions, while evolving asynchronous side-effect/batch workflows (`Notifications` and `Reconciliation`) to a **Transactional Outbox + Redis Streams + standalone worker processes** (`ADR-002`).

- **Advantages:**
  - Single PostgreSQL ACID transaction spans fraud checks, wallet row locking (`SELECT ... FOR UPDATE`), double-entry ledger postings, inquiry consumption, audit logging, and outbox writes (`NFR-CORR-01`, `NFR-AUD-01`).
  - Zero distributed two-phase commit (2PC) or saga compensation complexity on the critical money path.
  - Hexagonal ports isolate volatile external integrations (`ElectroCoAdapter` v2 upgrade required zero edits outside the ElectroCo adapter/config/test boundary — proven via `git diff --stat main`).
  - Asynchronous brokered workers decouple SMS/Push/Email outages and settlement batch processing from HTTP payment latency (`BR-NOT-01`, `NFR-RESI-01`).
  - Fast local development, CI execution, and single-command `docker compose up` deployment for a 4-student team.
- **Disadvantages:**
  - All 17 domain modules share one codebase, release artifact, and `AppModule` DI container (even in the two worker processes, which instantiate `AppModule` to resolve dependencies).
  - Horizontal scaling of `app` scales all HTTP endpoints together rather than per-domain.
  - Module encapsulation relies on NestJS DI boundaries, TypeScript conventions, and code review rather than hard network boundaries.

### Option B: Pure Monolith with In-Process Event Emitter / Cron Jobs (No Broker or Separate Workers)
Run everything — HTTP API, notification retries, and reconciliation jobs — inside a single Node.js process using `@nestjs/event-emitter` and in-memory timers.

- **Advantages:**
  - Simplest deployment (no Redis container, no separate worker containers).
  - Lowest operational overhead for small local tests.
- **Disadvantages:**
  - In-memory events are lost on process crash or container restart (violates `BR-NOT-01` durability).
  - Heavy reconciliation CSV parsing or notification retry bursts compete for the same Node.js event loop as synchronous payment HTTP requests (`NFR-PERF-01`).
  - Fails the explicit Phase 2 Student Brief requirement to evolve Notifications and Reconciliation to an event-driven / message-broker architecture.

### Option C: Full Microservices Architecture (Separate Services & Database-per-Service)
Split Identity, Wallets/Ledger, Billers, Payments, Fraud, Audit, Notifications, and Reconciliation into 6–8 independent deployable services, each with its own PostgreSQL instance and REST/gRPC/broker communication.

- **Advantages:**
  - Independent deployment, language/runtime choice, and fine-grained horizontal scaling per domain.
  - Hard physical data isolation between domains.
- **Disadvantages:**
  - Replacing a single PostgreSQL ACID transaction (`Fraud` + `Wallet FOR UPDATE` + `Ledger` + `Payment` + `Audit`) with distributed Sagas introduces eventual consistency windows, complex compensating transactions, and much higher risk of double-charging or negative balances (`NFR-CORR-01`, `BR-FIN-03`).
  - Severe operational, CI, and networking overhead (6–8 Dockerfiles, service discovery, distributed tracing, cross-service auth) disproportionate to a 4-person academic team and timeline (`RISK-04`).

---

## 4. Decision

Adopt **Option A: Layered / Hexagonal Modular Monolith for core financial orchestration, evolved selectively with Redis Streams + Transactional Outbox + Standalone Worker Processes for `Notifications` and `Reconciliation`**.

**Core reasons:**
1. Financial correctness (`BR-FIN-02`, `BR-FIN-03`, `NFR-CORR-01`) demands atomic, lock-ordered double-entry commits across `wallets`, `ledger_entries`, `payments`, and `audit_logs` — which a modular monolith with shared PostgreSQL enforces deterministically without distributed saga hazards.
2. Hexagonal ports (`BillerAdapter`, `FeeStrategy`, `PaymentFinancialGateway`, `PaymentBillerGateway`, `NotificationEventBroker`, `ReconciliationEventBroker`, `SettlementFileStorage`) deliver the modifiability benefits normally sought from microservices without paying the distributed-systems tax.
3. Extracting `notification-worker` and `reconciliation-worker` onto Redis Streams (`ADR-002`) isolates the exact two domains that benefit from asynchronous durability and independent retry loops while keeping synchronous payment orchestration simple and deterministic.

---

## 5. Consequences & Trade-Offs

### Positive Consequences
- **Verified Acyclic Modularity:** All 17 domain modules compile cleanly in `AppModule` with zero circular dependencies (`app.module.spec.ts`), and the ElectroCo API v2 change request proved zero edits to core modules (`NFR-MOD-01`).
- **Crash-Safe Asynchronous Side Effects:** `notification-worker` and `reconciliation-worker` recover pending Redis Streams entries across restarts without affecting the `app` HTTP container (`ADR-002`).
- **High Testability:** Hexagonal ports allow 70 unit suites (371 tests) to run offline in ~13 seconds while 44 E2E suites (152 tests) verify real PostgreSQL 17 and live mock billers.

### Accepted Trade-Offs & Future Evolution Path
- **Shared Worker Bootstrap Context:** Because both workers boot `AppModule` (`NestFactory.createApplicationContext(AppModule)`), they load providers outside their narrow domain (slight memory overhead). Future evolution can introduce dedicated lightweight worker root modules (`NotificationWorkerModule`, `ReconciliationWorkerModule`) without changing any broker contract.
- **Single Shared Relational Database:** All containers depend on `paylink-db-1` (`postgres:17-alpine`); database failover and connection-pool sizing are central scaling constraints (analyzed in [QUALITY_ANALYSIS.md](../QUALITY_ANALYSIS.md) and [ADR-003](ADR-003-data-ownership-and-ledger.md)).
- **Enforcing Internal Boundaries:** Because modules share a Prisma client, cross-module table discipline must be guarded by code review and architectural tests (documented transparently in `ADR-003`).
