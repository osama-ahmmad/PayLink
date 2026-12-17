# PayLink — Teammate Docker, E2E, Upgrade & Rollback Verification Guide

**Branch:** `feat/phase2-ci-cd-deployment`
**Purpose:** Reproducible execution runbook for teammates with a working Docker Engine / Docker Desktop to verify all Docker-dependent tests (clean 2-command startup, PostgreSQL 17 + Redis 7 E2E suite, and the 8-scenario deploy/upgrade/rollback/recovery suite) that are **PENDING EXTERNAL VERIFICATION** due to a local Docker Desktop BuildKit/bbolt crash on Osama's machine.

> **Safety Rule:** Never run `docker compose down -v`, `prisma migrate reset`, or destructive volume cleanup against a shared/developer database. All commands below preserve existing volumes.

---

## 1. Prerequisites

Verify all tools before starting:

```bash
git --version
node --version          # Expected: v26.13.1 (matches CI)
npm --version
docker --version
docker compose version  # Expected: Docker Compose v2+
docker info --format '{{.ServerVersion}}'
```

Ensure the following localhost ports are free (or adjust overrides via `.env` / `VERIFY_*` env vars):
- **Standard stack:** `3000` (`app`), `5433` (`db`), `6379` (`redis`), `4001` (`mock-electroco`), `4002` (`mock-aquaco`), `4003` (`mock-topupnet`).
- **Isolated verification stack (`paylink-verify`):** `13000`, `15433`, `16379`, `14001`, `14002`, `14003`.

Check out the branch cleanly:

```bash
git fetch origin
git checkout feat/phase2-ci-cd-deployment
git pull origin feat/phase2-ci-cd-deployment
```

---

## 2. Step-by-Step Verification Commands (Execute in Order)

### Step 1 — Local Static Checks, Unit Tests, Coverage Gate & DevOps Script Tests

```bash
# 1a. Validate Docker Compose YAML & interpolation
POSTGRES_PASSWORD=ci_validate_only docker compose config --quiet

# 1b. Run DevOps script unit tests, readiness/retry regression tests & dry-run
node --test scripts/devops-scripts.test.mjs scripts/verify-client.test.mjs
node scripts/verify-upgrade-rollback.mjs --dry-run

# 1c. Run Backend Prisma validation, lint, typecheck, build, and >= 70% coverage gate
cd backend
npm ci
npm run db:validate
npm run lint
npm run typecheck
npm run build
npm run test:cov
cd ..
node scripts/coverage-summary.mjs
```

**Expected Result:**
- Exit code `0` for every command.
- `scripts/devops-scripts.test.mjs` & `scripts/verify-client.test.mjs`: `19/19` passing (11 DevOps helper/static tests + 8 readiness/retry/diagnostics/persistence regression tests).
- `npm run test:cov`: `70/70` unit files (`371/371` tests) passing, line coverage `>= 70%` on both `src/**/*.ts` and `src/modules/**/*.ts`.

---

### Step 2 — Clean Two-Command Quickstart & Health Verification

Prepare `.env` from `.env.example` (if `.env` does not exist yet; if an older `.env` exists, verify it includes `POSTGRES_PASSWORD`, `JWT_SECRET`, `BILLER_CALLBACK_SECRET`, and `ELECTROCO_SIGNING_SECRET`):

**Bash:**
```bash
cp .env.example .env
docker compose up --build -d
```

**PowerShell:**
```powershell
Copy-Item .env.example .env
docker compose up --build -d
```

Verify the running stack:

```bash
node scripts/health-check.mjs --timeout-seconds 120
docker compose ps -a
```

**Expected Result:**
- `migrate` shows `exited (exit=0)` (ran `prisma migrate deploy` before `app` and workers started).
- All 8 long-running services (`db`, `redis`, `mock-electroco`, `mock-aquaco`, `mock-topupnet`, `app`, `notification-worker`, `reconciliation-worker`) report `running (healthy)`.
- Live HTTP probes succeed:
  - `GET http://127.0.0.1:3000/` → `HTTP 200` (`Hello World!`)
  - `GET http://127.0.0.1:3000/health/db` → `HTTP 200` (`{"status":"ok","database":"up"}`)
  - `GET http://127.0.0.1:3000/api/docs-json` → `HTTP 200` (OpenAPI 3.0 JSON)
  - `GET http://127.0.0.1:4001/health`, `:4002/health`, `:4003/health` → `HTTP 200`
- Open [http://localhost:3000/api/docs](http://localhost:3000/api/docs) in a browser to confirm Swagger UI renders all 78 operations.

---

### Step 3 — Inspect Migration, API & Worker Logs

```bash
# Confirm Prisma applied or verified all 4 migrations cleanly without resetting DB
docker compose logs migrate

# Confirm API booted cleanly without migration race errors
docker compose logs --tail=50 app

# Confirm both workers connected to PostgreSQL and Redis Streams
docker compose logs --tail=50 notification-worker
docker compose logs --tail=50 reconciliation-worker

# Confirm mock billers are healthy
docker compose logs --tail=20 mock-electroco mock-aquaco mock-topupnet
```

**Expected Log Lines:**
- `migrate`: `Loaded Prisma config from prisma7.config.ts.` and either `All migrations have been successfully applied.` or `No pending migrations to apply.`
- `notification-worker`: `PayLink Notifications Worker started (pollIntervalMs=1000)`
- `reconciliation-worker`: `PayLink Reconciliation Worker initialized (broker=redis-streams, ready=true, pollIntervalMs=1000)`

---

### Step 4 — Full PostgreSQL 17 & Live Redis 7 E2E Test Suite (`REQUIRE_LIVE_REDIS=true`)

Run all 44 E2E suites against the running Compose `db` (`127.0.0.1:5433`) and `redis` (`127.0.0.1:6379`):

**Bash:**
```bash
set -a; source .env; set +a
cd backend
DATABASE_URL="postgresql://${POSTGRES_USER:-paylink_user}:${POSTGRES_PASSWORD}@127.0.0.1:${POSTGRES_HOST_PORT:-5433}/${POSTGRES_DB:-paylink}?schema=public" \
REDIS_URL="redis://127.0.0.1:${REDIS_HOST_PORT:-6379}" \
REQUIRE_LIVE_REDIS="true" \
npm run test:e2e
cd ..
```

**PowerShell:**
```powershell
$envLines = Get-Content .env
$pgUser = (($envLines | Where-Object { $_ -match '^POSTGRES_USER=' } | Select-Object -First 1) -replace '^POSTGRES_USER=', '').Trim()
$pgPass = (($envLines | Where-Object { $_ -match '^POSTGRES_PASSWORD=' } | Select-Object -First 1) -replace '^POSTGRES_PASSWORD=', '').Trim()
$pgDb   = (($envLines | Where-Object { $_ -match '^POSTGRES_DB=' } | Select-Object -First 1) -replace '^POSTGRES_DB=', '').Trim()
$pgPort = (($envLines | Where-Object { $_ -match '^POSTGRES_HOST_PORT=' } | Select-Object -First 1) -replace '^POSTGRES_HOST_PORT=', '').Trim()
$rdPort = (($envLines | Where-Object { $_ -match '^REDIS_HOST_PORT=' } | Select-Object -First 1) -replace '^REDIS_HOST_PORT=', '').Trim()
if (-not $pgUser) { $pgUser = 'paylink_user' }
if (-not $pgDb)   { $pgDb   = 'paylink' }
if (-not $pgPort) { $pgPort = '5433' }
if (-not $rdPort) { $rdPort = '6379' }

$env:DATABASE_URL = "postgresql://${pgUser}:${pgPass}@127.0.0.1:${pgPort}/${pgDb}?schema=public"
$env:REDIS_URL = "redis://127.0.0.1:${rdPort}"
$env:REQUIRE_LIVE_REDIS = "true"
Set-Location backend
npm run test:e2e
Set-Location ..
```

**Expected Result:**
- All **44/44 E2E suites** pass (including `test/reconciliation-broker.e2e-spec.ts` with live Redis Streams, `test/notifications.e2e-spec.ts`, `test/biller-mock-servers.e2e-spec.ts`, and `test/app.e2e-spec.ts`).

---

### Step 5 — Automated 8-Scenario Deploy, Upgrade, Rollback, Persistence & Failure-Recovery Suite

Run the isolated verification script (uses project `paylink-verify` and ports `13000`, `15433`, `16379`, `14001-14003`; never touches the default `paylink` stack or deletes volumes):

```bash
node scripts/verify-upgrade-rollback.mjs --timeout-seconds 120
```

**What this single command verifies automatically:**
1. Clean deployment (`v1-smoke`)
2. Startup of `app`, `notification-worker`, `reconciliation-worker`, and all 3 mock billers
3. `migrate` (`prisma migrate deploy`) exits `0`
4. `scripts/health-check.mjs` passes all container & HTTP probes
5. Live customer registration (`POST /api/v1/users/register`), login (`POST /api/v1/auth/login`), and wallet lookup (`GET /api/v1/wallets/me`)
6. Upgrade from `v1-smoke` → `v2-smoke` (`scripts/deploy-local.mjs --tag v2-smoke`) + image tag & persisted DB record check
7. Rollback from `v2-smoke` → `v1-smoke` (`scripts/rollback-local.mjs`) + image tag & persisted DB record check
8. Simulated failed deployment of `v2-smoke` with `--auto-rollback` → confirms automatic recovery to `v1-smoke` + persisted DB record check + non-zero exit code on failed release

**Expected Result:**
- Final line: `[verify] ALL 8 DEPLOYMENT, UPGRADE, ROLLBACK & RECOVERY SCENARIOS PASSED.`
- Exit code `0`.

---

### Step 6 — Manual Database Persistence & Restart Verification (Optional Extra Check)

On the default `paylink` stack (if still running from Step 2):

```bash
# 1. Restart app and workers while db & redis remain up
docker compose restart app notification-worker reconciliation-worker
node scripts/health-check.mjs

# 2. Verify row counts in PostgreSQL directly (read-only)
docker compose exec -T db psql -U "${POSTGRES_USER:-paylink_user}" -d "${POSTGRES_DB:-paylink}" -c "\dt"
docker compose exec -T db psql -U "${POSTGRES_USER:-paylink_user}" -d "${POSTGRES_DB:-paylink}" -c "SELECT migration_name, finished_at FROM _prisma_migrations ORDER BY started_at;"

# 3. Stop containers cleanly when finished (preserves volumes)
docker compose down
```

**Expected Result:**
- `\dt` lists all 25 PayLink domain tables + `_prisma_migrations`.
- `_prisma_migrations` lists all 4 migrations with non-null `finished_at`.

---

## 3. Teammate Verification Results Checklist (Record Actual Outcomes)

Fill in this table with **actual observed results** when executing on a working Docker host (attach logs/screenshots to the PR):

- **Tester Name:** `________________`
- **Date / Time:** `________________`
- **Git Commit SHA (`git rev-parse --short HEAD`):** `________________`
- **OS & Docker / Compose Version:** `________________`

| # | Verification Step | Status (`PASS` / `FAIL`) | Notes / Observed Output / Log Reference |
|---|---|---|---|
| 1 | `docker compose config --quiet` | `PENDING` | |
| 2 | `node --test scripts/devops-scripts.test.mjs scripts/verify-client.test.mjs` & `--dry-run` | `PENDING` | |
| 3 | Backend `db:validate`, `lint`, `typecheck`, `build`, `test:cov` (`>= 70%`) | `PENDING` | |
| 4 | Two-command quickstart (`cp .env.example .env` + `docker compose up --build -d`) | `PENDING` | |
| 5 | `node scripts/health-check.mjs` (all 9 services + `/health/db` + `/api/docs-json` + mocks) | `PENDING` | |
| 6 | Migration & worker logs (`migrate`, `notification-worker`, `reconciliation-worker`) | `PENDING` | |
| 7 | Full 44-suite PostgreSQL 17 + Live Redis 7 E2E (`REQUIRE_LIVE_REDIS=true`) | `PENDING` | |
| 8 | 8-scenario `node scripts/verify-upgrade-rollback.mjs` (deploy, upgrade, rollback, persistence, auto-recovery) | `PENDING` | |
| 9 | Manual restart & PostgreSQL `_prisma_migrations` persistence check | `PENDING` | |
| 10 | GitHub Actions CI workflow green on PR branch | `PENDING` | |
