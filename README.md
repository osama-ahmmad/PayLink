# PayLink

**Digital wallet and utility bill-payment backend**

PayLink is a backend system for utility bill payments (electricity, water, mobile top-up, and internet) funded from customer and agent digital wallets in EGP. It enforces double-entry ledger accounting, exact decimal arithmetic, strict payment state-machine transitions, pre-hold fraud & velocity checks, multi-protocol external biller integrations (including ElectroCo API v2 with HMAC-SHA256 signing and piaster conversion), and asynchronous Redis Streams workers for notifications and settlement reconciliation.

---

## Quickstart (Two Commands)

Run the entire 9-service PayLink stack (PostgreSQL 17, automated Prisma migrations, Redis 7, NestJS API, 3 mock billers, and 2 async workers) from a clean clone in **two commands**:

**macOS / Linux (Bash):**
```bash
cp .env.example .env
docker compose up --build -d
```

**Windows (PowerShell):**
```powershell
Copy-Item .env.example .env
docker compose up --build -d
```

> **Security Note:** `.env.example` contains local-only placeholder secrets that satisfy startup environment validation so the stack boots immediately for local development and evaluation. Replace `POSTGRES_PASSWORD`, `JWT_SECRET`, `BILLER_CALLBACK_SECRET`, and `ELECTROCO_SIGNING_SECRET` in `.env` before exposing or deploying outside localhost. Never commit `.env`.

### Verify the Running Stack

```bash
# Automated full-stack health verifier (checks migrate exit=0, all 8 healthy services, and HTTP probes)
node scripts/health-check.mjs
```

Or check endpoints directly:

| Check | URL | Expected Result |
|---|---|---|
| Database & App Readiness | [http://localhost:3000/health/db](http://localhost:3000/health/db) | `HTTP 200` `{"status":"ok","database":"up"}` |
| Root Liveness | [http://localhost:3000/](http://localhost:3000/) | `HTTP 200` `Hello World!` |
| Interactive Swagger UI | [http://localhost:3000/api/docs](http://localhost:3000/api/docs) | Swagger UI for all 78 OpenAPI 3.0 operations |
| Live OpenAPI JSON | [http://localhost:3000/api/docs-json](http://localhost:3000/api/docs-json) | OpenAPI 3.0.0 schema (65 paths, 78 operations, 104 schemas) |
| Mock ElectroCo (v2 REST) | [http://localhost:4001/health](http://localhost:4001/health) | `HTTP 200` |
| Mock AquaCo (SOAP/XML) | [http://localhost:4002/health](http://localhost:4002/health) | `HTTP 200` |
| Mock TopUpNet (Async REST) | [http://localhost:4003/health](http://localhost:4003/health) | `HTTP 200` |

To stop the stack while **preserving** PostgreSQL and Redis data volumes:

```bash
docker compose down
```

---

## Prerequisites

- **Docker Engine / Docker Desktop** with **Docker Compose v2+** (required for the containerized stack).
- **Node.js `26.13.1`** and **npm** (matches CI; required for running local tests, linters, or non-Docker development).

---

## Architecture Overview

PayLink follows a **Layered / Hexagonal Modular Monolith** evolved with **event-driven asynchronous workers** via the PostgreSQL Transactional Outbox pattern and Redis Streams ([ADR-001](docs/adr/ADR-001-architecture-style.md), [ADR-002](docs/adr/ADR-002-notification-broker-and-outbox-worker.md), [ADR-003](docs/adr/ADR-003-data-ownership-and-ledger.md)):

- **Runtime Stack:** Node.js 26, NestJS 12, TypeScript 6 (ESM), Prisma 7 (`@prisma/adapter-pg`, `backend/prisma7.config.ts`), PostgreSQL 17, Redis 7 Streams, Vitest 5 (`@vitest/coverage-v8`).
- **Database:** 25-table relational schema (`backend/prisma/schema.prisma`) with 4 versioned SQL migrations, 29 enums, 11 domain `CHECK` constraints, and PostgreSQL immutability triggers protecting ledger and audit tables.
- **17 Bounded Domain Modules (`backend/src/modules/`):**
  - `identity-administration/` — `auth`, `users`, `kyc`, `limits`
  - `biller-management/` — `billers` (Adapter + Factory for ElectroCo v2, AquaCo, TopUpNet, NetCo), `bill-inquiries`
  - `wallet-financial/` — `wallets`, `ledger` (immutable double-entry), `fees` (Strategy pattern), `reconciliation` (CSV parsers + Redis Streams worker)
  - `payment-processing/` — `payments` (State pattern + idempotency + retries), `refunds`, `disputes`
  - `supporting/` — `audit` (immutable sanitized log), `fraud` (Chain of Responsibility), `notifications` (Observer + Transactional Outbox + Redis Streams worker), `promotions`
- **API Surface:** 78 documented REST endpoints across 65 paths mounted under `/api/v1` (with `GET /` and `GET /health/db` excluded for infrastructure health probes), plus static OpenAPI export at [docs/openapi.json](docs/openapi.json).

---

## Main Services (`docker-compose.yml`)

| Service | Image / Build | Host Port | Role & Startup Dependencies | Health Check |
|---|---|---|---|---|
| `db` | `postgres:17-alpine` | `127.0.0.1:5433` → `5432` | Primary relational database (`postgres_data` volume) | `pg_isready` |
| `redis` | `redis:7-alpine` | `127.0.0.1:6379` → `6379` | Redis Streams broker with AOF (`redis_data` volume) | `redis-cli ping` |
| `migrate` | `paylink-migrator` (`backend/Dockerfile`, target `migrator`) | — | One-shot `prisma migrate deploy` after `db` is healthy (`restart: "no"`) | Exits `0` (`service_completed_successfully`) |
| `app` | `paylink-backend` (`backend/Dockerfile`, target `production`) | `127.0.0.1:3000` → `3000` | NestJS HTTP API + Swagger UI; waits for `db`, `migrate`, `redis`, and all 3 mock billers | `GET http://127.0.0.1:3000/health/db` |
| `notification-worker` | `paylink-backend` (`dist/worker/notifications.worker.js`) | — | Standalone Notifications outbox relay & retry worker (`ADR-002`); waits for `db`, `migrate`, `redis` | PID 1 + TCP check to `db:5432` & `redis:6379` |
| `reconciliation-worker` | `paylink-backend` (`dist/worker/reconciliation.worker.js`) | — | Standalone Reconciliation outbox relay & broker consumer (`ADR-002`); waits for `db`, `migrate`, `redis` | PID 1 + TCP check to `db:5432` & `redis:6379` |
| `mock-electroco` | `paylink-mock-electroco` (`mock-billers/electroco/Dockerfile`) | `127.0.0.1:4001` → `4001` | ElectroCo API v2 REST/JSON mock (piasters + HMAC-SHA256) | `GET /health` |
| `mock-aquaco` | `paylink-mock-aquaco` (`mock-billers/aquaco/Dockerfile`) | `127.0.0.1:4002` → `4002` | AquaCo SOAP/XML mock server | `GET /health` |
| `mock-topupnet` | `paylink-mock-topupnet` (`mock-billers/topupnet/Dockerfile`) | `127.0.0.1:4003` → `4003` | TopUpNet async REST mock + signed callback emitter | `GET /health` |

---

## Environment Configuration

All variables are templated in [.env.example](.env.example) and validated on startup by [backend/src/config/env.validation.ts](backend/src/config/env.validation.ts):

| Variable | Default | Purpose |
|---|---|---|
| `APP_PORT` | `3000` | Host port mapped to the API container (`3000`) |
| `POSTGRES_HOST_PORT` | `5433` | Host port mapped to PostgreSQL (`5432`) |
| `POSTGRES_DB` / `POSTGRES_USER` / `POSTGRES_PASSWORD` | `paylink` / `paylink_user` / *(required)* | PostgreSQL connection settings |
| `JWT_SECRET` | *(32+ chars in `.env`)* | HS256 JWT signing secret |
| `JWT_EXPIRES_IN_SECONDS` | `3600` | Access token lifetime (60–86400s) |
| `BILLER_CALLBACK_SECRET` | *(16+ chars in `.env`)* | Shared HMAC secret for TopUpNet async callbacks |
| `ELECTROCO_SIGNING_SECRET` | *(16+ chars in `.env`)* | Shared HMAC-SHA256 secret for ElectroCo API v2 requests |
| `REDIS_HOST_PORT` | `6379` | Host port mapped to Redis (`6379`) |
| `MOCK_BILLER_NODE_ENV` | `development` | Enables mock failure/delay toggles (`production` disables them) |
| `ELECTROCO_MOCK_PORT` / `AQUACO_MOCK_PORT` / `TOPUPNET_MOCK_PORT` | `4001` / `4002` / `4003` | Host ports for the three mock billers |
| `NOTIFICATION_*` / `RECONCILIATION_*` | See `.env.example` | Worker poll intervals, retry counts, backoff delays, and Redis Streams keys |
| `PAYLINK_IMAGE_TAG` | `latest` | Docker image tag used for versioned local deployments and rollbacks |

---

## CI/CD, Local Deployment & Rollback

### Continuous Integration (`.github/workflows/ci.yml`)
On every push and pull request to `main`, GitHub Actions runs:
1. `npm ci` (dependency install)
2. `npm run db:validate` & `npm run db:generate` (Prisma 7 schema validation & client generation)
3. `npm run lint` (ESLint) & `npm run typecheck` (`tsc --noEmit`) & `npm run build`
4. `npm run test:cov` (Vitest unit tests with V8 coverage enforcement: **>= 70% lines** across `src/**/*.ts`, zero artificial exclusions) + Markdown summary published to `$GITHUB_STEP_SUMMARY` and `backend/coverage` uploaded as an artifact
5. `npm run db:migrate:deploy` + `npm run test:e2e` against live **PostgreSQL 17** and **Redis 7** service containers (`REQUIRE_LIVE_REDIS=true`)
6. `docker compose config --quiet` + Docker image builds for `paylink-backend`, `paylink-migrator`, `paylink-mock-electroco`, `paylink-mock-aquaco`, and `paylink-mock-topupnet`

### Local Deployment, Upgrade & Rollback (`.github/workflows/deploy-local.yml`)
- On every push to `main`, `verify-compose-deployment` executes the 8-scenario automated suite (`scripts/verify-upgrade-rollback.mjs`) on `ubuntu-latest`: clean deploy, migrations, health checks, upgrade, rollback, database persistence, and failed-deployment auto-recovery.
- To deploy or upgrade locally on a team laptop (versioned image tags + automated health check + rollback tracking):
  ```bash
  node scripts/deploy-local.mjs --tag <release-tag>
  ```
- To roll back safely to the previous healthy application image without modifying PostgreSQL data or migrations:
  ```bash
  node scripts/rollback-local.mjs
  ```
- To run the full 8-scenario deployment/upgrade/rollback verification suite on a working Docker host (isolated project & ports; never runs `down -v`):
  ```bash
  node scripts/verify-upgrade-rollback.mjs
  ```
- Optional automatic local deployment via a registered self-hosted runner (`[self-hosted, paylink-local]`) is supported when `ENABLE_SELF_HOSTED_DEPLOY=true` is enabled in repository variables. See [docs/DEPLOYMENT_ROLLBACK.md](docs/DEPLOYMENT_ROLLBACK.md) for upgrade, rollback, migration safety, and troubleshooting instructions, and [docs/testing/TEAMMATE_DOCKER_VERIFICATION_GUIDE.md](docs/testing/TEAMMATE_DOCKER_VERIFICATION_GUIDE.md) for step-by-step teammate verification.

---

## Running Tests Locally

Run commands from the `backend/` directory (install once with `npm ci`):

| Command | Description |
|---|---|
| `npm run db:validate` | Validate `prisma/schema.prisma` via `prisma7.config.ts` |
| `npm run lint` | Run ESLint across `src/` and `test/` |
| `npm run typecheck` | Run TypeScript strict type checking (`tsc --noEmit`) |
| `npm run build` | Generate Prisma Client and compile NestJS to `dist/` |
| `npm test` | Run all Vitest unit test suites |
| `npm run test:cov` | Run unit tests with V8 coverage and enforce `>= 70%` lines |
| `npm run db:migrate:deploy` | Apply pending Prisma migrations to `DATABASE_URL` |
| `npm run test:e2e` | Run all PostgreSQL 17 & Redis 7 E2E suites (requires running `db` and `redis`, e.g., `docker compose up -d db redis migrate`) |
| `npm run docs:openapi` | Regenerate static [docs/openapi.json](docs/openapi.json) |
| `npm run perf:k6:smoke` | Run k6 smoke benchmark against a running local stack |

To run E2E tests locally against the Docker Compose PostgreSQL and Redis containers:

```bash
docker compose up -d db redis migrate
cd backend
DATABASE_URL="postgresql://paylink_user:<POSTGRES_PASSWORD>@127.0.0.1:5433/paylink?schema=public" \
REDIS_URL="redis://127.0.0.1:6379" \
REQUIRE_LIVE_REDIS="true" \
npm run test:e2e
```

---

## Repository Structure

```text
PayLink/
├── .github/workflows/
│   ├── ci.yml                     # Lint, typecheck, >=70% coverage, PG+Redis E2E, all 4 Docker builds
│   └── deploy-local.yml           # Main Compose verification + opt-in self-hosted local deploy
├── backend/
│   ├── prisma/                    # 25-table Prisma 7 schema & 4 immutable SQL migrations
│   ├── src/                       # NestJS API, 17 domain modules, health probe, and 2 workers
│   ├── test/                      # Unit, DB, API, E2E, and k6/JMeter performance suites
│   ├── Dockerfile                 # Multi-stage build: builder, migrator, production
│   └── prisma7.config.ts          # Prisma 7 CLI configuration
├── mock-billers/
│   ├── electroco/                 # REST/JSON v2 mock (piasters + HMAC-SHA256)
│   ├── aquaco/                    # SOAP/XML mock
│   └── topupnet/                  # Async REST + signed callback mock
├── scripts/
│   ├── lib/deploy-helpers.mjs     # Shared validation, health & state helpers
│   ├── lib/verify-client.mjs      # Bounded API readiness, transient-only retry & persistence checks
│   ├── coverage-summary.mjs       # Coverage Markdown reporter & >=70% gate check
│   ├── deploy-local.mjs           # Tagged local Compose deploy/upgrade + auto-rollback
│   ├── devops-scripts.test.mjs    # Automated unit & static CI/Compose invariant tests
│   ├── health-check.mjs           # Container & live HTTP health verifier
│   ├── rollback-local.mjs         # Safe image-tag rollback (preserves DB data)
│   ├── verify-client.test.mjs     # Regression tests for readiness, retries, diagnostics & persistence
│   └── verify-upgrade-rollback.mjs # 8-scenario isolated deploy/upgrade/rollback verifier
├── docs/
│   ├── adr/                       # ADR-001, ADR-002, ADR-003
│   ├── backend/                   # Module contracts, catalog, dependency map, API standards
│   ├── database/                  # Schema design, data dictionary, decision register
│   ├── design/                    # UML & architecture diagrams
│   ├── testing/                   # API endpoint inventory, TDD evidence, audit reports
│   ├── DEPLOYMENT_ROLLBACK.md     # Local CD, health check & rollback runbook
│   ├── QUALITY_ANALYSIS.md        # Performance, availability & modifiability analysis
│   ├── openapi.json               # Static OpenAPI 3.0 specification
│   ├── prompt-log.md              # AI prompt engineering & critique log
│   └── requirements.md            # Functional/NFR specifications & traceability
├── docker-compose.yml             # Full 9-service local stack
└── .env.example                   # Environment template
```

---

## Project Documentation

- **Phase 2 Final Submission Package (`docs/submission/`):**
  - [Final Technical Report (PDF)](docs/submission/FINAL_REPORT.pdf) · [Editable Markdown Source](docs/submission/FINAL_REPORT.md)
  - [Five Design Patterns Catalogue & AI Refactoring Critique](docs/submission/DESIGN_PATTERNS_CATALOGUE.md)
  - [Deployment Options Comparison (One Page)](docs/submission/DEPLOYMENT_COMPARISON.md)
  - [Demo Recording Guide (8-Minute Script)](docs/submission/DEMO_RECORDING_GUIDE.md)
  - [Phase 2 Submission Checklist](docs/submission/SUBMISSION_CHECKLIST.md)
- **QA Automation & Security Reports (`docs/qa/`):**
  - [QA Execution Guide](docs/qa/QA_EXECUTION_GUIDE.md) · [QA Coverage & Readiness Report](docs/qa/QA_COVERAGE_AND_READINESS_REPORT.md) · [Complete API Inventory](docs/qa/API_INVENTORY.md) · [RBAC Permission Matrix](docs/qa/ROLE_PERMISSION_MATRIX.md)
- [Requirements Specification](docs/requirements.md) — Functional/non-functional requirements, user stories, business rules, and traceability.
- [Architecture Decision Records](docs/adr/) — [ADR-001 (Architecture Style)](docs/adr/ADR-001-architecture-style.md), [ADR-002 (Outbox & Redis Streams Broker)](docs/adr/ADR-002-notification-broker-and-outbox-worker.md), [ADR-003 (Data Ownership & Double-Entry Ledger)](docs/adr/ADR-003-data-ownership-and-ledger.md).
- [Quality Attribute Analysis](docs/QUALITY_ANALYSIS.md) — Performance, availability, and modifiability trade-offs.
- [Deployment & Rollback Runbook](docs/DEPLOYMENT_ROLLBACK.md) — Local CD, health checks, rollback procedure, and migration safety rules.
- [Backend Module Catalog](docs/backend/MODULE_CATALOG.md), [Module Contracts](docs/backend/MODULE_CONTRACTS.md), and [API Endpoint Inventory](docs/testing/API_ENDPOINT_INVENTORY.md).
- [OpenAPI 3.0 Specification](docs/openapi.json) and [AI Prompt Log](docs/prompt-log.md).
