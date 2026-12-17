# PayLink — 8-Minute Demo Video Recording Guide

> **Note:** This document is a preparation script for the student team to record the 8-minute demo video manually. No video has been generated automatically.

## Pre-Recording Setup (Before Pressing Record)

1. Ensure Docker Desktop is running and the local stack is clean:
   ```powershell
   Copy-Item .env.example .env   # skip if .env already has valid Phase 2 secrets
   docker compose up --build -d
   node scripts/health-check.mjs
   ```
2. Open 3 clean browser tabs / windows ready to switch between:
   - **Tab 1:** Swagger UI — `http://localhost:3000/api/docs`
   - **Tab 2:** GitHub Actions — repository Actions tab showing a green `PayLink CI & QA Automation` run (with coverage summary >= 70% and Docker image builds)
   - **Tab 3:** Terminal window (PowerShell/Bash, font size 14–16pt) at the `PayLink/` repository root.

---

## 8-Minute Timeline & Script

### 0:00 – 1:15 | Intro, Architecture & Two-Command Startup
- **Screen:** Terminal + `README.md` / `docker-compose.yml`.
- **Commands to show:**
  ```powershell
  docker compose ps
  node scripts/health-check.mjs
  ```
- **Expected output:** `migrate` exited `0`, all 8 runtime services `running (healthy)` (`db`, `redis`, `app`, `notification-worker`, `reconciliation-worker`, `mock-electroco`, `mock-aquaco`, `mock-topupnet`), HTTP `200` on `/health/db` and `/api/docs-json`.
- **Speaking points:** Briefly introduce PayLink (digital wallet + utility bill-payment backend), 17 NestJS modules, 25-table double-entry PostgreSQL ledger, Redis Streams outbox workers, and 3 live mock billers started in two commands.

### 1:15 – 2:15 | OpenAPI Swagger Tour, Registration, Login & Wallet Top-Up
- **Screen:** Swagger UI (`http://localhost:3000/api/docs`) or terminal `curl`/PowerShell `Invoke-RestMethod`.
- **Actions:**
  1. Show `78` documented endpoints across all domains in Swagger UI.
  2. `POST /api/v1/users/register` → `201 Created` (creates `CUSTOMER` + EGP wallet at `0.00`).
  3. `POST /api/v1/auth/login` → `200 OK` (returns HS256 JWT; click **Authorize** in Swagger).
  4. `POST /api/v1/wallets/me/top-ups/card` with `Idempotency-Key` and simulated card `4242424242424242` (`500.00 EGP`) → `200 OK`.
  5. `GET /api/v1/wallets/me` → shows `availableBalance: "500.00"`, `heldBalance: "0.00"`.
- **Speaking points:** Emphasize balances are never overwritten directly; they are derived from immutable double-entry `ledger_entries`.

### 2:15 – 4:15 | Scenario 1: Pay a Bill Through ElectroCo API v2 Mock Biller
- **Screen:** Swagger UI / Terminal + `docker compose logs --tail=20 mock-electroco notification-worker`.
- **Actions:**
  1. `GET /api/v1/billers` → pick ElectroCo (`REST_SYNC`, v2 HMAC + piaster conversion).
  2. `POST /api/v1/bill-inquiries` (`meterNumber: "MTR-1999"`) → `201 Created` showing `outstandingAmount: "19.99"`, `feeAmount`, and `totalDue`.
  3. `POST /api/v1/payments` with `Idempotency-Key` → `200 OK`, `status: "COMPLETED"`.
  4. Replay the **exact same `Idempotency-Key`** → `200 OK` returning the original payment with **zero double charge** (Hard Case #1).
  5. `GET /api/v1/wallets/me` & `GET /api/v1/wallets/me/transactions` → exact decimal balance deduction + balanced ledger entries.
  6. Show `docker compose logs --tail=15 mock-electroco` (verified HMAC-SHA256 `X-ElectroCo-Signature` & integer piasters `1999`) and `notification-worker` (Redis Streams event relayed).
- **Speaking points:** Highlight Adapter + Factory isolation (ElectroCo v2 changed only the ElectroCo integration) and transactional outbox + Redis Streams async notifications.

### 4:15 – 6:00 | Scenario 2: Failed Payment & Automatic Hold Release / Refund
- **Screen:** Terminal + Swagger UI.
- **Actions:**
  1. Switch `mock-aquaco` (SOAP/XML) to `REJECT` mode (or send an overpayment exceeding AquaCo's bill amount):
     ```powershell
     Invoke-RestMethod -Method Post -Uri http://127.0.0.1:4002/_control/mode -ContentType "application/json" -Body '{"mode":"REJECT","rejectReason":"ACCOUNT_SUSPENDED"}'
     ```
  2. Submit `POST /api/v1/payments` for AquaCo (`WTR-9988`) with a fresh `Idempotency-Key`.
  3. Inspect `GET /api/v1/payments/{id}/history` → show exact state-machine transitions: `INITIATED → FUNDS_HELD → SENT_TO_BILLER → FAILED → REFUNDED`.
  4. `GET /api/v1/wallets/me` → show `heldBalance: "0.00"` and `availableBalance` fully restored (Hard Case #3).
  5. Reset `mock-aquaco`:
     ```powershell
     Invoke-RestMethod -Method Post -Uri http://127.0.0.1:4002/_control/reset
     ```
- **Speaking points:** Explain how `PaymentStateMachine` prevents illegal transitions, holds funds before external calls, automatically releases holds on biller refusal (`FAILED → REFUNDED`), and keeps `UNKNOWN` timeouts safely held until verified.

### 6:00 – 8:00 | Scenario 3: CI/CD Pipeline, Coverage, Local Deployment & Rollback
- **Screen:** GitHub Actions tab + Terminal.
- **Actions:**
  1. Show GitHub Actions `PayLink CI & QA Automation`:
     - Lint, Typecheck, Build
     - Unit tests + Coverage report (**74.69% lines > 70% gate**)
     - PostgreSQL + Redis E2E + API + Security suites
     - All 5 Docker images built (`backend`, `migrator`, `mock-electroco`, `mock-aquaco`, `mock-topupnet`).
  2. Run local deployment + health check in terminal:
     ```powershell
     node scripts/deploy-local.mjs --tag demo-v1
     ```
  3. Show rollback capability (without touching PostgreSQL data):
     ```powershell
     node scripts/rollback-local.mjs --to demo-v1
     ```
  4. Briefly mention the unified QA HTML report (`backend/reports/qa/index.html`) and k6 load results (`133.38 req/s`, `p95 = 41.23 ms`, `0%` errors).
- **Speaking points:** Summarize that every push is gated by automated tests, >70% coverage, and full Docker builds, and local deployments/rollbacks are verified automatically with data preservation.
