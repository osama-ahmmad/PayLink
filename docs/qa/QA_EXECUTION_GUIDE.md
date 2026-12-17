# PayLink — Repeatable QA Automation Execution Guide

This guide explains how any engineer or CI runner can execute the entire PayLink QA Automation Framework deterministically without AI assistance and without affecting local development data.

---

## 1. Prerequisites

- **Node.js:** `26.13.1` + `npm`
- **Docker Desktop / Docker Engine** with Docker Compose v2 (required for isolated E2E, full-stack integration, and zero-install k6 performance runs)
- **k6 (Optional):** Local `k6` binary is used automatically if installed; otherwise `test/performance/fixtures/run-tool.mjs` transparently runs the official `grafana/k6` Docker image.

Install backend dependencies once:
```bash
cd backend
npm ci
```

---

## 2. Isolated Test Infrastructure (`docker-compose.test.yml`)

The QA stack is **completely isolated** from local development (`docker-compose.yml`):
- **Compose project name:** `paylink-qa-test`
- **Isolated host ports:** `app=3100`, `db=5543`, `redis=6389`, `electroco=4101`, `aquaco=4102`, `topupnet=4103`
- **Storage:** Ephemeral `tmpfs` only — **never modifies or deletes local dev `postgres_data` or `redis_data`**
- **Auto-migration:** `db-migrate-test` runs `npx prisma migrate deploy` automatically before the API and workers start.

### Start the Isolated QA Stack (from repository root)
```bash
npm run qa:docker:up
```

### Tear Down & Clean Up Isolated QA Stack (from repository root)
```bash
npm run qa:docker:down
```

### Collect Sanitized Container Logs (on failure or investigation)
```bash
npm run qa:docker:logs
# Output: backend/reports/qa/docker-logs/*.log (JWTs, passwords, DSNs, HMACs redacted)
```

---

## 3. Unified Command Interface

All commands can be run from the **repository root** (`PayLink/`) OR directly inside `backend/`:

| Command | Scope | Requires Docker Stack? | Output Artifacts |
|---|---|---|---|
| `npm run test:unit` | All Vitest unit suites (domain services, guards, DTOs, diagnostics, DB & perf units) | No | `reports/qa/{junit,json,diagnostics}/unit.*` |
| `npm run test:api` | API unit + all 16 API E2E suites (78/78 endpoint coverage) | Isolated DB (`:5543`) | `reports/qa/{junit,json,diagnostics}/api-*` |
| `npm run test:security` | Auth token lifecycle, 4-role RBAC matrix, cross-user IDOR, privilege escalation, webhook HMAC | Isolated DB (`:5543`) | `reports/qa/{junit,json,diagnostics}/security.*` |
| `npm run test:e2e` | All safe E2E suites (DB invariants, API, security, financial workflows, core modules, OpenAPI) | Isolated DB (`:5543`) | `reports/qa/{junit,json,diagnostics}/e2e.*` |
| `npm run test:integration` | Live full-stack integration (API `:3100`, DB `:5543`, Redis `:6389`, Notification & Reconciliation workers, Mock ElectroCo/AquaCo/TopUpNet) | Full `qa:docker:up` | `reports/qa/{junit,json,diagnostics}/integration.*` |
| `npm run test:all` | Sequential full QA pipeline + automatic unified HTML/JSON dashboard generation | Isolated DB (+ full stack if `RUN_INTEGRATION=true`) | `reports/qa/summary.json`, `reports/qa/index.html` |
| `npm run qa:report` | Aggregates JUnit/JSON suites, failure diagnostics, k6 summaries, and Docker logs | No | `backend/reports/qa/index.html` & `summary.json` |

### Targeting the Isolated Test Database (`:5543`)
Set `DATABASE_URL` before running DB-backed suites locally so local dev PostgreSQL (`:5433`) is never touched:
- **PowerShell:**
  ```powershell
  $env:DATABASE_URL = "postgresql://paylink_qa_user:paylink_qa_password@127.0.0.1:5543/paylink_qa_test?schema=public"
  $env:QA_STACK_URL = "http://127.0.0.1:3100"
  $env:RUN_INTEGRATION = "true"
  npm run test:all
  ```
- **Bash:**
  ```bash
  export DATABASE_URL="postgresql://paylink_qa_user:paylink_qa_password@127.0.0.1:5543/paylink_qa_test?schema=public"
  export QA_STACK_URL="http://127.0.0.1:3100"
  export RUN_INTEGRATION="true"
  npm run test:all
  ```

---

## 4. Performance Testing with k6

Always start the isolated QA stack (`npm run qa:docker:up`) and seed isolated performance accounts first:
```bash
# Bash (or set $env:... in PowerShell)
PERF_BASE_URL=http://127.0.0.1:3100 PERF_USER_COUNT=20 npm run perf:seed
```

| Command | Profile | Guard / Execution Policy |
|---|---|---|
| `BASE_URL=http://127.0.0.1:3100 npm run perf:smoke` | Smoke (3 VUs, 20s, 0% errors, p95 <= 500ms) | Safe for PR / local / scheduled |
| `BASE_URL=http://127.0.0.1:3100 npm run perf:load` | Mixed Load (staged ramp 0->20->0 VUs, p95 <= 200ms) | Safe for isolated CI / scheduled |
| `BASE_URL=http://127.0.0.1:3100 npm run perf:spike` | Burst Spike (5 -> 40 -> 5 VUs) | Controlled isolated testing |
| `ALLOW_STRESS_TEST=true BASE_URL=http://127.0.0.1:3100 npm run perf:stress` | Progressive Stress (20 -> 50 -> 80 VUs + recovery) | **Manual opt-in required (`ALLOW_STRESS_TEST=true`)** |
| `ALLOW_SOAK_TEST=true BASE_URL=http://127.0.0.1:3100 npm run perf:soak` | Endurance Soak (15 VUs, 5m) | **Manual opt-in required (`ALLOW_SOAK_TEST=true`)** |

Every k6 run writes structured metrics (RPS, p50, p95, p99, HTTP error rate, checks pass rate, threshold pass/fail) into `backend/reports/qa/k6/<profile>-summary.json`, which `npm run qa:report` automatically embeds into `backend/reports/qa/index.html`.

---

## 5. Failure Diagnostics & Triage

1. Every HTTP request propagates/receives an `X-Correlation-Id` header echoed in responses and logged in structured JSON server diagnostics (`SafeHttpExceptionFilter`).
2. Failed API/security assertions emit `[QA_DIAGNOSTIC]` blocks identifying:
   - Exact `testId`, `method`, `endpoint`, `role`, `correlationId`
   - `expected` vs `actual` status/code and sanitized body
   - `rootCauseConfidence` (`CONFIRMED` vs `SUSPECTED`) and `rootCauseAnalysis`
3. Open `backend/reports/qa/index.html` for the unified dashboard or inspect `backend/reports/qa/diagnostics/*-failures.json` and `backend/reports/qa/docker-logs/*.log`.

---

## 6. GitHub Actions Workflows

| Workflow File | Trigger | Purpose |
|---|---|---|
| `.github/workflows/ci.yml` | PRs to `main` & pushes | Lint, typecheck, build, unit, API, security, safe E2E + `main`-only full isolated Docker Compose integration regression + artifact uploads |
| `.github/workflows/performance-manual.yml` | `workflow_dispatch` | Controlled on-demand k6 (`smoke`/`load`/`stress`/`spike`/`soak`) strictly against isolated `docker-compose.test.yml` |
| `.github/workflows/performance-scheduled.yml` | Weekly cron (Mon 03:00 UTC) | Automated non-destructive smoke + load regression tracking against isolated `docker-compose.test.yml` |
