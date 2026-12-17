# Task B — Phase 2 CI/CD, Docker Deployment, Health Checks, and Rollback

**Branch:** `feat/phase2-ci-cd-deployment`  
**Base Commit:** `92c3221` (`main` / `origin/main`)  
**Owner:** Osama  
**Status:** Completed (All local static/unit/coverage/build/script verifications passed; Docker-daemon-dependent E2E, upgrade, rollback & recovery tests marked PENDING EXTERNAL VERIFICATION due to local Windows Docker Desktop BuildKit/bbolt panic)

---

## 1. Task Objective

Complete the Phase 2 CI/CD, Docker Compose deployment, database migration orchestration, health verification, rollback documentation/tooling, and root `README.md` quickstart requirements from the PayLink official Student Brief without destabilizing existing domain logic or financial invariants.

---

## 2. Official Student Brief & Specification References

- **Explicit Requirements (`PayLink Year Work Project - Student Brief`):**
  - **§3.3 Non-Functional Requirements — Testability (p. 10):** *"At least 70% line coverage on domain logic, measured in CI."*
  - **§3.4 Technical Requirements — Docker (p. 10):** *"a Dockerfile for each runnable component and one docker compose file that starts the application, the database and the mock billers."*
  - **§3.4 Technical Requirements — CI/CD (p. 10):** *"a GitHub Actions workflow that builds, lints, tests, reports coverage, builds images and deploys the stack locally."*
  - **§4 Phase 2 Deliverable #6 — Pipeline and local deployment (p. 12):** *"on every push the pipeline builds, lints, runs all tests, reports coverage and builds the images. On main it deploys the full stack locally (self-hosted runner or compose on a team laptop), runs a health check, and documents a rollback step."*
  - **§4 Phase 2 Deliverable #10 — README (p. 13):** *"The README lets a stranger run the system with two commands."*
  - **§6 Grading Rubric (p. 15):** *"Pipeline, local deployment with health check and rollback, deployment comparison"* (10 pts), *"TDD evidence and coverage above 70%"* (10 pts), *"Final report, README and 8-minute demo"* (5 pts).
- **Related Architecture & Operations Docs:**
  - `docs/adr/ADR-001-architecture-style.md`
  - `docs/adr/ADR-002-notification-broker-and-outbox-worker.md`
  - `docs/adr/ADR-003-data-ownership-and-ledger.md`
  - `docs/QUALITY_ANALYSIS.md`
  - `docs/backend/MODULE_CATALOG.md`

---

## 3. Current Implementation Findings

### Audited Files on `main` (`92c3221`)

1. **`.github/workflows/ci.yml`:**
   - Currently runs: `npm ci`, `db:validate`, `db:generate`, `typecheck`, `build`, `lint`, `npm test` (no coverage!), `db:migrate:deploy`, `npm run test:e2e` (against `postgres:17-alpine` only — NO Redis service!), and `docker build -t paylink-backend:ci .` (backend only — NO mock billers!).
   - **Missing CI requirements:**
     - No coverage generation (`npm run test:cov`), no >70% line coverage threshold enforcement, and no published coverage summary or uploaded coverage artifact.
     - No `redis:7-alpine` service container or `REDIS_URL`/`REQUIRE_LIVE_REDIS=true` env vars for live Redis Streams E2E tests (`backend/test/reconciliation-broker.e2e-spec.ts` silently skips live Redis tests when Redis is unreachable and `REQUIRE_LIVE_REDIS` is unset).
     - No Docker image builds for `mock-electroco`, `mock-aquaco`, or `mock-topupnet`, and no `docker compose config` validation.
     - No deployment workflow for `main` (neither automated self-hosted runner deployment nor Compose stack deployment verification).
2. **Coverage Baseline (`backend/vitest.config.ts`):**
   - Uses `@vitest/coverage-v8` (`include: ['src/**/*.ts']`, `exclude: ['src/**/*.spec.ts', 'src/generated/**']`).
   - Current measured unit-test coverage on `main`: **70/70 test files, 371/371 tests passing**, **74.39% lines**, **74.34% statements**, **74.49% functions**, **62.68% branches** across all of `src/**/*.ts` — already exceeds the official >70% requirement without adding any artificial exclusions.
   - Missing `thresholds: { lines: 70 }` and `json-summary`/`lcov`/`html` reporters for CI summary & artifact publishing.
3. **Health Checks (`backend/src/health/` & `docker-compose.yml`):**
   - `GET /health/db` **ALREADY EXISTS** (`HealthController` + `HealthService` + `PrismaService.checkHealth()` running `SELECT 1`), excluded from `/api/v1` and response envelope (`app.setup.ts`), documented in OpenAPI, returning `200 { status: "ok", database: "up" }` or `503 { status: "error", database: "down" }` without leaking credentials. Covered at 100% by `health.controller.spec.ts` plus `app.e2e-spec.ts` and `health-and-prefix.e2e-spec.ts`.
   - **Gap in `docker-compose.yml`:** `app` healthcheck probes `GET /` (`Hello World!`) instead of `GET /health/db` (live DB readiness), and `notification-worker` / `reconciliation-worker` have no Docker healthchecks.
4. **Database Migrations (`backend/Dockerfile`, `backend/prisma7.config.ts`, `docker-compose.yml`):**
   - Prisma 7.10.1 auto-loads `backend/prisma7.config.ts` (`prisma validate` and `prisma migrate deploy` work via `npm run db:validate` and `npm run db:migrate:deploy`).
   - `backend/Dockerfile` builds `builder` (full `node_modules` including `prisma` CLI) and `production` (`--omit=dev`, only `dist/`).
   - **Gap in `docker-compose.yml`:** No migration execution step exists in Compose. Starting on a fresh `postgres_data` volume boots `app`, `notification-worker`, and `reconciliation-worker` against an empty schema before migrations are applied.
   - **Proposed solution:** Add a `migrator` stage (`FROM builder AS migrator`, `CMD ["npm", "run", "db:migrate:deploy"]`) in `backend/Dockerfile` (preserving `production` as the default final stage) and a one-shot `migrate` service (`restart: "no"`) in `docker-compose.yml`. Make `app`, `notification-worker`, and `reconciliation-worker` depend on `migrate: condition: service_completed_successfully`. Never use `prisma migrate reset`.
5. **Local Continuous Deployment & Self-Hosted Runner Verification:**
   - Local environment check confirmed `gh` CLI is not installed and no GitHub Actions self-hosted runner is currently registered/online on this machine.
   - GitHub-hosted `ubuntu-latest` runners cannot reach a private developer laptop over the network.
   - **Honest CD design:**
     - Create cross-platform Node.js deployment/verification/rollback scripts: `scripts/deploy-local.mjs`, `scripts/health-check.mjs`, `scripts/rollback-local.mjs`.
     - Add explicit configurable image tags (`PAYLINK_IMAGE_TAG:-latest`) in `docker-compose.yml` for versioned deployments and clean `--no-build` rollbacks.
     - Add `.github/workflows/deploy-local.yml` triggered on `push` to `main` (and `workflow_dispatch`):
       - Always executes a `verify-compose-deployment` job on `ubuntu-latest` that builds and boots the full 9-service Compose stack, runs `migrate`, verifies health via `scripts/health-check.mjs`, and tears down cleanly.
       - Includes a `deploy-self-hosted` job (`runs-on: [self-hosted, paylink-local]`) gated explicitly on `vars.ENABLE_SELF_HOSTED_DEPLOY == 'true'` (or manual `workflow_dispatch` opt-in) so pushes to `main` stay green when no self-hosted runner is online, and automatically deploy locally via `scripts/deploy-local.mjs` as soon as a team laptop runner is registered and enabled.
     - Clearly document that local deployment to a team machine is **manual** (`node scripts/deploy-local.mjs`) unless a self-hosted runner is registered and `ENABLE_SELF_HOSTED_DEPLOY=true` is enabled.
6. **Root `README.md`:**
   - Severely outdated Phase 1 description (claims only 2 endpoints work, claims Docker Compose runs only `app` and `db`, claims backend doesn't connect to DB). Needs a complete, accurate Phase 2 rewrite with a verified two-command quickstart (`cp .env.example .env` + `docker compose up --build -d`).
7. **Unrelated Local State:**
   - Pre-existing local uncommitted files (`backend/.postman/resources.yaml`, `backend/postman/globals/`, `agent-workplans/DEF-13/`) exist in the working tree and MUST remain untouched and excluded from all commits.

---

## 4. Exact Files Allowed to Change

### CI/CD, Docker, and Tooling
- `.github/workflows/ci.yml`
- `.github/workflows/deploy-local.yml` (new)
- `backend/Dockerfile`
- `docker-compose.yml`
- `backend/vitest.config.ts`
- `scripts/coverage-summary.mjs` (new — reads `backend/coverage/coverage-summary.json` for readable CI/local summary)
- `scripts/health-check.mjs` (new — verifies Compose container health + live HTTP probes)
- `scripts/deploy-local.mjs` (new — tagged local Compose deployment + health verification + state recording)
- `scripts/rollback-local.mjs` (new — safe image-tag rollback without touching DB data/migrations)
- `.gitignore` (add `.deploy-state.json`)

### Tests
- `backend/src/health/health.controller.spec.ts` (already exists; verify coverage & assertions, only touch if gap found)
- Unit tests for deployment/coverage helper scripts if appropriate, or verify existing unit & E2E suites pass cleanly.

### Official Documentation
- `docs/DEPLOYMENT_ROLLBACK.md` (new)
- `README.md` (rewrite)
- `docs/prompt-log.md` (append Task B entry & record)

### Agent Execution Record (Uncommitted / Excluded from PR)
- `agent-workplans/CI-CD-DEPLOYMENT/INSTRUCTIONS.md`

---

## 5. Files and Modules Forbidden to Change

- All domain business logic modules under `backend/src/modules/**` (zero financial, payment, ledger, fraud, biller, notification, reconciliation, or auth business logic edits).
- `backend/prisma/schema.prisma` and `backend/prisma/migrations/**` (zero schema or migration file modifications).
- `mock-billers/**/server.mjs` (mock server contracts remain unchanged).
- Pre-existing uncommitted files: `backend/.postman/resources.yaml`, `backend/postman/globals/`, `agent-workplans/DEF-13/`.

---

## 6. Implementation Plan

1. **Coverage Gate & Summary (`backend/vitest.config.ts`, `scripts/coverage-summary.mjs`):**
   - Add `reporter: ['text', 'json-summary', 'lcov', 'html']` and `thresholds: { lines: 70 }` to `backend/vitest.config.ts` while preserving the honest `include`/`exclude` scope (`src/**/*.ts`, excluding only `src/**/*.spec.ts` and `src/generated/**`).
   - Add `scripts/coverage-summary.mjs` to output both total backend (`src/**/*.ts`) and domain-logic (`src/modules/**/*.ts`) coverage tables to stdout and `$GITHUB_STEP_SUMMARY`.
2. **CI Workflow (`.github/workflows/ci.yml`):**
   - Add `redis:7-alpine` service with `redis-cli ping` healthcheck alongside `postgres:17-alpine`.
   - Run `npm ci`, `db:validate`, `db:generate`, `typecheck`, `build`, `lint`, `npm run test:cov` (coverage gate ≥ 70% lines), publish coverage summary & upload `backend/coverage` artifact.
   - Run `db:migrate:deploy` and `npm run test:e2e` with `DATABASE_URL`, `REDIS_URL=redis://127.0.0.1:6379`, and `REQUIRE_LIVE_REDIS=true`.
   - Validate `docker compose config --quiet` and build all 4 runnable images (`paylink-backend:ci` + `migrator` target, `paylink-mock-electroco:ci`, `paylink-mock-aquaco:ci`, `paylink-mock-topupnet:ci`).
3. **Docker Migrations, Image Tagging & Health Checks (`backend/Dockerfile`, `docker-compose.yml`):**
   - Add `migrator` stage to `backend/Dockerfile` (`CMD ["npm", "run", "db:migrate:deploy"]`), keeping `production` as the default final stage.
   - Add one-shot `migrate` service (`restart: "no"`) to `docker-compose.yml`; make `app`, `notification-worker`, and `reconciliation-worker` wait for `migrate: condition: service_completed_successfully`.
   - Upgrade `app` Docker healthcheck from `GET /` to `GET /health/db`.
   - Add lightweight process + dependency connectivity healthchecks to `notification-worker` and `reconciliation-worker`.
   - Add explicit versionable `image:` names (`PAYLINK_IMAGE_TAG:-latest`) across `migrate`, `app`, workers, and mock billers.
4. **Local CD, Health Verification & Rollback Scripts (`scripts/*.mjs`, `.github/workflows/deploy-local.yml`, `.gitignore`):**
   - Implement `scripts/health-check.mjs`, `scripts/deploy-local.mjs`, and `scripts/rollback-local.mjs`.
   - Add `.deploy-state.json` to `.gitignore`.
   - Implement `.github/workflows/deploy-local.yml` with `verify-compose-deployment` (`ubuntu-latest`) and honestly gated `deploy-self-hosted` (`[self-hosted, paylink-local]`).
5. **Rollback Guide & Root README (`docs/DEPLOYMENT_ROLLBACK.md`, `README.md`):**
   - Author comprehensive `docs/DEPLOYMENT_ROLLBACK.md` (triggers, versioned tags, rollback steps, post-rollback health checks, forward-only migration safety and financial immutability rules).
   - Rewrite root `README.md` with accurate Phase 2 architecture, verified 2-command quickstart, Swagger URL, service map, env config, testing commands, and local deployment/rollback workflow.
6. **End-to-End Verification & Smoke Testing:**
   - Run `db:validate`, `typecheck`, `lint`, `build`, `npm run test:cov`, and full PostgreSQL + Redis E2E suite (`REQUIRE_LIVE_REDIS=true`).
   - Run full clean Docker Compose smoke test (fresh volume + `migrate` + all 9 services + `scripts/health-check.mjs` + worker logs + container restart behavior + API probe).
   - Run live rollback test (`deploy-local.mjs --tag v1-test` → `deploy-local.mjs --tag v2-test` → `rollback-local.mjs` back to `v1-test` → verify image tag, `/health/db`, and preserved PostgreSQL records).
   - Update `docs/prompt-log.md`.

---

## 7. TDD Plan

- **Health endpoint (`GET /health/db`):** Verify existing unit (`health.controller.spec.ts`) and E2E (`app.e2e-spec.ts`, `health-and-prefix.e2e-spec.ts`) suites cover 200 healthy, 503 unhealthy, and zero credential leakage.
- **Coverage gate:** Verify `npm run test:cov` enforces `lines >= 70` (confirm threshold enforcement behavior without weakening exclusions) and generates `coverage-summary.json` + `lcov.info` + HTML report.
- **Live Compose + Migration + Rollback verification:** Execute real Docker Compose clean-boot smoke test, restart test, and image-tag rollback verification against local Docker Desktop.

---

## 8. Required Tests

1. `npm run db:validate` (backend)
2. `npm run typecheck` (backend)
3. `npm run lint` (backend)
4. `npm run build` (backend)
5. `npm run test:cov` + `node scripts/coverage-summary.mjs`
6. `npm run test:e2e` against live PostgreSQL 17 and Redis 7 (`REQUIRE_LIVE_REDIS=true`)
7. `docker compose config --quiet`
8. Docker image builds: `backend` (`migrator` + `production`), `mock-electroco`, `mock-aquaco`, `mock-topupnet`
9. Live 9-service Docker Compose smoke test (including fresh migration run, `scripts/health-check.mjs`, API + worker connectivity, restart resilience)
10. Live deployment + rollback procedure test (`deploy-local.mjs` + `rollback-local.mjs`) preserving database records

---

## 9. Acceptance Criteria

- `.github/workflows/ci.yml` executes dependency install, Prisma validate/generate, lint, typecheck, build, unit tests with ≥70% coverage enforcement and readable summary/artifact, PostgreSQL + live Redis E2E tests, Compose validation, and all 4 Docker image builds.
- `.github/workflows/deploy-local.yml` validates full Compose deployment on `main` and provides an honest, opt-in self-hosted runner deployment job without hanging or making false automatic-deployment claims.
- `GET /health/db` verified working with 200/503 and zero secret leakage; `docker-compose.yml` uses `/health/db` for `app` and health checks for workers, DB, Redis, and all 3 mock billers.
- One-shot `migrate` service runs `prisma migrate deploy` before `app`, `notification-worker`, and `reconciliation-worker` start, preserving all existing data and never resetting the DB.
- `docs/DEPLOYMENT_ROLLBACK.md` documents rollback triggers, image rollback steps, health verification, and safe database migration rules without recommending destructive rollbacks.
- `README.md` accurately describes Phase 2 and passes the two-command quickstart on a clean environment.
- Live Docker Compose smoke test and rollback test succeed with recorded command output.
- Zero unrelated files or pre-existing local Postman changes included in git commits.

---

## 10. Dependencies and Risks

- **Dependencies:**
  - Local Docker Desktop + Compose v5.6.0 (verified installed and running).
  - Coordination with **Mohammed** on final coverage gate and regression testing (threshold set to official 70% lines on full `src/**/*.ts`, currently 74.39% lines).
  - Coordination with **Ahmed/Shimaa** on `reconciliation-worker` (already merged on `main` in PR #54 / commit `92c3221`!).
- **Risks:**
  - *Existing local `.env` / PostgreSQL volume:* Testing fresh migrations with `docker compose down -v` would delete local dev volume data — mitigate by using a dedicated Compose project name (`COMPOSE_PROJECT_NAME=paylink-smoke`) for clean-volume smoke tests so the developer's personal `paylink` volume stays completely untouched!
  - *Redis E2E side effects:* Running `REDIS_URL=redis://127.0.0.1:6379` globally during all 44 E2E suites must be verified locally to confirm zero cross-suite interference (e.g., in `notifications.e2e-spec.ts`).
  - *Busybox `nc` availability in `node:26-alpine`:* Must verify `nc -z` works inside `node:26-alpine` containers before relying on it for worker healthchecks.

---

## 11. Expected PR Contents

- **Branch:** `feat/phase2-ci-cd-deployment`
- **PR Title:** `feat(devops): complete CI coverage and local deployment pipeline`
- **Included:** CI workflow with coverage enforcement + Redis + all Docker builds, honest local CD workflow + deployment/health/rollback scripts, `backend/Dockerfile` migrator stage, `docker-compose.yml` migration ordering + health checks + versioned image tags, `docs/DEPLOYMENT_ROLLBACK.md`, rewritten `README.md`, and `docs/prompt-log.md` update.
- **Excluded:** `agent-workplans/**`, `backend/.postman/resources.yaml`, `backend/postman/globals/`, `.deploy-state.json`.
