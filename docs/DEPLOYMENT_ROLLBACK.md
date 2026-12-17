# PayLink — Local Deployment, Upgrade, Health Verification, and Rollback Runbook

**Scope:** Local Docker Compose deployment (`docker-compose.yml`), CI/CD workflows (`.github/workflows/ci.yml`, `.github/workflows/deploy-local.yml`), health probes, upgrade workflow, safe application rollback, and troubleshooting.
**Related Docs:** [ADR-001](adr/ADR-001-architecture-style.md), [ADR-002](adr/ADR-002-notification-broker-and-outbox-worker.md), [ADR-003](adr/ADR-003-data-ownership-and-ledger.md), [Teammate Docker Verification Guide](testing/TEAMMATE_DOCKER_VERIFICATION_GUIDE.md)

---

## 1. CI/CD & Deployment Operating Model (Honest CD Statement)

GitHub-hosted runners (`ubuntu-latest`) cannot reach a private developer laptop over the network. PayLink therefore provides **two explicit, reproducible deployment paths** built on the exact same `docker-compose.yml` and Node.js scripts (`scripts/deploy-local.mjs`, `scripts/health-check.mjs`, `scripts/rollback-local.mjs`):

1. **Continuous Integration (`.github/workflows/ci.yml` — Every Push & PR to `main`):**
   - Runs `npm ci`, `db:validate`, `db:generate`, `lint`, `typecheck`, `build`, `test:cov` (enforcing `>= 70%` lines on `src/**/*.ts` with zero artificial exclusions), publishes coverage summary to `$GITHUB_STEP_SUMMARY` and uploads the `backend/coverage` artifact.
   - Runs DevOps script unit & static invariant tests (`node --test scripts/devops-scripts.test.mjs scripts/verify-client.test.mjs`) and dry-run check (`node scripts/verify-upgrade-rollback.mjs --dry-run`).
   - Runs `db:migrate:deploy` and `npm run test:e2e` against live **PostgreSQL 17** and **Redis 7** service containers (`REQUIRE_LIVE_REDIS=true`).
   - Validates `docker compose config --quiet` and builds all 5 Docker targets (`paylink-backend:ci`, `paylink-migrator:ci`, `paylink-mock-electroco:ci`, `paylink-mock-aquaco:ci`, `paylink-mock-topupnet:ci`).
2. **Continuous Deployment & Compose Verification (`.github/workflows/deploy-local.yml` — Push to `main` & Manual Dispatch):**
   - **`verify-compose-deployment` (`ubuntu-latest`, always runs on `main`):** Executes `scripts/verify-upgrade-rollback.mjs` against a clean 9-service Compose stack — verifying clean deploy, migrations, health checks, upgrade, rollback, database persistence, and failed-deployment auto-recovery — then stops containers with `docker compose down` (without `-v`).
   - **`deploy-self-hosted` (`[self-hosted, paylink-local]`, opt-in):** Runs **only** when a team machine registers a GitHub Actions self-hosted runner with labels `self-hosted` and `paylink-local`, pre-configures `.env` on that host, and sets repository variable `ENABLE_SELF_HOSTED_DEPLOY=true` (or dispatches `workflow_dispatch` with `deploy_to_self_hosted=true`).
3. **Manual Local Deployment (Default when no self-hosted runner is online):**
   ```bash
   git pull origin main
   node scripts/deploy-local.mjs
   ```

> **Transparency Note:** Local deployment to a developer machine is **manual** unless a self-hosted runner is registered and `ENABLE_SELF_HOSTED_DEPLOY=true` is enabled.

---

## 2. Versioned Image Tagging & Upgrade Procedure

Every deployment via `scripts/deploy-local.mjs` tags images using `PAYLINK_IMAGE_TAG` (default: current Git short SHA, or explicit `--tag <version>`):

- `paylink-backend:<tag>` (shared by `app`, `notification-worker`, `reconciliation-worker`)
- `paylink-migrator:<tag>` (one-shot `migrate` service)
- `paylink-mock-electroco:<tag>`, `paylink-mock-aquaco:<tag>`, `paylink-mock-topupnet:<tag>`

### Upgrading to a New Version

1. Ensure `.env` at the repository root contains all required Phase 2 variables (`POSTGRES_PASSWORD`, `JWT_SECRET` ≥ 32 chars, `BILLER_CALLBACK_SECRET` ≥ 16 chars, `ELECTROCO_SIGNING_SECRET` ≥ 16 chars).
2. *(Recommended before schema-changing releases)* Capture a point-in-time PostgreSQL backup (never committed to Git):
   ```bash
   docker compose exec -T db pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" > backup-pre-upgrade.sql
   ```
3. Run the deployment script:
   ```bash
   node scripts/deploy-local.mjs --tag <new-release-tag>
   ```
   Or with automatic rollback on health-check failure:
   ```bash
   node scripts/deploy-local.mjs --tag <new-release-tag> --auto-rollback
   ```

What `scripts/deploy-local.mjs` does:
1. Validates `.env`, `--tag`, and `--timeout-seconds` before invoking Docker (exits `2` on invalid input).
2. Builds all tagged images (`docker compose build`).
3. Removes any stale exited `migrate` container (`docker compose rm -f migrate`) so Compose executes the new migrator image cleanly without recreate conflicts.
4. Runs `docker compose up -d --no-build --remove-orphans`, which executes `migrate` (`prisma migrate deploy`) to completion before starting/updating `app`, `notification-worker`, and `reconciliation-worker`.
5. Executes `scripts/health-check.mjs`. Only after all checks pass does it update `.deploy-state.json` (`currentTag` and `previousTag`, gitignored).

---

## 3. When Rollback Is Required & Failed-Deployment Recovery

Initiate a rollback immediately if any of the following occurs after a deployment or upgrade:

- `node scripts/health-check.mjs` fails or times out.
- `GET /health/db` returns HTTP `503` (`{ "status": "error", "database": "down" }`) or times out while PostgreSQL itself is healthy.
- `app`, `notification-worker`, or `reconciliation-worker` enters a restart loop or reports `unhealthy` in `docker compose ps -a`.
- Smoke tests or API calls reveal regressions in payment processing, wallet holds/ledger postings, biller integration (e.g., ElectroCo v2 HMAC signing), or worker outbox processing.

### Automatic Recovery on Failed Deployment
When deployed with `--auto-rollback`, if post-deployment health checks fail and a `previousTag` is recorded in `.deploy-state.json`, `scripts/deploy-local.mjs` automatically invokes `scripts/rollback-local.mjs --tag <previousTag>` to restore the previous healthy application containers, and then exits with code `1` so CI or the operator still sees that the attempted release failed.

---

## 4. Rollback Procedure

### Option A — Automated Rollback Script (Recommended)

1. **Roll back to the recorded `previousTag`:**
   ```bash
   node scripts/rollback-local.mjs
   ```
2. **Or roll back to a specific known-good local image tag:**
   ```bash
   docker images paylink-backend
   node scripts/rollback-local.mjs --tag <previous-tag>
   ```

What `scripts/rollback-local.mjs` does:
1. Validates `--tag` and confirms `paylink-backend:<target-tag>` exists locally (`docker image inspect`, exits `2` if missing).
2. Recreates `app`, `notification-worker`, and `reconciliation-worker` with `PAYLINK_IMAGE_TAG=<target-tag>` using `--no-build --no-deps --force-recreate`.
3. Leaves `db`, `postgres_data`, `redis`, `redis_data`, and applied Prisma migrations **completely untouched**.
4. Executes `node scripts/health-check.mjs` to verify full stack recovery before exiting `0`.

### Option B — Manual Docker Compose Rollback

1. **List available local backend image tags:**
   ```bash
   docker images paylink-backend
   ```
2. **Redeploy `app` and both workers with the previous immutable image tag:**
   - **PowerShell:**
     ```powershell
     $env:PAYLINK_IMAGE_TAG = "<previous-tag>"
     docker compose up -d --no-build --no-deps --force-recreate app notification-worker reconciliation-worker
     ```
   - **Bash (Linux / macOS):**
     ```bash
     PAYLINK_IMAGE_TAG=<previous-tag> docker compose up -d --no-build --no-deps --force-recreate app notification-worker reconciliation-worker
     ```
3. **If mock billers also changed in the faulty release**, append `mock-electroco mock-aquaco mock-topupnet` to the service list above (provided matching `paylink-mock-*:<previous-tag>` images exist locally).

---

## 5. Post-Rollback Health Verification

Run the automated verifier immediately after rollback:

```bash
node scripts/health-check.mjs
```

Or verify manually:

1. **Container state & image tags:**
   ```bash
   docker compose ps -a
   ```
   Confirm `app`, `db`, `redis`, `mock-electroco`, `mock-aquaco`, `mock-topupnet`, `notification-worker`, and `reconciliation-worker` are `Up (healthy)` and that `app` and both workers run `paylink-backend:<previous-tag>`.
2. **Database connectivity probe (`GET /health/db`):**
   ```bash
   curl -fsS http://127.0.0.1:3000/health/db
   ```
   Expected response (`HTTP 200`):
   ```json
   {"status":"ok","database":"up"}
   ```
3. **OpenAPI & root probe:**
   ```bash
   curl -fsS http://127.0.0.1:3000/
   curl -fsS http://127.0.0.1:3000/api/docs-json | head -c 200
   ```
4. **Worker & application logs:**
   ```bash
   docker compose logs --tail=30 app notification-worker reconciliation-worker
   ```

---

## 6. Database Migration Compatibility & Financial Data Safety

PayLink is a financial ledger and wallet system (`ADR-003`). **Database state is never rolled back blindly.**

### Strict Prohibitions
- **NEVER run `prisma migrate reset`** in any deployment or rollback flow — it drops the entire database and destroys all financial records.
- **NEVER manually delete or modify rows** in `wallets`, `ledger_entries`, `journal_transactions`, `payments`, `refund_transactions`, or `audit_logs`. PostgreSQL immutability triggers (`20261207120000_financial_ledger_immutability_triggers` and `20261211235500_audit_logs_immutability_trigger`) intentionally block `UPDATE`/`DELETE` on financial ledger and audit tables.
- **NEVER run `docker compose down -v`** during rollback or routine restarts — `-v` destroys `postgres_data` and `redis_data`.

### Migration Rollback Matrix

| Migration Type | Example | Safe to Roll Back App Image Alone? | Required Procedure |
|---|---|---|---|
| **No schema change** | Application bugfix, adapter update, worker change | **Yes** | Run `node scripts/rollback-local.mjs --tag <previous-tag>`. |
| **Backward-compatible (expand) migration** | New nullable column, new index, new table, additive constraint not violated by prior release | **Yes** | Roll back the application image; keep the applied migration in PostgreSQL. |
| **Breaking (contract) migration** | Dropped/renamed column, narrowed enum, incompatible type/constraint change required by the new release | **No** | **Do not** blindly revert SQL. Either ship a **forward-fix migration** (preferred: restore compatibility via a new `prisma migrate deploy` migration) or, only in non-production environments with explicit acknowledgment of post-backup transaction loss, restore a verified pre-deployment `pg_dump` backup. |

### Migration Execution Guarantees in Docker Compose
- The one-shot `migrate` service (`backend/Dockerfile` target `migrator`, `restart: "no"`) runs `./node_modules/.bin/prisma migrate deploy` using `backend/prisma7.config.ts`.
- `app`, `notification-worker`, and `reconciliation-worker` depend on `migrate: condition: service_completed_successfully`.
- Migrations execute once before HTTP traffic or workers start, never race across containers, skip already-applied migrations idempotently, and abort startup if any migration fails.

---

## 7. Troubleshooting

| Symptom | Likely Cause | Resolution |
|---|---|---|
| `deploy-local.mjs` exits `2` (`Invalid .env configuration`) | Older Phase 1 `.env` is missing `JWT_SECRET`, `BILLER_CALLBACK_SECRET`, or `ELECTROCO_SIGNING_SECRET` | Compare `.env` against `.env.example` and add the missing keys with valid minimum lengths (`32`, `16`, `16` chars). |
| Port already allocated (`3000`, `5433`, `6379`, `4001-4003`) | Another local service or Compose stack is bound to that port | Change `APP_PORT` / `POSTGRES_HOST_PORT` / `REDIS_HOST_PORT` / `*_MOCK_PORT` in `.env`, or stop the conflicting process. |
| `migrate` container exits non-zero | Invalid `POSTGRES_PASSWORD`, DB unreachable, or failed SQL migration | Run `docker compose logs migrate` to inspect exact Prisma error; fix config or forward-fix migration. Never run `prisma migrate reset`. |
| `GET /health/db` returns `503` | PostgreSQL container unhealthy or wrong `DATABASE_URL` credentials | Check `docker compose ps db` and `docker compose logs --tail=50 db app`. |
| Worker container reports `unhealthy` | Worker process exited or cannot reach `db:5432` / `redis:6379` on `paylink-network` | Inspect `docker compose logs --tail=50 notification-worker reconciliation-worker redis`. |
| `rollback-local.mjs` exits `2` (`Local Docker image ... was not found`) | Target tag was pruned or never built locally | Run `docker images paylink-backend` to check available tags, or rebuild the desired Git commit tag cleanly. |
| Post-upgrade/rollback API verification throws `fetch failed` (`UND_ERR_SOCKET` / `ECONNRESET` / `ECONNREFUSED`) | Stale HTTP Keep-Alive socket reused after container recreation or brief port-rebind readiness window | `scripts/lib/verify-client.mjs` sets `Connection: close`, runs a bounded `GET /health/db` readiness probe (`waitForApiReady`) after every transition, and retries only transient network errors (never HTTP 4xx/5xx or persistence mismatches) while logging phase, method, sanitized URL, and `cause.code`. |
| Local Docker Desktop BuildKit/daemon crash | Host Docker daemon / WSL2 engine issue | Back up Docker data before any recovery, restart Docker Desktop, or run the [Teammate Docker Verification Guide](testing/TEAMMATE_DOCKER_VERIFICATION_GUIDE.md) on a working Docker host. |
