# PayLink — Core API & Cross-Module Integration Testing Plan

> **Document Purpose:** Practical, source-grounded, manually executable Postman testing guide for PayLink's Core Modules prior to the external provider integration phase.
> **Source of Truth:** Audited directly against `backend/src/`, `backend/prisma/`, `backend/postman/`, `backend/test/`, `docker-compose.yml`, and `docs/` on branch `main`.
> **Target Environment:** Local development environment ONLY (`http://localhost:3000`, Docker PostgreSQL on `127.0.0.1:5433`). Never execute destructive or synthetic test workflows against production.

---

## Executive Audit Summary & Critical Findings

Before running manual tests, the team must understand the **actual verified state** of the merged codebase versus existing project documentation.

### 1. Live Scope Discovered in Source Code

| Domain Group | Modules | Implemented HTTP Endpoints | Existing Postman Requests | Live Runtime Readiness |
|---|---|---:|---:|---|
| **System & Health** | `App`, `Health` | 2 | 3 | **READY** |
| **Group 1 — Identity & Administration** | `Auth`, `Users`, `KYC`, `Limits` | 19 | 23 | **READY** *(requires 1-time local Admin bootstrap; no seed script exists)* |
| **Group 2 — Biller Management** | `Billers`, `Bill Inquiries` | 12 | 16 | **READY** *(requires `MOCK` mode `endpointConfig` + active `FeeConfiguration` per biller)* |
| **Group 3 — Wallet & Financial** | `Wallets`, `Ledger`, `Fees`, `Reconciliation` | 14 *(0 for Reconciliation)* | 19 *(Reconciliation folder empty)* | **READY** for Wallets/Ledger/Fees; **NOT IMPLEMENTED** for Reconciliation |
| **Group 4 — Payment Processing** | `Payments`, `Disputes`, `Refunds` | 19 | 24 | **PARTIALLY BLOCKED AT RUNTIME** *(see Critical Blockers below)* |
| **Supporting Modules** | `Audit`, `Fraud`, `Notifications`, `Promotions` | 0 | 0 | **STUBS (`NotImplementedException`)** *(safe fallbacks prevent crashes in Groups 1–3, but degrade Group 4)* |
| **TOTAL** | **17 Domain + 2 System Modules** | **66 Live Routes** | **85 Requests** | **Core modules merged; cross-module wiring incomplete in Group 4** |

### 2. Critical Integration Blockers Verified in Source Code

> [!CAUTION]
> **Passing unit/E2E tests do NOT prove live cross-module wiring.** `backend/test/payment-processing.e2e-spec.ts` overrides `PAYMENT_FINANCIAL_GATEWAY`, `PAYMENT_BILLER_ADAPTERS`, and `NotificationsService` with in-memory test doubles. In the real running NestJS application (`AppModule`), the following five blockers currently exist:

1. **BLOCKER-01 — `DefaultPaymentFinancialGateway` Still Throws `501 NotImplementedException`:**
   - **Source:** [`backend/src/modules/payment-processing/common/payment-financial.gateway.ts`](../../backend/src/modules/payment-processing/common/payment-financial.gateway.ts) (`DefaultPaymentFinancialGateway`, lines 127–169).
   - **Detail:** Although `LedgerService` (`backend/src/modules/wallet-financial/ledger/ledger.service.ts`) already implements `holdFundsForPayment`, `settlePaymentHold`, `releasePaymentHold`, and `postCompletedPaymentRefund`, `DefaultPaymentFinancialGateway` only delegates `calculateFeeBreakdown` and `computeWalletBalance`. Its `holdFunds`, `settleHold`, `releaseHold`, and `postCompletedPaymentRefund` methods still return `Promise.reject(new NotImplementedException(...))`.
   - **Runtime Impact:** Any live `POST /api/v1/payments` call that passes validation/limits/balance check fails at Phase 2 (`holdFunds`) with HTTP `501` (`INTERNAL_ERROR`). Live `POST /api/v1/refunds`, `PATCH /api/v1/disputes/:id/approve`, and `POST /api/v1/payments/:id/release-hold` also fail with HTTP `501`.
2. **BLOCKER-02 — `PAYMENT_BILLER_ADAPTERS` Is Bound to an Empty Array (`[]`):**
   - **Source:** [`backend/src/modules/payment-processing/payments/payments.module.ts`](../../backend/src/modules/payment-processing/payments/payments.module.ts) (lines 55–58) and [`backend/src/modules/payment-processing/common/payment-biller.gateway.ts`](../../backend/src/modules/payment-processing/common/payment-biller.gateway.ts) (lines 206–243).
   - **Detail:** Even though `BillersModule` implements and exports `BillerAdapterFactory` (with `ElectroCoAdapter`, `AquaCoAdapter`, `TopUpNetAdapter`, `NetCoAdapter`), `PaymentsModule` binds `PAYMENT_BILLER_ADAPTERS` to `useValue: []`. Additionally, `DefaultPaymentBillerGateway` invokes `adapter.executePayment(request)` without passing the `context` (`endpointConfig`, `billerCode`, `protocol`) required for `MOCK` mode.
   - **Runtime Impact:** Even after fixing BLOCKER-01, live biller dispatch would throw `503 SERVICE_UNAVAILABLE` (which `classifyBillerError` currently classifies as non-transient and coerces to `REJECTED` → `FAILED`).
3. **BLOCKER-03 — Agent Mode 2 OTP Cannot Be Observed in Live Unmocked Runtime:**
   - **Source:** [`backend/src/modules/supporting/notifications/notifications.service.ts`](../../backend/src/modules/supporting/notifications/notifications.service.ts) and [`backend/src/modules/payment-processing/payments/payments.service.ts`](../../backend/src/modules/payment-processing/payments/payments.service.ts).
   - **Detail:** The 6-digit OTP is never returned in the API response, is stored only as a salted `scrypt` hash in `agent_payment_approvals.otp_hash`, and is dispatched solely via `NotificationsService.enqueueNotification`. Because `NotificationsService` throws `NotImplementedException` (silently swallowed with a generic warning that omits `messageBody`), a manual tester cannot retrieve the OTP to execute `POST /api/v1/payments/:id/approve-otp`.
4. **BLOCKER-04 — `docker-compose.yml` Omits `JWT_SECRET` While Setting `NODE_ENV: production`:**
   - **Source:** [`docker-compose.yml`](../../docker-compose.yml) (lines 14–18) and [`backend/src/modules/identity-administration/auth/auth.service.ts`](../../backend/src/modules/identity-administration/auth/auth.service.ts) (lines 50–61).
   - **Detail:** `docker-compose.yml` launches the `app` container with `NODE_ENV=production` without passing `JWT_SECRET`. `AuthService.resolveJwtSecret()` throws an unhandled `Error` in `production` when `JWT_SECRET` (< 32 chars or missing) is unset, causing `POST /api/v1/auth/login` to return HTTP `500`.
   - **Workaround (No Code Changes Required):** Run **only PostgreSQL** in Docker (`docker compose up -d db`) and run NestJS locally on your host (`cd backend && npm run start:dev`) using `backend/.env` (`NODE_ENV=development`, valid `JWT_SECRET`).
5. **BLOCKER-05 — No Admin Bootstrap / Database Seed Script:**
   - **Source:** [`backend/package.json`](../../backend/package.json), [`backend/prisma/`](../../backend/prisma/), [`backend/src/modules/identity-administration/users/users.controller.ts`](../../backend/src/modules/identity-administration/users/users.controller.ts).
   - **Detail:** Public `POST /api/v1/users/register` strictly creates `CUSTOMER` accounts, and `POST /api/v1/users` requires an `ADMIN` JWT. A freshly migrated database has zero `ADMIN` accounts. Part 1 Section C provides a safe local-only bootstrap procedure.

### 3. Verified Documentation vs. Source Code Discrepancies

| Document | Documented Claim | Actual Verified Code Reality |
|---|---|---|
| [`docs/testing/API_ENDPOINT_INVENTORY.md`](./API_ENDPOINT_INVENTORY.md) | Heading says "52 Live Routes"; Section 3 still lists billers, inquiries, payments, wallets, fees as "Planned"; Group 4 roles show `******`; duplicate `### 1.4` headings. | Exactly **66 live routes** exist across 12 controllers. Group 4 roles are explicitly enforced in `payments.controller.ts`, `disputes.controller.ts`, `refunds.controller.ts`. |
| [`docs/backend/MODULE_CATALOG.md`](../backend/MODULE_CATALOG.md) | Contains two conflicting summary blockquotes; Section 3 matrix lists Group 3 (`wallets`, `ledger`, `fees`) as "Ready for Sprint". | Group 3 (`wallets`, `ledger`, `fees`) is fully implemented (14 endpoints) and E2E-tested; only `reconciliation` remains a stub. |
| [`README.md`](../../README.md) & [`docs/backend/BACKEND_ARCHITECTURE.md`](../backend/BACKEND_ARCHITECTURE.md) | Claims "Two HTTP endpoints are currently live", alternates between "16" and "17" domain modules, and `README.md` line 118 says backend does not connect to the database. | **66 live endpoints**, **17 domain modules** (+ `App` and `Health`), full Prisma 7 + PostgreSQL 17 connectivity. |
| [`backend/postman/README.md`](../../backend/postman/README.md) | Describes `paylink-wallet-financial` and `paylink-payment-processing` as "requests to be added". | Both collections are populated (**19** and **24** requests respectively; **85 total**). |
| [`backend/.postman/resources.yaml`](../../backend/.postman/resources.yaml) vs [`docs/testing/POSTMAN_SETUP.md`](./POSTMAN_SETUP.md) | `POSTMAN_SETUP.md` instructs keeping `workspace.id: ''` so personal Cloud workspace IDs are not committed. | `backend/.postman/resources.yaml` currently contains `workspace.id: fcc4f021-88e7-4619-8f19-254ebb43a351`. |
| [`backend/src/modules/payment-processing/payments/payments.service.ts`](../../backend/src/modules/payment-processing/payments/payments.service.ts) vs [`backend/src/modules/biller-management/bill-inquiries/bill-inquiries.service.ts`](../../backend/src/modules/biller-management/bill-inquiries/bill-inquiries.service.ts) | `BillInquiriesService.markInquiryConsumed` exists to transition `bill_inquiries.status` from `ACTIVE` → `CONSUMED`. | `PaymentsService` never calls `markInquiryConsumed`; `bill_inquiries.status` stays `ACTIVE` in DB and single-use is enforced only indirectly via `@unique` on `payments.bill_inquiry_id`. |
| [`backend/src/modules/biller-management/bill-inquiries/bill-inquiries.service.ts`](../../backend/src/modules/biller-management/bill-inquiries/bill-inquiries.service.ts) | `API_ENDPOINT_INVENTORY.md` describes a `0.00` placeholder fee fallback while Group 3 is unmerged. | Group 3 `FeesService` is live; calling `POST /api/v1/bill-inquiries` for a biller with **no `FeeConfiguration`** returns `404 RESOURCE_NOT_FOUND` (not `0.00`). |
| [`backend/src/app.setup.ts`](../../backend/src/app.setup.ts) & [`backend/src/main.ts`](../../backend/src/main.ts) | Frontend/browser cross-origin API access. | **CORS is not enabled** (`app.enableCors()` is absent). Postman is unaffected, but browser clients on another origin will be blocked. |

---

# PART 1 — Environment and Testing Preparation

## A. Local Environment

### 1. Docker Compose Services ([`docker-compose.yml`](../../docker-compose.yml))

| Service | Image / Build | Host Port Mapping | Internal Port | Healthcheck |
|---|---|---|---|---|
| `db` | `postgres:17-alpine` | `127.0.0.1:${POSTGRES_HOST_PORT:-5433}` → `5432` | `5432` | `pg_isready -U $POSTGRES_USER -d $POSTGRES_DB` (5s interval) |
| `app` | `./backend/Dockerfile` (`node:26-alpine`) | `127.0.0.1:${APP_PORT:-3000}` → `3000` | `3000` | `fetch('http://127.0.0.1:3000/')` (10s interval) |

> [!WARNING]
> **Recommended Startup Mode:** Because `docker-compose.yml` sets `NODE_ENV: production` on `app` without forwarding `JWT_SECRET` (BLOCKER-04), **start only `db` in Docker and run NestJS locally via `npm run start:dev`**. Running `docker compose up` for `app` will cause `POST /api/v1/auth/login` to fail with `500 INTERNAL_ERROR`.

### 2. Environment Configuration Files

1. **Root `.env`** (copy from [`.env.example`](../../.env.example)):
   ```dotenv
   APP_PORT=3000
   POSTGRES_HOST_PORT=5433
   POSTGRES_DB=paylink
   POSTGRES_USER=paylink_user
   POSTGRES_PASSWORD=change_this_local_password
   ```
2. **Backend `backend/.env`** (copy from [`backend/.env.example`](../../backend/.env.example)):
   ```dotenv
   NODE_ENV=development
   PORT=3000
   JWT_SECRET=replace_with_a_strong_random_secret_at_least_32_chars
   JWT_EXPIRES_IN_SECONDS=3600
   DATABASE_URL="postgresql://paylink_user:change_this_local_password@localhost:5433/paylink?schema=public"
   ```
   - Ensure `POSTGRES_PASSWORD` in root `.env` matches the password in `backend/.env`'s `DATABASE_URL`.
   - `JWT_SECRET` MUST be at least **32 characters** (`backend/src/config/env.validation.ts`).
   - `JWT_EXPIRES_IN_SECONDS` must be an integer between `60` and `86400` (default `3600`).

### 3. Starting the Project & Verifying Readiness

Run from the repository root (`PayLink/`):

```powershell
# 1. Start PostgreSQL 17 container only
docker compose up -d db

# 2. Verify container is healthy
docker compose ps

# 3. Verify PostgreSQL connectivity inside container
docker compose exec db pg_isready -U paylink_user -d paylink

# 4. Install dependencies, verify/apply Prisma migrations, and generate Prisma 7 client
cd backend
npm ci
npm run db:validate
npx prisma migrate status --config ./prisma7.config.ts
npm run db:migrate:deploy
npm run db:generate

# 5. Start NestJS backend in watch mode (listens on 0.0.0.0:3000)
npm run start:dev
```

- **Backend Base URL:** `http://localhost:3000` (configured via `PORT` in `backend/.env`; global API prefix is `/api/v1` except `GET /` and `GET /health/db` per `backend/src/app.setup.ts`).
- **Inspecting Logs:**
  - Local NestJS process: view stdout/stderr directly in the terminal running `npm run start:dev`.
  - PostgreSQL container logs: `docker compose logs -f db`.
  - (If `app` container was ever started: `docker compose logs -f app`.)
- **Verify Schema Is Up to Date:** Both migrations must report applied:
  1. `20261206204110_init_paylink_schema` (25 tables, 29 enums, 11 `CHECK` constraints)
  2. `20261207120000_financial_ledger_immutability_triggers` (6 immutability/PK-protection triggers)

---

## B. Postman Environment

### 1. Existing Environment File ([`backend/postman/environments/PayLink Local.environment.yaml`](../../backend/postman/environments/PayLink%20Local.environment.yaml))

| Variable | Purpose | Example | Type | Required |
|---|---|---|---|---|
| `baseUrl` | Local NestJS server origin | `http://localhost:3000` | default | Yes |
| `accessToken` | Active Customer Bearer JWT (auto-written by `POST /api/v1/auth/login`) | `eyJhbGciOiJIUzI1NiIs...` | secret | Yes (protected customer routes) |
| `adminAccessToken` | Active Admin (or Support when testing support actions) Bearer JWT | `eyJhbGciOiJIUzI1NiIs...` | secret | Yes (admin/support routes) |
| `idempotencyKey` | Shared payment idempotency key (auto-generated by Group 4 `beforeRequest` if empty) | `paylink-idem-1733778150000` | default | Yes (payment replay tests) |
| `customerPhoneNumber` | Customer phone used by Register & Login requests (10–20 chars) | `01012345678` | default | Yes |
| `customerPassword` | Customer password used by Register & Login requests (8–128 chars) | `PayLinkPass!2026` | secret | Yes |
| `targetPhoneNumber` | Phone number for Admin-provisioned user (`POST /api/v1/users`) | `01098765432` | default | Yes (admin user provisioning) |
| `targetPassword` | Password for Admin-provisioned user (`POST /api/v1/users`) | `AgentPass!2026` | secret | Yes (admin user provisioning) |
| `userId` | Registered/logged-in Customer ID (auto-written by Register & Login) | `2` | default | Yes |
| `targetUserId` | Admin-provisioned user ID (auto-written by `POST /api/v1/users`) | `3` | default | Yes (role/deactivate tests) |
| `kycSubmissionId` | KYC submission ID (auto-written by `POST /api/v1/kyc-submissions`) | `1` | default | Yes (KYC review tests) |

### 2. Collection-Scoped Variables Defined Across Existing Collections

> [!IMPORTANT]
> Groups 2, 3, and 4 store several critical IDs and tokens as **Collection Variables** (not Environment Variables). Collection variables are **isolated to their own collection**. When running cross-module workflows, you MUST manually copy values (such as `billerId`, `billerCode`, `agentAccessToken`, `targetCustomerPhone`) into the next collection's **Variables** tab (or add them as Current Values in your local Postman Environment — without committing edits to tracked YAML files).

| Collection | Collection Variables (Default Value) | Auto-Written By |
|---|---|---|
| `paylink-system` | `baseUrl` (`http://localhost:3000`) | None |
| `paylink-identity-administration` | `baseUrl` (`http://localhost:3000`) | Writes `accessToken`, `userId`, `targetUserId`, `kycSubmissionId` to **Environment** |
| `paylink-biller-management` | `baseUrl`, `billerId` (`""`), `billerCode` (`"ELECTROCO"`), `inquiryId` (`""`), `inquiryReference` (`""`) | `POST /billers` (`billerId`, `billerCode`), `POST /bill-inquiries` (`inquiryId`, `inquiryReference`) |
| `paylink-wallet-financial` | `baseUrl`, `agentAccessToken` (`""`), `walletId` (`""`), `billerId` (`""`), `targetCustomerPhone` (`""`) | `GET /wallets/me` (`walletId`) |
| `paylink-payment-processing` | `baseUrl`, `billerId` (`"1"`), `billerCode` (`"TOPUPNET"`), `paymentId` (`""`), `paymentReference` (`""`), `externalTransactionReference` (`""`), `refundId` (`""`), `disputeId` (`""`) | `POST /payments`, `POST /refunds`, `POST /disputes`, `PATCH /disputes/:id/approve` |

### 3. Opening, Selecting, Editing & Securing the Postman Environment

1. **Open the Native Git Workspace:** In Postman Desktop (`>= v11.x`), click **Open Local Workspace** and select **`PayLink/backend/`** (NOT the repository root). Postman reads `backend/.postman/resources.yaml` and automatically mounts all 5 collections and the `PayLink Local` environment.
2. **Select the Environment:** In the top-right Environment dropdown, select **`PayLink Local`**.
3. **Edit Variables:** Click the eye icon (**Environment quick look**) or open **Environments → PayLink Local** in the left sidebar.
4. **Initial Value vs. Current Value:**
   - **Initial Value** is persisted in `PayLink Local.environment.yaml` and tracked by Git (shared with the entire team). Keep all tokens and passwords blank (`""`) in Initial Values.
   - **Current Value** lives only in your local Postman session and is used when sending requests. Always put real tokens, test passwords, and runtime IDs in **Current Value** only.
5. **Avoid Sharing Secrets:** Never click **"Persist All"** on `PayLink Local` after storing JWTs or passwords. Run `git status` and `git diff backend/postman/` before committing anything. Also note `docs/testing/POSTMAN_SETUP.md` warns not to commit a personal `workspace.id` in `backend/.postman/resources.yaml`.

---

## C. Test Data Preparation

### 1. Required Accounts & How to Create Them

**No predefined test accounts or seed scripts exist in this repository.** Create your local test personas in this exact order:

| Persona | Role | Creation Method | Has Wallet? |
|---|---|---|---|
| **Bootstrap Admin** | `ADMIN` | One-time local PostgreSQL insert (below) — required because `POST /api/v1/users/register` only allows `CUSTOMER` | No (`walletId: null`) |
| **Customer A (Primary)** | `CUSTOMER` | `POST /api/v1/users/register` (public API) | Yes (auto-provisioned EGP wallet + `AVAILABLE`/`HELD` ledger accounts) |
| **Customer B (IDOR/Isolation)** | `CUSTOMER` | `POST /api/v1/users/register` (public API) | Yes |
| **Retail Agent** | `AGENT` | `POST /api/v1/users` (Admin API) with `"role": "AGENT"` | Yes (auto-provisioned) |
| **Support Officer** | `SUPPORT` | `POST /api/v1/users` (Admin API) with `"role": "SUPPORT"` | No (`walletId: null`) |

#### One-Time Local Bootstrap Admin Procedure (Local Dev DB Only)

1. Generate a valid PayLink `scrypt` password hash using the exact parameters from `backend/src/modules/identity-administration/users/utils/password-hasher.util.ts` (`N=16384, r=8, p=1, keylen=64`):
   ```powershell
   node -e "const c=require('node:crypto'); const s=c.randomBytes(16).toString('hex'); const d=c.scryptSync('AdminPass!2026', s, 64, {N:16384,r:8,p:1}).toString('hex'); console.log('scrypt$16384$8$1$'+s+'$'+d);"
   ```
2. Insert the local Admin user into PostgreSQL (replace `<GENERATED_HASH>` with the output from Step 1):
   ```powershell
   docker compose exec db psql -U paylink_user -d paylink -c "INSERT INTO users (phone_number, email, password_hash, full_name, role, verification_tier, status, kyc_status, created_at, updated_at) VALUES ('01000000001', 'admin.local@paylink.test', '<GENERATED_HASH>', 'Local Test Admin', 'ADMIN', 'VERIFIED', 'ACTIVE', 'VERIFIED', NOW(), NOW()) ON CONFLICT (phone_number) DO NOTHING RETURNING id, phone_number, role;"
   ```
3. Obtain `adminAccessToken` by sending `POST /api/v1/auth/login` with `{"phoneNumber": "01000000001", "password": "AdminPass!2026"}` and pasting `data.accessToken` into **Current Value** of `adminAccessToken`.

### 2. Required Domain Records

| Entity | Created Via | Prerequisites |
|---|---|---|
| **Biller (`ELECTROCO`, `AQUACO`, `TOPUPNET`, `NETCO`)** | `POST /api/v1/billers` (Admin) | `adminAccessToken`; use `"endpointConfig": {"mode": "MOCK", "mockOutstandingAmount": "350.00", "timeoutMs": 10000}` so inquiries do not attempt live external HTTP calls. |
| **Fee Configuration** | `PUT /api/v1/fees` (Admin) | Existing `billerId`. **MANDATORY before executing `POST /api/v1/bill-inquiries`**, because live `FeesService` throws `404` if no fee config exists for the biller. |
| **Tier Limits** | Optional (`PUT /api/v1/limits`) | Defaults exist in code (`BASIC`: 5000.00/day, `VERIFIED`: 30000.00/day, min 5.00, max 10000.00) even when `limit_configurations` is empty. |
| **Wallet Funding** | `POST /api/v1/wallets/me/top-ups/card` (Customer or Agent) | Customer/Agent JWT + unique `Idempotency-Key` + valid 16-digit Luhn PAN (e.g., `4111-1111-1111-1111`). |
| **Bill Inquiry** | `POST /api/v1/bill-inquiries` (Customer or Agent) | Active biller + FeeConfiguration + schema-valid `parameters`. |
| **Payment / Dispute / Refund** | `POST /api/v1/payments`, `POST /api/v1/disputes`, `POST /api/v1/refunds` | Currently subject to **BLOCKER-01** (`DefaultPaymentFinancialGateway` HTTP 501) and **BLOCKER-02** (`PAYMENT_BILLER_ADAPTERS: []`). |

---

## D. Execution Rules

1. **Test Order Matters:** Follow Parts 2 → 3 → 4 → 5 → 6 → 7 → 8 → 9 in sequence. Later requests consume tokens and IDs produced earlier (`adminAccessToken` → `billerId` → `FeeConfiguration` → `inquiryId` → `walletId` funded → `paymentId` → `disputeId` → `refundId`).
2. **Independent Requests:** `GET /`, `GET /health/db`, `GET /nonexistent-route`, `POST /api/v1/auth/login` (negative 401), `GET /api/v1/auth/me` (negative 401), `GET /api/v1/wallets/me` (negative 401), and `GET /api/v1/limits` (once Admin exists) can run independently at any time.
3. **Token Hygiene:** Never overwrite `adminAccessToken` with a Customer token. When running `POST /api/v1/auth/login` as Admin/Agent/Support, remember its existing `afterResponse` script automatically overwrites `accessToken` and `userId` — save the token to `adminAccessToken` / `agentAccessToken` / `supportAccessToken`, then log in as Customer again to restore `accessToken`.
4. **Unique Test Data:** Because `users.phone_number`, `users.email`, `billers.code`, `wallet_funding_transactions.idempotency_key`, `payments.idempotency_key`, and `payment_callbacks.external_event_id` all have `UNIQUE` constraints, always generate fresh values (or use Postman's `{{$guid}}` / timestamps) for repeat runs.
5. **Safe Reset Warning:** `ledger_entries`, `journal_transactions` (when `POSTED`), and `wallet_funding_transactions` (when `COMPLETED`/`FAILED`) are protected by PostgreSQL **immutability triggers** (`20261207120000_financial_ledger_immutability_triggers`) that block `DELETE` and `UPDATE`. To reset a **local-only** test database cleanly, use `docker compose down -v && docker compose up -d db && cd backend && npm run db:migrate:deploy` — **ONLY on local development, NEVER on shared/staging/production databases**.

---

# PART 2 — SYSTEM AND HEALTH TESTING

System endpoints are excluded from the `/api/v1` global prefix (`backend/src/app.setup.ts:17-22`), bypass `ApiResponseInterceptor`, and are decorated with `@Public()`.

---

## SYS-001 — Root Service Probe

### 1. Overview
- **Module:** App (Root) — [`backend/src/app.controller.ts`](../../backend/src/app.controller.ts) (`AppController.getHello`), [`backend/src/app.service.ts`](../../backend/src/app.service.ts) (`AppService.getHello`)
- **Feature:** Liveness / Service Reachability Probe (also used by `docker-compose.yml` container healthcheck)
- **HTTP Method:** `GET`
- **Exact Endpoint:** `GET /`
- **Purpose:** Confirm the NestJS HTTP server is up and accepting requests on port 3000.
- **Business Scenario:** First smoke check before testing any API route.

### 2. Prerequisites
- NestJS server running on `http://localhost:3000`. No database records or accounts required.

### 3. Postman Configuration
- **Collection:** `PayLink — System & Health API` (`paylink-system`)
- **Folder:** `App (Root)`
- **Request:** `GET / — Root Service Probe`
- **Environment:** `PayLink Local`
- **Required Variables:** `baseUrl` (`http://localhost:3000`)

### 4. Authentication
- **Required:** No (`@Public()`). Authorization tab: `No Auth`.

### 5. Request Details
- **Method:** `GET`
- **URL:** `{{baseUrl}}/`
- **Path Parameters:** None
- **Query Parameters:** None
- **Headers:** None required
- **Body:** None

### 6. Request Body Explanation
- Not applicable (`GET` request with no path/query parameters or required headers).

### 7. Expected Response
- **HTTP Status:** `200 OK`
- **Content-Type:** `text/html; charset=utf-8`
- **Verified Example Response** (matches `200 OK — Hello World!.example.yaml` and `AppService.getHello()`):
  ```text
  Hello World!
  ```
- **Note:** Raw text (NOT wrapped in `{ success, data }`).

### 8. Internal Business Logic
- `BearerAuthGuard` sees `@Public()` and skips JWT verification.
- `AppController.getHello()` returns `AppService.getHello()` (`'Hello World!'`).
- `ApiResponseInterceptor` checks `request.path.startsWith('/api/v1')` → `false`, so it passes the raw string untouched.

### 9. Verification
- Response status is `200`, body equals `Hello World!`, and Postman's 3 built-in assertions pass.

### 10. Failure Scenarios
- **Connection Refused (`ECONNREFUSED`):** NestJS is not running or `PORT` differs from `baseUrl`. Start with `cd backend && npm run start:dev`.
- **404 Not Found:** `baseUrl` accidentally includes `/api/v1`. Set `baseUrl` to `http://localhost:3000`.

### 11. Next Request
- Proceed to **SYS-002 — Database Connectivity Check**. Nothing to save.

### 12. Manual Checklist
- [ ] Request executed.
- [ ] Status code verified (`200`).
- [ ] Response body verified (`Hello World!`).
- [ ] Database effects verified if applicable (N/A).
- [ ] Cross-module effects verified if applicable (N/A).

---

## SYS-002 — Database Connectivity Check

### 1. Overview
- **Module:** Health — [`backend/src/health/health.controller.ts`](../../backend/src/health/health.controller.ts) (`HealthController.checkDatabase`), [`backend/src/health/health.service.ts`](../../backend/src/health/health.service.ts) (`HealthService.checkDatabase`), [`backend/src/prisma/prisma.service.ts`](../../backend/src/prisma/prisma.service.ts) (`PrismaService.checkHealth`)
- **Feature:** PostgreSQL Readiness Check
- **HTTP Method:** `GET`
- **Exact Endpoint:** `GET /health/db`
- **Purpose:** Verify Prisma 7 (`@prisma/adapter-pg`) can execute `SELECT 1` against PostgreSQL 17.
- **Business Scenario:** Readiness probe before running any DB-backed API test.

### 2. Prerequisites
- NestJS server running; Docker PostgreSQL container `db` healthy; `DATABASE_URL` configured in `backend/.env`.

### 3. Postman Configuration
- **Collection:** `PayLink — System & Health API` (`paylink-system`)
- **Folder:** `Health`
- **Request:** `GET /health/db — Database Connectivity Check`
- **Environment:** `PayLink Local`
- **Required Variables:** `baseUrl`

### 4. Authentication
- **Required:** No (`@Public()`). Authorization tab: `No Auth`.

### 5. Request Details
- **Method:** `GET`
- **URL:** `{{baseUrl}}/health/db`
- **Path / Query Parameters / Headers / Body:** None

### 6. Request Body Explanation
- Not applicable (`GET` request with no parameters).

### 7. Expected Response
- **HTTP Status:** `200 OK`
- **Verified Example Response** (matches `200 OK — Database Up.example.yaml` and `HealthService.checkDatabase()`):
  ```json
  {
    "status": "ok",
    "database": "up"
  }
  ```
- **Field Meaning:** `status: "ok"` indicates service readiness; `database: "up"` confirms `SELECT 1` succeeded. Raw JSON (not enveloped).

### 8. Internal Business Logic
- `HealthController.checkDatabase()` calls `HealthService.checkDatabase()`, which calls `PrismaService.checkHealth()` (`SELECT 1`).
- On failure, throws `ServiceUnavailableException({ status: 'error', database: 'down' })`. `SafeHttpExceptionFilter` preserves this raw shape (status `503`) without leaking `DATABASE_URL` or PostgreSQL credentials.

### 9. Verification
- Status `200`, JSON equals `{"status":"ok","database":"up"}`, response text contains no `postgresql://` or `postgres://` URI.

### 10. Failure Scenarios
- **Trigger:** PostgreSQL stopped or wrong password in `DATABASE_URL`.
  - **Expected Status:** `503 Service Unavailable`
  - **Expected Response:** `{"status":"error","database":"down"}`
  - **Diagnosis:** Check `docker compose ps`, `docker compose logs db`, and verify `backend/.env` matches `.env` (`POSTGRES_PASSWORD` and port `5433`).

### 11. Next Request
- Proceed to **SYS-003 — Nonexistent Route Negative 404**. Nothing to save.

### 12. Manual Checklist
- [ ] Request executed.
- [ ] Status code verified (`200`).
- [ ] Response body verified (`{"status":"ok","database":"up"}`).
- [ ] Database effects verified if applicable (read-only `SELECT 1`).
- [ ] Cross-module effects verified if applicable (`HealthModule` → `PrismaModule`).

---

## SYS-003 — Nonexistent Route (Negative 404)

### 1. Overview
- **Module:** Common Error Pipeline — [`backend/src/common/filters/http-exception.filter.ts`](../../backend/src/common/filters/http-exception.filter.ts) (`SafeHttpExceptionFilter`)
- **Feature:** Standard Error Envelope & Stack-Trace Suppression
- **HTTP Method:** `GET`
- **Exact Endpoint:** `GET /nonexistent-route`
- **Purpose:** Verify unknown routes return PayLink's normalized JSON error envelope without leaking internal stack traces or DB URIs.
- **Business Scenario:** Negative baseline check of global exception handling.

### 2. Prerequisites
- NestJS server running.

### 3. Postman Configuration
- **Collection:** `PayLink — System & Health API` (`paylink-system`)
- **Folder:** `App (Root)`
- **Request:** `GET /nonexistent-route — Negative 404 Not Found`
- **Environment:** `PayLink Local`
- **Required Variables:** `baseUrl`

### 4. Authentication
- **Required:** No (NestJS routes 404 before guard execution).

### 5. Request Details
- **Method:** `GET`
- **URL:** `{{baseUrl}}/nonexistent-route`

### 6. Request Body Explanation
- Not applicable (`GET` request).

### 7. Expected Response
- **HTTP Status:** `404 Not Found`
- **Verified Example Response** (matches `404 Not Found.example.yaml`):
  ```json
  {
    "success": false,
    "error": {
      "code": "RESOURCE_NOT_FOUND",
      "message": "Cannot GET /nonexistent-route"
    },
    "timestamp": "2026-12-09T21:00:00.000Z",
    "path": "/nonexistent-route"
  }
  ```

### 8. Internal Business Logic
- Express/NestJS raises `NotFoundException`, caught by `SafeHttpExceptionFilter` which maps HTTP `404` → `DomainErrorCode.RESOURCE_NOT_FOUND` and attaches UTC `timestamp` and request `path`.

### 9. Verification
- Confirm `success === false`, `error.code === "RESOURCE_NOT_FOUND"`, valid ISO `timestamp`, `path === "/nonexistent-route"`, and no stack trace (`at `) or DB URI in body.

### 10. Failure Scenarios
- **Raw NestJS default error `{ statusCode: 404, ... }`:** Indicates `SafeHttpExceptionFilter` is not registered in `app.setup.ts`.

### 11. Next Request
- Proceed to **PART 3 — Identity and Administration** (`USR-001` Register Customer).

### 12. Manual Checklist
- [ ] Request executed.
- [ ] Status code verified (`404`).
- [ ] Response body verified (standard error envelope, no stack leakage).
- [ ] Database effects verified if applicable (N/A).
- [ ] Cross-module effects verified if applicable (N/A).

---

# PART 3 — IDENTITY AND ADMINISTRATION

## Authentication Lifecycle & Role Model

### Lifecycle Flow
```
1. Register (POST /api/v1/users/register) [Public, CUSTOMER only]
        │  Creates User (BASIC, ACTIVE, UNVERIFIED) + EGP Wallet + AVAILABLE/HELD LedgerAccounts
        ▼
2. Login (POST /api/v1/auth/login) [Public]
        │  Verifies scrypt password hash → Signs HS256 JWT ({ sub, role, phoneNumber, iss: "paylink", iat, exp })
        ▼
3. Receive Token (data.accessToken, tokenType: "Bearer", expiresIn: 3600)
        │  Postman afterResponse saves to {{accessToken}} (for Admin/Agent/Support, save manually to role token var)
        ▼
4. Call Protected API (Header: Authorization: Bearer <token>)
        │  BearerAuthGuard verifies HS256 signature & exp → AuthService re-queries live User row in PostgreSQL
        │  (deactivated users immediately rejected with 401; role changes apply immediately)
        │  RolesGuard checks @Roles(...) metadata → 403 FORBIDDEN if role not permitted
        ▼
5. Response serialized via ApiResponseInterceptor ({ success: true, data, meta? }) — passwordHash NEVER returned
```

### Postman Bearer Token Configuration
- Collection `PayLink — Group 1 Identity & Administration (Shimaa)` sets collection-level Auth to **Bearer Token** = `{{accessToken}}`.
- Public requests (`POST /auth/login`, `POST /users/register`) override Auth to **No Auth**.
- Admin/Support requests override Auth to **Bearer Token** = `{{adminAccessToken}}`.

### Missing / Unimplemented Identity Features (Verified from Source)
- **Logout (`POST /api/v1/auth/logout`):** **NOT IMPLEMENTED.** Stateless JWTs expire naturally (`JWT_EXPIRES_IN_SECONDS`, default 3600s) or are invalidated immediately upon account deactivation (`DELETE /api/v1/users/:id`).
- **Refresh Tokens / Password Change / Password Reset:** **NOT IMPLEMENTED.**
- **Customer View of Own Limits:** **NOT IMPLEMENTED** (`GET /api/v1/limits` and `GET /api/v1/limits/:tier` are strictly `@Roles(ADMIN)`).

### Account Status Behavior Matrix (Verified from Source)

| `AccountStatus` | Can Login? | Can Call `GET/PATCH /users/me`? | Can Submit KYC? | Can Top Up Wallet? | Can Initiate Payment? |
|---|---|---|---|---|---|
| `ACTIVE` | Yes | Yes | Yes (if not VERIFIED/PENDING) | Yes | Yes |
| `VELOCITY_BLOCKED` | Yes | Yes | Yes | Yes | **No (`422 VELOCITY_BLOCKED`)** while `velocityBlockedUntil > now` |
| `MANUALLY_BLOCKED` | Yes | Yes | **No (`403 ACCOUNT_BLOCKED`)** | **No (`403 ACCOUNT_BLOCKED`)** | **No (`403 ACCOUNT_BLOCKED`)** |
| `DEACTIVATED` | **No (`403 ACCOUNT_BLOCKED`)** | **No (`401 UNAUTHORIZED` on Bearer check)** | **No (`401`)** | **No (`401`)** | **No (`401`)** |

---

## USR-001 — Register Customer

### 1. Overview
- **Module:** Identity & Administration (`UsersModule`) — [`backend/src/modules/identity-administration/users/users.controller.ts`](../../backend/src/modules/identity-administration/users/users.controller.ts) (`UsersController.registerCustomer`), [`users.service.ts`](../../backend/src/modules/identity-administration/users/users.service.ts) (`UsersService.registerCustomer`)
- **Feature:** Self-Service Customer Registration + Automatic Wallet Provisioning
- **HTTP Method:** `POST`
- **Exact Endpoint:** `POST /api/v1/users/register`
- **Purpose:** Create a new `CUSTOMER` account (`BASIC`, `ACTIVE`, `UNVERIFIED`) together with its EGP wallet and `AVAILABLE`/`HELD` double-entry ledger accounts.
- **Business Scenario:** First step of Customer Onboarding (Workflow A).

### 2. Prerequisites
- `customerPhoneNumber` (unique 10–20 chars) and `customerPassword` (8–128 chars) populated in `PayLink Local` Current Values.
- Email (`customer.local@paylink.test`) must not already exist in `users`.

### 3. Postman Configuration
- **Collection:** `PayLink — Group 1 Identity & Administration (Shimaa)` (`paylink-identity-administration`)
- **Folder:** `Users`
- **Request:** `POST /api/v1/users/register — Register Customer`
- **Environment:** `PayLink Local`
- **Required Variables:** `baseUrl`, `customerPhoneNumber`, `customerPassword`

### 4. Authentication
- **Required:** No (`@Public()`). Authorization: `No Auth`.

### 5. Request Details
- **Method:** `POST`
- **URL:** `{{baseUrl}}/api/v1/users/register`
- **Headers:** `Content-Type: application/json`
- **Body:**
  ```json
  {
    "phoneNumber": "{{customerPhoneNumber}}",
    "fullName": "PayLink Customer",
    "password": "{{customerPassword}}",
    "email": "customer.local@paylink.test"
  }
  ```

### 6. Request Body Explanation (`RegisterCustomerDto` — `users/dto/user-account.dto.ts`)

| Field | Type | Required? | Meaning | Validation | Example |
|---|---|---|---|---|---|
| `phoneNumber` | `string` | Yes | Unique login phone identifier | `@IsString()`, `@Length(10, 20)`, trimmed length >= 10, unique in `users` | `"01012345678"` |
| `fullName` | `string` | Yes | Customer's display name | `@IsString()`, `@Length(2, 120)`, trimmed length >= 2 | `"PayLink Customer"` |
| `password` | `string` | Yes | Plaintext password (hashed with `scrypt`) | `@IsString()`, `@Length(8, 128)` | `"PayLinkPass!2026"` |
| `email` | `string` | No | Optional unique email address | `@IsOptional()`, `@IsEmail()`, trimmed & lowercased, unique in `users` | `"customer.local@paylink.test"` |

*Note:* Sending `role` or any undeclared field is rejected with `400 VALIDATION_ERROR` (`forbidNonWhitelisted: true`).

### 7. Expected Response
- **HTTP Status:** `201 Created`
- **Constructed Illustration (derived from `UserProfileDto` & `UsersService.registerCustomer`):**
  ```json
  {
    "success": true,
    "data": {
      "id": "2",
      "phoneNumber": "01012345678",
      "email": "customer.local@paylink.test",
      "fullName": "PayLink Customer",
      "role": "CUSTOMER",
      "verificationTier": "BASIC",
      "status": "ACTIVE",
      "kycStatus": "UNVERIFIED",
      "velocityBlockedUntil": null,
      "deletedAt": null,
      "walletId": "1",
      "createdAt": "2026-12-09T21:05:00.000Z",
      "updatedAt": "2026-12-09T21:05:00.000Z"
    }
  }
  ```
- **Key Fields:** `id` & `walletId` are base-10 BigInt strings; `passwordHash` is strictly omitted.

### 8. Internal Business Logic
- Single ACID `prisma.runInTransaction`: verifies phone/email uniqueness → hashes password with `scrypt` (`N=16384, r=8, p=1, keylen=64`) → inserts `users` row (`CUSTOMER`, `BASIC`, `ACTIVE`, `UNVERIFIED`) → calls `ensureWalletWithLedgerAccounts` to insert `wallets` (`currency='EGP'`) and 2 `ledger_accounts` (`WALLET_<id>_AVAILABLE`, `WALLET_<id>_HELD`, both `LIABILITY`/`CREDIT`) → calls `recordIdentityAudit` (`CUSTOMER_REGISTERED`, currently logged as warning because `AuditService` is a stub).

### 9. Verification
- Status `201`, `data.role === "CUSTOMER"`, `data.walletId` is a positive integer string, `passwordHash` absent.
- DB check: `SELECT u.id, w.id AS wallet_id, la.account_code FROM users u JOIN wallets w ON w.user_id=u.id JOIN ledger_accounts la ON la.wallet_id=w.id WHERE u.phone_number='01012345678';` returns 2 rows (`AVAILABLE` and `HELD`).

### 10. Failure Scenarios
- **Duplicate phone or email:** `409 Conflict` (`CONFLICT` — `"A user with this phone number already exists"` / `"A user with this email already exists"`). Fix: use a fresh `customerPhoneNumber` and email.
- **Short password (<8) / bad email / extra field (`role`):** `400 Bad Request` (`VALIDATION_ERROR` with `error.details[]`).

### 11. Next Request
- Proceed to **AUTH-001 — Authenticate User**. Postman automatically saves `data.id` to `{{userId}}`. Also note `data.walletId`.

### 12. Manual Checklist
- [ ] Request executed.
- [ ] Status code verified (`201`).
- [ ] Response body verified (`walletId` populated, no `passwordHash`).
- [ ] Database effects verified (`users` + `wallets` + 2 `ledger_accounts`).
- [ ] Cross-module effects verified (wallet provisioned for Group 3).

---

## AUTH-001 — Authenticate User (Login)

### 1. Overview
- **Module:** Identity & Administration (`AuthModule`) — [`auth.controller.ts`](../../backend/src/modules/identity-administration/auth/auth.controller.ts) (`AuthController.login`), [`auth.service.ts`](../../backend/src/modules/identity-administration/auth/auth.service.ts) (`AuthService.authenticate`)
- **Feature:** Credentials Verification & HS256 JWT Issuance
- **HTTP Method:** `POST`
- **Exact Endpoint:** `POST /api/v1/auth/login`
- **Purpose:** Exchange `phoneNumber` + `password` for a Bearer JWT (`accessToken`).
- **Business Scenario:** Required before calling any authenticated endpoint (for Customer, Admin, Agent, or Support).

### 2. Prerequisites
- Account registered (via `USR-001`, `USR-005`, or local Admin bootstrap) and not `DEACTIVATED`.

### 3. Postman Configuration
- **Collection:** `PayLink — Group 1 Identity & Administration (Shimaa)`
- **Folder:** `Auth`
- **Request:** `POST /api/v1/auth/login — Authenticate User`
- **Environment:** `PayLink Local`
- **Required Variables:** `baseUrl`, `customerPhoneNumber`, `customerPassword`

### 4. Authentication
- **Required:** No (`@Public()`). Authorization: `No Auth`.

### 5. Request Details
- **Method:** `POST`
- **URL:** `{{baseUrl}}/api/v1/auth/login`
- **Headers:** `Content-Type: application/json`
- **Body:**
  ```json
  {
    "phoneNumber": "{{customerPhoneNumber}}",
    "password": "{{customerPassword}}"
  }
  ```

### 6. Request Body Explanation (`LoginCredentialsDto` — `auth/dto/login.dto.ts`)

| Field | Type | Required? | Meaning | Validation | Example |
|---|---|---|---|---|---|
| `phoneNumber` | `string` | Yes | Account phone number | `@IsString()`, `@Length(10, 20)` | `"01012345678"` |
| `password` | `string` | Yes | Account plaintext password | `@IsString()`, `@Length(8, 128)` | `"PayLinkPass!2026"` |

### 7. Expected Response
- **HTTP Status:** `200 OK`
- **Constructed Illustration (derived from `AuthLoginResult`):**
  ```json
  {
    "success": true,
    "data": {
      "accessToken": "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.<payload>.<sig>",
      "tokenType": "Bearer",
      "expiresIn": 3600,
      "user": {
        "id": "2",
        "phoneNumber": "01012345678",
        "email": "customer.local@paylink.test",
        "fullName": "PayLink Customer",
        "role": "CUSTOMER",
        "verificationTier": "BASIC",
        "status": "ACTIVE",
        "kycStatus": "UNVERIFIED",
        "velocityBlockedUntil": null,
        "deletedAt": null,
        "walletId": "1",
        "createdAt": "2026-12-09T21:05:00.000Z",
        "updatedAt": "2026-12-09T21:05:00.000Z"
      }
    }
  }
  ```

### 8. Internal Business Logic
- Queries credentials via `UsersService.findCredentialsByPhoneNumber` → rejects missing user with `401` → checks `status === DEACTIVATED || deletedAt !== null` (`403 ACCOUNT_BLOCKED`) → verifies `scrypt` hash with `timingSafeEqual` → signs HS256 JWT (`sub`, `role`, `phoneNumber`, `iss: 'paylink'`, `iat`, `exp`).

### 9. Verification
- Status `200`, `data.tokenType === "Bearer"`, non-empty 3-segment JWT, `data.user.passwordHash` absent.
- Check `PayLink Local` Current Values: `accessToken` and `userId` auto-populated by `afterResponse`.

### 10. Failure Scenarios
- **Wrong phone or password:** `401 Unauthorized` (`UNAUTHORIZED` — `"Invalid phone number or password"`). Covered by Postman request `POST /api/v1/auth/login — Negative Invalid Credentials 401`.
- **Deactivated account:** `403 Forbidden` (`ACCOUNT_BLOCKED` — `"This account has been deactivated"`).
- **Docker `app` container without `JWT_SECRET`:** `500 Internal Server Error` (`INTERNAL_ERROR`). Fix: run NestJS locally with `backend/.env`.

### 11. Next Request
- Proceed to **AUTH-002 — Current Authenticated User**. Save `data.accessToken` (if logging in as Admin, manually copy into `adminAccessToken`; if Agent, into Group 3's `agentAccessToken`).

### 12. Manual Checklist
- [ ] Request executed.
- [ ] Status code verified (`200`).
- [ ] Response body verified (`accessToken` returned, no `passwordHash`).
- [ ] Database effects verified if applicable (read-only lookup).
- [ ] Cross-module effects verified if applicable (token accepted by global `BearerAuthGuard`).

---

## AUTH-002 — Current Authenticated User

### 1. Overview
- **Module:** Identity & Administration (`AuthModule`) — `AuthController.getCurrentUser` → `UsersService.getProfileById`
- **Feature:** Token Verification & Current Session Profile
- **HTTP Method:** `GET`
- **Exact Endpoint:** `GET /api/v1/auth/me`
- **Purpose:** Verify the Bearer JWT is valid and inspect the live authenticated user record from PostgreSQL.
- **Business Scenario:** Session sanity check after login or after role/KYC updates.

### 2. Prerequisites
- Valid `accessToken` saved from `AUTH-001`.

### 3. Postman Configuration
- **Collection:** `PayLink — Group 1 Identity & Administration (Shimaa)`
- **Folder:** `Auth`
- **Request:** `GET /api/v1/auth/me — Current Authenticated User`
- **Environment:** `PayLink Local`
- **Required Variables:** `baseUrl`, `accessToken`

### 4. Authentication
- **Required:** Yes (any authenticated role). Inherits collection Bearer `{{accessToken}}`.

### 5. Request Details
- **Method:** `GET`
- **URL:** `{{baseUrl}}/api/v1/auth/me`
- **Headers:** `Authorization: Bearer {{accessToken}}`

### 6. Request Body Explanation
- Not applicable (`GET` request; requires `Authorization` Bearer header).

### 7. Expected Response
- **HTTP Status:** `200 OK`
- **Structure:** `{ "success": true, "data": <UserProfileDto> }` (same `UserProfileDto` shape as `USR-001`).

### 8. Internal Business Logic
- `BearerAuthGuard` → `AuthService.verifyAccessToken` (verifies HS256 signature, `iss === "paylink"`, `exp > now`, AND reloads live user from DB rejecting deactivated/deleted users) → `UsersService.getProfileById`.

### 9. Verification
- Status `200`, `data.id === {{userId}}`, `data.role` matches live DB role, no `passwordHash`.
- Also run `GET /api/v1/auth/me — Negative Unauthenticated 401` (`No Auth`) to verify `401 UNAUTHORIZED`.

### 10. Failure Scenarios
- **Missing/malformed/expired token or deactivated account:** `401 Unauthorized` (`UNAUTHORIZED`).

### 11. Next Request
- Proceed to **USR-002 — Get Own Profile**.

### 12. Manual Checklist
- [ ] Request executed.
- [ ] Status code verified (`200`).
- [ ] Response body verified.
- [ ] Database effects verified if applicable (read-only).
- [ ] Cross-module effects verified if applicable (`BearerAuthGuard` ↔ `AuthService`).

---

## USR-002 — Get Own Profile

### 1. Overview
- **Module:** Identity & Administration (`UsersModule`) — `UsersController.getOwnProfile` → `UsersService.getProfileById`
- **Feature:** Self-Service Profile Retrieval
- **HTTP Method:** `GET`
- **Exact Endpoint:** `GET /api/v1/users/me`
- **Purpose:** Retrieve the logged-in user's full profile, KYC status, tier, status, and `walletId`.
- **Business Scenario:** Customer checks profile before/after profile update or KYC review.

### 2. Prerequisites
- Valid `accessToken`.

### 3. Postman Configuration
- **Collection:** `PayLink — Group 1 Identity & Administration (Shimaa)` | **Folder:** `Users` | **Request:** `GET /api/v1/users/me — Get Own Profile` | **Environment:** `PayLink Local` (`baseUrl`, `accessToken`).

### 4. Authentication
- **Required:** Yes (any role). Inherits Bearer `{{accessToken}}`.

### 5. Request Details
- **Method:** `GET` | **URL:** `{{baseUrl}}/api/v1/users/me` | **Headers:** `Authorization: Bearer {{accessToken}}`

### 6. Request Body Explanation
- Not applicable (`GET` request).

### 7. Expected Response
- **HTTP Status:** `200 OK`
- **Structure:** `{ "success": true, "data": <UserProfileDto> }`.

### 8. Internal Business Logic
- Resolves `user.userId` from `@CurrentUser()` and loads `users` + linked `wallet.id`.

### 9. Verification
- Status `200`, `data.id === {{userId}}`, `data.verificationTier` and `data.kycStatus` reflect current DB state.

### 10. Failure Scenarios
- **No/invalid token:** `401 UNAUTHORIZED`.

### 11. Next Request
- Proceed to **USR-003 — Update Own Profile**.

### 12. Manual Checklist
- [ ] Request executed.
- [ ] Status code verified (`200`).
- [ ] Response body verified.
- [ ] Database effects verified if applicable (read-only).
- [ ] Cross-module effects verified if applicable (N/A).

---

## USR-003 — Update Own Profile

### 1. Overview
- **Module:** Identity & Administration (`UsersModule`) — `UsersController.updateOwnProfile` → `UsersService.updateOwnProfile`
- **Feature:** Self-Service Profile Update
- **HTTP Method:** `PATCH`
- **Exact Endpoint:** `PATCH /api/v1/users/me`
- **Purpose:** Allow any authenticated active/blocked (non-deactivated) user to update `fullName` and/or `email` without privilege escalation.
- **Business Scenario:** Customer corrects their display name or email.

### 2. Prerequisites
- Valid `accessToken` for a non-deactivated account.

### 3. Postman Configuration
- **Collection:** `PayLink — Group 1 Identity & Administration (Shimaa)` | **Folder:** `Users` | **Request:** `PATCH /api/v1/users/me — Update Own Profile` | **Environment:** `PayLink Local`.

### 4. Authentication
- **Required:** Yes (any role). Inherits Bearer `{{accessToken}}`.

### 5. Request Details
- **Method:** `PATCH` | **URL:** `{{baseUrl}}/api/v1/users/me` | **Headers:** `Content-Type: application/json`, `Authorization: Bearer {{accessToken}}`
- **Body:**
  ```json
  {
    "fullName": "PayLink Customer Updated"
  }
  ```

### 6. Request Body Explanation (`UpdateOwnProfileDto` — `users/dto/user-account.dto.ts`)

| Field | Type | Required? | Meaning | Validation | Example |
|---|---|---|---|---|---|
| `fullName` | `string` | Conditional* | Updated full name | `@IsOptional()`, `@IsString()`, `@Length(2, 120)`, non-blank after trim | `"PayLink Customer Updated"` |
| `email` | `string` | Conditional* | Updated unique email | `@IsOptional()`, `@IsEmail()`, trimmed & lowercased, unique in `users` | `"updated@paylink.test"` |

*\*At least one of `fullName` or `email` must be provided; `{}` fails with `400 VALIDATION_ERROR`. Privileged fields (`role`, `status`, `verificationTier`, `kycStatus`) fail with `400 VALIDATION_ERROR`.*

### 7. Expected Response
- **HTTP Status:** `200 OK`
- **Structure:** `{ "success": true, "data": <UserProfileDto with updated fullName/email and updatedAt> }`.

### 8. Internal Business Logic
- Transaction: ensures at least 1 field present → rejects deactivated user (`403 ACCOUNT_BLOCKED`) → verifies email uniqueness if changed (`409 CONFLICT`) → updates `users` → calls audit bridge (`USER_PROFILE_UPDATED`).

### 9. Verification
- Status `200`, `data.fullName === "PayLink Customer Updated"`, `role`/`status`/`verificationTier` unchanged.

### 10. Failure Scenarios
- **Empty body `{}` or extra field `{"role":"ADMIN"}`:** `400 VALIDATION_ERROR`.
- **Duplicate email belonging to another user:** `409 CONFLICT`.
- **Deactivated account:** `401 UNAUTHORIZED` (at guard) or `403 ACCOUNT_BLOCKED` (in service).

### 11. Next Request
- Proceed to **USR-004 — List Users (Admin or Support)** (ensure `adminAccessToken` is set first).

### 12. Manual Checklist
- [ ] Request executed.
- [ ] Status code verified (`200`).
- [ ] Response body verified.
- [ ] Database effects verified (`users.full_name` updated).
- [ ] Cross-module effects verified if applicable (N/A).

---

## USR-004 — List Users (Admin or Support)

### 1. Overview
- **Module:** Identity & Administration (`UsersModule`) — `UsersController.listUsers` → `UsersService.listUsers`
- **Feature:** Paginated User Directory
- **HTTP Method:** `GET`
- **Exact Endpoint:** `GET /api/v1/users`
- **Purpose:** List users with optional filtering by `role`, `status`, `verificationTier`, and `kycStatus`.
- **Business Scenario:** Admin/Support searches accounts for operations or verification.

### 2. Prerequisites
- Bootstrap Admin logged in and token saved in `adminAccessToken`.

### 3. Postman Configuration
- **Collection:** `PayLink — Group 1 Identity & Administration (Shimaa)` | **Folder:** `Users` | **Request:** `GET /api/v1/users — List Users (Admin or Support)` | **Environment:** `PayLink Local` (`baseUrl`, `adminAccessToken`).

### 4. Authentication
- **Required:** Yes. **Roles:** `ADMIN`, `SUPPORT`. Bearer `{{adminAccessToken}}`.

### 5. Request Details
- **Method:** `GET` | **URL:** `{{baseUrl}}/api/v1/users?page=1&limit=20` | **Headers:** `Authorization: Bearer {{adminAccessToken}}`

### 6. Request Body Explanation (Query Parameters — `ListUsersQueryDto`)

| Parameter | Type | Required? | Meaning | Validation | Example |
|---|---|---|---|---|---|
| `page` | `number` | No | 1-based page number (default `1`) | `@IsInt()`, `@Min(1)` | `1` |
| `limit` | `number` | No | Page size (default `20`, max `100`) | `@IsInt()`, `@Min(1)`, `@Max(100)` | `20` |
| `role` | `UserRole` | No | Filter by role | `CUSTOMER \| AGENT \| SUPPORT \| ADMIN` | `CUSTOMER` |
| `status` | `AccountStatus` | No | Filter by account status | `ACTIVE \| VELOCITY_BLOCKED \| MANUALLY_BLOCKED \| DEACTIVATED` | `ACTIVE` |
| `verificationTier` | `VerificationTier` | No | Filter by tier | `BASIC \| VERIFIED` | `BASIC` |
| `kycStatus` | `KycStatus` | No | Filter by KYC status | `UNVERIFIED \| PENDING_REVIEW \| VERIFIED \| REJECTED` | `UNVERIFIED` |

### 7. Expected Response
- **HTTP Status:** `200 OK`
- **Structure:** `{ "success": true, "data": [ UserProfileDto, ... ], "meta": { "page": 1, "limit": 20, "totalItems": 2, "totalPages": 1 } }` (ordered `id ASC`).

### 8. Internal Business Logic
- `RolesGuard` verifies `ADMIN` or `SUPPORT` → Prisma `findMany` + `count` with filter predicates → `buildPaginatedResult` → `ApiResponseInterceptor` unwraps into `{ success, data, meta }`.

### 9. Verification
- Status `200`, `meta` keys match, no item exposes `passwordHash`, registered customer appears in list.

### 10. Failure Scenarios
- **Customer/Agent token used:** `403 FORBIDDEN`.
- **Invalid enum or `limit=500`:** `400 VALIDATION_ERROR`.

### 11. Next Request
- Proceed to **USR-005 — Provision User Account (Admin)**.

### 12. Manual Checklist
- [ ] Request executed.
- [ ] Status code verified (`200`).
- [ ] Response body verified (`data[]` + `meta`, no `passwordHash`).
- [ ] Database effects verified (read-only).
- [ ] Cross-module effects verified (`RolesGuard`).

---

## USR-005 — Provision User Account (Admin)

### 1. Overview
- **Module:** Identity & Administration (`UsersModule`) — `UsersController.createUserByAdmin` → `UsersService.createUserByAdmin`
- **Feature:** Privileged Role Account Provisioning (`AGENT`, `SUPPORT`, `ADMIN`, `CUSTOMER`)
- **HTTP Method:** `POST`
- **Exact Endpoint:** `POST /api/v1/users`
- **Purpose:** Allow an Admin to create staff (`ADMIN`, `SUPPORT`) or `AGENT` / `CUSTOMER` accounts.
- **Business Scenario:** Provision a Retail Agent account for Wallet/Payment testing and a Support account for RBAC/Dispute testing.

### 2. Prerequisites
- `adminAccessToken`, plus unique `targetPhoneNumber` and `targetPassword` in `PayLink Local`.

### 3. Postman Configuration
- **Collection:** `PayLink — Group 1 Identity & Administration (Shimaa)` | **Folder:** `Users` | **Request:** `POST /api/v1/users — Provision User Account (Admin)` | **Environment:** `PayLink Local`.

### 4. Authentication
- **Required:** Yes. **Role:** `ADMIN` only. Bearer `{{adminAccessToken}}`.

### 5. Request Details
- **Method:** `POST` | **URL:** `{{baseUrl}}/api/v1/users` | **Headers:** `Content-Type: application/json`, `Authorization: Bearer {{adminAccessToken}}`
- **Body:**
  ```json
  {
    "phoneNumber": "{{targetPhoneNumber}}",
    "fullName": "Provisioned Agent User",
    "password": "{{targetPassword}}",
    "role": "AGENT"
  }
  ```

### 6. Request Body Explanation (`CreateUserByAdminDto`)

| Field | Type | Required? | Meaning | Validation | Example |
|---|---|---|---|---|---|
| `phoneNumber` | `string` | Yes | Unique login phone | `@IsString()`, `@Length(10, 20)` | `"01098765432"` |
| `fullName` | `string` | Yes | Full name | `@IsString()`, `@Length(2, 120)` | `"Provisioned Agent User"` |
| `password` | `string` | Yes | Initial password | `@IsString()`, `@Length(8, 128)` | `"AgentPass!2026"` |
| `role` | `UserRole` | Yes | Assigned role | `CUSTOMER \| AGENT \| SUPPORT \| ADMIN` | `"AGENT"` |
| `email` | `string` | No | Optional unique email | `@IsOptional()`, `@IsEmail()` | `"agent@paylink.test"` |

### 7. Expected Response
- **HTTP Status:** `201 Created`
- **Structure:** `{ "success": true, "data": <UserProfileDto> }`. For `AGENT`/`CUSTOMER`, `walletId` is non-null; for `SUPPORT`/`ADMIN`, `walletId` is `null`.

### 8. Internal Business Logic
- Transaction: creates `users` row (`BASIC`, `ACTIVE`, `UNVERIFIED`, requested `role`) → conditionally calls `ensureWalletWithLedgerAccounts` ONLY if `role IN (CUSTOMER, AGENT)` → audit bridge (`ADMIN_USER_CREATED`).

### 9. Verification
- Status `201`, `data.role === "AGENT"`, `data.walletId` is populated string; `targetUserId` auto-saved in environment.
- *Tip:* Repeat once with a second phone number and `"role": "SUPPORT"` to create a Support test account (verify `walletId === null`) — do NOT overwrite `targetUserId` if you plan to run `USR-007`/`USR-009` on the first target user.

### 10. Failure Scenarios
- **Support or Customer token:** `403 FORBIDDEN`.
- **Duplicate phone/email:** `409 CONFLICT`.

### 11. Next Request
- Proceed to **USR-006 — Get User By ID**. `data.id` is saved to `{{targetUserId}}`.

### 12. Manual Checklist
- [ ] Request executed.
- [ ] Status code verified (`201`).
- [ ] Response body verified (`role`, `walletId` presence/absence matches role).
- [ ] Database effects verified (`users`, and `wallets` + `ledger_accounts` for `AGENT`/`CUSTOMER`).
- [ ] Cross-module effects verified (Agent wallet ready for Group 3).

---

## USR-006 — Get User By ID

### 1. Overview
- **Module:** Identity & Administration (`UsersModule`) — `UsersController.getUserById` → `UsersService.getUserByIdForRequester`
- **Feature:** Ownership-Enforced Profile Lookup
- **HTTP Method:** `GET`
- **Exact Endpoint:** `GET /api/v1/users/:id`
- **Purpose:** Fetch a user profile by ID (`CUSTOMER`/`AGENT` own ID only; `SUPPORT`/`ADMIN` any ID).
- **Business Scenario:** Anti-IDOR verification and Admin/Support user inspection.

### 2. Prerequisites
- Valid `accessToken` and `userId` in `PayLink Local`.

### 3. Postman Configuration
- **Collection:** `PayLink — Group 1 Identity & Administration (Shimaa)` | **Folder:** `Users` | **Request:** `GET /api/v1/users/:id — Get User By ID`.

### 4. Authentication
- **Required:** Yes (any role). Bearer `{{accessToken}}` (for own ID) or `{{adminAccessToken}}` (for any ID).

### 5. Request Details
- **Method:** `GET` | **URL:** `{{baseUrl}}/api/v1/users/{{userId}}`

### 6. Request Body Explanation (Path Parameters)

| Parameter | Type | Required? | Meaning | Validation | Example |
|---|---|---|---|---|---|
| `id` | `string` (BigInt) | Yes | Target user ID | `ParseBigIntPipe` (`/^[1-9]\d*$/`) | `2` |

### 7. Expected Response
- **HTTP Status:** `200 OK`
- **Structure:** `{ "success": true, "data": <UserProfileDto> }`.

### 8. Internal Business Logic
- `ParseBigIntPipe` parses `id` → service checks `ADMIN || SUPPORT || requester.userId === id` (`403 FORBIDDEN` on violation) → loads user (`404 RESOURCE_NOT_FOUND` if absent).

### 9. Verification
- Status `200`, `data.id === {{userId}}`. Also test with `{{targetUserId}}` using Customer token to verify `403 FORBIDDEN`.

### 10. Failure Scenarios
- **Non-numeric/zero ID (`0`, `abc`):** `400 VALIDATION_ERROR` (`"Identifier must be a positive integer"`).
- **Customer requesting another user's ID:** `403 FORBIDDEN`.
- **Nonexistent ID (`999999999` as Admin):** `404 RESOURCE_NOT_FOUND`.

### 11. Next Request
- Proceed to **USR-007 — Update User Role (Admin)**.

### 12. Manual Checklist
- [ ] Request executed.
- [ ] Status code verified (`200`).
- [ ] Response body verified.
- [ ] Database effects verified (read-only).
- [ ] Cross-module effects verified (IDOR protection checked).

---

## USR-007 — Update User Role (Admin)

### 1. Overview
- **Module:** Identity & Administration (`UsersModule`) — `UsersController.updateUserRole` → `UsersService.updateUserRole`
- **Feature:** Role Reassignment + Lazy Wallet Provisioning
- **HTTP Method:** `PATCH`
- **Exact Endpoint:** `PATCH /api/v1/users/:id/role`
- **Purpose:** Change a non-deactivated user's role; auto-provisions an EGP wallet + ledger accounts if transitioning into `CUSTOMER` or `AGENT` without an existing wallet.
- **Business Scenario:** Promoting/reassigning an internal account with mandatory audit rationale.

### 2. Prerequisites
- `adminAccessToken`, `targetUserId` (must be different from Admin's own ID and not deactivated).

### 3. Postman Configuration
- **Collection:** `PayLink — Group 1 Identity & Administration (Shimaa)` | **Folder:** `Users` | **Request:** `PATCH /api/v1/users/:id/role — Update User Role (Admin)`.

### 4. Authentication
- **Required:** Yes. **Role:** `ADMIN` only. Bearer `{{adminAccessToken}}`.

### 5. Request Details
- **Method:** `PATCH` | **URL:** `{{baseUrl}}/api/v1/users/{{targetUserId}}/role` | **Headers:** `Content-Type: application/json`, `Authorization: Bearer {{adminAccessToken}}`
- **Body:**
  ```json
  {
    "role": "SUPPORT",
    "rationale": "Internal operations role assignment"
  }
  ```

### 6. Request Body Explanation (`UpdateUserRoleDto`)

| Field | Type | Required? | Meaning | Validation | Example |
|---|---|---|---|---|---|
| `role` | `UserRole` | Yes | New role | `CUSTOMER \| AGENT \| SUPPORT \| ADMIN` | `"SUPPORT"` |
| `rationale` | `string` | Yes | Audit justification | `@IsString()`, `@Length(5, 500)`, trimmed >= 5 chars | `"Internal operations role assignment"` |

### 7. Expected Response
- **HTTP Status:** `200 OK`
- **Structure:** `{ "success": true, "data": <UserProfileDto with updated role> }`.

### 8. Internal Business Logic
- Rejects self-modification (`403 FORBIDDEN`) → rejects deactivated user (`409 CONFLICT`) → updates `users.role` → if new role requires a wallet and none exists, provisions `Wallet` + 2 `LedgerAccount`s → audit bridge (`USER_ROLE_UPDATED`). Existing JWTs of the target user immediately inherit the new role on their next request because `AuthService.verifyAccessToken` reads live DB state.

### 9. Verification
- Status `200`, `data.role === "SUPPORT"`. If changing back to `AGENT` for later Agent Wallet tests, re-run with `"role": "AGENT"`.

### 10. Failure Scenarios
- **Admin targeting own ID:** `403 FORBIDDEN` (`"Administrators cannot modify their own role"`).
- **Target user already deactivated:** `409 CONFLICT`.
- **Short rationale (<5 chars):** `400 VALIDATION_ERROR`.

### 11. Next Request
- Proceed to **USR-008 — Manual Block or Unblock User**.

### 12. Manual Checklist
- [ ] Request executed.
- [ ] Status code verified (`200`).
- [ ] Response body verified (`data.role`).
- [ ] Database effects verified (`users.role` updated).
- [ ] Cross-module effects verified (live JWT reflects new role).

---

## USR-008 — Manual Block or Unblock User (Support or Admin)

### 1. Overview
- **Module:** Identity & Administration (`UsersModule`) — `UsersController.setManualBlock` → `UsersService.setManualBlock`
- **Feature:** Account Block / Unblock (Also Lifts Velocity Blocks)
- **HTTP Method:** `PATCH`
- **Exact Endpoint:** `PATCH /api/v1/users/:id/block`
- **Purpose:** Manually block an account (`MANUALLY_BLOCKED`) or unblock it (`ACTIVE`, clearing `velocityBlockedUntil`).
- **Business Scenario:** Fraud/support intervention on a customer or agent account.

### 2. Prerequisites
- `adminAccessToken` (or Support JWT), `userId` (active Customer).

### 3. Postman Configuration
- **Collection:** `PayLink — Group 1 Identity & Administration (Shimaa)` | **Folder:** `Users` | **Request:** `PATCH /api/v1/users/:id/block — Manual Block or Unblock User (Support or Admin)`.

### 4. Authentication
- **Required:** Yes. **Roles:** `SUPPORT` (can target `CUSTOMER`/`AGENT` only), `ADMIN` (can target `CUSTOMER`/`AGENT`/`SUPPORT`, never another `ADMIN`). Bearer `{{adminAccessToken}}`.

### 5. Request Details
- **Method:** `PATCH` | **URL:** `{{baseUrl}}/api/v1/users/{{userId}}/block` | **Headers:** `Content-Type: application/json`, `Authorization: Bearer {{adminAccessToken}}`
- **Body (Block):**
  ```json
  {
    "blocked": true,
    "rationale": "Manual fraud investigation hold"
  }
  ```
- **Body (Unblock — MUST run afterward before continuing KYC/Wallet tests on `userId`!):**
  ```json
  {
    "blocked": false,
    "rationale": "Fraud investigation cleared by support"
  }
  ```

### 6. Request Body Explanation (`UpdateAccountBlockDto`)

| Field | Type | Required? | Meaning | Validation | Example |
|---|---|---|---|---|---|
| `blocked` | `boolean` | Yes | `true` → `MANUALLY_BLOCKED`; `false` → `ACTIVE` | `@IsBoolean()` | `true` |
| `rationale` | `string` | Yes | Audit reason | `@IsString()`, `@Length(5, 500)`, trimmed >= 5 chars | `"Manual fraud investigation hold"` |

### 7. Expected Response
- **HTTP Status:** `200 OK`
- **Structure:** `{ "success": true, "data": <UserProfileDto with status="MANUALLY_BLOCKED" or "ACTIVE"> }`.

### 8. Internal Business Logic
- Enforces non-self target, role hierarchy (`SUPPORT` → `CUSTOMER`/`AGENT` only; `ADMIN` cannot block `ADMIN`), non-deactivated target (`409`) → updates `users.status` and clears `velocity_blocked_until = NULL` when `blocked === false` → audit bridge.

### 9. Verification
- After blocking: `data.status === "MANUALLY_BLOCKED"`. Verify Customer cannot submit KYC (`403 ACCOUNT_BLOCKED`) or card top-up (`403 ACCOUNT_BLOCKED`).
- **Important:** Execute unblock (`blocked: false`) and confirm `data.status === "ACTIVE"` before proceeding to KYC tests.

### 10. Failure Scenarios
- **Support trying to block Support/Admin, or Admin trying to block Admin/self:** `403 FORBIDDEN`.
- **Target deactivated:** `409 CONFLICT`.

### 11. Next Request
- Proceed to **USR-009 — Soft Deactivate User (Admin)** (run on a disposable `targetUserId`, NOT the primary Customer or Agent needed for later tests).

### 12. Manual Checklist
- [ ] Block request executed (`MANUALLY_BLOCKED`).
- [ ] Unblock request executed (`ACTIVE`).
- [ ] Status codes verified (`200`).
- [ ] Database effects verified (`users.status`, `velocity_blocked_until`).
- [ ] Cross-module effects verified (blocked customer rejected from KYC/funding).

---

## USR-009 — Soft Deactivate User (Admin)

### 1. Overview
- **Module:** Identity & Administration (`UsersModule`) — `UsersController.deactivateUser` → `UsersService.deactivateUser`
- **Feature:** Non-Destructive Soft Deactivation (Preserves Financial & Audit History)
- **HTTP Method:** `DELETE`
- **Exact Endpoint:** `DELETE /api/v1/users/:id`
- **Purpose:** Permanently deactivate an account (`status = DEACTIVATED`, `deletedAt = now`) without deleting rows from PostgreSQL.
- **Business Scenario:** Account closure / permanent ban.

### 2. Prerequisites
- `adminAccessToken` and a disposable `targetUserId` (not needed for later workflows).

### 3. Postman Configuration
- **Collection:** `PayLink — Group 1 Identity & Administration (Shimaa)` | **Folder:** `Users` | **Request:** `DELETE /api/v1/users/:id — Soft Deactivate User (Admin)`.

### 4. Authentication
- **Required:** Yes. **Role:** `ADMIN` only. Bearer `{{adminAccessToken}}`.

### 5. Request Details
- **Method:** `DELETE` | **URL:** `{{baseUrl}}/api/v1/users/{{targetUserId}}` | **Headers:** `Content-Type: application/json`, `Authorization: Bearer {{adminAccessToken}}`
- **Body (Optional):**
  ```json
  {
    "rationale": "Account closed per administrative request"
  }
  ```

### 6. Request Body Explanation (`DeactivateUserDto`)

| Field | Type | Required? | Meaning | Validation | Example |
|---|---|---|---|---|---|
| `rationale` | `string` | No | Optional closure rationale (defaults in audit log to `'User account deactivated by administrator'`) | `@IsOptional()`, `@IsString()`, `@Length(5, 500)` | `"Account closed per administrative request"` |

### 7. Expected Response
- **HTTP Status:** `200 OK` *(note: returns `200` with JSON body, NOT `204 No Content`)*
- **Structure:** `{ "success": true, "data": <UserProfileDto with status="DEACTIVATED" and non-null deletedAt> }`.

### 8. Internal Business Logic
- Rejects self-deactivation (`403`) and already-deactivated user (`409`) → sets `status = DEACTIVATED`, `deletedAt = now` → preserves row, wallet, and ledger history → audit bridge (`USER_ACCOUNT_DEACTIVATED`).

### 9. Verification
- Status `200`, `data.status === "DEACTIVATED"`, `data.deletedAt` is valid UTC ISO timestamp.
- Attempt `POST /api/v1/auth/login` as deactivated user → `403 ACCOUNT_BLOCKED`. Any previously issued JWT for that user immediately returns `401 UNAUTHORIZED`.

### 10. Failure Scenarios
- **Deactivating already-deactivated user:** `409 CONFLICT`.
- **Admin deactivating self:** `403 FORBIDDEN`.

### 11. Next Request
- Proceed to **KYC-001 — Submit Customer KYC Documents** (ensure primary Customer `userId` is `ACTIVE`).

### 12. Manual Checklist
- [ ] Request executed.
- [ ] Status code verified (`200`).
- [ ] Response body verified (`status="DEACTIVATED"`, `deletedAt` set).
- [ ] Database effects verified (row preserved, soft-deleted).
- [ ] Cross-module effects verified (login `403`, old JWT `401`).

---

## KYC-001 — Submit Customer KYC Documents

### 1. Overview
- **Module:** Identity & Administration (`KycModule`) — [`kyc.controller.ts`](../../backend/src/modules/identity-administration/kyc/kyc.controller.ts) (`KycController.submitDocuments`), [`kyc.service.ts`](../../backend/src/modules/identity-administration/kyc/kyc.service.ts) (`KycService.submitDocuments`)
- **Feature:** KYC Verification Submission (`BASIC` → `PENDING_REVIEW`)
- **HTTP Method:** `POST`
- **Exact Endpoint:** `POST /api/v1/kyc-submissions`
- **Purpose:** Allow an unverified/rejected `CUSTOMER` to submit document metadata to upgrade from `BASIC` (5,000 EGP/day) to `VERIFIED` (30,000 EGP/day).
- **Business Scenario:** Customer Onboarding (Workflow A).

### 2. Prerequisites
- Customer `accessToken` for an `ACTIVE` (or `VELOCITY_BLOCKED`) user with `kycStatus` in `UNVERIFIED` or `REJECTED` and no existing `PENDING` submission.

### 3. Postman Configuration
- **Collection:** `PayLink — Group 1 Identity & Administration (Shimaa)` | **Folder:** `KYC` | **Request:** `POST /api/v1/kyc-submissions — Submit Customer KYC Documents`.

### 4. Authentication
- **Required:** Yes. **Role:** `CUSTOMER` only. Bearer `{{accessToken}}`.

### 5. Request Details
- **Method:** `POST` | **URL:** `{{baseUrl}}/api/v1/kyc-submissions` | **Headers:** `Content-Type: application/json`, `Authorization: Bearer {{accessToken}}`
- **Body:**
  ```json
  {
    "documentType": "NATIONAL_ID",
    "documentReference": "kyc/local/sample-doc-ref-001"
  }
  ```

### 6. Request Body Explanation (`SubmitKycDto` — `kyc/dto/kyc-submission.dto.ts`)

| Field | Type | Required? | Meaning | Validation | Example |
|---|---|---|---|---|---|
| `documentType` | `string` | Yes | Identity document classification | `@IsString()`, `@Length(2, 64)`, non-blank after trim | `"NATIONAL_ID"` |
| `documentReference` | `string` | Yes | Opaque storage key/reference (never raw PII image) | `@IsString()`, `@Length(3, 255)`, non-blank after trim | `"kyc/local/sample-doc-ref-001"` |

### 7. Expected Response
- **HTTP Status:** `201 Created`
- **Constructed Illustration (`KycSubmissionResponseDto`):**
  ```json
  {
    "success": true,
    "data": {
      "id": "1",
      "userId": "2",
      "reviewedByUserId": null,
      "documentType": "NATIONAL_ID",
      "documentReference": "kyc/local/sample-doc-ref-001",
      "status": "PENDING",
      "reviewNote": null,
      "submittedAt": "2026-12-09T21:10:00.000Z",
      "reviewedAt": null,
      "createdAt": "2026-12-09T21:10:00.000Z",
      "updatedAt": "2026-12-09T21:10:00.000Z"
    }
  }
  ```

### 8. Internal Business Logic
- Transaction: verifies user not deactivated/manually blocked (`403 ACCOUNT_BLOCKED`), not already `VERIFIED` (`409`), and no existing `PENDING` submission (`409`) → enforces `assertKycReviewerInvariant` (DB CHECK `kyc_submissions_reviewer_rule_chk`) → creates `kyc_submissions` (`PENDING`) → updates `users.kyc_status = 'PENDING_REVIEW'` → audit bridge (`KYC_SUBMITTED`).

### 9. Verification
- Status `201`, `data.status === "PENDING"`, `reviewedByUserId === null`, `kycSubmissionId` auto-saved in environment.
- Follow-up `GET /api/v1/users/me` shows `kycStatus: "PENDING_REVIEW"`, `verificationTier: "BASIC"`.

### 10. Failure Scenarios
- **Duplicate submission while `PENDING`, or user already `VERIFIED`:** `409 CONFLICT`.
- **Manually blocked customer:** `403 ACCOUNT_BLOCKED`.
- **Non-Customer role (Agent/Support/Admin):** `403 FORBIDDEN`.

### 11. Next Request
- Proceed to **KYC-002 — List Own KYC Submissions**. `data.id` auto-saved to `{{kycSubmissionId}}`.

### 12. Manual Checklist
- [ ] Request executed.
- [ ] Status code verified (`201`).
- [ ] Response body verified (`status="PENDING"`, `reviewedByUserId=null`).
- [ ] Database effects verified (`kyc_submissions` created, `users.kyc_status='PENDING_REVIEW'`).
- [ ] Cross-module effects verified (`GET /users/me` reflects `PENDING_REVIEW`).

---

## KYC-002 — List Own KYC Submissions

### 1. Overview
- **Module:** Identity & Administration (`KycModule`) — `KycController.listMySubmissions` → `KycService.listMySubmissions`
- **Feature:** Customer KYC History
- **HTTP Method:** `GET`
- **Exact Endpoint:** `GET /api/v1/kyc-submissions/me`
- **Purpose:** Retrieve paginated list of the authenticated customer's own KYC submissions (`submittedAt DESC, id DESC`).
- **Business Scenario:** Customer checks review progress.

### 2. Prerequisites
- Customer `accessToken`, at least one submission from `KYC-001`.

### 3. Postman Configuration
- **Collection:** `PayLink — Group 1 Identity & Administration (Shimaa)` | **Folder:** `KYC` | **Request:** `GET /api/v1/kyc-submissions/me — List Own KYC Submissions`.

### 4. Authentication
- **Required:** Yes. **Role:** `CUSTOMER` only. Bearer `{{accessToken}}`.

### 5. Request Details
- **Method:** `GET` | **URL:** `{{baseUrl}}/api/v1/kyc-submissions/me?page=1&limit=20`

### 6. Request Body Explanation (Query Parameters)
- `page` (optional int >= 1, default `1`), `limit` (optional int 1..100, default `20`).

### 7. Expected Response
- **HTTP Status:** `200 OK`
- **Structure:** `{ "success": true, "data": [ KycSubmissionResponseDto, ... ], "meta": { "page": 1, "limit": 20, "totalItems": 1, "totalPages": 1 } }`.

### 8. Internal Business Logic
- Filters `kyc_submissions` strictly by `userId = requester.userId`.

### 9. Verification
- Status `200`, `data` contains `{{kycSubmissionId}}` and all rows belong to `{{userId}}`.

### 10. Failure Scenarios
- **Admin/Support/Agent token:** `403 FORBIDDEN`.

### 11. Next Request
- Proceed to **KYC-003 — List All KYC Submissions (Admin)**.

### 12. Manual Checklist
- [ ] Request executed.
- [ ] Status code verified (`200`).
- [ ] Response body verified.
- [ ] Database effects verified (read-only).
- [ ] Cross-module effects verified (N/A).

---

## KYC-003 — List All KYC Submissions (Admin)

### 1. Overview
- **Module:** Identity & Administration (`KycModule`) — `KycController.listSubmissions` → `KycService.listSubmissions`
- **Feature:** Admin KYC Review Queue
- **HTTP Method:** `GET`
- **Exact Endpoint:** `GET /api/v1/kyc-submissions`
- **Purpose:** List all customer KYC submissions with optional `status` and `userId` filters.
- **Business Scenario:** Admin inspects pending verification queue.

### 2. Prerequisites
- `adminAccessToken`.

### 3. Postman Configuration
- **Collection:** `PayLink — Group 1 Identity & Administration (Shimaa)` | **Folder:** `KYC` | **Request:** `GET /api/v1/kyc-submissions — List All KYC Submissions (Admin)`.

### 4. Authentication
- **Required:** Yes. **Role:** `ADMIN` only (APR-09 / DEC-11; `SUPPORT` receives `403`). Bearer `{{adminAccessToken}}`.

### 5. Request Details
- **Method:** `GET` | **URL:** `{{baseUrl}}/api/v1/kyc-submissions?page=1&limit=20` (optional `&status=PENDING&userId={{userId}}`)

### 6. Request Body Explanation (Query Parameters — `ListKycSubmissionsQueryDto`)

| Parameter | Type | Required? | Meaning | Validation | Example |
|---|---|---|---|---|---|
| `page` / `limit` | `number` | No | Pagination | `page >= 1`, `limit 1..100` | `1` / `20` |
| `status` | `KycSubmissionStatus` | No | Filter by status | `PENDING \| APPROVED \| REJECTED` | `PENDING` |
| `userId` | `string` | No | Filter by submitter ID | `/^[1-9]\d*$/` | `2` |

### 7. Expected Response
- **HTTP Status:** `200 OK` — Paginated `KycSubmissionResponseDto[]`.

### 8. Internal Business Logic
- Queries `kyc_submissions` ordered by `submittedAt DESC, id DESC`.

### 9. Verification
- Status `200`, `{{kycSubmissionId}}` appears with `status: "PENDING"`.

### 10. Failure Scenarios
- **Customer or Support token:** `403 FORBIDDEN`.
- **Invalid `userId=abc` or invalid `status`:** `400 VALIDATION_ERROR`.

### 11. Next Request
- Proceed to **KYC-004 — Get KYC Submission By ID**.

### 12. Manual Checklist
- [ ] Request executed.
- [ ] Status code verified (`200`).
- [ ] Response body verified.
- [ ] Database effects verified (read-only).
- [ ] Cross-module effects verified (N/A).

---

## KYC-004 — Get KYC Submission By ID

### 1. Overview
- **Module:** Identity & Administration (`KycModule`) — `KycController.getSubmissionById` → `KycService.getSubmissionByIdForRequester`
- **Feature:** Single KYC Submission Lookup
- **HTTP Method:** `GET`
- **Exact Endpoint:** `GET /api/v1/kyc-submissions/:id`
- **Purpose:** Fetch a single KYC submission (`CUSTOMER` own only; `ADMIN` any).
- **Business Scenario:** Inspecting document metadata prior to or after review.

### 2. Prerequisites
- `kycSubmissionId` saved from `KYC-001`; Customer `accessToken` or `adminAccessToken`.

### 3. Postman Configuration
- **Collection:** `PayLink — Group 1 Identity & Administration (Shimaa)` | **Folder:** `KYC` | **Request:** `GET /api/v1/kyc-submissions/:id — Get KYC Submission By ID`.

### 4. Authentication
- **Required:** Yes. **Roles:** `CUSTOMER` (owner only), `ADMIN`.

### 5. Request Details
- **Method:** `GET` | **URL:** `{{baseUrl}}/api/v1/kyc-submissions/{{kycSubmissionId}}`

### 6. Request Body Explanation (Path Parameters)
- `id`: positive integer string (`ParseBigIntPipe`).

### 7. Expected Response
- **HTTP Status:** `200 OK` — `{ "success": true, "data": <KycSubmissionResponseDto> }`.

### 8. Internal Business Logic
- Loads submission (`404` if absent) → if requester is `CUSTOMER` and `submission.userId !== requester.userId`, throws `403 FORBIDDEN`.

### 9. Verification
- Status `200`, `data.id === {{kycSubmissionId}}`.

### 10. Failure Scenarios
- **Another customer's token or Support/Agent token:** `403 FORBIDDEN`.
- **Nonexistent ID:** `404 RESOURCE_NOT_FOUND`.

### 11. Next Request
- Proceed to **KYC-005 — Review KYC Submission (Admin)**.

### 12. Manual Checklist
- [ ] Request executed.
- [ ] Status code verified (`200`).
- [ ] Response body verified.
- [ ] Database effects verified (read-only).
- [ ] Cross-module effects verified (ownership enforced).

---

## KYC-005 — Review KYC Submission (Admin)

### 1. Overview
- **Module:** Identity & Administration (`KycModule`) — `KycController.reviewSubmission` → `KycService.reviewSubmission` (with `kyc-review.policy.ts`)
- **Feature:** Admin KYC Approval / Rejection & Tier Upgrade
- **HTTP Method:** `PATCH`
- **Exact Endpoint:** `PATCH /api/v1/kyc-submissions/:id/review`
- **Purpose:** Approve or reject a `PENDING` KYC submission. Approval atomically upgrades `users.kycStatus = VERIFIED` and `users.verificationTier = VERIFIED`.
- **Business Scenario:** Completing Customer Onboarding (Workflow A).

### 2. Prerequisites
- `adminAccessToken` (must belong to a different user than the submitter), `kycSubmissionId` in `PENDING` status.

### 3. Postman Configuration
- **Collection:** `PayLink — Group 1 Identity & Administration (Shimaa)` | **Folder:** `KYC` | **Request:** `PATCH /api/v1/kyc-submissions/:id/review — Review KYC Submission (Admin)`.

### 4. Authentication
- **Required:** Yes. **Role:** `ADMIN` only (`SUPPORT` and `CUSTOMER` receive `403`). Bearer `{{adminAccessToken}}`.

### 5. Request Details
- **Method:** `PATCH` | **URL:** `{{baseUrl}}/api/v1/kyc-submissions/{{kycSubmissionId}}/review` | **Headers:** `Content-Type: application/json`, `Authorization: Bearer {{adminAccessToken}}`
- **Body:**
  ```json
  {
    "decision": "APPROVED",
    "reviewNote": "Identity document verified by administrator"
  }
  ```

### 6. Request Body Explanation (`ReviewKycSubmissionDto`)

| Field | Type | Required? | Meaning | Validation | Example |
|---|---|---|---|---|---|
| `decision` | `string` | Yes | Final review decision | `@IsIn(['APPROVED', 'REJECTED'])` | `"APPROVED"` |
| `reviewNote` | `string` | No | Optional reviewer note | `@IsOptional()`, `@IsString()`, `@Length(1, 500)` | `"Identity document verified by administrator"` |

### 7. Expected Response
- **HTTP Status:** `200 OK`
- **Constructed Illustration:**
  ```json
  {
    "success": true,
    "data": {
      "id": "1",
      "userId": "2",
      "reviewedByUserId": "1",
      "documentType": "NATIONAL_ID",
      "documentReference": "kyc/local/sample-doc-ref-001",
      "status": "APPROVED",
      "reviewNote": "Identity document verified by administrator",
      "submittedAt": "2026-12-09T21:10:00.000Z",
      "reviewedAt": "2026-12-09T21:12:00.000Z",
      "createdAt": "2026-12-09T21:10:00.000Z",
      "updatedAt": "2026-12-09T21:12:00.000Z"
    }
  }
  ```

### 8. Internal Business Logic
- Transaction: loads submission (`404`) → validates `status === PENDING` (`409 INVALID_STATE_TRANSITION`) → `assertKycReviewerInvariant` (ADMIN role, `reviewedByUserId !== userId`) → checks submitter not deactivated (`409 CONFLICT`) → CAS `updateMany({ where: { id, status: PENDING } })` → calls `UsersService.updateKycState` (`APPROVED` sets `kycStatus=VERIFIED` AND `verificationTier=VERIFIED`; `REJECTED` sets `kycStatus=REJECTED`, keeping `verificationTier=BASIC`) → audit bridge (`KYC_APPROVED` / `KYC_REJECTED`).

### 9. Verification
- Status `200`, `data.status === "APPROVED"`, `data.reviewedByUserId` equals Admin ID, `data.reviewedAt` non-null.
- Follow-up `GET /api/v1/users/me` as Customer → `verificationTier === "VERIFIED"` and `kycStatus === "VERIFIED"`.
- Also run Postman negative request `PATCH /api/v1/kyc-submissions/:id/review — Negative Customer Forbidden 403`.

### 10. Failure Scenarios
- **Reviewing already-reviewed submission (`APPROVED`/`REJECTED`):** `409 INVALID_STATE_TRANSITION`.
- **Customer or Support token:** `403 FORBIDDEN`.
- **Self-review (`reviewer.userId === submission.userId`):** `403 FORBIDDEN`.
- **Invalid decision (e.g., `"PENDING"`):** `400 VALIDATION_ERROR`.

### 11. Next Request
- Proceed to **LIM-001 — List All Tier Limits (Admin)**.

### 12. Manual Checklist
- [ ] Request executed.
- [ ] Status code verified (`200`).
- [ ] Response body verified (`status`, `reviewedByUserId`, `reviewedAt`).
- [ ] Database effects verified (`kyc_submissions` + `users.verification_tier='VERIFIED'`).
- [ ] Cross-module effects verified (`GET /users/me` reflects `VERIFIED` tier).

---

## LIM-001 — List All Tier Limits (Admin)

### 1. Overview
- **Module:** Identity & Administration (`LimitsModule`) — [`limits.controller.ts`](../../backend/src/modules/identity-administration/limits/limits.controller.ts) (`LimitsController.listAllTierLimits`), [`limits.service.ts`](../../backend/src/modules/identity-administration/limits/limits.service.ts) (`LimitsService.listAllTierLimits`)
- **Feature:** Verification Tier Payment Limit Policies
- **HTTP Method:** `GET`
- **Exact Endpoint:** `GET /api/v1/limits`
- **Purpose:** Return effective payment limits for both `BASIC` and `VERIFIED` tiers (merging DB overrides with hardcoded defaults).
- **Business Scenario:** Admin inspects active daily and per-payment bounds.

### 2. Prerequisites
- `adminAccessToken`. (Works even when `limit_configurations` table is empty.)

### 3. Postman Configuration
- **Collection:** `PayLink — Group 1 Identity & Administration (Shimaa)` | **Folder:** `Admin Limits` | **Request:** `GET /api/v1/limits — List All Tier Limits (Admin)`.

### 4. Authentication
- **Required:** Yes. **Role:** `ADMIN` only. Bearer `{{adminAccessToken}}`.

### 5. Request Details
- **Method:** `GET` | **URL:** `{{baseUrl}}/api/v1/limits`

### 6. Request Body Explanation
- Not applicable (`GET` request).

### 7. Expected Response
- **HTTP Status:** `200 OK`
- **Constructed Illustration (exact defaults from `DEFAULT_TIER_LIMITS`):**
  ```json
  {
    "success": true,
    "data": [
      {
        "verificationTier": "BASIC",
        "dailyPaymentLimit": "5000.00",
        "minSinglePayment": "5.00",
        "maxSinglePayment": "10000.00"
      },
      {
        "verificationTier": "VERIFIED",
        "dailyPaymentLimit": "30000.00",
        "minSinglePayment": "5.00",
        "maxSinglePayment": "10000.00"
      }
    ]
  }
  ```

### 8. Internal Business Logic
- Queries `limit_configurations`, merges with `DEFAULT_TIER_LIMITS` in fixed order `[BASIC, VERIFIED]`, formats amounts via `toMoneyString`.

### 9. Verification
- Status `200`, array length `2`, all amounts match `/^\d+\.\d{2}$/`.

### 10. Failure Scenarios
- **Customer/Agent/Support token:** `403 FORBIDDEN`.

### 11. Next Request
- Proceed to **LIM-002 — Get Tier Limit By Tier (Admin)**.

### 12. Manual Checklist
- [ ] Request executed.
- [ ] Status code verified (`200`).
- [ ] Response body verified (both `BASIC` and `VERIFIED`).
- [ ] Database effects verified (read-only).
- [ ] Cross-module effects verified (consumed by `PaymentsService` Phase 1 limit check).

---

## LIM-002 — Get Tier Limit By Tier (Admin)

### 1. Overview
- **Module:** Identity & Administration (`LimitsModule`) — `LimitsController.getTierLimit` → `LimitsService.getTierLimit`
- **Feature:** Single-Tier Limit Inspection
- **HTTP Method:** `GET`
- **Exact Endpoint:** `GET /api/v1/limits/:tier`
- **Purpose:** Return the active limit policy for `BASIC` or `VERIFIED`.
- **Business Scenario:** Admin inspects one tier before updating bounds.

### 2. Prerequisites
- `adminAccessToken`.

### 3. Postman Configuration
- **Collection:** `PayLink — Group 1 Identity & Administration (Shimaa)` | **Folder:** `Admin Limits` | **Request:** `GET /api/v1/limits/BASIC — Get Tier Limit By Tier (Admin)`.

### 4. Authentication
- **Required:** Yes. **Role:** `ADMIN` only. Bearer `{{adminAccessToken}}`.

### 5. Request Details
- **Method:** `GET` | **URL:** `{{baseUrl}}/api/v1/limits/BASIC` (also test `/VERIFIED`)

### 6. Request Body Explanation (Path Parameters)
- `tier`: required string, trimmed & uppercased, must be `BASIC` or `VERIFIED` (else `400 VALIDATION_ERROR`).

### 7. Expected Response
- **HTTP Status:** `200 OK` — `{ "success": true, "data": { "verificationTier": "BASIC", "dailyPaymentLimit": "5000.00", "minSinglePayment": "5.00", "maxSinglePayment": "10000.00" } }`.

### 8. Internal Business Logic
- Validates `tier` enum → queries `limit_configurations` by unique `verificationTier` → falls back to `DEFAULT_TIER_LIMITS[tier]`.

### 9. Verification
- Status `200`, `data.verificationTier === "BASIC"`.

### 10. Failure Scenarios
- **Invalid tier (`/api/v1/limits/GOLD`):** `400 VALIDATION_ERROR`.
- **Non-Admin token:** `403 FORBIDDEN`.

### 11. Next Request
- Proceed to **LIM-003 — Update Tier Limit Configuration (Admin)**.

### 12. Manual Checklist
- [ ] Request executed.
- [ ] Status code verified (`200`).
- [ ] Response body verified.
- [ ] Database effects verified (read-only).
- [ ] Cross-module effects verified (N/A).

---

## LIM-003 — Update Tier Limit Configuration (Admin)

### 1. Overview
- **Module:** Identity & Administration (`LimitsModule`) — `LimitsController.updateTierLimit` → `LimitsService.updateTierLimit`
- **Feature:** Upsert Tier Payment Limit Policy
- **HTTP Method:** `PUT`
- **Exact Endpoint:** `PUT /api/v1/limits`
- **Purpose:** Persist or update `dailyPaymentLimit`, `minSinglePayment`, and `maxSinglePayment` for `BASIC` or `VERIFIED`.
- **Business Scenario:** Admin tunes payment limits; verified immediately by `PaymentsService` via `LimitsService.assertPaymentWithinLimits`.

### 2. Prerequisites
- `adminAccessToken`.

### 3. Postman Configuration
- **Collection:** `PayLink — Group 1 Identity & Administration (Shimaa)` | **Folder:** `Admin Limits` | **Request:** `PUT /api/v1/limits — Update Tier Limit Configuration (Admin)`.

### 4. Authentication
- **Required:** Yes. **Role:** `ADMIN` only. Bearer `{{adminAccessToken}}`.

### 5. Request Details
- **Method:** `PUT` | **URL:** `{{baseUrl}}/api/v1/limits` | **Headers:** `Content-Type: application/json`, `Authorization: Bearer {{adminAccessToken}}`
- **Body:**
  ```json
  {
    "verificationTier": "BASIC",
    "dailyPaymentLimit": "5000.00",
    "minSinglePayment": "5.00",
    "maxSinglePayment": "10000.00"
  }
  ```

### 6. Request Body Explanation (`UpdateLimitConfigurationDto`)

| Field | Type | Required? | Meaning | Validation | Example |
|---|---|---|---|---|---|
| `verificationTier` | `VerificationTier` | Yes | Tier to configure | `BASIC \| VERIFIED` | `"BASIC"` |
| `dailyPaymentLimit` | `string` | Yes | Rolling 24-hour EGP cap | `/^\d{1,16}(\.\d{1,2})?$/`, strictly `> 0.00` | `"5000.00"` |
| `minSinglePayment` | `string` | No | Min single payment EGP (defaults to existing/baseline) | `/^\d{1,16}(\.\d{1,2})?$/`, strictly `> 0.00` | `"5.00"` |
| `maxSinglePayment` | `string` | No | Max single payment EGP (defaults to existing/baseline) | `/^\d{1,16}(\.\d{1,2})?$/`, `>= minSinglePayment` | `"10000.00"` |

*Note:* Neither code nor DB CHECK enforces `maxSinglePayment <= dailyPaymentLimit`.

### 7. Expected Response
- **HTTP Status:** `200 OK` — `{ "success": true, "data": <TierLimitPolicy> }`.

### 8. Internal Business Logic
- Transaction: loads existing/default bounds → validates `dailyPaymentLimit > 0`, `minSinglePayment > 0`, `maxSinglePayment >= minSinglePayment` (also enforced by DB CHECK `limit_configurations_bounds_chk`) → upserts `limit_configurations` → audit bridge (`LIMIT_CONFIGURATION_UPDATED`).

### 9. Verification
- Status `200`, returned fields match request; `SELECT * FROM limit_configurations;` shows persisted row.
- Also run Postman negative request `PUT /api/v1/limits — Negative Invalid Bounds 400` (`dailyPaymentLimit: "0.00"`, `minSinglePayment: "500.00"`, `maxSinglePayment: "100.00"` → `400 VALIDATION_ERROR`).

### 10. Failure Scenarios
- **`dailyPaymentLimit <= 0` or `minSinglePayment <= 0` or `maxSinglePayment < minSinglePayment`:** `400 VALIDATION_ERROR`.
- **Non-Admin role:** `403 FORBIDDEN`.

### 11. Next Request
- Proceed to **PART 4 — Biller Management** (`BIL-001`).

### 12. Manual Checklist
- [ ] Request executed.
- [ ] Status code verified (`200`).
- [ ] Response body verified.
- [ ] Database effects verified (`limit_configurations` upserted).
- [ ] Cross-module effects verified (negative bounds test passed).

---

# PART 4 — BILLER MANAGEMENT

## Biller Architecture, Mock Mode & Cross-Module Notes

### 1. Adapter Resolution & Deterministic Mock Mode
- **Source:** [`backend/src/modules/biller-management/billers/adapters/biller-adapter.factory.ts`](../../backend/src/modules/biller-management/billers/adapters/biller-adapter.factory.ts), [`biller-adapter.helpers.ts`](../../backend/src/modules/biller-management/billers/adapters/biller-adapter.helpers.ts).
- **4 Dual-Mode Adapters:** `ElectroCoAdapter` (`REST_SYNC`), `AquaCoAdapter` (`SOAP_XML`), `TopUpNetAdapter` (`REST_ASYNC`), `NetCoAdapter` (`BATCH_CSV`). Resolution checks biller `code` first, then falls back to `protocol`.
- **Mock Mode Configuration:** Set `"mode": "MOCK"` inside `biller.endpointConfig`. **There are no magic billReference triggers** — all deterministic behaviors are controlled exclusively via `endpointConfig`:
  - `mockOutstandingAmount`: decimal string (default `"350.00"`).
  - `mockBehavior`: `"SUCCESS"` (default), `"TIMEOUT"` (`504 BILLER_TIMEOUT`), `"UNAVAILABLE"` (`502 BILLER_UNAVAILABLE`), `"REJECT"` (`422 BILLER_REJECTED`), `"NOT_FOUND"` (`422 BILLER_REJECTED`), `"INVALID_RESPONSE"` (`502 BILLER_INVALID_RESPONSE`).
  - `timeoutMs`: integer `100..10000` (default `10000`).
- **Live HTTP/SOAP Mode (`mode !== "MOCK"`):** Calls real HTTP/SOAP endpoints using `endpointConfig.baseUrl` or env vars (`ELECTROCO_BASE_URL`, `AQUACO_BASE_URL`, `TOPUPNET_BASE_URL`, `NETCO_BASE_URL`). Without a configured URL, returns `503 BILLER_UNAVAILABLE`.

### 2. Critical Cross-Module Dependency: Bill Inquiry → FeesService
- `BillInquiriesService.inquireBill` delegates fee calculation to `FeesService.calculateFeeBreakdown(biller.id, outstandingAmount, isAgentAssisted)`.
- **Mandatory Ordering Rule:** After creating a biller (`BIL-001`), you **MUST** configure its fee via **`PUT /api/v1/fees` (`FEE-002`)** before executing **`POST /api/v1/bill-inquiries` (`INQ-001`)**. Otherwise `FeesService` throws `404 RESOURCE_NOT_FOUND` (`"No fee configuration found for biller <id>"`).
- Also note: if `mockOutstandingAmount` is `"0.00"`, `FeesService` rejects it with `400 VALIDATION_ERROR` (`"billAmount must be strictly greater than 0.00 EGP"`).

### 3. How Bill Inquiry Output Is Used by Payment Processing
- `POST /api/v1/payments` accepts an optional `billInquiryId`.
- `PaymentsService` validates that the inquiry exists (`404`), matches `billerId` & `billReference` (`400`), belongs to the initiator or assisted customer (`403`), has `status === ACTIVE` and `expiresAt > now` (`409`), and enforces `billAmount <= outstandingAmount` for `SOAP_XML` billers (`422`).
- **Implementation Gap:** `PaymentsService` attaches `billInquiryId` (`@unique` FK on `payments`) but does **NOT** invoke `BillInquiriesService.markInquiryConsumed` — so `bill_inquiries.status` remains `ACTIVE` in PostgreSQL after payment creation, and duplicate inquiry reuse fails via PostgreSQL `P2002` (`409 DATABASE_CONFLICT`) rather than `409 INVALID_STATE_TRANSITION`.

---

## BIL-001 — Create Biller With Service Schemas (Admin)

### 1. Overview
- **Module:** Biller Management (`BillersModule`) — [`billers.controller.ts`](../../backend/src/modules/biller-management/billers/billers.controller.ts) (`BillersController.createBiller`), [`billers.service.ts`](../../backend/src/modules/biller-management/billers/billers.service.ts) (`BillersService.createBiller`)
- **Feature:** Dynamic Biller Onboarding & Service Schema Registration
- **HTTP Method:** `POST`
- **Exact Endpoint:** `POST /api/v1/billers`
- **Purpose:** Register a new biller (`code`, `protocol`, `endpointConfig`) and its dynamic input form fields (`serviceSchemas`) atomically.
- **Business Scenario:** Admin onboards `ELECTROCO` in deterministic `MOCK` mode for local testing.

### 2. Prerequisites
- `adminAccessToken` set in `PayLink Local`.
- Biller `code` (`ELECTROCO`) must not already exist in `billers`.

### 3. Postman Configuration
- **Collection:** `PayLink — Group 2 Biller Management (Ahmed)` (`paylink-biller-management`)
- **Folder:** `Billers`
- **Request:** `POST /api/v1/billers — Create Biller With Service Schemas (Admin)`
- **Environment:** `PayLink Local` (`baseUrl`, `adminAccessToken`)

### 4. Authentication
- **Required:** Yes. **Role:** `ADMIN` only. Bearer `{{adminAccessToken}}`.

### 5. Request Details
- **Method:** `POST` | **URL:** `{{baseUrl}}/api/v1/billers` | **Headers:** `Content-Type: application/json`, `Authorization: Bearer {{adminAccessToken}}`
- **Body:**
  ```json
  {
    "code": "ELECTROCO",
    "name": "ElectroCo Electricity",
    "category": "Electricity",
    "protocol": "REST_SYNC",
    "status": "ACTIVE",
    "endpointConfig": {
      "mode": "MOCK",
      "mockOutstandingAmount": "350.00",
      "timeoutMs": 10000
    },
    "serviceSchemas": [
      {
        "fieldName": "meter_number",
        "fieldLabel": "Electricity Meter Number",
        "fieldType": "string",
        "isRequired": true,
        "validationRegex": "^[0-9]{8,12}$"
      }
    ]
  }
  ```

### 6. Request Body Explanation (`CreateBillerDto` — `billers/dto/create-biller.dto.ts`)

| Field | Type | Required? | Meaning | Validation | Example |
|---|---|---|---|---|---|
| `code` | `string` | Yes | Unique immutable biller identifier | `@Length(2, 32)`, normalized uppercase, `/^[A-Z0-9_-]{2,32}$/` | `"ELECTROCO"` |
| `name` | `string` | Yes | Display name | `@Length(2, 120)`, trimmed >= 2 | `"ElectroCo Electricity"` |
| `category` | `string` | Yes | Service category | `@Length(2, 64)`, trimmed >= 2 | `"Electricity"` |
| `protocol` | `BillerProtocol` | Yes | Adapter protocol | `REST_SYNC \| SOAP_XML \| REST_ASYNC \| BATCH_CSV` | `"REST_SYNC"` |
| `status` | `BillerStatus` | No | Initial status (default `ACTIVE`) | `ACTIVE \| DISABLED` | `"ACTIVE"` |
| `endpointConfig` | `object` | Yes | Adapter connection/mock config | Plain object; optional `timeoutMs` int `100..10000`; optional `baseUrl` valid HTTP(S) URL | `{"mode":"MOCK",...}` |
| `serviceSchemas` | `array` | Yes | Dynamic inquiry input fields | `@ArrayMinSize(1)`, unique `fieldName`s | See below |
| `serviceSchemas[].fieldName` | `string` | Yes | Key name in inquiry `parameters` | `@Length(1, 64)`, non-blank, unique per biller | `"meter_number"` |
| `serviceSchemas[].fieldLabel` | `string` | Yes | UI display label | `@Length(1, 120)`, non-blank | `"Electricity Meter Number"` |
| `serviceSchemas[].fieldType` | `string` | Yes | Field type hint (any non-blank string; not enum-restricted) | `@Length(1, 32)`, non-blank | `"string"` |
| `serviceSchemas[].isRequired` | `boolean` | Yes | Whether field is mandatory on inquiry | `@IsBoolean()` | `true` |
| `serviceSchemas[].validationRegex` | `string \| null` | No | Optional JS regex applied to stringified value | Max 255 chars, valid `new RegExp(...)` | `"^[0-9]{8,12}$"` |

### 7. Expected Response
- **HTTP Status:** `201 Created`
- **Constructed Illustration (`BillerAdminResponseDto` — includes redacted `endpointConfig`):**
  ```json
  {
    "success": true,
    "data": {
      "id": "1",
      "code": "ELECTROCO",
      "name": "ElectroCo Electricity",
      "category": "Electricity",
      "protocol": "REST_SYNC",
      "status": "ACTIVE",
      "endpointConfig": {
        "mode": "MOCK",
        "mockOutstandingAmount": "350.00",
        "timeoutMs": 10000
      },
      "serviceSchemas": [
        {
          "id": "1",
          "billerId": "1",
          "fieldName": "meter_number",
          "fieldLabel": "Electricity Meter Number",
          "fieldType": "string",
          "isRequired": true,
          "validationRegex": "^[0-9]{8,12}$",
          "createdAt": "2026-12-09T21:15:00.000Z",
          "updatedAt": "2026-12-09T21:15:00.000Z"
        }
      ],
      "createdAt": "2026-12-09T21:15:00.000Z",
      "updatedAt": "2026-12-09T21:15:00.000Z"
    }
  }
  ```

### 8. Internal Business Logic
- Validates `code`, `name`, `category`, `endpointConfig`, and `serviceSchemas` via `BillerSchemaValidationService.validateAndNormalizeSchemaDefinitions` → inserts `billers` + nested `biller_service_schemas` in one transaction → redacts secret keys (`secret|password|token|apikey|authorization|credential|privatekey`) in `endpointConfig` → audit bridge (`BILLER_CREATED`).

### 9. Verification
- Status `201`, `data.id` saved to Group 2 collection variable `billerId` and `data.code` to `billerCode`.
- **Manual Copy Reminder:** Copy `data.id` into Group 3 (`paylink-wallet-financial`) and Group 4 (`paylink-payment-processing`) collection variable `billerId`!
- Also run Postman negative request `POST /api/v1/billers — Negative Customer Forbidden 403`.

### 10. Failure Scenarios
- **Duplicate `code`:** `409 CONFLICT`.
- **Empty `serviceSchemas`, duplicate `fieldName`, invalid regex, `timeoutMs > 10000`, non-HTTP `baseUrl`:** `400 VALIDATION_ERROR`.
- **Non-Admin role:** `403 FORBIDDEN`.

### 11. Next Request
- Proceed to **BIL-002 — List Active Biller Catalog**. Save `data.id` (`billerId`) and `data.code` (`billerCode`).

### 12. Manual Checklist
- [ ] Request executed.
- [ ] Status code verified (`201`).
- [ ] Response body verified (`id`, `serviceSchemas`, redacted `endpointConfig`).
- [ ] Database effects verified (`billers` + `biller_service_schemas`).
- [ ] Cross-module effects verified (`billerId` copied to Groups 3 & 4).

---

## BIL-002 — List Active Biller Catalog

### 1. Overview
- **Module:** Biller Management (`BillersModule`) — `BillersController.listBillers` → `BillersService.listBillersForRequester`
- **Feature:** Role-Scoped Paginated Biller Catalog
- **HTTP Method:** `GET`
- **Exact Endpoint:** `GET /api/v1/billers`
- **Purpose:** List billers (`CUSTOMER`/`AGENT`/`SUPPORT` see only `ACTIVE` billers without `endpointConfig`; `ADMIN` sees all statuses with secret-redacted `endpointConfig`).
- **Business Scenario:** Customer browses available utility billers.

### 2. Prerequisites
- At least one active biller (`BIL-001`), Customer `accessToken`.

### 3. Postman Configuration
- **Collection:** `PayLink — Group 2 Biller Management (Ahmed)` | **Folder:** `Billers` | **Request:** `GET /api/v1/billers — List Active Biller Catalog`.

### 4. Authentication
- **Required:** Yes. **Roles:** `CUSTOMER`, `AGENT`, `SUPPORT`, `ADMIN`. Inherits Bearer `{{accessToken}}`.

### 5. Request Details
- **Method:** `GET` | **URL:** `{{baseUrl}}/api/v1/billers?page=1&limit=20` (optional: `&category=Electricity&protocol=REST_SYNC&search=Electro&status=ACTIVE`)

### 6. Request Body Explanation (Query Parameters — `ListBillersQueryDto`)

| Parameter | Type | Required? | Meaning | Validation | Example |
|---|---|---|---|---|---|
| `page` / `limit` | `number` | No | Pagination (default `1` / `20`, max `100`) | `@IsInt()`, `@Min(1)` / `@Max(100)` | `1` / `20` |
| `category` | `string` | No | Case-insensitive exact category filter | `@Length(1, 64)` | `Electricity` |
| `protocol` | `BillerProtocol` | No | Filter by protocol | `REST_SYNC \| SOAP_XML \| REST_ASYNC \| BATCH_CSV` | `REST_SYNC` |
| `status` | `BillerStatus` | No | Filter by status (`DISABLED` is `ADMIN`-only!) | `ACTIVE \| DISABLED` | `ACTIVE` |
| `search` | `string` | No | Case-insensitive substring across `code`, `name`, `category` | `@Length(1, 120)` | `Electro` |

### 7. Expected Response
- **HTTP Status:** `200 OK` — Paginated `BillerCatalogResponseDto[]` (for Customer: **no `endpointConfig` key**; `status: "ACTIVE"` on every item).

### 8. Internal Business Logic
- Non-Admin requesting `status=DISABLED` throws `403 FORBIDDEN`. Otherwise forces `status: ACTIVE` for non-Admin, queries `billers` with nested `serviceSchemas`, strips `endpointConfig` for non-Admin.

### 9. Verification
- Status `200`, `meta` present, every item has `status === "ACTIVE"` and `endpointConfig === undefined`.

### 10. Failure Scenarios
- **Customer passes `?status=DISABLED`:** `403 FORBIDDEN` (`"Only administrators may view disabled billers"`).
- **Invalid `protocol`:** `400 VALIDATION_ERROR`.

### 11. Next Request
- Proceed to **BIL-003 — Get Biller By Code**.

### 12. Manual Checklist
- [ ] Request executed.
- [ ] Status code verified (`200`).
- [ ] Response body verified (no `endpointConfig` leaked to customer).
- [ ] Database effects verified (read-only).
- [ ] Cross-module effects verified (N/A).

---

## BIL-003 — Get Biller By Code

### 1. Overview
- **Module:** Biller Management (`BillersModule`) — `BillersController.getBillerByCode` → `BillersService.getBillerByCodeForRequester`
- **Feature:** Biller Lookup by Canonical Code
- **HTTP Method:** `GET`
- **Exact Endpoint:** `GET /api/v1/billers/code/:code`
- **Purpose:** Fetch a biller and its `serviceSchemas` using case-insensitive `code`.
- **Business Scenario:** Client resolves biller details from a known code (`ELECTROCO`).

### 2. Prerequisites
- Biller `ELECTROCO` created; `billerCode` set in collection variables; `accessToken` set.

### 3. Postman Configuration
- **Collection:** `PayLink — Group 2 Biller Management (Ahmed)` | **Folder:** `Billers` | **Request:** `GET /api/v1/billers/code/:code — Get Biller By Code`.

### 4. Authentication
- **Required:** Yes. **Roles:** `CUSTOMER`, `AGENT`, `SUPPORT`, `ADMIN`. Inherits Bearer `{{accessToken}}`.

### 5. Request Details
- **Method:** `GET` | **URL:** `{{baseUrl}}/api/v1/billers/code/{{billerCode}}`

### 6. Request Body Explanation (Path Parameters)
- `code`: biller code string (trimmed & uppercased in service).

### 7. Expected Response
- **HTTP Status:** `200 OK` — `{ "success": true, "data": <BillerCatalogResponseDto | BillerAdminResponseDto> }`.

### 8. Internal Business Logic
- Normalizes `code` to uppercase → queries unique `billers.code` (`404` if missing) → if `DISABLED` and requester is non-Admin, throws `422 BILLER_DISABLED`.

### 9. Verification
- Status `200`, `data.code === "ELECTROCO"`, `serviceSchemas` present.

### 10. Failure Scenarios
- **Unknown code:** `404 RESOURCE_NOT_FOUND`.
- **Disabled biller requested by Customer/Agent/Support:** `422 BILLER_DISABLED`.

### 11. Next Request
- Proceed to **BIL-004 — Get Biller By ID**.

### 12. Manual Checklist
- [ ] Request executed.
- [ ] Status code verified (`200`).
- [ ] Response body verified.
- [ ] Database effects verified (read-only).
- [ ] Cross-module effects verified (N/A).

---

## BIL-004 — Get Biller By ID

### 1. Overview
- **Module:** Biller Management (`BillersModule`) — `BillersController.getBillerById` → `BillersService.getBillerByIdForRequester`
- **Feature:** Biller Lookup by Numeric ID
- **HTTP Method:** `GET`
- **Exact Endpoint:** `GET /api/v1/billers/:id`
- **Purpose:** Retrieve biller details and schemas by BigInt ID.
- **Business Scenario:** Loading biller configuration from a catalog selection.

### 2. Prerequisites
- `billerId` populated by `BIL-001`; `accessToken` set.

### 3. Postman Configuration
- **Collection:** `PayLink — Group 2 Biller Management (Ahmed)` | **Folder:** `Billers` | **Request:** `GET /api/v1/billers/:id — Get Biller By ID`.

### 4. Authentication
- **Required:** Yes. **Roles:** `CUSTOMER`, `AGENT`, `SUPPORT`, `ADMIN`.

### 5. Request Details
- **Method:** `GET` | **URL:** `{{baseUrl}}/api/v1/billers/{{billerId}}`

### 6. Request Body Explanation (Path Parameters)
- `id`: positive integer string (`ParseBigIntPipe`).

### 7. Expected Response
- **HTTP Status:** `200 OK` — `{ "success": true, "data": <BillerCatalogResponseDto | BillerAdminResponseDto> }`.

### 8. Internal Business Logic
- Parses `id` via `ParseBigIntPipe` → queries `billers` + `serviceSchemas` → enforces `404` / `422 BILLER_DISABLED` (non-Admin).

### 9. Verification
- Status `200`, `data.id === {{billerId}}`.

### 10. Failure Scenarios
- **Invalid ID (`abc`, `0`):** `400 VALIDATION_ERROR`.
- **Nonexistent ID:** `404 RESOURCE_NOT_FOUND`.
- **Disabled biller (non-Admin):** `422 BILLER_DISABLED`.

### 11. Next Request
- Proceed to **BIL-005 — Update Biller Configuration (Admin)**.

### 12. Manual Checklist
- [ ] Request executed.
- [ ] Status code verified (`200`).
- [ ] Response body verified.
- [ ] Database effects verified (read-only).
- [ ] Cross-module effects verified (N/A).

---

## BIL-005 — Update Biller Configuration (Admin)

### 1. Overview
- **Module:** Biller Management (`BillersModule`) — `BillersController.updateBiller` → `BillersService.updateBiller`
- **Feature:** Update Mutable Biller Metadata & Endpoint Config
- **HTTP Method:** `PATCH`
- **Exact Endpoint:** `PATCH /api/v1/billers/:id`
- **Purpose:** Update `name`, `category`, `protocol`, and/or `endpointConfig` (`code` is immutable).
- **Business Scenario:** Admin updates display name or switches `endpointConfig.mockBehavior`.

### 2. Prerequisites
- `adminAccessToken`, `billerId`.

### 3. Postman Configuration
- **Collection:** `PayLink — Group 2 Biller Management (Ahmed)` | **Folder:** `Billers` | **Request:** `PATCH /api/v1/billers/:id — Update Biller Configuration (Admin)`.

### 4. Authentication
- **Required:** Yes. **Role:** `ADMIN` only. Bearer `{{adminAccessToken}}`.

### 5. Request Details
- **Method:** `PATCH` | **URL:** `{{baseUrl}}/api/v1/billers/{{billerId}}` | **Headers:** `Content-Type: application/json`, `Authorization: Bearer {{adminAccessToken}}`
- **Body:**
  ```json
  {
    "name": "ElectroCo National Electricity",
    "rationale": "Standardized official utility display name"
  }
  ```

### 6. Request Body Explanation (`UpdateBillerDto`)

| Field | Type | Required? | Meaning | Validation | Example |
|---|---|---|---|---|---|
| `name` | `string` | Conditional* | Updated display name | `@IsOptional()`, `@Length(2, 120)` | `"ElectroCo National Electricity"` |
| `category` | `string` | Conditional* | Updated category | `@IsOptional()`, `@Length(2, 64)` | `"Electricity"` |
| `protocol` | `BillerProtocol` | Conditional* | Updated protocol | `@IsOptional()`, `@IsEnum(BillerProtocol)` | `"REST_SYNC"` |
| `endpointConfig` | `object` | Conditional* | Full replacement JSON config | `@IsOptional()`, `@IsObject()`, `validateEndpointConfig` | `{"mode":"MOCK",...}` |
| `rationale` | `string` | No | Audit note (does NOT satisfy "at least one updatable field") | `@IsOptional()`, `@Length(3, 500)` | `"Standardized official utility display name"` |

*\*At least one of `name`, `category`, `protocol`, or `endpointConfig` must be provided.*

### 7. Expected Response
- **HTTP Status:** `200 OK` — `{ "success": true, "data": <BillerAdminResponseDto> }`.

### 8. Internal Business Logic
- Validates >= 1 mutable field → updates `billers` in transaction → audit bridge (`BILLER_UPDATED`).

### 9. Verification
- Status `200`, `data.name === "ElectroCo National Electricity"`, `data.code` unchanged (`"ELECTROCO"`).

### 10. Failure Scenarios
- **Sending only `rationale` or sending immutable `code`:** `400 VALIDATION_ERROR`.
- **Non-Admin role:** `403 FORBIDDEN`.
- **Missing biller:** `404 RESOURCE_NOT_FOUND`.

### 11. Next Request
- Proceed to **BIL-006 — Update Biller Status (Disable & Reactivate)**.

### 12. Manual Checklist
- [ ] Request executed.
- [ ] Status code verified (`200`).
- [ ] Response body verified.
- [ ] Database effects verified (`billers.name` updated).
- [ ] Cross-module effects verified (N/A).

---

## BIL-006 — Update Biller Status (Disable & Reactivate, Admin)

### 1. Overview
- **Module:** Biller Management (`BillersModule`) — `BillersController.updateBillerStatus` → `BillersService.updateBillerStatus`
- **Feature:** Non-Destructive Biller Deactivation / Reactivation (APR-03)
- **HTTP Method:** `PATCH`
- **Exact Endpoint:** `PATCH /api/v1/billers/:id/status`
- **Purpose:** Toggle biller status between `ACTIVE` and `DISABLED` (no `DELETE /billers/:id` endpoint exists).
- **Business Scenario:** Temporarily disable a biller during maintenance, verify customer access is rejected with `422 BILLER_DISABLED`, then reactivate it.

### 2. Prerequisites
- `adminAccessToken`, `billerId` (currently `ACTIVE`).

### 3. Postman Configuration
- **Collection:** `PayLink — Group 2 Biller Management (Ahmed)` | **Folder:** `Billers`
- **Requests:**
  1. `PATCH /api/v1/billers/:id/status — Disable Biller (Admin)`
  2. `PATCH /api/v1/billers/:id/status — Reactivate Biller (Admin)`

### 4. Authentication
- **Required:** Yes. **Role:** `ADMIN` only. Bearer `{{adminAccessToken}}`.

### 5. Request Details
- **Method:** `PATCH` | **URL:** `{{baseUrl}}/api/v1/billers/{{billerId}}/status` | **Headers:** `Content-Type: application/json`, `Authorization: Bearer {{adminAccessToken}}`
- **Body (Disable):**
  ```json
  {
    "status": "DISABLED",
    "rationale": "Temporarily disabled due to upstream maintenance"
  }
  ```
- **Body (Reactivate):**
  ```json
  {
    "status": "ACTIVE",
    "rationale": "Upstream maintenance completed and verified"
  }
  ```

### 6. Request Body Explanation (`UpdateBillerStatusDto`)

| Field | Type | Required? | Meaning | Validation | Example |
|---|---|---|---|---|---|
| `status` | `BillerStatus` | Yes | Target status (must differ from current) | `ACTIVE \| DISABLED` | `"DISABLED"` |
| `rationale` | `string` | Yes | Mandatory audit rationale | `@Length(3, 500)`, trimmed >= 3 | `"Temporarily disabled..."` |

### 7. Expected Response
- **HTTP Status:** `200 OK` — `{ "success": true, "data": <BillerAdminResponseDto with updated status> }`.

### 8. Internal Business Logic
- Rejects no-op transition (`existing.status === status` → `409 INVALID_STATE_TRANSITION`) → updates `billers.status` → audit bridge (`BILLER_DISABLED` / `BILLER_ACTIVATED`).

### 9. Verification
- After Disable: `data.status === "DISABLED"`; calling `GET /api/v1/billers/{{billerId}}` as Customer returns `422 BILLER_DISABLED`.
- After Reactivate: `data.status === "ACTIVE"`; Customer lookup returns `200 OK`.

### 10. Failure Scenarios
- **Disabling an already-disabled biller (or activating an active one):** `409 INVALID_STATE_TRANSITION`.
- **Missing/short `rationale`:** `400 VALIDATION_ERROR`.

### 11. Next Request
- Proceed to **BIL-007 — Inspect Biller Service Schemas** (after ensuring biller is reactivated!).

### 12. Manual Checklist
- [ ] Disable request executed (`DISABLED`).
- [ ] Customer `422 BILLER_DISABLED` verified while disabled.
- [ ] Reactivate request executed (`ACTIVE`).
- [ ] Database effects verified (`billers.status`).
- [ ] Cross-module effects verified.

---

## BIL-007 — Inspect Biller Service Schemas

### 1. Overview
- **Module:** Biller Management (`BillersModule`) — `BillersController.listServiceSchemas` → `BillersService.listServiceSchemasForRequester`
- **Feature:** Dynamic Input Form Metadata Inspection
- **HTTP Method:** `GET`
- **Exact Endpoint:** `GET /api/v1/billers/:id/schemas`
- **Purpose:** Retrieve all `BillerServiceSchema` field definitions for a biller so clients can render and validate inquiry forms dynamically.
- **Business Scenario:** Frontend/tester discovers required parameter names and regexes before calling `POST /api/v1/bill-inquiries`.

### 2. Prerequisites
- Active `billerId`, `accessToken`.

### 3. Postman Configuration
- **Collection:** `PayLink — Group 2 Biller Management (Ahmed)` | **Folder:** `Service Schemas` | **Request:** `GET /api/v1/billers/:id/schemas — Inspect Biller Service Schemas`.

### 4. Authentication
- **Required:** Yes. **Roles:** `CUSTOMER`, `AGENT`, `SUPPORT`, `ADMIN`. Inherits Bearer `{{accessToken}}`.

### 5. Request Details
- **Method:** `GET` | **URL:** `{{baseUrl}}/api/v1/billers/{{billerId}}/schemas`

### 6. Request Body Explanation (Path Parameters)
- `id`: positive integer string (`ParseBigIntPipe`).

### 7. Expected Response
- **HTTP Status:** `200 OK` — `{ "success": true, "data": [ BillerServiceSchemaResponseDto, ... ] }` (ordered `isRequired DESC, id ASC`).

### 8. Internal Business Logic
- Delegates to `getBillerByIdForRequester` (enforcing `404` and `422 BILLER_DISABLED` for non-Admin) and returns `biller.serviceSchemas`.

### 9. Verification
- Status `200`, array contains `meter_number` with `isRequired: true` and `validationRegex: "^[0-9]{8,12}$"`.

### 10. Failure Scenarios
- **Disabled biller (non-Admin):** `422 BILLER_DISABLED`.
- **Nonexistent biller:** `404 RESOURCE_NOT_FOUND`.

### 11. Next Request
- Proceed to **BIL-008 — Replace Biller Service Schemas (Admin)**.

### 12. Manual Checklist
- [ ] Request executed.
- [ ] Status code verified (`200`).
- [ ] Response body verified.
- [ ] Database effects verified (read-only).
- [ ] Cross-module effects verified (N/A).

---

## BIL-008 — Replace Biller Service Schemas (Admin)

### 1. Overview
- **Module:** Biller Management (`BillersModule`) — `BillersController.replaceServiceSchemas` → `BillersService.replaceServiceSchemas`
- **Feature:** Atomic Schema Set Replacement
- **HTTP Method:** `PUT`
- **Exact Endpoint:** `PUT /api/v1/billers/:id/schemas`
- **Purpose:** Atomically replace a biller's complete set of `biller_service_schemas` (deleting omitted fields and upserting included fields on `(billerId, fieldName)`).
- **Business Scenario:** Adding an optional `branch_code` field to `ELECTROCO`.

### 2. Prerequisites
- `adminAccessToken`, `billerId`.

### 3. Postman Configuration
- **Collection:** `PayLink — Group 2 Biller Management (Ahmed)` | **Folder:** `Service Schemas` | **Request:** `PUT /api/v1/billers/:id/schemas — Replace Biller Service Schemas (Admin)`.

### 4. Authentication
- **Required:** Yes. **Role:** `ADMIN` only. Bearer `{{adminAccessToken}}`.

### 5. Request Details
- **Method:** `PUT` | **URL:** `{{baseUrl}}/api/v1/billers/{{billerId}}/schemas` | **Headers:** `Content-Type: application/json`, `Authorization: Bearer {{adminAccessToken}}`
- **Body:**
  ```json
  {
    "serviceSchemas": [
      {
        "fieldName": "meter_number",
        "fieldLabel": "Electricity Meter Number",
        "fieldType": "string",
        "isRequired": true,
        "validationRegex": "^[0-9]{8,12}$"
      },
      {
        "fieldName": "branch_code",
        "fieldLabel": "Regional Branch Code",
        "fieldType": "string",
        "isRequired": false,
        "validationRegex": "^[A-Z0-9]{2,8}$"
      }
    ],
    "rationale": "Added optional regional branch code field"
  }
  ```

### 6. Request Body Explanation (`UpdateBillerServiceSchemasDto`)
- `serviceSchemas` (required, non-empty array of `BillerServiceSchemaFieldDto`; see `BIL-001` table).
- `rationale` (optional string, 3–500 chars).

### 7. Expected Response
- **HTTP Status:** `200 OK` — `{ "success": true, "data": <BillerAdminResponseDto with 2 serviceSchemas> }`.

### 8. Internal Business Logic
- Transaction: validates new schema list → deletes old rows whose `fieldName` is not in the new list → upserts each field → audit bridge (`BILLER_SCHEMAS_UPDATED`).

### 9. Verification
- Status `200`, `data.serviceSchemas.length === 2`.

### 10. Failure Scenarios
- **Empty array, duplicate `fieldName`, invalid regex:** `400 VALIDATION_ERROR`.
- **Non-Admin role:** `403 FORBIDDEN`.

### 11. Next Request
- **STOP & CONFIGURE FEE FIRST:** Execute **FEE-002 (`PUT /api/v1/fees`)** for `{{billerId}}` before running **INQ-001 (`POST /api/v1/bill-inquiries`)**, because live `FeesService` requires a `FeeConfiguration` row for the biller!

### 12. Manual Checklist
- [ ] Request executed.
- [ ] Status code verified (`200`).
- [ ] Response body verified (2 schemas).
- [ ] Database effects verified (`biller_service_schemas` updated).
- [ ] Cross-module effects verified (FeeConfiguration created before `INQ-001`).

---

## INQ-001 — Execute Bill Inquiry (Customer or Agent)

### 1. Overview
- **Module:** Biller Management (`BillInquiriesModule`) — [`bill-inquiries.controller.ts`](../../backend/src/modules/biller-management/bill-inquiries/bill-inquiries.controller.ts) (`BillInquiriesController.inquireBill`), [`bill-inquiries.service.ts`](../../backend/src/modules/biller-management/bill-inquiries/bill-inquiries.service.ts) (`BillInquiriesService.inquireBill`)
- **Feature:** Bill Balance Lookup + Live Fee Preview
- **HTTP Method:** `POST`
- **Exact Endpoint:** `POST /api/v1/bill-inquiries`
- **Purpose:** Validate dynamic biller parameters against `biller_service_schemas`, query the biller adapter (`MOCK` or live), calculate service fee via `FeesService`, and persist an `ACTIVE` `BillInquiry` with a 15-minute TTL (`expiresAt`).
- **Business Scenario:** Customer/Agent checks outstanding bill amount and total due before initiating payment.

### 2. Prerequisites
- Customer or Agent `accessToken`.
- Active `billerId` (`ELECTROCO` with `endpointConfig.mode === "MOCK"`).
- **Mandatory:** Active `FeeConfiguration` created for `billerId` via `PUT /api/v1/fees` (`FEE-002`, e.g., `FIXED` `2.50` EGP).

### 3. Postman Configuration
- **Collection:** `PayLink — Group 2 Biller Management (Ahmed)` | **Folder:** `Bill Inquiries` | **Request:** `POST /api/v1/bill-inquiries — Execute Bill Inquiry (Customer or Agent)`.

### 4. Authentication
- **Required:** Yes. **Roles:** `CUSTOMER`, `AGENT` (`SUPPORT` and `ADMIN` receive `403`). Inherits Bearer `{{accessToken}}`.

### 5. Request Details
- **Method:** `POST` | **URL:** `{{baseUrl}}/api/v1/bill-inquiries` | **Headers:** `Content-Type: application/json`, `Authorization: Bearer {{accessToken}}`
- **Body:**
  ```json
  {
    "billerId": "{{billerId}}",
    "billReference": "1234567890",
    "parameters": {
      "meter_number": "1234567890"
    }
  }
  ```

### 6. Request Body Explanation (`CreateBillInquiryDto`)

| Field | Type | Required? | Meaning | Validation | Example |
|---|---|---|---|---|---|
| `billerId` | `string` | Yes | Target biller ID | `/^[1-9]\d*$/` | `"1"` |
| `billReference` | `string` | Yes | Account / meter / phone number | `@Length(1, 128)`, non-blank after trim | `"1234567890"` |
| `parameters` | `object` | No* | Dynamic fields validated against biller's `serviceSchemas` | `@IsOptional()`, `@IsObject()`; must satisfy all `isRequired: true` fields and regexes; rejects undeclared keys | `{"meter_number":"1234567890"}` |

*\*Required in practice whenever the biller defines at least one `isRequired: true` schema field.*

### 7. Expected Response
- **HTTP Status:** `201 Created`
- **Constructed Illustration (assuming `mockOutstandingAmount: "350.00"` and `FIXED` fee `"2.50"`):**
  ```json
  {
    "success": true,
    "data": {
      "id": "1",
      "billerId": "1",
      "requestedByUserId": "2",
      "inquiryReference": "INQ-ELECTROC-1733778150000-A1B2C3D4E5F6",
      "billReference": "1234567890",
      "inquiryData": {
        "parameters": { "meter_number": "1234567890" },
        "providerData": {
          "source": "MOCK_ADAPTER",
          "provider": "ELECTROCO",
          "protocol": "REST_SYNC",
          "liveConnectivityVerified": false
        },
        "promoApplied": false,
        "feePreviewSource": "FEES_SERVICE"
      },
      "outstandingAmount": "350.00",
      "feeAmount": "2.50",
      "totalDue": "352.50",
      "status": "ACTIVE",
      "expiresAt": "2026-12-09T21:30:00.000Z",
      "createdAt": "2026-12-09T21:15:00.000Z",
      "updatedAt": "2026-12-09T21:15:00.000Z",
      "biller": {
        "id": "1",
        "code": "ELECTROCO",
        "name": "ElectroCo National Electricity",
        "category": "Electricity",
        "protocol": "REST_SYNC",
        "status": "ACTIVE"
      }
    }
  }
  ```

### 8. Internal Business Logic
- Loads biller + schemas (`404` / `422 BILLER_DISABLED`) → `BillerSchemaValidationService.validateInquiryParameters` (`400`) → `BillerAdapterFactory.resolveAdapter` (`501`) → `adapter.inquireBill` (on failure, persists a `FAILED` `bill_inquiries` row with `0.00` amounts and rethrows `504`/`502`/`503`/`422`) → `FeesService.calculateFeeBreakdown` (`404` if no fee config) → computes `totalDue = outstandingAmount + feeAmount` (enforced by DB CHECK `bill_inquiries_amounts_chk`) → computes `expiresAt = now + 900s` (or `BILL_INQUIRY_TTL_SECONDS`) → persists `ACTIVE` row.

### 9. Verification
- Status `201`, `totalDue === outstandingAmount + feeAmount`, `inquiryData.feePreviewSource === "FEES_SERVICE"`, `status === "ACTIVE"`.
- `inquiryId` and `inquiryReference` auto-saved in Group 2 collection variables.
- Run Postman negative requests:
  - `POST /api/v1/bill-inquiries — Negative Invalid Schema Input 400` (`meter_number: "INVALID"` → `400 VALIDATION_ERROR`).
  - `POST /api/v1/bill-inquiries — Negative Missing Biller 404` (`billerId: "999999999"` → `404 RESOURCE_NOT_FOUND`).

### 10. Failure Scenarios
- **No `FeeConfiguration` for biller:** `404 RESOURCE_NOT_FOUND` (`"No fee configuration found for biller <id>"`). Fix: run `PUT /api/v1/fees` first!
- **Disabled biller:** `422 BILLER_DISABLED`.
- **Invalid/missing/unknown schema field:** `400 VALIDATION_ERROR`.
- **Mock `TIMEOUT`/`UNAVAILABLE`/`REJECT`/`INVALID_RESPONSE`:** `504` / `502` / `422` / `502` AND persists a `FAILED` row in `bill_inquiries`.
- **Live mode without `baseUrl`:** `503 BILLER_UNAVAILABLE`.

### 11. Next Request
- Proceed to **INQ-002 — List Own Bill Inquiries**. Save `data.id` (`inquiryId`) and `data.inquiryReference` (`inquiryReference`).

### 12. Manual Checklist
- [ ] Request executed.
- [ ] Status code verified (`201`).
- [ ] Response body verified (`outstandingAmount`, `feeAmount`, `totalDue`, `expiresAt`).
- [ ] Database effects verified (`bill_inquiries` row inserted with `status='ACTIVE'`).
- [ ] Cross-module effects verified (`BillInquiriesService` → `FeesService`).

---

## INQ-002 — List Own Bill Inquiries

### 1. Overview
- **Module:** Biller Management (`BillInquiriesModule`) — `BillInquiriesController.listMyInquiries` → `BillInquiriesService.listMyInquiries`
- **Feature:** Paginated Own Inquiry History
- **HTTP Method:** `GET`
- **Exact Endpoint:** `GET /api/v1/bill-inquiries/me`
- **Purpose:** List authenticated Customer/Agent's inquiries (`createdAt DESC, id DESC`), filterable by `billerId` and `status`.
- **Business Scenario:** User views recent bill inquiries.

### 2. Prerequisites
- Customer/Agent `accessToken`; at least one inquiry (`INQ-001`).

### 3. Postman Configuration
- **Collection:** `PayLink — Group 2 Biller Management (Ahmed)` | **Folder:** `Bill Inquiries` | **Request:** `GET /api/v1/bill-inquiries/me — List Own Bill Inquiries`.

### 4. Authentication
- **Required:** Yes. **Roles:** `CUSTOMER`, `AGENT`. Inherits Bearer `{{accessToken}}`.

### 5. Request Details
- **Method:** `GET` | **URL:** `{{baseUrl}}/api/v1/bill-inquiries/me?page=1&limit=20` (optional `&billerId={{billerId}}&status=ACTIVE`)

### 6. Request Body Explanation (Query Parameters — `ListBillInquiriesQueryDto`)
- `page` (int >= 1, default `1`), `limit` (int 1..100, default `20`), `billerId` (`/^[1-9]\d*$/`), `status` (`ACTIVE | CONSUMED | EXPIRED | FAILED`).
- *Known nuance:* Expired rows that remain `ACTIVE` in DB until touched match `?status=ACTIVE` in SQL, then serialize with `status: "EXPIRED"` in JSON.

### 7. Expected Response
- **HTTP Status:** `200 OK` — Paginated `BillInquiryResponseDto[]`.

### 8. Internal Business Logic
- Queries `bill_inquiries` scoped strictly to `requestedByUserId = requester.userId`; computes lazy read-time expiration in `toResponseDto`.

### 9. Verification
- Status `200`, `{{inquiryId}}` appears in `data`.

### 10. Failure Scenarios
- **Admin/Support token:** `403 FORBIDDEN`.

### 11. Next Request
- Proceed to **INQ-003 — Get Bill Inquiry By ID**.

### 12. Manual Checklist
- [ ] Request executed.
- [ ] Status code verified (`200`).
- [ ] Response body verified.
- [ ] Database effects verified (read-only).
- [ ] Cross-module effects verified (N/A).

---

## INQ-003 — Get Bill Inquiry By ID

### 1. Overview
- **Module:** Biller Management (`BillInquiriesModule`) — `BillInquiriesController.getInquiryById` → `BillInquiriesService.getInquiryByIdForRequester`
- **Feature:** Ownership-Enforced Inquiry Retrieval
- **HTTP Method:** `GET`
- **Exact Endpoint:** `GET /api/v1/bill-inquiries/:id`
- **Purpose:** Retrieve one bill inquiry by numeric ID (`CUSTOMER`/`AGENT` own only; `SUPPORT`/`ADMIN` any).
- **Business Scenario:** Reviewing inquiry details or verifying IDOR enforcement.

### 2. Prerequisites
- `inquiryId` saved from `INQ-001`, `accessToken`.

### 3. Postman Configuration
- **Collection:** `PayLink — Group 2 Biller Management (Ahmed)` | **Folder:** `Bill Inquiries` | **Request:** `GET /api/v1/bill-inquiries/:id — Get Bill Inquiry By ID`.

### 4. Authentication
- **Required:** Yes. **Roles:** `CUSTOMER`, `AGENT` (owner only), `SUPPORT`, `ADMIN`.

### 5. Request Details
- **Method:** `GET` | **URL:** `{{baseUrl}}/api/v1/bill-inquiries/{{inquiryId}}`

### 6. Request Body Explanation (Path Parameters)
- `id`: positive integer string (`ParseBigIntPipe`).

### 7. Expected Response
- **HTTP Status:** `200 OK` — `{ "success": true, "data": <BillInquiryResponseDto> }`.

### 8. Internal Business Logic
- Loads inquiry (`404`) → enforces ownership for `CUSTOMER`/`AGENT` (`403 FORBIDDEN`) → applies lazy expiration check in DTO.

### 9. Verification
- Status `200`, `data.id === {{inquiryId}}`.

### 10. Failure Scenarios
- **Another customer's token:** `403 FORBIDDEN`.
- **Nonexistent ID:** `404 RESOURCE_NOT_FOUND`.

### 11. Next Request
- Proceed to **INQ-004 — Get Bill Inquiry By Reference**.

### 12. Manual Checklist
- [ ] Request executed.
- [ ] Status code verified (`200`).
- [ ] Response body verified.
- [ ] Database effects verified (read-only).
- [ ] Cross-module effects verified (ownership enforced).

---

## INQ-004 — Get Bill Inquiry By Reference

### 1. Overview
- **Module:** Biller Management (`BillInquiriesModule`) — `BillInquiriesController.getInquiryByReference` → `BillInquiriesService.getInquiryByReferenceForRequester`
- **Feature:** Lookup Inquiry by Unique `inquiryReference`
- **HTTP Method:** `GET`
- **Exact Endpoint:** `GET /api/v1/bill-inquiries/reference/:inquiryReference`
- **Purpose:** Retrieve a single bill inquiry by its unique string reference (`INQ-...`).
- **Business Scenario:** Support or customer looks up an inquiry using the displayed reference code.

### 2. Prerequisites
- `inquiryReference` saved from `INQ-001`, `accessToken`.

### 3. Postman Configuration
- **Collection:** `PayLink — Group 2 Biller Management (Ahmed)` | **Folder:** `Bill Inquiries` | **Request:** `GET /api/v1/bill-inquiries/reference/:inquiryReference — Get Bill Inquiry By Reference`.

### 4. Authentication
- **Required:** Yes. **Roles:** `CUSTOMER`, `AGENT` (owner only), `SUPPORT`, `ADMIN`.

### 5. Request Details
- **Method:** `GET` | **URL:** `{{baseUrl}}/api/v1/bill-inquiries/reference/{{inquiryReference}}`

### 6. Request Body Explanation (Path Parameters)
- `inquiryReference`: trimmed unique reference string (e.g., `INQ-ELECTROC-...`).

### 7. Expected Response
- **HTTP Status:** `200 OK` — `{ "success": true, "data": <BillInquiryResponseDto> }`.

### 8. Internal Business Logic
- Queries unique `bill_inquiries.inquiry_reference` (`404`) → enforces ownership (`403`) → maps to DTO.

### 9. Verification
- Status `200`, `data.inquiryReference === {{inquiryReference}}`.

### 10. Failure Scenarios
- **Unknown reference:** `404 RESOURCE_NOT_FOUND`.
- **Cross-user customer access:** `403 FORBIDDEN`.

### 11. Next Request
- Proceed to **PART 5 — Wallet and Financial** (`WAL-001`).

### 12. Manual Checklist
- [ ] Request executed.
- [ ] Status code verified (`200`).
- [ ] Response body verified.
- [ ] Database effects verified (read-only).
- [ ] Cross-module effects verified (N/A).

---

# PART 5 — WALLET AND FINANCIAL

## Financial & Accounting Model (Extracted Directly from Source Code)

### 1. Balance Derivation Model (Zero Stored Balance Columns)
- **Source:** [`backend/src/modules/wallet-financial/ledger/ledger.service.ts`](../../backend/src/modules/wallet-financial/ledger/ledger.service.ts) (`computeWalletBalance`, `computeSignedDelta`).
- The `wallets` table stores **NO balance column**. Every wallet (`EGP`) has two independent `LedgerAccount` rows (`accountType = LIABILITY`, `normalSide = CREDIT`):
  1. `WALLET_<walletId>_AVAILABLE` (`balanceBucket = AVAILABLE`)
  2. `WALLET_<walletId>_HELD` (`balanceBucket = HELD`)
- **Derived Balance Fields Returned by API (`DerivedWalletBalance`):** `availableBalance` and `heldBalance` (strings formatted to 2dp `ROUND_HALF_UP`). **There is NO `totalBalance` field.**
- **Exact Formula** (aggregating ONLY `ledger_entries` linked to `journal_transactions` where `status = 'POSTED'`):
  - `availableBalance = SUM(CREDIT on AVAILABLE) - SUM(DEBIT on AVAILABLE)`
  - `heldBalance = SUM(CREDIT on HELD) - SUM(DEBIT on HELD)`

### 2. System Ledger Accounts (`balanceBucket = SYSTEM`, `walletId = NULL`)
Lazily created by `LedgerService.ensureSystemLedgerAccount`:
- `SYS_EXTERNAL_CARD_CLEARING` (`CLEARING`, normal `DEBIT`)
- `SYS_BILLER_SETTLEMENT_CLEARING` (`CLEARING`, normal `CREDIT`)
- `SYS_FEE_REVENUE` (`REVENUE`, normal `CREDIT`)
- `SYS_AGENT_COMMISSION_EXPENSE` (`EXPENSE`, normal `DEBIT`)
- `SYS_REFUND_EXPENSE` (`EXPENSE`, normal `DEBIT`)

### 3. Double-Entry Posting Matrix (All `JournalTransactionType` Values)

| Transaction Type | Source FK | DEBIT Account(s) | CREDIT Account(s) |
|---|---|---|---|
| `TOP_UP_CARD` | `walletFundingTransactionId` | `SYS_EXTERNAL_CARD_CLEARING` (`amount`) | `WALLET_<user>_AVAILABLE` (`amount`) |
| `TOP_UP_AGENT_CASH` | `walletFundingTransactionId` | `WALLET_<agent>_AVAILABLE` (`amount`) | `WALLET_<customer>_AVAILABLE` (`amount`) |
| `PAYMENT_HOLD` | `paymentId` | `WALLET_<payer>_AVAILABLE` (`totalAmount`) | `WALLET_<payer>_HELD` (`totalAmount`) |
| `PAYMENT_SETTLEMENT` | `paymentId` | `WALLET_<payer>_HELD` (`billAmount + serviceFee`) | `SYS_BILLER_SETTLEMENT_CLEARING` (`billAmount`) + `SYS_FEE_REVENUE` (`serviceFee`, if `> 0`) |
| `PAYMENT_HOLD_RELEASE` | `paymentId` | `WALLET_<payer>_HELD` (`totalAmount`) | `WALLET_<payer>_AVAILABLE` (`totalAmount`) |
| `FEE_INCOME` | *(Not posted separately)* | *Enum exists in schema; fee revenue is credited inside the 3-line `PAYMENT_SETTLEMENT` journal.* | — |
| `AGENT_COMMISSION` | `paymentId` (separate journal `${ref}-COMM`) | `SYS_AGENT_COMMISSION_EXPENSE` (`agentCommission`) | `WALLET_<agent>_AVAILABLE` (`agentCommission`) |
| `DISPUTE_REFUND` | `refundTransactionId` | `SYS_BILLER_SETTLEMENT_CLEARING` (or `SYS_REFUND_EXPENSE`) (`billAmount`) | `WALLET_<payer>_AVAILABLE` (`billAmount`) |

### 4. Fee Strategies & Agent Commission Formula
- **Source:** [`fees.service.ts`](../../backend/src/modules/wallet-financial/fees/fees.service.ts), [`fee-strategies.ts`](../../backend/src/modules/wallet-financial/fees/strategies/fee-strategies.ts).
- **`FIXED`:** `serviceFee = fixedAmount`.
- **`PERCENTAGE`:** `computed = ROUND_HALF_UP(billAmount * percentageRate / 100, 2)`; `serviceFee = max(computed, minFee)` if `minFee` set.
- **`TIERED`:** `serviceFee = (billAmount <= tierThreshold) ? tierLowFee : tierHighFee`.
- **Promotion Override:** Active `promotions` row (`isPromoActive = true`, `promoStartsAt <= now < promoEndsAt`) overrides strategy with `promoFeeOverride` (`promoApplied = true`).
- **Agent Commission:** If `isAgentAssisted === true` and `serviceFee > 0`, `agentCommission = ROUND_HALF_UP(serviceFee * 40.00 / 100, 2)` (40% of `serviceFee`; `0.00` during 0-fee promotions). Never added to customer's `totalAmount` (`totalAmount = billAmount + serviceFee`).

### 5. Reconciliation Status
- **NOT IMPLEMENTED:** `ReconciliationModule` has **no controller and zero HTTP endpoints**; `ReconciliationService` methods throw `NotImplementedException`. Postman's `Reconciliation` folder is empty.

---

## WAL-001 — Get Own Wallet & Derived Balances

### 1. Overview
- **Module:** Wallet & Financial (`WalletsModule`) — [`wallets.controller.ts`](../../backend/src/modules/wallet-financial/wallets/wallets.controller.ts) (`WalletsController.getOwnWallet`), [`wallets.service.ts`](../../backend/src/modules/wallet-financial/wallets/wallets.service.ts) (`WalletsService.getOwnWalletDetails`)
- **Feature:** Derived Wallet Balance Inspection
- **HTTP Method:** `GET`
- **Exact Endpoint:** `GET /api/v1/wallets/me`
- **Purpose:** Retrieve the authenticated Customer/Agent's wallet, `availableBalance`, `heldBalance`, and `AVAILABLE`/`HELD` ledger accounts.
- **Business Scenario:** Checking starting balance (`0.00` / `0.00`) before funding or payment.

### 2. Prerequisites
- Customer (or Agent) `accessToken`.

### 3. Postman Configuration
- **Collection:** `PayLink — Group 3 Wallet & Financial (Mohammed)` (`paylink-wallet-financial`) | **Folder:** `Wallets` | **Request:** `GET /api/v1/wallets/me — Get Own Wallet & Derived Balances`.

### 4. Authentication
- **Required:** Yes. **Roles:** `CUSTOMER`, `AGENT` (`SUPPORT`/`ADMIN` get `403`). Bearer `{{accessToken}}`.

### 5. Request Details
- **Method:** `GET` | **URL:** `{{baseUrl}}/api/v1/wallets/me`

### 6. Request Body Explanation
- Not applicable (`GET` request).

### 7. Expected Response
- **HTTP Status:** `200 OK`
- **Constructed Illustration (`WalletDetailsDto`):**
  ```json
  {
    "success": true,
    "data": {
      "id": "1",
      "userId": "2",
      "currency": "EGP",
      "availableBalance": "0.00",
      "heldBalance": "0.00",
      "ledgerAccounts": [
        {
          "id": "1",
          "walletId": "1",
          "accountCode": "WALLET_1_AVAILABLE",
          "accountType": "LIABILITY",
          "normalSide": "CREDIT",
          "currency": "EGP",
          "balanceBucket": "AVAILABLE"
        },
        {
          "id": "2",
          "walletId": "1",
          "accountCode": "WALLET_1_HELD",
          "accountType": "LIABILITY",
          "normalSide": "CREDIT",
          "currency": "EGP",
          "balanceBucket": "HELD"
        }
      ],
      "createdAt": "2026-12-09T21:05:00.000Z",
      "updatedAt": "2026-12-09T21:05:00.000Z"
    }
  }
  ```

### 8. Internal Business Logic
- Resolves wallet by `actor.userId` → `LedgerService.getWalletLedgerAccounts` (self-heals missing `AVAILABLE`/`HELD` accounts if needed) → `LedgerService.computeWalletBalance` via `groupBy` on `POSTED` `ledger_entries`.

### 9. Verification
- Status `200`, `currency === "EGP"`, `ledgerAccounts` has both `AVAILABLE` and `HELD`, `walletId` auto-saved to Group 3 collection variable.
- Also run Postman negative request `GET /api/v1/wallets/me — Negative Unauthenticated 401`.

### 10. Failure Scenarios
- **Unauthenticated:** `401 UNAUTHORIZED`.
- **Admin/Support token:** `403 FORBIDDEN`.
- **User with no wallet row:** `404 RESOURCE_NOT_FOUND`.

### 11. Next Request
- Proceed to **WAL-002 — Simulated Card Top-Up (Approved)**. Save `data.id` (`walletId`).

### 12. Manual Checklist
- [ ] Request executed.
- [ ] Status code verified (`200`).
- [ ] Response body verified (`availableBalance`, `heldBalance`, 2 `ledgerAccounts`).
- [ ] Database effects verified (read-only).
- [ ] Cross-module effects verified (wallet provisioned by Group 1 readable by Group 3).

---

## WAL-002 — Simulated Card Top-Up (Approved)

### 1. Overview
- **Module:** Wallet & Financial (`WalletsModule`) — `WalletsController.topUpBySimulatedCard` → `WalletsService.topUpBySimulatedCard` + [`mock-card-gateway.util.ts`](../../backend/src/modules/wallet-financial/wallets/utils/mock-card-gateway.util.ts)
- **Feature:** Idempotent Simulated Card Wallet Funding + Double-Entry `TOP_UP_CARD` Journal
- **HTTP Method:** `POST`
- **Exact Endpoint:** `POST /api/v1/wallets/me/top-ups/card`
- **Purpose:** Fund the authenticated Customer or Agent's EGP wallet (`5.00..10000.00` EGP) via the deterministic mock card processor.
- **Business Scenario:** Funding Customer wallet with `500.00` EGP (and later funding Agent wallet for cash top-up tests).

### 2. Prerequisites
- Customer or Agent `accessToken` (`ACTIVE` or `VELOCITY_BLOCKED`; not `MANUALLY_BLOCKED`/`DEACTIVATED`).

### 3. Postman Configuration
- **Collection:** `PayLink — Group 3 Wallet & Financial (Mohammed)` | **Folder:** `Funding` | **Request:** `POST /api/v1/wallets/me/top-ups/card — Simulated Card Top-Up (Approved)`.

### 4. Authentication
- **Required:** Yes. **Roles:** `CUSTOMER`, `AGENT`. Bearer `{{accessToken}}`.

### 5. Request Details
- **Method:** `POST` | **URL:** `{{baseUrl}}/api/v1/wallets/me/top-ups/card`
- **Headers:** `Content-Type: application/json`, `Authorization: Bearer {{accessToken}}`, `Idempotency-Key: card-topup-{{$guid}}` (required, 1–128 chars)
- **Body:**
  ```json
  {
    "amount": "500.00",
    "cardPan": "4111-1111-1111-1111",
    "expiryMonth": 12,
    "expiryYear": 2030,
    "cvv": "123"
  }
  ```

### 6. Request Body Explanation (`SimulatedCardTopUpDto`)

| Field | Type | Required? | Meaning | Validation | Example |
|---|---|---|---|---|---|
| `amount` | `string` | Yes | Funding amount in EGP | `/^\d{1,16}(\.\d{1,2})?$/`, bounds `5.00..10000.00` (`422 LIMIT_EXCEEDED` outside bounds) | `"500.00"` |
| `cardPan` | `string` | Yes | 16-digit Luhn card PAN (hyphens/spaces stripped) | `@Length(13, 19)`, normalized 16 digits + Luhn valid. **`4000-0000-0000-0002` deterministically declines (`422`)**; all other valid PANs approve. Never stored. | `"4111-1111-1111-1111"` |
| `expiryMonth` | `number` | Yes | Card expiry month | `@IsInt()`, `1..12` | `12` |
| `expiryYear` | `number` | Yes | Card expiry year (UTC not expired) | `@IsInt()`, `2025..2099` | `2030` |
| `cvv` | `string` | Yes | Security code (never stored) | `/^\d{3,4}$/` | `"123"` |

### 7. Expected Response
- **HTTP Status:** `200 OK` (`@HttpCode(HttpStatus.OK)`)
- **Constructed Illustration (`WalletFundingResultDto`):**
  ```json
  {
    "success": true,
    "data": {
      "funding": {
        "id": "1",
        "walletId": "1",
        "sourceWalletId": null,
        "initiatedByUserId": "2",
        "referenceNumber": "FND-CARD-A1B2C3D4E5F601",
        "idempotencyKey": "card-topup-...",
        "transactionType": "SIMULATED_CARD",
        "amount": "500.00",
        "status": "COMPLETED",
        "externalReference": "MOCK-CARD-AUTH-1A2B3C4D5E6F",
        "completedAt": "2026-12-09T21:20:00.000Z",
        "createdAt": "2026-12-09T21:20:00.000Z",
        "updatedAt": "2026-12-09T21:20:00.000Z"
      },
      "journalReferenceNumber": "JRN-FND-CARD-A1B2C3D4E5F601",
      "walletBalance": {
        "walletId": "1",
        "currency": "EGP",
        "availableBalance": "500.00",
        "heldBalance": "0.00"
      },
      "idempotentReplay": false
    }
  }
  ```

### 8. Internal Business Logic
- Validates `Idempotency-Key`, amount bounds, card Luhn/expiry, account eligibility → checks idempotency (`COMPLETED` replays with `idempotentReplay: true`; parameter mismatch → `409 DUPLICATE_IDEMPOTENCY_KEY`; prior `FAILED` → `422`) → ACID transaction: inserts `wallet_funding_transactions` (`INITIATED`) → calls `authorizeSimulatedCard`:
  - **Approved:** posts balanced `TOP_UP_CARD` journal (`DEBIT SYS_EXTERNAL_CARD_CLEARING 500.00`, `CREDIT WALLET_<id>_AVAILABLE 500.00`) → updates funding to `COMPLETED` → recomputes balance → audit & notification bridges.
  - **Declined (`4000-0000-0000-0002`):** updates funding to `FAILED` (`MOCK-CARD-DECLINED-...`), **commits** with ZERO ledger entries, then throws `422 VALIDATION_ERROR`.

### 9. Verification
- Status `200`, `walletBalance.availableBalance` increased by `500.00`, `heldBalance` unchanged.
- Re-send with the **exact same** `Idempotency-Key` and body → `200 OK`, `idempotentReplay: true`, balance NOT double-credited.
- Run Postman negative requests:
  - `POST /api/v1/wallets/me/top-ups/card — Negative Card Declined 422` (`4000-0000-0000-0002` → `422`; verify `FAILED` row appears in `WAL-003` with zero balance change).
  - `POST /api/v1/wallets/me/top-ups/card — Negative Out-Of-Bounds Amount 422` (`"4.99"` → `422 LIMIT_EXCEEDED`).

### 10. Failure Scenarios
- **Missing `Idempotency-Key`, invalid Luhn PAN, expired card, bad CVV:** `400 VALIDATION_ERROR`.
- **Amount `< 5.00` or `> 10000.00`:** `422 LIMIT_EXCEEDED`.
- **Declined card (`4000-0000-0000-0002`):** `422 VALIDATION_ERROR`.
- **Reused `Idempotency-Key` with different amount:** `409 DUPLICATE_IDEMPOTENCY_KEY`.
- **Manually blocked account:** `403 ACCOUNT_BLOCKED`.

### 11. Next Request
- Proceed to **WAL-003 — List Own Funding Transactions**.

### 12. Manual Checklist
- [ ] Approved top-up executed (`200`, balance +500.00).
- [ ] Idempotent replay tested (`idempotentReplay: true`, no double credit).
- [ ] Declined card (`422`) and out-of-bounds (`422`) negatives verified.
- [ ] Database effects verified (`wallet_funding_transactions`, `journal_transactions`, 2 balanced `ledger_entries`).
- [ ] Cross-module effects verified (PAN/CVV absent from DB and logs).

---

## WAL-003 — List Own Funding Transactions

### 1. Overview
- **Module:** Wallet & Financial (`WalletsModule`) — `WalletsController.listOwnFundingTransactions` → `WalletsService.listOwnFundingTransactions`
- **Feature:** Funding History (Both Inbound and Agent Outbound)
- **HTTP Method:** `GET`
- **Exact Endpoint:** `GET /api/v1/wallets/me/fundings`
- **Purpose:** List paginated `WalletFundingTransaction` rows where `walletId == ownWalletId OR sourceWalletId == ownWalletId`.
- **Business Scenario:** Customer/Agent audits completed and failed funding attempts.

### 2. Prerequisites
- Customer/Agent `accessToken`; at least one funding attempt (`WAL-002`).

### 3. Postman Configuration
- **Collection:** `PayLink — Group 3 Wallet & Financial (Mohammed)` | **Folder:** `Funding` | **Request:** `GET /api/v1/wallets/me/fundings — List Own Funding Transactions`.

### 4. Authentication
- **Required:** Yes. **Roles:** `CUSTOMER`, `AGENT`. Bearer `{{accessToken}}`.

### 5. Request Details
- **Method:** `GET` | **URL:** `{{baseUrl}}/api/v1/wallets/me/fundings?page=1&limit=20` (optional `&transactionType=SIMULATED_CARD&status=COMPLETED`)

### 6. Request Body Explanation (Query Parameters — `ListWalletFundingsQueryDto`)
- `page` (default 1), `limit` (default 20, max 100), `transactionType` (`SIMULATED_CARD | AGENT_CASH`), `status` (`INITIATED | COMPLETED | FAILED`).

### 7. Expected Response
- **HTTP Status:** `200 OK` — Paginated `WalletFundingResponseDto[]` ordered `createdAt DESC, id DESC`.

### 8. Internal Business Logic
- Queries `wallet_funding_transactions` matching `walletId` or `sourceWalletId` for the caller's wallet.

### 9. Verification
- Status `200`, shows both `COMPLETED` top-up and `FAILED` declined attempt (if negative test ran).

### 10. Failure Scenarios
- **Invalid filter enum:** `400 VALIDATION_ERROR`.
- **Admin/Support token:** `403 FORBIDDEN`.

### 11. Next Request
- Proceed to **WAL-004 — List Own Ledger History**.

### 12. Manual Checklist
- [ ] Request executed.
- [ ] Status code verified (`200`).
- [ ] Response body verified.
- [ ] Database effects verified (read-only).
- [ ] Cross-module effects verified (N/A).

---

## WAL-004 — List Own Ledger History

### 1. Overview
- **Module:** Wallet & Financial (`WalletsModule`) — `WalletsController.listOwnWalletTransactions` → `WalletsService.listOwnWalletTransactions` → `LedgerService.listWalletEntries`
- **Feature:** Wallet Double-Entry Statement
- **HTTP Method:** `GET`
- **Exact Endpoint:** `GET /api/v1/wallets/me/transactions`
- **Purpose:** Return paginated ledger entries posted to the caller's `AVAILABLE` and `HELD` ledger accounts.
- **Business Scenario:** Customer verifies the `CREDIT 500.00` `TOP_UP_CARD` ledger line.

### 2. Prerequisites
- Customer/Agent `accessToken`, at least one posted journal (`WAL-002`).

### 3. Postman Configuration
- **Collection:** `PayLink — Group 3 Wallet & Financial (Mohammed)` | **Folder:** `Wallets` | **Request:** `GET /api/v1/wallets/me/transactions — List Own Ledger History`.

### 4. Authentication
- **Required:** Yes. **Roles:** `CUSTOMER`, `AGENT`. Bearer `{{accessToken}}`.

### 5. Request Details
- **Method:** `GET` | **URL:** `{{baseUrl}}/api/v1/wallets/me/transactions?page=1&limit=20` (optional `&balanceBucket=AVAILABLE&transactionType=TOP_UP_CARD`)

### 6. Request Body Explanation (Query Parameters — `ListLedgerEntriesQueryDto`)
- `page` (default 1), `limit` (1..100, default 20), `balanceBucket` (`AVAILABLE | HELD | SYSTEM`), `transactionType` (`JournalTransactionType`).

### 7. Expected Response
- **HTTP Status:** `200 OK` — Paginated `WalletLedgerEntryView[]` (`entryId`, `journalTransactionId`, `referenceNumber`, `transactionType`, `journalStatus`, `description`, `ledgerAccountId`, `accountCode`, `balanceBucket`, `entrySide`, `amount`, `currency`, `walletFundingTransactionId`, `paymentId`, `refundTransactionId`, `createdAt`).

### 8. Internal Business Logic
- Fetches caller's wallet ledger account IDs and paginates joined `ledger_entries` + `journal_transactions` ordered `createdAt DESC, id DESC`.

### 9. Verification
- Status `200`, latest entry shows `entrySide: "CREDIT"`, `balanceBucket: "AVAILABLE"`, `transactionType: "TOP_UP_CARD"`, `amount: "500.00"`, `currency: "EGP"`.

### 10. Failure Scenarios
- **Invalid query enum:** `400 VALIDATION_ERROR`.

### 11. Next Request
- Proceed to **WAL-005 — Get Wallet By ID**.

### 12. Manual Checklist
- [ ] Request executed.
- [ ] Status code verified (`200`).
- [ ] Response body verified (`CREDIT`, `AVAILABLE`, `500.00`).
- [ ] Database effects verified (matches `ledger_entries`).
- [ ] Cross-module effects verified (N/A).

---

## WAL-005 — Get Wallet By ID

### 1. Overview
- **Module:** Wallet & Financial (`WalletsModule`) — `WalletsController.getWalletById` → `WalletsService.getWalletByIdForRequester`
- **Feature:** Ownership/Role-Enforced Wallet Inspection
- **HTTP Method:** `GET`
- **Exact Endpoint:** `GET /api/v1/wallets/:id`
- **Purpose:** Inspect a wallet by ID (`CUSTOMER`/`AGENT` own wallet only; `SUPPORT`/`ADMIN` any wallet, including deactivated users' wallets).
- **Business Scenario:** Anti-IDOR verification and Admin/Support balance inspection.

### 2. Prerequisites
- `walletId` saved by `WAL-001`, `accessToken` (or `adminAccessToken`).

### 3. Postman Configuration
- **Collection:** `PayLink — Group 3 Wallet & Financial (Mohammed)` | **Folder:** `Wallets` | **Request:** `GET /api/v1/wallets/:id — Get Wallet By ID (Owner or Support/Admin)`.

### 4. Authentication
- **Required:** Yes. **Roles:** `CUSTOMER`, `AGENT` (owner only), `SUPPORT`, `ADMIN`.

### 5. Request Details
- **Method:** `GET` | **URL:** `{{baseUrl}}/api/v1/wallets/{{walletId}}`

### 6. Request Body Explanation (Path Parameters)
- `id`: positive integer string (`ParseBigIntPipe`).

### 7. Expected Response
- **HTTP Status:** `200 OK` — `{ "success": true, "data": <WalletDetailsDto> }`.

### 8. Internal Business Logic
- Loads wallet (`404`) → verifies `SUPPORT || ADMIN || wallet.userId === requester.userId` (`403 FORBIDDEN`) → computes derived balances.

### 9. Verification
- Status `200`, `data.id === {{walletId}}`, `availableBalance` matches `WAL-001`/`WAL-002`. Test with another user's wallet ID as Customer → `403 FORBIDDEN`.

### 10. Failure Scenarios
- **Customer accessing another wallet:** `403 FORBIDDEN`.
- **Nonexistent wallet:** `404 RESOURCE_NOT_FOUND`.
- **Non-numeric ID:** `400 VALIDATION_ERROR`.

### 11. Next Request
- Proceed to **WAL-006 — Get Wallet Ledger History By ID**.

### 12. Manual Checklist
- [ ] Request executed.
- [ ] Status code verified (`200`).
- [ ] Response body verified.
- [ ] Database effects verified (read-only).
- [ ] Cross-module effects verified (IDOR enforced).

---

## WAL-006 — Get Wallet Ledger History By ID

### 1. Overview
- **Module:** Wallet & Financial (`WalletsModule`) — `WalletsController.getWalletTransactionsById` → `WalletsService.getWalletTransactionsForRequester`
- **Feature:** Ownership/Role-Enforced Ledger History Lookup
- **HTTP Method:** `GET`
- **Exact Endpoint:** `GET /api/v1/wallets/:id/transactions`
- **Purpose:** View paginated double-entry ledger history for a specific wallet ID.
- **Business Scenario:** Support/Admin investigates a customer's wallet activity.

### 2. Prerequisites
- `walletId`, `accessToken` (owner) or `adminAccessToken`.

### 3. Postman Configuration
- **Collection:** `PayLink — Group 3 Wallet & Financial (Mohammed)` | **Folder:** `Wallets` | **Request:** `GET /api/v1/wallets/:id/transactions — Get Wallet Ledger History By ID`.

### 4. Authentication
- **Required:** Yes. **Roles:** `CUSTOMER`, `AGENT` (owner only), `SUPPORT`, `ADMIN`.

### 5. Request Details
- **Method:** `GET` | **URL:** `{{baseUrl}}/api/v1/wallets/{{walletId}}/transactions?page=1&limit=20`

### 6. Request Body Explanation
- Path `id` (`ParseBigIntPipe`); Query `ListLedgerEntriesQueryDto` (`page`, `limit`, `balanceBucket?`, `transactionType?`).

### 7. Expected Response
- **HTTP Status:** `200 OK` — Paginated `WalletLedgerEntryView[]`.

### 8. Internal Business Logic
- Same ownership guard as `WAL-005`, then delegates to `LedgerService.listWalletEntries`.

### 9. Verification
- Status `200`, entries match `WAL-004`.

### 10. Failure Scenarios
- **Cross-user customer access:** `403 FORBIDDEN`; **Missing wallet:** `404 RESOURCE_NOT_FOUND`.

### 11. Next Request
- Proceed to **WAL-007 — Agent Cash Deposit Top-Up**.

### 12. Manual Checklist
- [ ] Request executed.
- [ ] Status code verified (`200`).
- [ ] Response body verified.
- [ ] Database effects verified (read-only).
- [ ] Cross-module effects verified (N/A).

---

## WAL-007 — Agent Cash Deposit Top-Up

### 1. Overview
- **Module:** Wallet & Financial (`WalletsModule`) — `WalletsController.topUpByAgentCash` → `WalletsService.topUpByAgentCash`
- **Feature:** Closed-Loop Agent-to-Customer Cash Deposit Transfer (`TOP_UP_AGENT_CASH`)
- **HTTP Method:** `POST`
- **Exact Endpoint:** `POST /api/v1/wallets/agent/cash-top-up`
- **Purpose:** Atomically debit an `AGENT`'s `AVAILABLE` balance and credit a `CUSTOMER`'s `AVAILABLE` balance for an in-person cash deposit (`5.00..10000.00` EGP, zero commission).
- **Business Scenario:** Customer hands 250.00 EGP cash to a Retail Agent; Agent transfers 250.00 EGP from Agent wallet to Customer wallet.

### 2. Prerequisites
- Provisioned `AGENT` account logged in, with JWT pasted into Group 3 collection variable `agentAccessToken`.
- Agent wallet pre-funded with `>= 250.00` EGP (run `WAL-002` using Agent's token first!).
- Target `CUSTOMER` phone number set in Group 3 collection variable `targetCustomerPhone` (must be `ACTIVE` or `VELOCITY_BLOCKED`).

### 3. Postman Configuration
- **Collection:** `PayLink — Group 3 Wallet & Financial (Mohammed)` | **Folder:** `Agent Wallet` | **Request:** `POST /api/v1/wallets/agent/cash-top-up — Agent Cash Deposit Top-Up`.

### 4. Authentication
- **Required:** Yes. **Role:** `AGENT` only. Bearer `{{agentAccessToken}}`.

### 5. Request Details
- **Method:** `POST` | **URL:** `{{baseUrl}}/api/v1/wallets/agent/cash-top-up`
- **Headers:** `Content-Type: application/json`, `Authorization: Bearer {{agentAccessToken}}`, `Idempotency-Key: agent-cash-{{$guid}}`
- **Body:**
  ```json
  {
    "customerPhoneNumber": "{{targetCustomerPhone}}",
    "amount": "250.00"
  }
  ```

### 6. Request Body Explanation (`AgentCashTopUpDto`)

| Field | Type | Required? | Meaning | Validation | Example |
|---|---|---|---|---|---|
| `customerPhoneNumber` | `string` | Yes | Destination customer's phone number | `@IsString()`, `@Length(10, 20)`, must belong to an active/velocity-blocked `CUSTOMER` (not self, not Agent/Support/Admin) | `"01012345678"` |
| `amount` | `string` | Yes | Transfer amount in EGP | `/^\d{1,16}(\.\d{1,2})?$/`, bounds `5.00..10000.00` | `"250.00"` |

### 7. Expected Response
- **HTTP Status:** `200 OK`
- **Response Structure (`WalletFundingResultDto`):**
  - `funding.transactionType === "AGENT_CASH"`, `funding.status === "COMPLETED"`, `funding.walletId` = Customer wallet ID, `funding.sourceWalletId` = Agent wallet ID, `funding.externalReference === null`.
  - `journalReferenceNumber`: `"JRN-FND-AGT-..."`.
  - `walletBalance`: **Agent's** post-debit derived balance (`availableBalance` reduced by `250.00`).
  - `idempotentReplay`: `false` (or `true` on identical key replay).

### 8. Internal Business Logic
- Validates role, `Idempotency-Key`, amount bounds, both users & wallets, distinct accounts & `CUSTOMER` destination → acquires `FOR UPDATE` row locks on `[agentWalletId, customerWalletId]` in ascending ID order (deadlock-free) → verifies `agentAvailable >= amount` (`422 INSUFFICIENT_FUNDS`) → inserts `wallet_funding_transactions` → posts balanced `TOP_UP_AGENT_CASH` journal (`DEBIT WALLET_<agent>_AVAILABLE 250.00`, `CREDIT WALLET_<customer>_AVAILABLE 250.00`) → audit & SMS bridges.

### 9. Verification
- Status `200`, Agent balance decreased by `250.00`; follow-up `GET /api/v1/wallets/me` as Customer shows Customer balance increased by `250.00`.
- Also run Postman negative request `POST /api/v1/wallets/agent/cash-top-up — Negative Customer Forbidden 403`.

### 10. Failure Scenarios
- **Agent insufficient balance:** `422 INSUFFICIENT_FUNDS`.
- **Self-top-up or destination is not `CUSTOMER`:** `422 VALIDATION_ERROR`.
- **Customer phone not found:** `404 RESOURCE_NOT_FOUND`.
- **Customer or Agent `MANUALLY_BLOCKED` / `DEACTIVATED`:** `403 ACCOUNT_BLOCKED`.
- **Reused `Idempotency-Key` with different amount/customer:** `409 DUPLICATE_IDEMPOTENCY_KEY`.
- **Customer token:** `403 FORBIDDEN`.

### 11. Next Request
- Proceed to **WAL-008 — Agent Wallet Transaction Summary**.

### 12. Manual Checklist
- [ ] Request executed (`200`).
- [ ] Agent balance decreased by `250.00` and Customer balance increased by `250.00`.
- [ ] Negative Customer 403 verified.
- [ ] Database effects verified (`TOP_UP_AGENT_CASH` balanced journal, `source_wallet_id != wallet_id`).
- [ ] Cross-module effects verified (`WalletsService` → `UsersService` + `LedgerService`).

---

## WAL-008 — Agent Wallet Transaction Summary

### 1. Overview
- **Module:** Wallet & Financial (`WalletsModule`) — `WalletsController.getAgentWalletSummary` → `WalletsService.getAgentWalletSummary`
- **Feature:** Transaction-Derived Agent Dashboard Summary (DEC-08)
- **HTTP Method:** `GET`
- **Exact Endpoint:** `GET /api/v1/wallets/agent/summary`
- **Purpose:** Aggregate live balances, total cash top-ups funded, and total agent commissions earned directly from `wallet_funding_transactions` and `ledger_entries`.
- **Business Scenario:** Agent reviews shift totals and available float.

### 2. Prerequisites
- `agentAccessToken` set in Group 3 collection variables; `WAL-007` executed.

### 3. Postman Configuration
- **Collection:** `PayLink — Group 3 Wallet & Financial (Mohammed)` | **Folder:** `Agent Wallet` | **Request:** `GET /api/v1/wallets/agent/summary — Agent Wallet Transaction Summary`.

### 4. Authentication
- **Required:** Yes. **Role:** `AGENT` only. Bearer `{{agentAccessToken}}`.

### 5. Request Details
- **Method:** `GET` | **URL:** `{{baseUrl}}/api/v1/wallets/agent/summary`

### 6. Request Body Explanation
- Not applicable (`GET` request).

### 7. Expected Response
- **HTTP Status:** `200 OK`
- **Constructed Illustration (`AgentWalletSummaryDto`):**
  ```json
  {
    "success": true,
    "data": {
      "walletId": "2",
      "userId": "3",
      "currency": "EGP",
      "availableBalance": "750.00",
      "heldBalance": "0.00",
      "cashTopUpsFundedCount": 1,
      "cashTopUpsFundedTotal": "250.00",
      "commissionsEarnedCount": 0,
      "commissionsEarnedTotal": "0.00"
    }
  }
  ```

### 8. Internal Business Logic
- Dynamically aggregates `COMPLETED` `AGENT_CASH` fundings where `sourceWalletId = agentWalletId` and `POSTED` `CREDIT` `AGENT_COMMISSION` ledger entries on `WALLET_<agent>_AVAILABLE`.

### 9. Verification
- Status `200`, `cashTopUpsFundedCount >= 1`, `cashTopUpsFundedTotal` matches sum of `WAL-007` deposits.

### 10. Failure Scenarios
- **Non-Agent role:** `403 FORBIDDEN`.

### 11. Next Request
- Proceed to **WAL-009 — List Agent Commission Ledger Entries**.

### 12. Manual Checklist
- [ ] Request executed.
- [ ] Status code verified (`200`).
- [ ] Response body verified (`cashTopUpsFundedTotal`, `commissionsEarnedTotal`).
- [ ] Database effects verified (read-only).
- [ ] Cross-module effects verified (N/A).

---

## WAL-009 — List Agent Commission Ledger Entries

### 1. Overview
- **Module:** Wallet & Financial (`WalletsModule`) — `WalletsController.listAgentCommissions` → `WalletsService.listAgentCommissions`
- **Feature:** Agent Commission Statement
- **HTTP Method:** `GET`
- **Exact Endpoint:** `GET /api/v1/wallets/agent/commissions`
- **Purpose:** Paginated list of `AGENT_COMMISSION` ledger entries earned by the authenticated Agent.
- **Business Scenario:** Agent inspects commission payouts from settled agent-assisted bill payments.

### 2. Prerequisites
- `agentAccessToken`. *(Note: will return an empty `data: []` array until an agent-assisted bill payment settles, which is currently blocked by BLOCKER-01.)*

### 3. Postman Configuration
- **Collection:** `PayLink — Group 3 Wallet & Financial (Mohammed)` | **Folder:** `Agent Wallet` | **Request:** `GET /api/v1/wallets/agent/commissions — List Agent Commission Ledger Entries`.

### 4. Authentication
- **Required:** Yes. **Role:** `AGENT` only. Bearer `{{agentAccessToken}}`.

### 5. Request Details
- **Method:** `GET` | **URL:** `{{baseUrl}}/api/v1/wallets/agent/commissions?page=1&limit=20`

### 6. Request Body Explanation
- Query `PaginationQueryDto` (`page` default `1`, `limit` 1..100 default `20`).

### 7. Expected Response
- **HTTP Status:** `200 OK` — Paginated `WalletLedgerEntryView[]` (every entry has `transactionType === "AGENT_COMMISSION"`).

### 8. Internal Business Logic
- Delegates to `LedgerService.listWalletEntries(agentWalletId, { page, limit, transactionType: 'AGENT_COMMISSION' })`.

### 9. Verification
- Status `200`, `data` is array, `meta` valid.

### 10. Failure Scenarios
- **Non-Agent role:** `403 FORBIDDEN`.

### 11. Next Request
- Proceed to **LED-001 — Daily Operational Totals (Admin)**.

### 12. Manual Checklist
- [ ] Request executed.
- [ ] Status code verified (`200`).
- [ ] Response body verified.
- [ ] Database effects verified (read-only).
- [ ] Cross-module effects verified (N/A).

---

## LED-001 — Daily Operational Totals (Admin)

### 1. Overview
- **Module:** Wallet & Financial (`LedgerModule`) — [`ledger.controller.ts`](../../backend/src/modules/wallet-financial/ledger/ledger.controller.ts) (`LedgerController.getDailyOperationalTotals`), [`ledger.service.ts`](../../backend/src/modules/wallet-financial/ledger/ledger.service.ts) (`LedgerService.getDailyOperationalTotals`)
- **Feature:** Daily Financial Integrity & Volume Reporting (Read-Only)
- **HTTP Method:** `GET`
- **Exact Endpoint:** `GET /api/v1/ledger/daily-totals`
- **Purpose:** Verify daily double-entry ledger balance (`totalDebits === totalCredits`, `balanced === true`), funding volume, fees, commissions, refunds, and per-biller payment summaries for a UTC calendar day.
- **Business Scenario:** Admin financial health audit after running funding/payment operations.

### 2. Prerequisites
- `adminAccessToken`.

### 3. Postman Configuration
- **Collection:** `PayLink — Group 3 Wallet & Financial (Mohammed)` | **Folder:** `Ledger` | **Request:** `GET /api/v1/ledger/daily-totals — Daily Operational Totals (Admin)`.

### 4. Authentication
- **Required:** Yes. **Role:** `ADMIN` only. Bearer `{{adminAccessToken}}`.

### 5. Request Details
- **Method:** `GET` | **URL:** `{{baseUrl}}/api/v1/ledger/daily-totals` (optional query `?date=2026-12-09`)

### 6. Request Body Explanation (Query Parameters — `DailyTotalsQueryDto`)

| Parameter | Type | Required? | Meaning | Validation | Example |
|---|---|---|---|---|---|
| `date` | `string` | No | UTC calendar date (defaults to today UTC) | `/^\d{4}-\d{2}-\d{2}$/` AND must be a real calendar date (rejects `2026-02-31`) | `2026-12-09` |

### 7. Expected Response
- **HTTP Status:** `200 OK`
- **Constructed Illustration (`DailyOperationalTotals`):**
  ```json
  {
    "success": true,
    "data": {
      "date": "2026-12-09",
      "currency": "EGP",
      "totals": {
        "paymentCount": 0,
        "completedPaymentCount": 0,
        "failedPaymentCount": 0,
        "refundedPaymentCount": 0,
        "rejectedPaymentCount": 0,
        "totalPaymentVolume": "0.00",
        "totalFeesEarned": "0.00",
        "totalAgentCommissionsPaid": "0.00",
        "totalCardTopUps": "1500.00",
        "totalAgentCashTopUps": "250.00",
        "totalDisputeRefunds": "0.00",
        "ledgerIntegrity": {
          "totalDebits": "1750.00",
          "totalCredits": "1750.00",
          "balanced": true
        }
      },
      "byBiller": []
    }
  }
  ```

### 8. Internal Business Logic
- Aggregates `POSTED` `ledger_entries` within `[date 00:00:00Z, nextDay 00:00:00Z)` and `payments` joined with `billers` in the same UTC window.

### 9. Verification
- Status `200`, `totals.ledgerIntegrity.balanced === true`, `totalDebits === totalCredits`, `totalCardTopUps` and `totalAgentCashTopUps` reflect today's `WAL-002` and `WAL-007` totals.
- Run Postman negative request `GET /api/v1/ledger/daily-totals — Negative Customer Forbidden 403`.

### 10. Failure Scenarios
- **Impossible calendar date (`?date=2026-02-31`) or bad format:** `400 VALIDATION_ERROR`.
- **Non-Admin role (Customer/Agent/Support):** `403 FORBIDDEN`.

### 11. Next Request
- Proceed to **FEE-001 — List Active Fee Configurations**.

### 12. Manual Checklist
- [ ] Request executed.
- [ ] Status code verified (`200`).
- [ ] Response body verified (`ledgerIntegrity.balanced === true`).
- [ ] Negative Customer 403 verified.
- [ ] Cross-module effects verified (reflects Wallets funding journals).

---

## FEE-001 — List Active Fee Configurations (Admin/Support)

### 1. Overview
- **Module:** Wallet & Financial (`FeesModule`) — [`fees.controller.ts`](../../backend/src/modules/wallet-financial/fees/fees.controller.ts) (`FeesController.listActiveFeeConfigurations`), [`fees.service.ts`](../../backend/src/modules/wallet-financial/fees/fees.service.ts)
- **Feature:** Active Biller Fee Catalog
- **HTTP Method:** `GET`
- **Exact Endpoint:** `GET /api/v1/fees`
- **Purpose:** Return the latest versioned `FeeConfiguration` for each biller (sorted by `billerId ASC`).
- **Business Scenario:** Admin/Support reviews all configured biller fee schedules.

### 2. Prerequisites
- `adminAccessToken` (or Support JWT).

### 3. Postman Configuration
- **Collection:** `PayLink — Group 3 Wallet & Financial (Mohammed)` | **Folder:** `Fees` | **Request:** `GET /api/v1/fees — List Active Fee Configurations (Admin/Support)`.

### 4. Authentication
- **Required:** Yes. **Roles:** `ADMIN`, `SUPPORT`. Bearer `{{adminAccessToken}}`.

### 5. Request Details
- **Method:** `GET` | **URL:** `{{baseUrl}}/api/v1/fees`

### 6. Request Body Explanation
- Not applicable (`GET` request).

### 7. Expected Response
- **HTTP Status:** `200 OK` — `{ "success": true, "data": [ FeeConfigurationResponseDto, ... ] }`.

### 8. Internal Business Logic
- Selects the latest `fee_configurations` row per `billerId` (`createdAt DESC, id DESC`), joined with `biller.code` and `biller.name`.

### 9. Verification
- Status `200`, `data` is array.

### 10. Failure Scenarios
- **Customer or Agent token:** `403 FORBIDDEN`.

### 11. Next Request
- Proceed to **FEE-002 — Upsert Biller Fee Configuration (Admin)**.

### 12. Manual Checklist
- [ ] Request executed.
- [ ] Status code verified (`200`).
- [ ] Response body verified.
- [ ] Database effects verified (read-only).
- [ ] Cross-module effects verified (N/A).

---

## FEE-002 — Upsert Biller Fee Configuration (Admin)

### 1. Overview
- **Module:** Wallet & Financial (`FeesModule`) — `FeesController.upsertFeeConfiguration` → `FeesService.upsertFeeConfiguration`
- **Feature:** Versioned Biller Fee Schedule Configuration (`FIXED`, `PERCENTAGE`, `TIERED`)
- **HTTP Method:** `PUT`
- **Exact Endpoint:** `PUT /api/v1/fees`
- **Purpose:** Append a new active `FeeConfiguration` row for a biller (historical rows are preserved for auditability, never overwritten).
- **Business Scenario:** Configuring `ELECTROCO` with a `2.50` EGP fixed fee (prerequisite for `INQ-001` and `PAY-001`).

### 2. Prerequisites
- `adminAccessToken`; `billerId` copied into Group 3 collection variable `billerId`.

### 3. Postman Configuration
- **Collection:** `PayLink — Group 3 Wallet & Financial (Mohammed)` | **Folder:** `Fees` | **Request:** `PUT /api/v1/fees — Upsert Biller Fee Configuration (Admin)`.

### 4. Authentication
- **Required:** Yes. **Role:** `ADMIN` only. Bearer `{{adminAccessToken}}`.

### 5. Request Details
- **Method:** `PUT` | **URL:** `{{baseUrl}}/api/v1/fees` | **Headers:** `Content-Type: application/json`, `Authorization: Bearer {{adminAccessToken}}`
- **Body (`FIXED` Example — default Postman body):**
  ```json
  {
    "billerId": "{{billerId}}",
    "feeType": "FIXED",
    "fixedAmount": "2.50"
  }
  ```
- **Alternative Valid Bodies (`PERCENTAGE` / `TIERED`):**
  - `{"billerId":"{{billerId}}","feeType":"PERCENTAGE","percentageRate":"1.50","minFee":"1.00"}`
  - `{"billerId":"{{billerId}}","feeType":"TIERED","tierThreshold":"500.00","tierLowFee":"2.00","tierHighFee":"5.00"}`

### 6. Request Body Explanation (`UpsertFeeConfigurationDto`)

| Field | Type | Required? | Meaning | Validation | Example |
|---|---|---|---|---|---|
| `billerId` | `string` | Yes | Target biller ID | `/^[1-9]\d*$/`, must exist in `billers` | `"1"` |
| `feeType` | `FeeType` | Yes | Strategy type | `FIXED \| PERCENTAGE \| TIERED` | `"FIXED"` |
| `fixedAmount` | `string` | `FIXED` only | Flat EGP fee (`>= 0.00`) | Forbidden on `PERCENTAGE`/`TIERED` | `"2.50"` |
| `percentageRate` | `string` | `PERCENTAGE` only | Explicit percentage points (`0.00..100.00`, e.g. `1.50` = 1.5%) | Forbidden on `FIXED`/`TIERED` | `"1.50"` |
| `minFee` | `string` | Optional (`PERCENTAGE` only) | Minimum EGP floor (`>= 0.00`) | Forbidden on `FIXED`/`TIERED` | `"1.00"` |
| `tierThreshold` | `string` | `TIERED` only | Upper bound for `tierLowFee` (`> 0.00`) | Forbidden on `FIXED`/`PERCENTAGE` | `"500.00"` |
| `tierLowFee` | `string` | `TIERED` only | Fee when `billAmount <= tierThreshold` (`>= 0.00`) | Forbidden on `FIXED`/`PERCENTAGE` | `"2.00"` |
| `tierHighFee` | `string` | `TIERED` only | Fee when `billAmount > tierThreshold` (`>= 0.00`) | Forbidden on `FIXED`/`PERCENTAGE` | `"5.00"` |

### 7. Expected Response
- **HTTP Status:** `200 OK`
- **Constructed Illustration (`FeeConfigurationResponseDto`):**
  ```json
  {
    "success": true,
    "data": {
      "id": "1",
      "billerId": "1",
      "billerCode": "ELECTROCO",
      "billerName": "ElectroCo National Electricity",
      "feeType": "FIXED",
      "fixedAmount": "2.50",
      "percentageRate": null,
      "minFee": null,
      "tierThreshold": null,
      "tierLowFee": null,
      "tierHighFee": null,
      "createdAt": "2026-12-09T21:16:00.000Z",
      "updatedAt": "2026-12-09T21:16:00.000Z"
    }
  }
  ```

### 8. Internal Business Logic
- Cross-field validation per `feeType` (`400`) → verifies biller exists (`404`) → appends new row to `fee_configurations` (never overwrites prior rows) → audit bridge (`FEE_CONFIGURATION_UPDATED`).

### 9. Verification
- Status `200`, `data.feeType === "FIXED"`, `data.fixedAmount === "2.50"`.

### 10. Failure Scenarios
- **Mixing fields across strategies (e.g., `FIXED` with `percentageRate`) or `percentageRate > 100` or `tierThreshold <= 0`:** `400 VALIDATION_ERROR`.
- **Nonexistent `billerId`:** `404 RESOURCE_NOT_FOUND`.
- **Non-Admin role:** `403 FORBIDDEN`.

### 11. Next Request
- Proceed to **FEE-003 — Get Active Fee Configuration By Biller**.

### 12. Manual Checklist
- [ ] Request executed.
- [ ] Status code verified (`200`).
- [ ] Response body verified.
- [ ] Database effects verified (`fee_configurations` row appended).
- [ ] Cross-module effects verified (enables `INQ-001` for this biller).

---

## FEE-003 — Get Active Fee Configuration By Biller

### 1. Overview
- **Module:** Wallet & Financial (`FeesModule`) — `FeesController.getActiveFeeConfiguration` → `FeesService.getActiveFeeConfiguration`
- **Feature:** Single-Biller Active Fee Schedule Inspection
- **HTTP Method:** `GET`
- **Exact Endpoint:** `GET /api/v1/fees/billers/:billerId`
- **Purpose:** Retrieve the latest active `FeeConfiguration` for a specific biller.
- **Business Scenario:** Client displays fee rules for a selected biller.

### 2. Prerequisites
- `billerId` with an active fee config (`FEE-002`); `accessToken`.

### 3. Postman Configuration
- **Collection:** `PayLink — Group 3 Wallet & Financial (Mohammed)` | **Folder:** `Fees` | **Request:** `GET /api/v1/fees/billers/:billerId — Get Active Fee Configuration By Biller`.

### 4. Authentication
- **Required:** Yes. **Roles:** `CUSTOMER`, `AGENT`, `SUPPORT`, `ADMIN`. Bearer `{{accessToken}}`.

### 5. Request Details
- **Method:** `GET` | **URL:** `{{baseUrl}}/api/v1/fees/billers/{{billerId}}`

### 6. Request Body Explanation (Path Parameters)
- `billerId`: positive integer string (`ParseBigIntPipe`).

### 7. Expected Response
- **HTTP Status:** `200 OK` — `{ "success": true, "data": <FeeConfigurationResponseDto> }`.

### 8. Internal Business Logic
- Queries latest `fee_configurations` row (`createdAt DESC, id DESC`) for `billerId` (`404` if none exists).

### 9. Verification
- Status `200`, `data.billerId === {{billerId}}`.

### 10. Failure Scenarios
- **No fee config for biller:** `404 RESOURCE_NOT_FOUND`.
- **Invalid `billerId`:** `400 VALIDATION_ERROR`.

### 11. Next Request
- Proceed to **FEE-004 — Calculate Fee & Agent Commission Breakdown**.

### 12. Manual Checklist
- [ ] Request executed.
- [ ] Status code verified (`200`).
- [ ] Response body verified.
- [ ] Database effects verified (read-only).
- [ ] Cross-module effects verified (N/A).

---

## FEE-004 — Calculate Fee & Agent Commission Breakdown

### 1. Overview
- **Module:** Wallet & Financial (`FeesModule`) — `FeesController.calculateFeePreview` → `FeesService.calculateFeeBreakdown`
- **Feature:** Exact Decimal Fee, Promotion & 40% Agent Commission Preview
- **HTTP Method:** `POST`
- **Exact Endpoint:** `POST /api/v1/fees/preview`
- **Purpose:** Preview exact `serviceFee`, `agentCommission`, `totalAmount`, and `promoApplied` for a biller and bill amount without writing to DB.
- **Business Scenario:** Verifying `FIXED`/`PERCENTAGE`/`TIERED` math and 40% agent commission split before initiating payment.

### 2. Prerequisites
- `billerId` with active fee config (`FEE-002`); `accessToken`.

### 3. Postman Configuration
- **Collection:** `PayLink — Group 3 Wallet & Financial (Mohammed)` | **Folder:** `Fees` | **Request:** `POST /api/v1/fees/preview — Calculate Fee & Agent Commission Breakdown`.

### 4. Authentication
- **Required:** Yes. **Roles:** `CUSTOMER`, `AGENT`, `SUPPORT`, `ADMIN`. Bearer `{{accessToken}}`.

### 5. Request Details
- **Method:** `POST` | **URL:** `{{baseUrl}}/api/v1/fees/preview` | **Headers:** `Content-Type: application/json`, `Authorization: Bearer {{accessToken}}`
- **Body:**
  ```json
  {
    "billerId": "{{billerId}}",
    "billAmount": "350.00",
    "isAgentAssisted": true
  }
  ```

### 6. Request Body Explanation (`CalculateFeePreviewDto`)

| Field | Type | Required? | Meaning | Validation | Example |
|---|---|---|---|---|---|
| `billerId` | `string` | Yes | Target biller ID | `/^[1-9]\d*$/` | `"1"` |
| `billAmount` | `string` | Yes | Bill principal in EGP | `/^\d{1,16}(\.\d{1,2})?$/`, strictly `> 0.00` | `"350.00"` |
| `isAgentAssisted` | `boolean` | No | Compute 40% agent commission split (defaults to `actor.role === 'AGENT'`) | `@IsOptional()`, `@IsBoolean()` | `true` |

### 7. Expected Response
- **HTTP Status:** `200 OK`
- **Constructed Illustration (`FeeBreakdown` for `FIXED 2.50` + `isAgentAssisted: true`):**
  ```json
  {
    "success": true,
    "data": {
      "billAmount": "350.00",
      "serviceFee": "2.50",
      "agentCommission": "1.00",
      "totalAmount": "352.50",
      "promoApplied": false
    }
  }
  ```
  *Math check:* `2.50 * 40% = 1.00`; `totalAmount = 350.00 + 2.50 = 352.50` (commission is NOT added to customer's total).

### 8. Internal Business Logic
- Checks active promotion (`PromotionsService` → fallback direct `promotions` query) → selects strategy → computes `serviceFee`, 40% `agentCommission`, and `totalAmount` using `Prisma.Decimal` `ROUND_HALF_UP`.

### 9. Verification
- Status `200`, `totalAmount === billAmount + serviceFee`, `agentCommission === 40% of serviceFee` (and `"0.00"` when `isAgentAssisted: false`).

### 10. Failure Scenarios
- **`billAmount: "0.00"`:** `400 VALIDATION_ERROR`.
- **Biller has no fee config:** `404 RESOURCE_NOT_FOUND`.

### 11. Next Request
- Proceed to **PART 6 — Payment Processing** (`PAY-001`).

### 12. Manual Checklist
- [ ] Request executed.
- [ ] Status code verified (`200`).
- [ ] Response body verified (`billAmount + serviceFee === totalAmount`, 40% commission).
- [ ] Database effects verified (read-only).
- [ ] Cross-module effects verified (matches `INQ-001` `feeAmount`).

---

# PART 6 — PAYMENT PROCESSING

> [!CAUTION]
> **CRITICAL LIVE RUNTIME STATUS FOR PART 6 & PART 7:**
> Every Payment Processing endpoint below is fully implemented in `backend/src/modules/payment-processing/`, **HOWEVER** in the live unmocked `AppModule`:
> 1. **`DefaultPaymentFinancialGateway`** (`payment-processing/common/payment-financial.gateway.ts:127-169`) throws **`501 NotImplementedException`** on `holdFunds`, `settleHold`, `releaseHold`, and `postCompletedPaymentRefund` (even though `LedgerService` already implements those exact methods!).
> 2. **`PaymentsModule`** (`payment-processing/payments/payments.module.ts:55-58`) injects `PAYMENT_BILLER_ADAPTERS: []` (empty array), and `DefaultPaymentBillerGateway` omits `endpointConfig` context when calling `BillerAdapter` methods.
> 3. **`NotificationsService`** throws `NotImplementedException`, so Agent Mode 2 OTP codes cannot be observed in a live unmocked local server.
>
> **What CAN be tested live right now in Part 6:**
> - All input validations, `Idempotency-Key` validation (`400`), role/RBAC enforcement (`403`), biller disabled (`422`), tier limit exceeded (`422`), velocity limit (`422`), insufficient wallet funds (`422 INSUFFICIENT_FUNDS`, which transitions `INITIATED → REJECTED`), idempotent replay of `REJECTED` or `INITIATED` (Agent Mode 2) payments (`200`/`202` + `409 DUPLICATE_IDEMPOTENCY_KEY`), `GET /payments`, `GET /payments/:id`, `GET /payments/reference/:ref`, `GET /payments/:id/history`, `POST /payments/retries/process-due` (0 due), `POST /payments/callbacks/:billerCode` negative cases (`404`, `401` invalid signature), and `409 INVALID_STATE_TRANSITION` checks on `/approve-otp`, `/refund-check`, `/release-hold`.
> - **What is BLOCKED until BLOCKER-01 & BLOCKER-02 are wired:** Holding funds (`INITIATED → FUNDS_HELD`), dispatching to a mock biller (`SENT_TO_BILLER` → `COMPLETED`/`FAILED`/`UNKNOWN`), positive async callback settlement, hold release, and completed-payment refunds.

## Payment Architecture & Core Contracts (Verified from Source)

### 1. Three Payment Execution Modes (`PaymentsService.initiatePayment`)
1. **Self-Service Customer (`role === CUSTOMER`, `assistedCustomerPhone` omitted):** `payerWalletId = customer.walletId`, `agentWalletId = null`, `agentCommission = "0.00"`. Runs Phase 1 (limits/velocity) → Phase 2 (balance + hold) → Phase 3 (dispatch) immediately.
2. **Agent Mode 1 — Agent Wallet Pays (`role === AGENT`, `assistedCustomerPhone` omitted):** `payerWalletId = agent.walletId`, `agentWalletId = agent.walletId`, `isAgentAssisted = true` (40% fee commission). Runs immediately.
3. **Agent Mode 2 — Customer Wallet Pays + OTP (`role === AGENT`, `assistedCustomerPhone` provided):** Looks up `CUSTOMER` by phone → sets `payerWalletId = customer.walletId`, `agentWalletId = agent.walletId` → creates `Payment` (`INITIATED`) + `AgentPaymentApproval` (`PENDING`, 6-digit scrypt-hashed OTP, 5-min TTL, max 3 attempts) → returns **`202 Accepted`** with `approvalRequired: true` **WITHOUT holding funds yet**. Execution pipeline runs only after the initiating agent calls `POST /api/v1/payments/:id/approve-otp`.

### 2. Idempotency Specification (`PaymentsService.assertIdempotentReplayMatches`)
- **Required Header:** `Idempotency-Key` (trimmed length **8–128** chars; missing/out-of-range → `400 VALIDATION_ERROR`).
- **First Request:** Inserts row with unique `payments.idempotency_key`.
- **Same Key + Same Parameters:** Returns cached `PaymentDetailDto` with `"idempotentReplay": true`, zero extra holds or biller calls, and HTTP status `202` (`INITIATED`/`SENT_TO_BILLER`/`UNKNOWN`) or `200` (`COMPLETED`/`FAILED`/`REJECTED`/`REFUNDED`).
- **Same Key + Different Parameters (or Different User):** Compares `(initiatedByUserId, billerId, billReference, billAmount, billInquiryId)`. Any mismatch throws **`409 Conflict`** (`DUPLICATE_IDEMPOTENCY_KEY`). *(Note: `assistedCustomerPhone` is NOT compared during replay verification.)*

### 3. Payment State Machine (`backend/src/modules/payment-processing/payments/state/payment-state-machine.ts`)

Every transition uses atomic Compare-And-Swap (`updateMany({ where: { id, status: expectedFrom } })`) and writes an immutable `payment_state_history` row.

| Current State | Event / Trigger | Next State | Allowed? |
|---|---|---|---|
| *(new)* | Payment created (`POST /api/v1/payments`) | `INITIATED` | **Yes** |
| `INITIATED` | Funds held in Phase 2 (`holdFunds`) | `FUNDS_HELD` | **Yes** |
| `INITIATED` | Limit/velocity/insufficient funds/OTP expired/OTP locked | `REJECTED` | **Yes** (Terminal) |
| `FUNDS_HELD` | Pre-dispatch persistence (Phase 3a) | `SENT_TO_BILLER` | **Yes** |
| `SENT_TO_BILLER` | Sync `PAID` or async callback `PAID` | `COMPLETED` | **Yes** (Terminal) |
| `SENT_TO_BILLER` | Sync `REJECTED` or async callback `FAILED` | `FAILED` | **Yes** |
| `SENT_TO_BILLER` | Biller timeout / transient error | `UNKNOWN` | **Yes** |
| `UNKNOWN` | Re-query or late callback returns `PAID` | `COMPLETED` | **Yes** (Terminal) |
| `UNKNOWN` | Re-query or late callback returns `REJECTED` | `FAILED` | **Yes** |
| `UNKNOWN` | Direct refund without passing through `FAILED` | `REFUNDED` | **NO** (`409 INVALID_STATE_TRANSITION`) |
| `FAILED` | Automatic or manual hold release (`/release-hold`) | `REFUNDED` | **Yes** (Terminal) |
| `COMPLETED` | Any state transition (including completed-payment dispute refund per `AMB-01`!) | *(any)* | **NO** (`409 INVALID_STATE_TRANSITION`) |
| `REJECTED` | Any state transition | *(any)* | **NO** (`409 INVALID_STATE_TRANSITION`) |
| `REFUNDED` | Any state transition | *(any)* | **NO** (`409 INVALID_STATE_TRANSITION`) |

### 4. Callbacks Specification (`payment-callback-signature.verifier.ts`, `PaymentsService.processBillerCallback`)
- **Endpoint:** `POST /api/v1/payments/callbacks/:billerCode` (`@Public()` — no Bearer JWT required).
- **Current Verification Mechanism (`DefaultPaymentCallbackSignatureVerifier`):** **NO HMAC header or shared secret is implemented yet** (`OQ-03`). It validates strictly by checking `body.signatureValid === true`.
- **Payment Matching:** Matches `billerId` AND (`payment.externalTransactionReference === body.externalTransactionReference` OR `payment.paymentReference === body.externalTransactionReference`).
- **Event Types (case-insensitive):**
  - Success (`PAID`): `SUCCESS`, `PAID`, `COMPLETED`, `CONFIRMED_PAID`, `PAYMENT_SUCCESS`, `PAYMENT_COMPLETED`.
  - Failure (`REJECTED`): `FAILED`, `FAILURE`, `REJECTED`, `REFUSED`, `PAYMENT_FAILED`, `PAYMENT_REJECTED`.
- **Deduplication:** `payment_callbacks.external_event_id` is `@unique`. Duplicate `externalEventId` OR callback targeting a terminal payment returns `200 OK` with `duplicate: true, processingStatus: "DUPLICATE_IGNORED"`. Invalid signature persists `INVALID_SIGNATURE` row and throws `401 UNAUTHORIZED`.

### 5. Retry Policy Specification (`payment-retry.policy.ts`)
- **Schedule:** `UNKNOWN_RETRY_SCHEDULE_MINUTES = [1, 5, 15]`, max **3** re-query attempts (`retryCount`: `0 → +1m`, `1 → +5m`, `2 → +15m`, `3 → null` exhausted for nightly reconciliation).
- **Trigger Mechanism:** **Manual HTTP endpoints only** (`POST /api/v1/payments/:id/refund-check` and `POST /api/v1/payments/retries/process-due`, batch size 50). No background cron/scheduler exists in the repository.

---

## PAY-001 — Initiate Bill Payment

### 1. Overview
- **Module:** Payment Processing (`PaymentsModule`) — [`payments.controller.ts`](../../backend/src/modules/payment-processing/payments/payments.controller.ts) (`PaymentsController.initiatePayment`), [`payments.service.ts`](../../backend/src/modules/payment-processing/payments/payments.service.ts) (`PaymentsService.initiatePayment`)
- **Feature:** Idempotent Bill Payment Orchestration (Customer Self-Service, Agent Mode 1, Agent Mode 2)
- **HTTP Method:** `POST`
- **Exact Endpoint:** `POST /api/v1/payments`
- **Purpose:** Validate limits/velocity/inquiry/fees, hold funds from `AVAILABLE` → `HELD`, dispatch to biller, and settle (`COMPLETED`), queue (`SENT_TO_BILLER`), hold (`UNKNOWN`), or release (`FAILED → REFUNDED`).
- **Business Scenario:** Customer pays `350.00` EGP utility bill (Workflow B).

### 2. Prerequisites
- Customer (or Agent) `accessToken`.
- Active `billerId` in Group 4 collection variables with an active `FeeConfiguration` (`FEE-002`).
- Funded Customer wallet (`availableBalance >= billAmount + serviceFee`, e.g., `>= 352.50` EGP).
- **Known Runtime Blocker:** Full success past Phase 2 requires wiring `DefaultPaymentFinancialGateway` (BLOCKER-01) and `PAYMENT_BILLER_ADAPTERS` (BLOCKER-02). Today, funded calls stop at `501 INTERNAL_ERROR` (`holdFunds`), while unfunded calls (`billAmount` > balance) execute cleanly to `422 INSUFFICIENT_FUNDS` (`INITIATED → REJECTED`) and Agent Mode 2 calls execute cleanly to `202 Accepted` (`INITIATED`, `approvalRequired: true`).

### 3. Postman Configuration
- **Collection:** `PayLink — Group 4 Payment Processing (Osama)` (`paylink-payment-processing`) | **Folder:** `Payments` | **Request:** `POST /api/v1/payments — Initiate Bill Payment`.
- **Required Variables:** `baseUrl`, `accessToken`, `idempotencyKey` (auto-populated by `beforeRequest` if blank), Group 4 collection `billerId` (update from default `"1"` if your biller ID differs!).

### 4. Authentication
- **Required:** Yes. **Roles:** `CUSTOMER`, `AGENT` (`SUPPORT`/`ADMIN` get `403`). Inherits Bearer `{{accessToken}}`.

### 5. Request Details
- **Method:** `POST` | **URL:** `{{baseUrl}}/api/v1/payments`
- **Headers:** `Content-Type: application/json`, `Authorization: Bearer {{accessToken}}`, `Idempotency-Key: {{idempotencyKey}}` (required, 8–128 chars)
- **Body:**
  ```json
  {
    "billerId": "{{billerId}}",
    "billReference": "MTR-2026-0001",
    "billAmount": "350.00"
  }
  ```
  *(Optional fields: `"billInquiryId": "<id>"`, and for Agent Mode 2 only: `"assistedCustomerPhone": "{{customerPhoneNumber}}"`.)*

### 6. Request Body Explanation (`InitiatePaymentDto` — `payments/dto/payment.dto.ts`)

| Field | Type | Required? | Meaning | Validation | Example |
|---|---|---|---|---|---|
| `billerId` | `string` | Yes | Target biller ID | `/^[1-9]\d*$/`, must exist and be `ACTIVE` | `"1"` |
| `billReference` | `string` | Yes | Customer bill/meter/phone ref | `@Length(1, 128)` | `"MTR-2026-0001"` |
| `billAmount` | `string` | Yes | Principal amount in EGP | `/^\d{1,16}(\.\d{1,2})?$/`, strictly `> 0.00` | `"350.00"` |
| `billInquiryId` | `string` | No | Optional link to prior `ACTIVE` inquiry | `/^[1-9]\d*$/`; must match `billerId`, `billReference`, owner, not expired, unique per payment; `SOAP_XML` rejects `billAmount > outstandingAmount` | `"1"` |
| `assistedCustomerPhone` | `string` | No | Agent Mode 2 customer phone (`AGENT` only!) | `@Length(10, 20)`; rejected with `400` if sent by `CUSTOMER`; must belong to eligible `CUSTOMER` | `"01012345678"` |

### 7. Expected Response
- **HTTP Status:** `200 OK` (`COMPLETED`, `FAILED`, `REFUNDED`, `REJECTED`) OR `202 Accepted` (`INITIATED` awaiting OTP, `SENT_TO_BILLER`, `UNKNOWN`).
- **Constructed Illustration (`PaymentDetailDto` — when BLOCKER-01 & BLOCKER-02 are resolved for sync `PAID`):**
  ```json
  {
    "success": true,
    "data": {
      "id": "1",
      "billInquiryId": null,
      "billerId": "1",
      "initiatedByUserId": "2",
      "payerWalletId": "1",
      "agentWalletId": null,
      "idempotencyKey": "paylink-idem-1733778150000",
      "paymentReference": "PAY-...",
      "billReference": "MTR-2026-0001",
      "billAmount": "350.00",
      "serviceFee": "2.50",
      "agentCommission": "0.00",
      "totalAmount": "352.50",
      "status": "COMPLETED",
      "externalTransactionReference": "MOCK-ELECTROCO-PAY-...",
      "retryCount": 0,
      "nextRetryAt": null,
      "completedAt": "2026-12-09T21:25:00.000Z",
      "createdAt": "2026-12-09T21:25:00.000Z",
      "updatedAt": "2026-12-09T21:25:00.000Z",
      "stateHistory": [
        { "id": "1", "paymentId": "1", "fromStatus": null, "toStatus": "INITIATED", "actorType": "CUSTOMER", "actorId": "2", "reason": "...", "changedAt": "..." },
        { "id": "2", "paymentId": "1", "fromStatus": "INITIATED", "toStatus": "FUNDS_HELD", "actorType": "SYSTEM", "actorId": null, "reason": "...", "changedAt": "..." },
        { "id": "3", "paymentId": "1", "fromStatus": "FUNDS_HELD", "toStatus": "SENT_TO_BILLER", "actorType": "SYSTEM", "actorId": null, "reason": "...", "changedAt": "..." },
        { "id": "4", "paymentId": "1", "fromStatus": "SENT_TO_BILLER", "toStatus": "COMPLETED", "actorType": "SYSTEM", "actorId": null, "reason": "...", "changedAt": "..." }
      ],
      "callbacks": [],
      "agentApprovals": [],
      "refundTransactions": [],
      "disputeTicket": null
    }
  }
  ```

### 8. Internal Business Logic
- Pre-creation checks → `FeesService.calculateFeeBreakdown` → creates `payments` (`INITIATED`) + `payment_state_history` (+ `agent_payment_approvals` if Mode 2, returning `202` immediately) → Phase 1 (`LimitsService` + 24h rolling sum + 60s velocity <= 5; failure → `REJECTED`) → Phase 2 (`LedgerService.computeWalletBalance`; insufficient → `REJECTED` + `422`; else `holdFunds` + `FUNDS_HELD`) → Phase 3a (`SENT_TO_BILLER`) → Phase 3b (biller dispatch with 10s timeout → `COMPLETED`/`SENT_TO_BILLER`/`FAILED→REFUNDED`/`UNKNOWN`).

### 9. Verification
- When unblocked: `paymentId`, `paymentReference`, and `externalTransactionReference` auto-save to Group 4 collection variables. Verify `WAL-001` (`availableBalance` reduced by `totalAmount`, `heldBalance === "0.00"` for `COMPLETED`).
- **Today (pre-fix):** Test `POST /api/v1/payments — Negative Missing Idempotency-Key 400` (`400 VALIDATION_ERROR`), test `billAmount` > wallet balance (`422 INSUFFICIENT_FUNDS`, verifying `REJECTED` row via `GET /api/v1/payments`), and observe BLOCKER-01 (`501`) on funded customer payment.

### 10. Failure Scenarios
- **Missing/short `Idempotency-Key` (<8 chars):** `400 VALIDATION_ERROR`.
- **Same `Idempotency-Key`, different payload/user:** `409 DUPLICATE_IDEMPOTENCY_KEY`.
- **Disabled biller:** `422 BILLER_DISABLED`.
- **Limit exceeded / >= 5 payments in 60s / insufficient funds:** `422 LIMIT_EXCEEDED` / `422 VELOCITY_BLOCKED` / `422 INSUFFICIENT_FUNDS` (payment persisted as `REJECTED`).
- **BLOCKER-01 (current unpatched codebase):** `501 NotImplementedException` (`INTERNAL_ERROR`) on funded payment.

### 11. Next Request
- Proceed to **PAY-002 — Idempotent Payment Replay** (using the same `{{idempotencyKey}}`).

### 12. Manual Checklist
- [ ] Request executed.
- [ ] Status code verified (`200`/`202`, or `501` documented as BLOCKER-01).
- [ ] Missing `Idempotency-Key` 400 verified.
- [ ] Database effects verified (`payments` + `payment_state_history`).
- [ ] Cross-module effects verified (wallet & ledger once BLOCKER-01/02 resolved).

---

## PAY-002 — Idempotent Payment Replay

### 1. Overview
- **Module:** Payment Processing (`PaymentsModule`) — `PaymentsController.initiatePayment` → `PaymentsService.initiatePayment`
- **Feature:** Duplicate Payment Prevention via `Idempotency-Key`
- **HTTP Method:** `POST`
- **Exact Endpoint:** `POST /api/v1/payments`
- **Purpose:** Verify repeating an identical `POST /api/v1/payments` with the same `Idempotency-Key` returns the original payment (`idempotentReplay: true`) without double-charging.
- **Business Scenario:** Network retry after client timeout (Workflow C).

### 2. Prerequisites
- A prior payment row created with `{{idempotencyKey}}` (works today for an `INITIATED` Agent Mode 2 payment OR a `REJECTED` insufficient-funds payment; works for `COMPLETED` once BLOCKER-01/02 are wired).

### 3. Postman Configuration
- **Collection:** `PayLink — Group 4 Payment Processing (Osama)` | **Folder:** `Payments` | **Request:** `POST /api/v1/payments — Idempotent Payment Replay`.

### 4. Authentication
- **Required:** Yes. Same user (`CUSTOMER` or `AGENT`) that originated the key. Bearer `{{accessToken}}`.

### 5. Request Details
- **Method:** `POST` | **URL:** `{{baseUrl}}/api/v1/payments`
- **Headers:** `Content-Type: application/json`, `Idempotency-Key: {{idempotencyKey}}` (MUST match `PAY-001`)
- **Body:** Identical JSON payload to `PAY-001`.

### 6. Request Body Explanation
- Same `InitiatePaymentDto` as `PAY-001`.

### 7. Expected Response
- **HTTP Status:** `200 OK` (if `COMPLETED`/`FAILED`/`REJECTED`/`REFUNDED`) or `202 Accepted` (if `INITIATED`/`SENT_TO_BILLER`/`UNKNOWN`).
- **Key Field:** `data.idempotentReplay === true` and `data.id === {{paymentId}}`.

### 8. Internal Business Logic
- `findUnique({ where: { idempotencyKey } })` hits existing record → `assertIdempotentReplayMatches` validates `(initiatedByUserId, billerId, billReference, billAmount, billInquiryId)` → returns cached `PaymentDetailDto` with `idempotentReplay: true` without invoking `FeesService`, `LedgerService`, or `BillerGateway`.

### 9. Verification
- Status `200`/`202`, `data.idempotentReplay === true`, same `data.id`, wallet balance unchanged.
- **Conflict Test:** Change `billAmount` to `"351.00"` while keeping the SAME `Idempotency-Key` → expect **`409 DUPLICATE_IDEMPOTENCY_KEY`**.

### 10. Failure Scenarios
- **Changed `billerId`/`billReference`/`billAmount`/`billInquiryId` or different user token with same key:** `409 DUPLICATE_IDEMPOTENCY_KEY`.

### 11. Next Request
- Clear `idempotencyKey` before creating a brand-new payment; proceed to **PAY-003 — Verify Customer OTP (Agent Mode 2)**.

### 12. Manual Checklist
- [ ] Identical replay executed (`idempotentReplay: true`, same `id`).
- [ ] Mismatched payload replay executed (`409 DUPLICATE_IDEMPOTENCY_KEY`).
- [ ] Database effects verified (only 1 `payments` row exists for key).
- [ ] Cross-module effects verified (zero duplicate ledger entries).

---

## PAY-003 — Verify Customer OTP (Agent Mode 2)

### 1. Overview
- **Module:** Payment Processing (`PaymentsModule`) — `PaymentsController.approveAgentPaymentOtp` → `PaymentsService.approveAgentPaymentOtp`
- **Feature:** Customer Wallet Authorization via 6-Digit OTP for Agent-Assisted Payments
- **HTTP Method:** `POST`
- **Exact Endpoint:** `POST /api/v1/payments/:id/approve-otp`
- **Purpose:** Verify the 6-digit OTP issued during an Agent Mode 2 payment (`INITIATED`), mark `AgentPaymentApproval` `VERIFIED`, and execute the payment pipeline against the customer's wallet.
- **Business Scenario:** Customer reads SMS OTP aloud to Retail Agent to authorize debiting the Customer's wallet.

### 2. Prerequisites
- **BLOCKED (Positive Flow) by BLOCKER-03 & BLOCKER-01:** Agent Mode 2 `POST /api/v1/payments` creates a `PENDING` `AgentPaymentApproval` (`202 Accepted`), but the plaintext OTP is passed only to stubbed `NotificationsService` and never logged/returned.
- **Testable Negative Flows Today:** Wrong OTP (`"000000"` → `422 VALIDATION_ERROR`, attempt 1..2; 3rd wrong attempt → `LOCKED` + payment `REJECTED` + `422`), non-Agent role (`403`), wrong Agent (`403`), non-`INITIATED` payment (`409`).

### 3. Postman Configuration
- **Collection:** `PayLink — Group 4 Payment Processing (Osama)` | **Folder:** `Payments` | **Request:** `POST /api/v1/payments/:id/approve-otp — Verify Customer OTP (Agent Mode 2)`.
- **Note:** Override Authorization to Bearer `{{agentAccessToken}}` (default collection auth inherits Customer `{{accessToken}}`, which returns `403 FORBIDDEN`).

### 4. Authentication
- **Required:** Yes. **Role:** `AGENT` only (must be the exact `initiatedByUserId` agent).

### 5. Request Details
- **Method:** `POST` | **URL:** `{{baseUrl}}/api/v1/payments/{{paymentId}}/approve-otp` | **Headers:** `Content-Type: application/json`, `Authorization: Bearer <agentToken>`
- **Body:**
  ```json
  {
    "otp": "123456"
  }
  ```

### 6. Request Body Explanation (`ApproveAgentPaymentOtpDto`)

| Field | Type | Required? | Meaning | Validation | Example |
|---|---|---|---|---|---|
| `otp` | `string` | Yes | 6-digit numeric OTP | `@IsString()`, `@Matches(/^\d{6}$/)` | `"123456"` |

### 7. Expected Response
- **HTTP Status (Valid OTP, unblocked):** `200 OK` or `202 Accepted` with `PaymentDetailDto` (`agentApprovals[0].status === "VERIFIED"`).
- **HTTP Status (Invalid OTP):** `422 Unprocessable Entity` (`VALIDATION_ERROR`).

### 8. Internal Business Logic
- Verifies initiating `AGENT` (`403`) → `payment.status === INITIATED` (`409`) → latest approval `PENDING` (`409`) → checks expiry (`5 min`, marks `EXPIRED` + `REJECTED`, throws `422 CONFLICT`) → `verifyOtpHash` (`scrypt` + `timingSafeEqual`; increments `attemptCount`; on 3rd failure marks `LOCKED` + `REJECTED` + `422`) → on match marks `VERIFIED`, re-checks biller `ACTIVE`, runs `executeInitiatedPaymentPipeline`.

### 9. Verification
- Test 3 wrong OTPs on a fresh Agent Mode 2 `INITIATED` payment: confirm 3rd call locks approval (`agentApprovals[0].status === "LOCKED"`, `attemptCount === 3`) and transitions payment `INITIATED → REJECTED` (check via `PAY-005` / `PAY-007`).

### 10. Failure Scenarios
- **Non-6-digit OTP (`"123"`):** `400 VALIDATION_ERROR`.
- **Wrong OTP (attempts 1–3):** `422 VALIDATION_ERROR` (3rd attempt locks & rejects payment).
- **Expired OTP (>5 min):** `422 CONFLICT` (rejects payment).
- **Customer/Admin/different Agent token:** `403 FORBIDDEN`.
- **Payment not in `INITIATED`:** `409 INVALID_STATE_TRANSITION`.

### 11. Next Request
- Proceed to **PAY-004 — List Payments**.

### 12. Manual Checklist
- [ ] Negative/3-attempt lockout verified (`422` → `LOCKED` + `REJECTED`).
- [ ] Positive OTP verification tracked as **BLOCKED (BLOCKER-03 + BLOCKER-01)**.
- [ ] Database effects verified (`agent_payment_approvals.attempt_count`, `status`).

---

## PAY-004 — List Payments

### 1. Overview
- **Module:** Payment Processing (`PaymentsModule`) — `PaymentsController.listPayments` → `PaymentsService.listPayments`
- **Feature:** Role-Scoped Paginated Payment History
- **HTTP Method:** `GET`
- **Exact Endpoint:** `GET /api/v1/payments`
- **Purpose:** List payments (`CUSTOMER`/`AGENT` see only payments where they are `initiatedByUserId` OR owner of `payerWalletId`; `SUPPORT`/`ADMIN` see all payments).
- **Business Scenario:** Reviewing payment history and filtering by `status` or `billerId`.

### 2. Prerequisites
- Any valid JWT (`accessToken`, `agentAccessToken`, or `adminAccessToken`).

### 3. Postman Configuration
- **Collection:** `PayLink — Group 4 Payment Processing (Osama)` | **Folder:** `Payments` | **Request:** `GET /api/v1/payments — List Payments`.

### 4. Authentication
- **Required:** Yes. **Roles:** `CUSTOMER`, `AGENT`, `SUPPORT`, `ADMIN`.

### 5. Request Details
- **Method:** `GET` | **URL:** `{{baseUrl}}/api/v1/payments?page=1&limit=20` (optional `&status=REJECTED&billerId={{billerId}}&paymentReference=...&billReference=...`)

### 6. Request Body Explanation (Query Parameters — `ListPaymentsQueryDto`)
- `page` (default `1`), `limit` (1..100, default `20`), `status` (`PaymentStatus`), `billerId` (`/^[1-9]\d*$/`), `paymentReference` (1..128), `billReference` (1..128).

### 7. Expected Response
- **HTTP Status:** `200 OK` — Paginated `PaymentDetailDto[]` (`{ success: true, data: [...], meta: { page, limit, totalItems, totalPages } }`).

### 8. Internal Business Logic
- Scopes query by user ownership for `CUSTOMER`/`AGENT`; unrestricted for `SUPPORT`/`ADMIN`. Includes nested `stateHistory`, `callbacks`, `agentApprovals` (without `otpHash`), `refundTransactions`, `disputeTicket`.

### 9. Verification
- Status `200`, pagination `meta` accurate, no `otpHash` anywhere in response.

### 10. Failure Scenarios
- **Invalid `status` enum:** `400 VALIDATION_ERROR`.

### 11. Next Request
- Proceed to **PAY-005 — Get Payment Detail**. Save an existing `data[0].id` and `data[0].paymentReference` into Group 4 collection variables if not already set.

### 12. Manual Checklist
- [ ] Request executed.
- [ ] Status code verified (`200`).
- [ ] Response body verified (no `otpHash` exposed).
- [ ] Database effects verified (read-only).
- [ ] Cross-module effects verified (ownership scoping).

---

## PAY-005 — Get Payment Detail

### 1. Overview
- **Module:** Payment Processing (`PaymentsModule`) — `PaymentsController.getById` → `PaymentsService.findByIdForRequester`
- **Feature:** Ownership-Enforced Single Payment Inspection
- **HTTP Method:** `GET`
- **Exact Endpoint:** `GET /api/v1/payments/:id`
- **Purpose:** Retrieve complete payment details, state history, callbacks, OTP approval summaries, refund transactions, and dispute ticket.
- **Business Scenario:** Inspecting exact state and financial fields of a single payment.

### 2. Prerequisites
- `paymentId` set in Group 4 collection variables; owner `accessToken` or `adminAccessToken`.

### 3. Postman Configuration
- **Collection:** `PayLink — Group 4 Payment Processing (Osama)` | **Folder:** `Payments` | **Request:** `GET /api/v1/payments/:id — Get Payment Detail`.

### 4. Authentication
- **Required:** Yes. **Roles:** `CUSTOMER`, `AGENT` (initiator or payer wallet owner), `SUPPORT`, `ADMIN`.

### 5. Request Details
- **Method:** `GET` | **URL:** `{{baseUrl}}/api/v1/payments/{{paymentId}}`

### 6. Request Body Explanation (Path Parameters)
- `id`: positive integer string (`ParseBigIntPipe`).

### 7. Expected Response
- **HTTP Status:** `200 OK` — `{ "success": true, "data": <PaymentDetailDto> }`.

### 8. Internal Business Logic
- Loads payment (`404`) → enforces ownership (`403 FORBIDDEN` if another customer/agent requests it).

### 9. Verification
- Status `200`, `data.id === {{paymentId}}`, `totalAmount === billAmount + serviceFee`.

### 10. Failure Scenarios
- **Cross-user customer access:** `403 FORBIDDEN`; **Missing ID:** `404 RESOURCE_NOT_FOUND`; **Invalid ID:** `400 VALIDATION_ERROR`.

### 11. Next Request
- Proceed to **PAY-006 — Search Payment By Reference**.

### 12. Manual Checklist
- [ ] Request executed.
- [ ] Status code verified (`200`).
- [ ] Response body verified.
- [ ] Database effects verified (read-only).
- [ ] Cross-module effects verified (IDOR enforced).

---

## PAY-006 — Search Payment By Reference

### 1. Overview
- **Module:** Payment Processing (`PaymentsModule`) — `PaymentsController.getByReference` → `PaymentsService.findByReferenceForRequester`
- **Feature:** Payment Lookup by Unique `paymentReference`
- **HTTP Method:** `GET`
- **Exact Endpoint:** `GET /api/v1/payments/reference/:paymentReference`
- **Purpose:** Retrieve a payment using its `PAY-...` reference string (enforcing same ownership/role rules as `PAY-005`).
- **Business Scenario:** Support or customer looks up a payment from a receipt reference.

### 2. Prerequisites
- `paymentReference` set in Group 4 collection variables; owner or Support/Admin token.

### 3. Postman Configuration
- **Collection:** `PayLink — Group 4 Payment Processing (Osama)` | **Folder:** `Payments` | **Request:** `GET /api/v1/payments/reference/:paymentReference — Search Payment By Reference`.

### 4. Authentication
- **Required:** Yes. **Roles:** `CUSTOMER`, `AGENT` (owner), `SUPPORT`, `ADMIN`.

### 5. Request Details
- **Method:** `GET` | **URL:** `{{baseUrl}}/api/v1/payments/reference/{{paymentReference}}`

### 6. Request Body Explanation (Path Parameters)
- `paymentReference`: unique payment reference string.

### 7. Expected Response
- **HTTP Status:** `200 OK` — `{ "success": true, "data": <PaymentDetailDto> }`.

### 8. Internal Business Logic
- Queries unique `payments.payment_reference` (`404`) → enforces ownership (`403`).

### 9. Verification
- Status `200`, `data.paymentReference === {{paymentReference}}`.

### 10. Failure Scenarios
- **Unknown reference:** `404 RESOURCE_NOT_FOUND`; **Another customer's payment:** `403 FORBIDDEN`.

### 11. Next Request
- Proceed to **PAY-007 — Get Payment State Transition History**.

### 12. Manual Checklist
- [ ] Request executed.
- [ ] Status code verified (`200`).
- [ ] Response body verified.
- [ ] Database effects verified (read-only).
- [ ] Cross-module effects verified (N/A).

---

## PAY-007 — Get Payment State Transition History

### 1. Overview
- **Module:** Payment Processing (`PaymentsModule`) — `PaymentsController.getStateHistory` → `PaymentsService.getPaymentStateHistory`
- **Feature:** Immutable Payment Lifecycle Audit Trail
- **HTTP Method:** `GET`
- **Exact Endpoint:** `GET /api/v1/payments/:id/history`
- **Purpose:** Return chronological `payment_state_history` rows (`changedAt ASC, id ASC`) showing every state transition, actor, and reason.
- **Business Scenario:** Verifying exact state machine progression (e.g., `null → INITIATED → REJECTED`, or `null → INITIATED → FUNDS_HELD → SENT_TO_BILLER → COMPLETED`).

### 2. Prerequisites
- `paymentId` set; owner or Support/Admin token.

### 3. Postman Configuration
- **Collection:** `PayLink — Group 4 Payment Processing (Osama)` | **Folder:** `Payments` | **Request:** `GET /api/v1/payments/:id/history — Get Payment State Transition History`.

### 4. Authentication
- **Required:** Yes. **Roles:** `CUSTOMER`, `AGENT` (owner), `SUPPORT`, `ADMIN`.

### 5. Request Details
- **Method:** `GET` | **URL:** `{{baseUrl}}/api/v1/payments/{{paymentId}}/history`

### 6. Request Body Explanation (Path Parameters)
- `id`: positive integer string (`ParseBigIntPipe`).

### 7. Expected Response
- **HTTP Status:** `200 OK` — `{ "success": true, "data": [ { "id", "paymentId", "fromStatus", "toStatus", "actorType", "actorId", "reason", "changedAt" }, ... ] }`. First element ALWAYS has `fromStatus: null, toStatus: "INITIATED"`.

### 8. Internal Business Logic
- Verifies payment access (`404`/`403`) → loads `payment_state_history` ordered `changedAt ASC, id ASC`.

### 9. Verification
- Status `200`, `data[0].fromStatus === null`, `data[0].toStatus === "INITIATED"`, last `toStatus` equals `payment.status`.

### 10. Failure Scenarios
- **Cross-user access:** `403 FORBIDDEN`; **Missing payment:** `404 RESOURCE_NOT_FOUND`.

### 11. Next Request
- Proceed to **PAY-008 — Receive Async Biller Callback**.

### 12. Manual Checklist
- [ ] Request executed.
- [ ] Status code verified (`200`).
- [ ] Response body verified (`fromStatus: null → INITIATED` chain intact).
- [ ] Database effects verified (matches `payment_state_history`).
- [ ] Cross-module effects verified (N/A).

---

## PAY-008 — Receive Async Biller Callback

### 1. Overview
- **Module:** Payment Processing (`PaymentsModule`) — `PaymentsController.receiveBillerCallback` → `PaymentsService.processBillerCallback`
- **Feature:** Public Async Webhook Settlement, Deduplication & Signature Verification
- **HTTP Method:** `POST`
- **Exact Endpoint:** `POST /api/v1/payments/callbacks/:billerCode`
- **Purpose:** Receive asynchronous biller settlement callbacks (`SENT_TO_BILLER` or `UNKNOWN` → `COMPLETED` or `FAILED → REFUNDED`), deduplicate by `externalEventId`, and reject invalid signatures (`401`).
- **Business Scenario:** Async biller (`TOPUPNET`) notifies PayLink of final payment outcome (Workflow E).

### 2. Prerequisites
- Active biller matching `:billerCode` and a payment in `SENT_TO_BILLER` or `UNKNOWN` matching `externalTransactionReference` (or `paymentReference`).
- **Known Runtime Blocker:** Reaching `SENT_TO_BILLER` via live `POST /api/v1/payments` is blocked by BLOCKER-01 & BLOCKER-02. Negative tests (`404`, `401 INVALID_SIGNATURE` on an existing `REJECTED`/`INITIATED` payment matched by `paymentReference`, and `200 DUPLICATE_IGNORED` on terminal `REJECTED` payment) CAN be tested today!

### 3. Postman Configuration
- **Collection:** `PayLink — Group 4 Payment Processing (Osama)` | **Folder:** `Callbacks`
- **Requests:**
  1. `POST /api/v1/payments/callbacks/:billerCode — Receive Valid Async Callback`
  2. `POST /api/v1/payments/callbacks/:billerCode — Duplicate Callback Deduplication`
  3. `POST /api/v1/payments/callbacks/:billerCode — Negative Invalid Signature 401`

### 4. Authentication
- **Required:** No Bearer JWT (`@Public()`). Authorization: `No Auth`. Verified via `DefaultPaymentCallbackSignatureVerifier` (`signatureValid: true` in body — contract stub per `OQ-03`).

### 5. Request Details
- **Method:** `POST` | **URL:** `{{baseUrl}}/api/v1/payments/callbacks/{{billerCode}}` | **Headers:** `Content-Type: application/json`
- **Body (Valid Callback):**
  ```json
  {
    "externalEventId": "evt-postman-0001",
    "externalTransactionReference": "{{externalTransactionReference}}",
    "eventType": "success",
    "payload": {
      "billAmount": "350.00"
    },
    "signatureValid": true
  }
  ```

### 6. Request Body Explanation (`ReceiveBillerCallbackBodyDto`)

| Field | Type | Required? | Meaning | Validation | Example |
|---|---|---|---|---|---|
| `billerCode` | `string` | No | Optional redundant code | `@Length(2, 32)`; if present, must equal route `:billerCode` (`400`) | `"TOPUPNET"` |
| `externalEventId` | `string` | Yes | Unique webhook event ID (deduplication key) | `@Length(1, 128)`, unique in `payment_callbacks` | `"evt-postman-0001"` |
| `externalTransactionReference` | `string` | Yes | Matches `payment.externalTransactionReference` OR `payment.paymentReference` | `@Length(1, 128)` | `"MOCK-TOPUPNET-..."` |
| `eventType` | `string` | Yes | Outcome event name | `@Length(1, 64)`; success: `SUCCESS\|PAID\|COMPLETED\|CONFIRMED_PAID\|PAYMENT_SUCCESS\|PAYMENT_COMPLETED`; failure: `FAILED\|FAILURE\|REJECTED\|REFUSED\|PAYMENT_FAILED\|PAYMENT_REJECTED` | `"success"` |
| `payload` | `object` | Yes | Raw provider payload; if `billAmount` or `amount` present, must match `payment.billAmount` (`422`) | `@IsObject()` | `{"billAmount":"350.00"}` |
| `signatureValid` | `boolean` | Yes | Temporary contract flag verified by `DefaultPaymentCallbackSignatureVerifier` | `@IsBoolean()`; `false` → `401 UNAUTHORIZED` | `true` |

### 7. Expected Response
- **HTTP Status:** `200 OK` (`@HttpCode(HttpStatus.OK)`)
- **Constructed Illustration (`BillerCallbackAckDto`):**
  ```json
  {
    "success": true,
    "data": {
      "acknowledged": true,
      "duplicate": false,
      "callbackId": "1",
      "processingStatus": "PROCESSED",
      "paymentId": "1",
      "paymentReference": "PAY-...",
      "paymentStatus": "COMPLETED"
    }
  }
  ```
- **Duplicate Replay Response:** `200 OK` with `"duplicate": true, "processingStatus": "DUPLICATE_IGNORED"`.

### 8. Internal Business Logic
- Resolves biller (`404`) and payment (`404`) → deduplicates `externalEventId` (`200 DUPLICATE_IGNORED`) → inserts `payment_callbacks` (`RECEIVED`) → verifies signature (`false` → updates `INVALID_SIGNATURE`, throws `401`) → terminal payment check (`200 DUPLICATE_IGNORED`) → verifies `SENT_TO_BILLER` or `UNKNOWN` (`409`) → validates optional payload amount (`422`) → maps `eventType` (`400` if unknown) → invokes `applyBillerExecutionOutcome` (`BILLER_CALLBACK`) → marks callback `PROCESSED`.

### 9. Verification
- Valid callback: `200`, `processingStatus === "PROCESSED"`, payment transitions to `COMPLETED` (or `FAILED → REFUNDED`).
- Duplicate callback: `200`, `duplicate === true`, `processingStatus === "DUPLICATE_IGNORED"`.
- Invalid signature (`signatureValid: false`): `401 UNAUTHORIZED`, `payment_callbacks` row stored with `processing_status = 'INVALID_SIGNATURE'`.

### 10. Failure Scenarios
- **Unknown biller or payment reference:** `404 RESOURCE_NOT_FOUND`.
- **`signatureValid: false`:** `401 UNAUTHORIZED`.
- **Payment in `INITIATED`/`FUNDS_HELD`/`FAILED`:** `409 INVALID_STATE_TRANSITION`.
- **Payload `billAmount` mismatch:** `422 VALIDATION_ERROR`.
- **Unsupported `eventType` or body `billerCode` mismatch:** `400 VALIDATION_ERROR`.

### 11. Next Request
- Proceed to **PAY-009 — Re-query UNKNOWN Payment Status & Process Due Retries**.

### 12. Manual Checklist
- [ ] Invalid signature 401 verified (and `INVALID_SIGNATURE` row persisted).
- [ ] Valid callback & duplicate deduplication tracked (**BLOCKED** for `SENT_TO_BILLER` until BLOCKER-01/02 wired).
- [ ] Database effects verified (`payment_callbacks`).

---

## PAY-009 — Re-query UNKNOWN Payment & Process Due Retries (Support/Admin)

### 1. Overview
- **Module:** Payment Processing (`PaymentsModule`) — `PaymentsController.requeryUnknownPayment` (`POST /api/v1/payments/:id/refund-check`) & `PaymentsController.processDueRetries` (`POST /api/v1/payments/retries/process-due`)
- **Feature:** `UNKNOWN` Payment Status Re-Query & Manual Due-Retry Batch Execution (`[1, 5, 15]` min, max 3 attempts)
- **HTTP Method:** `POST`
- **Exact Endpoints:**
  - **PAY-009a:** `POST /api/v1/payments/:id/refund-check`
  - **PAY-009b:** `POST /api/v1/payments/retries/process-due`
- **Purpose:** Query biller for an `UNKNOWN` payment's true outcome (settle if `PAID`, fail & release hold if `REJECTED`, or increment `retryCount` & schedule next attempt if still indeterminate).
- **Business Scenario:** Operations recovery after a biller 10-second timeout (Workflow D).

### 2. Prerequisites
- `adminAccessToken` (or Support JWT).
- For **PAY-009a** positive flow: a payment in `UNKNOWN` status (**BLOCKED** until BLOCKER-01 & BLOCKER-02 are wired). Testing on a non-`UNKNOWN` payment today verifies `409 INVALID_STATE_TRANSITION`.
- **PAY-009b** can be executed live today even with 0 due payments (returns all zero counters).

### 3. Postman Configuration
- **Collection:** `PayLink — Group 4 Payment Processing (Osama)` | **Folder:** `Retries`
- **Requests:**
  1. `POST /api/v1/payments/:id/refund-check — Re-query UNKNOWN Payment Status (Support/Admin)`
  2. `POST /api/v1/payments/retries/process-due — Process Due UNKNOWN Retries (Support/Admin)`

### 4. Authentication
- **Required:** Yes. **Roles:** `SUPPORT`, `ADMIN` (`CUSTOMER`/`AGENT` receive `403`). Bearer `{{adminAccessToken}}`.

### 5. Request Details
- **PAY-009a:** `POST {{baseUrl}}/api/v1/payments/{{paymentId}}/refund-check` (no body)
- **PAY-009b:** `POST {{baseUrl}}/api/v1/payments/retries/process-due` (no body)

### 6. Request Body Explanation
- Neither endpoint accepts a request body. `PAY-009a` takes BigInt path param `id` (`ParseBigIntPipe`).

### 7. Expected Response
- **PAY-009a (`200 OK`):** `{ "success": true, "data": <PaymentDetailDto> }` (status `COMPLETED`, `REFUNDED`, `FAILED`, or `UNKNOWN` with incremented `retryCount`).
- **PAY-009b (`200 OK`):**
  ```json
  {
    "success": true,
    "data": {
      "processed": 0,
      "completed": 0,
      "refunded": 0,
      "rescheduled": 0,
      "exhausted": 0,
      "failed": 0
    }
  }
  ```

### 8. Internal Business Logic
- `requeryUnknownPayment`: requires `status === UNKNOWN` (`409`) → calls `billerGateway.queryPaymentStatus` with 10s timeout → `PAID` settles, `REJECTED` fails & releases hold, `TIMEOUT`/`ACCEPTED_ASYNC` CAS-increments `retryCount` (max 3) and updates `nextRetryAt` (`+1m`, `+5m`, `+15m`, then `null`).
- `processDueUnknownRetries`: selects up to 50 `UNKNOWN` rows with `retryCount < 3` and `nextRetryAt <= now`, sequentially executes `requeryUnknownPayment`, and returns batch counters.

### 9. Verification
- Execute `PAY-009b` today → verify `200 OK` with all 6 numeric counters (`0` when no due retries exist).
- Execute `PAY-009a` on a `REJECTED` payment today → verify `409 INVALID_STATE_TRANSITION`.

### 10. Failure Scenarios
- **Payment not in `UNKNOWN` (`PAY-009a`):** `409 INVALID_STATE_TRANSITION`.
- **Customer/Agent token:** `403 FORBIDDEN`.
- **Missing payment (`PAY-009a`):** `404 RESOURCE_NOT_FOUND`.

### 11. Next Request
- Proceed to **PAY-010 — Retry Hold Release for FAILED Payment**.

### 12. Manual Checklist
- [ ] `POST /retries/process-due` executed (`200` with 6 counters).
- [ ] `POST /:id/refund-check` negative `409` verified (positive flow **BLOCKED** by BLOCKER-01/02).
- [ ] Role restriction (`403` for Customer) verified.

---

## PAY-010 — Retry Hold Release for FAILED Payment (Support/Admin)

### 1. Overview
- **Module:** Payment Processing (`PaymentsModule`) — `PaymentsController.retryFailedHoldRelease` → `PaymentsService.retryFailedHoldRelease`
- **Feature:** Manual Recovery Hold Release (`FAILED → REFUNDED`)
- **HTTP Method:** `POST`
- **Exact Endpoint:** `POST /api/v1/payments/:id/release-hold`
- **Purpose:** Release held funds back to `AVAILABLE` and transition `FAILED → REFUNDED` if automatic hold release failed during payment rejection.
- **Business Scenario:** Support recovers stuck held funds on a `FAILED` payment (Workflow D).

### 2. Prerequisites
- `adminAccessToken` (or Support JWT); payment in `FAILED` status (**BLOCKED** for positive flow by BLOCKER-01; negative `409` testable today on non-`FAILED` payment).

### 3. Postman Configuration
- **Collection:** `PayLink — Group 4 Payment Processing (Osama)` | **Folder:** `Retries` | **Request:** `POST /api/v1/payments/:id/release-hold — Retry Hold Release for FAILED Payment (Support/Admin)`.

### 4. Authentication
- **Required:** Yes. **Roles:** `SUPPORT`, `ADMIN`. Bearer `{{adminAccessToken}}`.

### 5. Request Details
- **Method:** `POST` | **URL:** `{{baseUrl}}/api/v1/payments/{{paymentId}}/release-hold` (no body)

### 6. Request Body Explanation
- Path param `id` (`ParseBigIntPipe`); no body.

### 7. Expected Response
- **HTTP Status:** `200 OK` — `{ "success": true, "data": <PaymentDetailDto with status="REFUNDED"> }`.

### 8. Internal Business Logic
- Verifies `status === FAILED` (`409`) → single tx: calls `financialGateway.releaseHold` (`DEBIT HELD`, `CREDIT AVAILABLE` for `totalAmount`) + transitions `FAILED → REFUNDED` + audit `PAYMENT_HOLD_RELEASED_REFUNDED` → enqueues SMS+PUSH.

### 9. Verification
- Once unblocked: `data.status === "REFUNDED"`, `heldBalance` decreased by `totalAmount`, `availableBalance` restored by `totalAmount`. Today: calling on a `REJECTED` payment returns `409 INVALID_STATE_TRANSITION`.

### 10. Failure Scenarios
- **Payment not `FAILED`:** `409 INVALID_STATE_TRANSITION`.
- **Customer/Agent token:** `403 FORBIDDEN`.
- **BLOCKER-01 (current codebase):** `501` if a `FAILED` row exists.

### 11. Next Request
- Proceed to **PART 7 — Refunds and Disputes** (`DSP-001`).

### 12. Manual Checklist
- [ ] Negative `409` verified (positive flow **BLOCKED** by BLOCKER-01/02).
- [ ] Role restriction (`403` for Customer) verified.

---

# PART 7 — REFUNDS AND DISPUTES

## Dispute-to-Refund Integration Rules (Verified from Source)

1. **Relationship Between Dispute Approval & Refund Execution (`DisputesService.approveDispute`):**
   - `PATCH /api/v1/disputes/:id/approve` **AUTOMATICALLY invokes `RefundsService.executeCompletedPaymentRefund(...)`** immediately after transitioning `DisputeTicket` `PENDING_SUPPORT_REVIEW → APPROVED`! You do NOT need a separate `POST /api/v1/refunds` call after approving a dispute (unless the refund failed due to a biller rejection and needs retry, noting `disputeTicketId` is `@unique` on `refund_transactions`).
   - **Built-In `NotImplementedException` Compensation:** If `executeCompletedPaymentRefund` throws `NotImplementedException` (which currently happens because of BLOCKER-01!), `approveDispute` **automatically reverts** the `DisputeTicket` back to `PENDING_SUPPORT_REVIEW` (`reviewedByUserId: null, resolvedAt: null`).
2. **Payment Status Invariant (`AMB-01`):**
   - A completed-payment refund (`POST /api/v1/refunds` or `PATCH /api/v1/disputes/:id/approve`) **NEVER changes `Payment.status`**. The original `Payment` remains **`COMPLETED`** permanently. (`PaymentStatus.REFUNDED` is exclusively for `FAILED → REFUNDED` hold releases.)
3. **Bill-Amount-Only Refund Policy (No Partial Refunds):**
   - Always refunds strictly `payment.billAmount`. Both `serviceFee` (`retainedServiceFee`) and `agentCommission` (`retainedAgentCommission`) are retained and never clawed back.
4. **No Time Window Check:** `DisputesService.openDispute` enforces `payment.status === COMPLETED`, customer ownership, and 1 dispute max per payment (`@unique` `dispute_tickets.payment_id`), with no time window cutoff.

---

## DSP-001 — Open Dispute Ticket (Customer)

### 1. Overview
- **Module:** Payment Processing (`DisputesModule`) — [`disputes.controller.ts`](../../backend/src/modules/payment-processing/disputes/disputes.controller.ts) (`DisputesController.openDispute`), [`disputes.service.ts`](../../backend/src/modules/payment-processing/disputes/disputes.service.ts) (`DisputesService.openDispute`)
- **Feature:** Customer Dispute Opening on Completed Payment
- **HTTP Method:** `POST`
- **Exact Endpoint:** `POST /api/v1/disputes`
- **Purpose:** Open a `PENDING_SUPPORT_REVIEW` `DisputeTicket` on an owned `COMPLETED` payment (strictly 1 dispute per payment).
- **Business Scenario:** Customer paid the wrong meter number and requests a support review (Workflow F).

### 2. Prerequisites
- Customer `accessToken` and an owned `COMPLETED` `paymentId` (**BLOCKED** for positive flow until a payment reaches `COMPLETED` via BLOCKER-01/02 fix; negative tests `404`/`409` on non-`COMPLETED` payment work today!).

### 3. Postman Configuration
- **Collection:** `PayLink — Group 4 Payment Processing (Osama)` | **Folder:** `Disputes` | **Request:** `POST /api/v1/disputes — Open Dispute Ticket (Customer)`.

### 4. Authentication
- **Required:** Yes. **Role:** `CUSTOMER` only (`AGENT`/`SUPPORT`/`ADMIN` get `403`). Inherits Bearer `{{accessToken}}`.

### 5. Request Details
- **Method:** `POST` | **URL:** `{{baseUrl}}/api/v1/disputes` | **Headers:** `Content-Type: application/json`, `Authorization: Bearer {{accessToken}}`
- **Body:**
  ```json
  {
    "paymentId": "{{paymentId}}",
    "reason": "Entered wrong utility meter number during payment"
  }
  ```

### 6. Request Body Explanation (`OpenDisputeTicketDto` — `disputes/dto/dispute.dto.ts`)

| Field | Type | Required? | Meaning | Validation | Example |
|---|---|---|---|---|---|
| `paymentId` | `string` | Yes | Completed payment ID | `/^[1-9]\d*$/`, must exist, be owned by customer, be `COMPLETED`, have no existing dispute | `"1"` |
| `reason` | `string` | Yes | Customer dispute explanation | `@Length(5, 500)`, trimmed >= 5 chars | `"Entered wrong utility meter number during payment"` |

### 7. Expected Response
- **HTTP Status:** `201 Created`
- **Constructed Illustration (`DisputeTicketDto`):**
  ```json
  {
    "success": true,
    "data": {
      "id": "1",
      "paymentId": "1",
      "requestedByUserId": "2",
      "reviewedByUserId": null,
      "reason": "Entered wrong utility meter number during payment",
      "status": "PENDING_SUPPORT_REVIEW",
      "createdAt": "2026-12-09T21:30:00.000Z",
      "resolvedAt": null,
      "updatedAt": "2026-12-09T21:30:00.000Z"
    }
  }
  ```

### 8. Internal Business Logic
- Verifies `CUSTOMER` (`403`) → loads payment (`404`) → verifies ownership (`initiatedByUserId === userId || payerUserId === userId`, else `403`) → verifies `payment.status === COMPLETED` (`409 INVALID_STATE_TRANSITION`) → verifies no existing dispute (`409 CONFLICT`) → inserts `dispute_tickets` (`PENDING_SUPPORT_REVIEW`) → audit bridge.

### 9. Verification
- Status `201`, `disputeId` auto-saved to Group 4 collection variables. Today: test on a `REJECTED` payment → verify `409 INVALID_STATE_TRANSITION`, and test nonexistent `paymentId: "999999999"` → `404 RESOURCE_NOT_FOUND`.

### 10. Failure Scenarios
- **Nonexistent payment:** `404 RESOURCE_NOT_FOUND`.
- **Payment not owned by customer:** `403 FORBIDDEN`.
- **Payment status not `COMPLETED`:** `409 INVALID_STATE_TRANSITION`.
- **Duplicate dispute on same payment:** `409 CONFLICT`.
- **Reason < 5 chars:** `400 VALIDATION_ERROR`.

### 11. Next Request
- Proceed to **DSP-002 — List Own Dispute Tickets (Customer)**. Save `data.id` (`disputeId`).

### 12. Manual Checklist
- [ ] Negative `404` / `409` verified (positive flow **BLOCKED** until `COMPLETED` payment reachable).
- [ ] Role restriction (`403` for Admin/Agent) verified.

---

## DSP-002 — List Own Dispute Tickets (Customer)

### 1. Overview
- **Module:** Payment Processing (`DisputesModule`) — `DisputesController.listMyDisputes` → `DisputesService.listMyDisputes`
- **Feature:** Customer Dispute History
- **HTTP Method:** `GET`
- **Exact Endpoint:** `GET /api/v1/disputes/me`
- **Purpose:** List paginated dispute tickets opened by the authenticated customer.
- **Business Scenario:** Customer checks status of their dispute tickets.

### 2. Prerequisites
- Customer `accessToken`. (Runs live today even when 0 disputes exist.)

### 3. Postman Configuration
- **Collection:** `PayLink — Group 4 Payment Processing (Osama)` | **Folder:** `Disputes` | **Request:** `GET /api/v1/disputes/me — List Own Dispute Tickets (Customer)`.

### 4. Authentication
- **Required:** Yes. **Role:** `CUSTOMER` only. Bearer `{{accessToken}}`.

### 5. Request Details
- **Method:** `GET` | **URL:** `{{baseUrl}}/api/v1/disputes/me?page=1&limit=20` (optional `&status=PENDING_SUPPORT_REVIEW&paymentId=...`)

### 6. Request Body Explanation (`ListDisputesQueryDto`)
- `page` (default 1), `limit` (1..100, default 20), `status` (`PENDING_SUPPORT_REVIEW | APPROVED | REJECTED`), `paymentId` (`/^[1-9]\d*$/`).

### 7. Expected Response
- **HTTP Status:** `200 OK` — Paginated `DisputeTicketDto[]`.

### 8. Internal Business Logic
- Queries `dispute_tickets` strictly filtered by `requestedByUserId = requester.userId`.

### 9. Verification
- Status `200`, `data` array + `meta` present.

### 10. Failure Scenarios
- **Non-Customer role:** `403 FORBIDDEN`.

### 11. Next Request
- Proceed to **DSP-003 — List All Dispute Tickets (Support/Admin)**.

### 12. Manual Checklist
- [ ] Request executed (`200`).
- [ ] Response body verified.

---

## DSP-003 — List All Dispute Tickets (Support/Admin)

### 1. Overview
- **Module:** Payment Processing (`DisputesModule`) — `DisputesController.listDisputes` → `DisputesService.listDisputes`
- **Feature:** Support/Admin Dispute Review Queue
- **HTTP Method:** `GET`
- **Exact Endpoint:** `GET /api/v1/disputes`
- **Purpose:** List all customer dispute tickets with optional `status` and `paymentId` filters.
- **Business Scenario:** Support officer reviews open `PENDING_SUPPORT_REVIEW` disputes.

### 2. Prerequisites
- `adminAccessToken` (or Support JWT). (Runs live today even when 0 disputes exist.)

### 3. Postman Configuration
- **Collection:** `PayLink — Group 4 Payment Processing (Osama)` | **Folder:** `Disputes` | **Request:** `GET /api/v1/disputes — List All Dispute Tickets (Support/Admin)`.

### 4. Authentication
- **Required:** Yes. **Roles:** `SUPPORT`, `ADMIN`. Bearer `{{adminAccessToken}}`.

### 5. Request Details
- **Method:** `GET` | **URL:** `{{baseUrl}}/api/v1/disputes?page=1&limit=20`

### 6. Request Body Explanation
- Query `ListDisputesQueryDto` (`page`, `limit`, `status?`, `paymentId?`).

### 7. Expected Response
- **HTTP Status:** `200 OK` — Paginated `DisputeTicketDto[]`.

### 8. Internal Business Logic
- Queries all `dispute_tickets` with optional filters.

### 9. Verification
- Status `200`, `data` array + `meta` present. Test with Customer token → `403 FORBIDDEN`.

### 10. Failure Scenarios
- **Customer/Agent token:** `403 FORBIDDEN`.

### 11. Next Request
- Proceed to **DSP-004 — Get Dispute Ticket By ID**.

### 12. Manual Checklist
- [ ] Request executed (`200`).
- [ ] Customer `403` verified.

---

## DSP-004 — Get Dispute Ticket By ID

### 1. Overview
- **Module:** Payment Processing (`DisputesModule`) — `DisputesController.getDisputeById` → `DisputesService.getDisputeByIdForRequester`
- **Feature:** Ownership-Enforced Dispute Inspection
- **HTTP Method:** `GET`
- **Exact Endpoint:** `GET /api/v1/disputes/:id`
- **Purpose:** Retrieve one dispute ticket (`SUPPORT`/`ADMIN` any; `CUSTOMER` own `requestedByUserId` only).
- **Business Scenario:** Inspecting a dispute's status and review metadata.

### 2. Prerequisites
- `disputeId` set (positive flow blocked until `DSP-001` succeeds; `404` testable today with `id=999999999`).

### 3. Postman Configuration
- **Collection:** `PayLink — Group 4 Payment Processing (Osama)` | **Folder:** `Disputes` | **Request:** `GET /api/v1/disputes/:id — Get Dispute Ticket By ID`.

### 4. Authentication
- **Required:** Yes (no `@Roles` decorator; service checks `SUPPORT`/`ADMIN` or `requestedByUserId === requester.userId`).

### 5. Request Details
- **Method:** `GET` | **URL:** `{{baseUrl}}/api/v1/disputes/{{disputeId}}`

### 6. Request Body Explanation
- Path param `id` (`ParseBigIntPipe`).

### 7. Expected Response
- **HTTP Status:** `200 OK` — `{ "success": true, "data": <DisputeTicketDto> }`.

### 8. Internal Business Logic
- Loads dispute (`404`) → enforces ownership (`403 FORBIDDEN`).

### 9. Verification
- Positive: `200`, `data.id === {{disputeId}}`. Today: `GET /api/v1/disputes/999999999` → `404 RESOURCE_NOT_FOUND`.

### 10. Failure Scenarios
- **Cross-user access:** `403 FORBIDDEN`; **Missing ID:** `404 RESOURCE_NOT_FOUND`; **Invalid ID:** `400 VALIDATION_ERROR`.

### 11. Next Request
- Proceed to **DSP-005 — Approve Dispute & Trigger Refund**.

### 12. Manual Checklist
- [ ] Negative `404` verified (positive flow **BLOCKED** until `COMPLETED` payment reachable).

---

## DSP-005 — Approve Dispute & Issue Bill-Only Refund (Support/Admin)

### 1. Overview
- **Module:** Payment Processing (`DisputesModule` → `RefundsModule`) — `DisputesController.approveDispute` → `DisputesService.approveDispute` → `RefundsService.executeCompletedPaymentRefund`
- **Feature:** Dispute Approval + Automatic Chained Bill-Only Refund
- **HTTP Method:** `PATCH`
- **Exact Endpoint:** `PATCH /api/v1/disputes/:id/approve`
- **Purpose:** Approve a `PENDING_SUPPORT_REVIEW` dispute AND automatically execute the `DISPUTE_REFUND` for `payment.billAmount` (retaining `serviceFee` and `agentCommission`).
- **Business Scenario:** Support approves customer's dispute and credits the customer wallet (Workflow F).

### 2. Prerequisites
- `adminAccessToken` (or Support JWT; cannot be the same user who opened the dispute!).
- `disputeId` in `PENDING_SUPPORT_REVIEW` (**BLOCKED** by BLOCKER-01: `executeCompletedPaymentRefund` throws `501`, triggering compensation revert of the dispute back to `PENDING_SUPPORT_REVIEW`).

### 3. Postman Configuration
- **Collection:** `PayLink — Group 4 Payment Processing (Osama)` | **Folder:** `Disputes` | **Request:** `PATCH /api/v1/disputes/:id/approve — Approve Dispute & Issue Bill-Only Refund (Support/Admin)`.

### 4. Authentication
- **Required:** Yes. **Roles:** `SUPPORT`, `ADMIN`. Bearer `{{adminAccessToken}}`.

### 5. Request Details
- **Method:** `PATCH` | **URL:** `{{baseUrl}}/api/v1/disputes/{{disputeId}}/approve` | **Headers:** `Content-Type: application/json`, `Authorization: Bearer {{adminAccessToken}}`
- **Body:**
  ```json
  {
    "notes": "Verified wrong meter number with utility provider; approving bill-amount refund"
  }
  ```

### 6. Request Body Explanation (`ResolveDisputeTicketDto`)

| Field | Type | Required? | Meaning | Validation | Example |
|---|---|---|---|---|---|
| `notes` | `string` | Yes | Resolution rationale (also passed as refund `reason`) | `@Length(5, 500)`, trimmed >= 5 chars | `"Verified wrong meter number..."` |

### 7. Expected Response
- **HTTP Status:** `200 OK`
- **Response Structure:** `DisputeTicketDto` with `status: "APPROVED"`, `reviewedByUserId`, `resolvedAt`, AND nested `refundTransaction: RefundTransactionDto` (`status: "COMPLETED"`, `refundAmount === payment.billAmount`, `retainedServiceFee === payment.serviceFee`, `retainedAgentCommission === payment.agentCommission`).

### 8. Internal Business Logic
- Rejects self-review (`403`) → CAS `PENDING_SUPPORT_REVIEW → APPROVED` (`409` if already resolved) → calls `RefundsService.executeCompletedPaymentRefund` (notifies biller cancellation + posts `DISPUTE_REFUND` journal + keeps `Payment.status = COMPLETED`) → if `NotImplementedException`, reverts dispute back to `PENDING_SUPPORT_REVIEW` and rethrows `501`.

### 9. Verification
- Once unblocked: `200`, `data.status === "APPROVED"`, `data.refundTransaction.status === "COMPLETED"`, `refundId` auto-saved to Group 4 collection variables, customer `availableBalance` increased by `billAmount` ONLY, and original `Payment.status` remains `COMPLETED`.

### 10. Failure Scenarios
- **Customer/Agent token or self-review:** `403 FORBIDDEN`.
- **Already resolved dispute:** `409 INVALID_STATE_TRANSITION`.
- **Biller rejects cancellation:** `422 CONFLICT` (`RefundTransaction` marked `FAILED` / `REJECTED_BY_BILLER`; dispute stays `APPROVED`).
- **BLOCKER-01:** `501` (dispute safely reverted to `PENDING_SUPPORT_REVIEW`).

### 11. Next Request
- Proceed to **DSP-006 — Reject Dispute Ticket**.

### 12. Manual Checklist
- [ ] Tracked as **BLOCKED (BLOCKER-01 + BLOCKER-02)** for positive flow; role `403` and missing `404` verifiable today.

---

## DSP-006 — Reject Dispute Ticket (Support/Admin)

### 1. Overview
- **Module:** Payment Processing (`DisputesModule`) — `DisputesController.rejectDispute` → `DisputesService.rejectDispute`
- **Feature:** Terminal Dispute Rejection (Zero Financial Impact)
- **HTTP Method:** `PATCH`
- **Exact Endpoint:** `PATCH /api/v1/disputes/:id/reject`
- **Purpose:** Reject a `PENDING_SUPPORT_REVIEW` dispute with no refund and no ledger entries.
- **Business Scenario:** Support confirms the utility payment was valid and rejects the customer's dispute.

### 2. Prerequisites
- `adminAccessToken` (or Support JWT), a `PENDING_SUPPORT_REVIEW` `disputeId` (positive flow blocked until a `COMPLETED` payment exists).

### 3. Postman Configuration
- **Collection:** `PayLink — Group 4 Payment Processing (Osama)` | **Folder:** `Disputes` | **Request:** `PATCH /api/v1/disputes/:id/reject — Reject Dispute Ticket (Support/Admin)`.

### 4. Authentication
- **Required:** Yes. **Roles:** `SUPPORT`, `ADMIN`. Bearer `{{adminAccessToken}}`.

### 5. Request Details
- **Method:** `PATCH` | **URL:** `{{baseUrl}}/api/v1/disputes/{{disputeId}}/reject` | **Headers:** `Content-Type: application/json`, `Authorization: Bearer {{adminAccessToken}}`
- **Body:**
  ```json
  {
    "notes": "Biller confirmed utility account belongs to customer; dispute rejected"
  }
  ```

### 6. Request Body Explanation
- `notes` (`ResolveDisputeTicketDto`): required string, 5–500 chars.

### 7. Expected Response
- **HTTP Status:** `200 OK` — `DisputeTicketDto` with `status: "REJECTED"`, `reviewedByUserId`, `resolvedAt`, and `refundTransaction: null`.

### 8. Internal Business Logic
- Rejects self-review (`403`) → CAS `PENDING_SUPPORT_REVIEW → REJECTED` (`409` if already resolved) → audit bridge (`DISPUTE_TICKET_REJECTED`) → SMS notification bridge → zero wallet/ledger changes.

### 9. Verification
- Status `200`, `data.status === "REJECTED"`, `data.refundTransaction === null`, wallet balance unchanged.

### 10. Failure Scenarios
- **Already resolved:** `409 INVALID_STATE_TRANSITION`; **Customer token / self-review:** `403 FORBIDDEN`; **Missing ID:** `404 RESOURCE_NOT_FOUND`.

### 11. Next Request
- Proceed to **REF-001 — Execute Completed-Payment Refund**.

### 12. Manual Checklist
- [ ] Tracked as **BLOCKED** for positive flow; `403`/`404` verifiable today.

---

## REF-001 — Execute Completed-Payment Refund (Support/Admin)

### 1. Overview
- **Module:** Payment Processing (`RefundsModule`) — [`refunds.controller.ts`](../../backend/src/modules/payment-processing/refunds/refunds.controller.ts) (`RefundsController.executeCompletedPaymentRefund`), [`refunds.service.ts`](../../backend/src/modules/payment-processing/refunds/refunds.service.ts) (`RefundsService.executeCompletedPaymentRefund`)
- **Feature:** Direct or Dispute-Linked Bill-Amount-Only Refund
- **HTTP Method:** `POST`
- **Exact Endpoint:** `POST /api/v1/refunds`
- **Purpose:** Issue a full bill-principal (`payment.billAmount`) refund on a `COMPLETED` payment, optionally referencing an `APPROVED` `disputeTicketId`, while keeping `Payment.status = COMPLETED` and retaining `serviceFee` & `agentCommission`.
- **Business Scenario:** Support/Admin executes a direct goodwill/operational refund without a customer dispute ticket (or retries after an approved dispute).

### 2. Prerequisites
- `adminAccessToken` (or Support JWT), a `COMPLETED` `paymentId` with no prior `INITIATED`/`COMPLETED` refund (**BLOCKED** for positive flow by BLOCKER-01 & BLOCKER-02).

### 3. Postman Configuration
- **Collection:** `PayLink — Group 4 Payment Processing (Osama)` | **Folder:** `Refunds` | **Request:** `POST /api/v1/refunds — Execute Completed-Payment Refund (Support/Admin)`.

### 4. Authentication
- **Required:** Yes. **Roles:** `SUPPORT`, `ADMIN`. Bearer `{{adminAccessToken}}`.

### 5. Request Details
- **Method:** `POST` | **URL:** `{{baseUrl}}/api/v1/refunds` | **Headers:** `Content-Type: application/json`, `Authorization: Bearer {{adminAccessToken}}`
- **Body:**
  ```json
  {
    "paymentId": "{{paymentId}}",
    "reason": "Support-approved completed bill payment refund"
  }
  ```
  *(Optional: `"disputeTicketId": "{{disputeId}}"` — must match `paymentId`, be `APPROVED`, and have no existing refund.)*

### 6. Request Body Explanation (`CreateCompletedPaymentRefundDto` — `refunds/dto/refund.dto.ts`)

| Field | Type | Required? | Meaning | Validation | Example |
|---|---|---|---|---|---|
| `paymentId` | `string` | Yes | Original `COMPLETED` payment ID | `/^[1-9]\d*$/` | `"1"` |
| `disputeTicketId` | `string \| null` | No | Optional linked `APPROVED` dispute ID | `/^[1-9]\d*$/` | `"1"` |
| `reason` | `string` | Yes | Refund justification | `@Length(5, 500)`, trimmed >= 5 chars | `"Support-approved completed bill payment refund"` |

*Note:* **There is NO `refundAmount` field** — the service always derives `refundAmount = payment.billAmount` (no partial refunds supported). Passing `refundAmount` fails with `400 VALIDATION_ERROR` (`forbidNonWhitelisted`).

### 7. Expected Response
- **HTTP Status:** `201 Created`
- **Constructed Illustration (`RefundTransactionDto`):**
  ```json
  {
    "success": true,
    "data": {
      "id": "1",
      "paymentId": "1",
      "disputeTicketId": null,
      "refundAmount": "350.00",
      "retainedServiceFee": "2.50",
      "retainedAgentCommission": "0.00",
      "status": "COMPLETED",
      "reason": "Support-approved completed bill payment refund",
      "billerCancellationStatus": "CONFIRMED",
      "createdAt": "2026-12-09T21:35:00.000Z",
      "updatedAt": "2026-12-09T21:35:00.000Z"
    }
  }
  ```

### 8. Internal Business Logic
- Validates role (`403`), payment exists (`404`) & `status === COMPLETED` (`409 INVALID_STATE_TRANSITION`), no existing `INITIATED`/`COMPLETED` refund (`409 CONFLICT`), optional dispute linkage (`404`/`400`/`409`) → inserts `refund_transactions` (`INITIATED`, `NOT_SENT`) → calls `billerGateway.notifyCancellation` (`true` → `CONFIRMED`; `false` → marks `FAILED`/`REJECTED_BY_BILLER`, throws `422`; missing adapter `503` → continues with `NOT_SENT`) → single tx: `financialGateway.postCompletedPaymentRefund` (`DISPUTE_REFUND`: `DEBIT SYS_BILLER_SETTLEMENT_CLEARING`, `CREDIT WALLET_<payer>_AVAILABLE` for `billAmount`) + updates refund `COMPLETED` + audit bridge.

### 9. Verification
- Run Postman negative request `POST /api/v1/refunds — Negative Customer Forbidden 403` today.
- Once unblocked: verify `201`, `refundId` auto-saved, customer `availableBalance` +`billAmount`, `Payment.status` still `COMPLETED`, and duplicate `POST /api/v1/refunds` returns `409 CONFLICT`.

### 10. Failure Scenarios
- **Customer/Agent token:** `403 FORBIDDEN`.
- **Nonexistent payment:** `404 RESOURCE_NOT_FOUND`.
- **Payment not `COMPLETED`:** `409 INVALID_STATE_TRANSITION`.
- **Duplicate refund on same payment:** `409 CONFLICT`.
- **Biller rejects cancellation:** `422 CONFLICT`.
- **BLOCKER-01:** `501` (`refund_transactions` row updated to `FAILED`).

### 11. Next Request
- Proceed to **REF-002 — List Refund Transactions**.

### 12. Manual Checklist
- [ ] Negative Customer 403 verified; positive flow tracked as **BLOCKED (BLOCKER-01 + BLOCKER-02)**.

---

## REF-002 — List Refund Transactions

### 1. Overview
- **Module:** Payment Processing (`RefundsModule`) — `RefundsController.listRefunds` → `RefundsService.listRefunds`
- **Feature:** Role-Scoped Paginated Refund History
- **HTTP Method:** `GET`
- **Exact Endpoint:** `GET /api/v1/refunds`
- **Purpose:** List refund transactions (`CUSTOMER`/`AGENT` scoped to owned payments; `SUPPORT`/`ADMIN` all refunds).
- **Business Scenario:** Reviewing executed refunds.

### 2. Prerequisites
- Any valid JWT (`accessToken` or `adminAccessToken`). (Runs live today even when empty.)

### 3. Postman Configuration
- **Collection:** `PayLink — Group 4 Payment Processing (Osama)` | **Folder:** `Refunds` | **Request:** `GET /api/v1/refunds — List Refund Transactions`.

### 4. Authentication
- **Required:** Yes. **Roles:** `CUSTOMER`, `AGENT`, `SUPPORT`, `ADMIN`.

### 5. Request Details
- **Method:** `GET` | **URL:** `{{baseUrl}}/api/v1/refunds?page=1&limit=20` (optional `&paymentId=...&status=COMPLETED`)

### 6. Request Body Explanation (`ListRefundsQueryDto`)
- `page` (default 1), `limit` (1..100, default 20), `paymentId` (`/^[1-9]\d*$/`), `status` (`INITIATED | COMPLETED | FAILED`).

### 7. Expected Response
- **HTTP Status:** `200 OK` — Paginated `RefundTransactionDto[]`.

### 8. Internal Business Logic
- Filters `refund_transactions` by payment ownership for non-privileged roles.

### 9. Verification
- Status `200`, `data` array + `meta` returned.

### 10. Failure Scenarios
- **Invalid `status` enum:** `400 VALIDATION_ERROR`.

### 11. Next Request
- Proceed to **REF-003 — Get Refund Transaction By ID**.

### 12. Manual Checklist
- [ ] Request executed (`200`).
- [ ] Response body verified.

---

## REF-003 — Get Refund Transaction By ID

### 1. Overview
- **Module:** Payment Processing (`RefundsModule`) — `RefundsController.getRefundById` → `RefundsService.getRefundByIdForRequester`
- **Feature:** Ownership-Enforced Single Refund Inspection
- **HTTP Method:** `GET`
- **Exact Endpoint:** `GET /api/v1/refunds/:id`
- **Purpose:** Fetch a single `RefundTransactionDto` (`SUPPORT`/`ADMIN` any; `CUSTOMER`/`AGENT` own payment only).
- **Business Scenario:** Verifying exact `refundAmount`, `retainedServiceFee`, and `billerCancellationStatus`.

### 2. Prerequisites
- `refundId` set (or `999999999` for negative `404` test today).

### 3. Postman Configuration
- **Collection:** `PayLink — Group 4 Payment Processing (Osama)` | **Folder:** `Refunds` | **Request:** `GET /api/v1/refunds/:id — Get Refund Transaction By ID`.

### 4. Authentication
- **Required:** Yes (no `@Roles`; service enforces `SUPPORT`/`ADMIN` or payment owner).

### 5. Request Details
- **Method:** `GET` | **URL:** `{{baseUrl}}/api/v1/refunds/{{refundId}}`

### 6. Request Body Explanation
- Path param `id` (`ParseBigIntPipe`).

### 7. Expected Response
- **HTTP Status:** `200 OK` — `{ "success": true, "data": <RefundTransactionDto> }`.

### 8. Internal Business Logic
- Loads refund + payment (`404`) → verifies ownership (`403`).

### 9. Verification
- Positive: `200`, `data.id === {{refundId}}`. Today: `GET /api/v1/refunds/999999999` → `404 RESOURCE_NOT_FOUND`.

### 10. Failure Scenarios
- **Cross-user access:** `403 FORBIDDEN`; **Missing ID:** `404 RESOURCE_NOT_FOUND`; **Invalid ID:** `400 VALIDATION_ERROR`.

### 11. Next Request
- Proceed to **PART 8 — Cross-Module Integration Workflows**.

### 12. Manual Checklist
- [ ] Negative `404` verified (positive flow **BLOCKED** until refund can complete).

---

# PART 8 — CROSS-MODULE INTEGRATION WORKFLOWS

These end-to-end workflows verify cross-module boundaries based on [`docs/backend/MODULE_DEPENDENCY_MAP.md`](../backend/MODULE_DEPENDENCY_MAP.md) and verified service wiring in `backend/src/`.

### Cross-Module Readiness Matrix (Verified from Source)

| Workflow | Participating Modules | Current Runtime Status |
|---|---|---|
| **WF-A** — Customer Onboarding & KYC Tier Upgrade | `Users` → `Auth` → `KYC` → `Wallets` → `Ledger` | **EXECUTABLE TODAY** |
| **WF-B** — End-to-End Bill Payment | `Auth` → `Billers` → `Fees` → `BillInquiries` → `Wallets` → `Payments` → `Ledger` | **BLOCKED at Step 7** (`BLOCKER-01` & `BLOCKER-02`) |
| **WF-C** — Payment Idempotency & Conflict Prevention | `Auth` → `Payments` → `Fees` → `Wallets` | **PARTIALLY EXECUTABLE** (testable on `INITIATED` Agent Mode 2 or `REJECTED` insufficient-funds; `COMPLETED` replay **BLOCKED**) |
| **WF-D** — Payment Failure, Hold Release & Retry | `Payments` → `Billers` → `Ledger` → `Wallets` | **BLOCKED** (`BLOCKER-01` & `BLOCKER-02`) |
| **WF-E** — Async Biller Callback & Deduplication | `Payments` → `Billers` → `Ledger` → `Wallets` | **BLOCKED** for `SENT_TO_BILLER` positive settlement (`BLOCKER-01` & `BLOCKER-02`); negative `401`/`404` testable today |
| **WF-F** — Dispute Review & Bill-Only Refund | `Disputes` → `Refunds` → `Payments` → `Ledger` → `Wallets` | **BLOCKED** (`BLOCKER-01` & `BLOCKER-02`) |
| **WF-G** — 4-Role RBAC & Anti-IDOR Enforcement | `Auth` → `Users` → `KYC` → `Limits` → `Billers` → `Wallets` → `Ledger` → `Fees` → `Payments` → `Disputes` → `Refunds` | **EXECUTABLE TODAY** |
| **WF-H1** — Agent Cash Top-Up Closed-Loop Transfer | `Users` → `Auth` → `Wallets` → `Ledger` | **EXECUTABLE TODAY** |
| **WF-H2** — Biller Onboarding + Fee Schedule + Inquiry Preview | `Billers` → `Fees` → `BillInquiries` | **EXECUTABLE TODAY** |
| **WF-H3** — Account Block / Deactivation Cross-Module Enforcement | `Users` → `Auth` → `KYC` → `Wallets` → `Payments` | **EXECUTABLE TODAY** |

---

## Workflow A (WF-A) — Customer Onboarding & KYC Tier Upgrade

- **Status:** **EXECUTABLE TODAY**
- **Objective:** Verify that customer registration automatically provisions a double-entry EGP wallet, customer authentication issues a valid JWT, KYC submission updates user state, and Admin approval atomically promotes the customer from `BASIC` to `VERIFIED`.
- **Participating Modules:** `UsersModule`, `AuthModule`, `KycModule`, `WalletsModule`, `LedgerModule`.
- **Prerequisites:** Local NestJS + PostgreSQL running; Bootstrap `ADMIN` created and `adminAccessToken` stored in `PayLink Local`; fresh `customerPhoneNumber` (e.g., `01020000001`), `customerPassword` (`PayLinkPass!2026`), and unique email.

### Exact Ordered Postman Requests

| Step | Request (Collection → Folder → Request) | Auth | Expected Result | Save / Verify |
|---|---|---|---|---|
| 1 | `paylink-identity-administration` → `Users` → `POST /api/v1/users/register — Register Customer` | No Auth | `201 Created`; `role="CUSTOMER"`, `verificationTier="BASIC"`, `kycStatus="UNVERIFIED"`, `walletId` non-null | Auto-saves `userId`; note `walletId` |
| 2 | `paylink-identity-administration` → `Auth` → `POST /api/v1/auth/login — Authenticate User` | No Auth | `200 OK`; `tokenType="Bearer"`, `accessToken` returned | Auto-saves `accessToken`, `userId` |
| 3 | `paylink-identity-administration` → `Users` → `GET /api/v1/users/me — Get Own Profile` | `{{accessToken}}` | `200 OK`; `verificationTier="BASIC"`, `kycStatus="UNVERIFIED"`, `walletId` matches Step 1 | Confirm no `passwordHash` |
| 4 | `paylink-wallet-financial` → `Wallets` → `GET /api/v1/wallets/me — Get Own Wallet & Derived Balances` | `{{accessToken}}` | `200 OK`; `availableBalance="0.00"`, `heldBalance="0.00"`, 2 ledger accounts (`AVAILABLE`, `HELD`) | Auto-saves `walletId` in Group 3 |
| 5 | `paylink-identity-administration` → `KYC` → `POST /api/v1/kyc-submissions — Submit Customer KYC Documents` | `{{accessToken}}` | `201 Created`; `status="PENDING"`, `reviewedByUserId=null` | Auto-saves `kycSubmissionId` |
| 6 | `paylink-identity-administration` → `Users` → `GET /api/v1/users/me — Get Own Profile` | `{{accessToken}}` | `200 OK`; `kycStatus="PENDING_REVIEW"`, `verificationTier="BASIC"` | Confirm intermediate state |
| 7 | `paylink-identity-administration` → `KYC` → `GET /api/v1/kyc-submissions — List All KYC Submissions (Admin)` | `{{adminAccessToken}}` | `200 OK`; `{{kycSubmissionId}}` visible in queue | Confirm Admin visibility |
| 8 | `paylink-identity-administration` → `KYC` → `PATCH /api/v1/kyc-submissions/:id/review — Review KYC Submission (Admin)` | `{{adminAccessToken}}` | `200 OK`; `status="APPROVED"`, `reviewedByUserId` = Admin ID, `reviewedAt` non-null | Confirm reviewer invariant |
| 9 | `paylink-identity-administration` → `Users` → `GET /api/v1/users/me — Get Own Profile` | `{{accessToken}}` | `200 OK`; **`kycStatus="VERIFIED"` AND `verificationTier="VERIFIED"`** | Confirms atomic tier upgrade |

- **Database Verification:** Query `users`, `wallets`, `ledger_accounts`, and `kyc_submissions` (see Part 11 Query Q1 & Q2): 1 user (`VERIFIED`), 1 wallet (`EGP`), 2 ledger accounts (`WALLET_<id>_AVAILABLE`, `WALLET_<id>_HELD`), 1 `APPROVED` KYC row with `reviewed_by_user_id <> user_id`.
- **Failure Conditions:** Duplicate phone/email (`409`); trying to review with Customer or Support token (`403`); approving twice (`409 INVALID_STATE_TRANSITION`).
- **Cleanup:** Keep this verified customer for subsequent workflows, or use a new phone number per run.

---

## Workflow B (WF-B) — End-to-End Bill Payment

- **Status:** **BLOCKED at Step 7** (`DefaultPaymentFinancialGateway.holdFunds` returns `501 NotImplementedException` [BLOCKER-01]; `PAYMENT_BILLER_ADAPTERS` is `[]` [BLOCKER-02]). Steps 1–6 execute cleanly today!
- **Objective:** Verify the full bill payment flow from biller catalog → bill inquiry → wallet funding → payment initiation → ledger settlement → history & balance consistency.
- **Participating Modules:** `AuthModule`, `BillersModule`, `FeesModule`, `BillInquiriesModule`, `WalletsModule`, `PaymentsModule`, `LimitsModule`, `LedgerModule`.
- **Prerequisites:** Active customer from WF-A (`accessToken`); Bootstrap Admin (`adminAccessToken`); `ELECTROCO` biller in `MOCK` mode (`mockOutstandingAmount: "350.00"`) with `FIXED` fee `"2.50"` EGP (`WF-H2`); `billerId` copied into Groups 2, 3, and 4 collection variables.

### Exact Ordered Postman Requests

| Step | Request | Auth | Expected Result | Current Live Status |
|---|---|---|---|---|
| 1 | `paylink-identity-administration` → `Auth` → `POST /api/v1/auth/login` | No Auth | `200 OK`; Customer `accessToken` saved | **PASS-eligible** |
| 2 | `paylink-biller-management` → `Billers` → `GET /api/v1/billers` | `{{accessToken}}` | `200 OK`; `ELECTROCO` listed (`ACTIVE`, no `endpointConfig`) | **PASS-eligible** |
| 3 | `paylink-biller-management` → `Service Schemas` → `GET /api/v1/billers/:id/schemas` | `{{accessToken}}` | `200 OK`; `meter_number` (`^[0-9]{8,12}$`) returned | **PASS-eligible** |
| 4 | `paylink-biller-management` → `Bill Inquiries` → `POST /api/v1/bill-inquiries` | `{{accessToken}}` | `201 Created`; `outstandingAmount="350.00"`, `feeAmount="2.50"`, `totalDue="352.50"`, `status="ACTIVE"` (saves `inquiryId`) | **PASS-eligible** |
| 5 | `paylink-wallet-financial` → `Funding` → `POST /api/v1/wallets/me/top-ups/card` | `{{accessToken}}` | `200 OK`; `amount="500.00"`, `walletBalance.availableBalance` >= `"500.00"` | **PASS-eligible** |
| 6 | `paylink-wallet-financial` → `Wallets` → `GET /api/v1/wallets/me` | `{{accessToken}}` | `200 OK`; `availableBalance >= "352.50"`, `heldBalance="0.00"` | **PASS-eligible** |
| 7 | `paylink-payment-processing` → `Payments` → `POST /api/v1/payments — Initiate Bill Payment` *(optionally include `"billInquiryId": "<inquiryId>"`)* | `{{accessToken}}` | **Target (post-fix):** `200 OK`, `status="COMPLETED"`, `billAmount="350.00"`, `serviceFee="2.50"`, `totalAmount="352.50"`, saves `paymentId` & `paymentReference` | **BLOCKED (returns `501` at `holdFunds`)** |
| 8 | `paylink-payment-processing` → `Payments` → `GET /api/v1/payments/:id` | `{{accessToken}}` | `200 OK`; `status="COMPLETED"`, 4 `stateHistory` rows | **BLOCKED** |
| 9 | `paylink-payment-processing` → `Payments` → `GET /api/v1/payments/:id/history` | `{{accessToken}}` | `200 OK`; `null→INITIATED→FUNDS_HELD→SENT_TO_BILLER→COMPLETED` | **BLOCKED** |
| 10 | `paylink-payment-processing` → `Payments` → `GET /api/v1/payments` | `{{accessToken}}` | `200 OK`; payment appears in Customer history | **BLOCKED** |
| 11 | `paylink-wallet-financial` → `Wallets` → `GET /api/v1/wallets/me` | `{{accessToken}}` | `200 OK`; `availableBalance` reduced by `352.50`, `heldBalance="0.00"` | **BLOCKED** |
| 12 | `paylink-wallet-financial` → `Wallets` → `GET /api/v1/wallets/me/transactions` | `{{accessToken}}` | `200 OK`; shows `PAYMENT_HOLD` (DEBIT `AVAILABLE` `352.50`, CREDIT `HELD` `352.50`) + `PAYMENT_SETTLEMENT` (DEBIT `HELD` `352.50`) | **BLOCKED** |
| 13 | `paylink-wallet-financial` → `Ledger` → `GET /api/v1/ledger/daily-totals` | `{{adminAccessToken}}` | `200 OK`; `ledgerIntegrity.balanced=true`, `totalFeesEarned += 2.50`, `totalPaymentVolume += 350.00` | **BLOCKED** |

- **Database Verification (post-fix):** Run Part 11 Queries Q1, Q3, Q4, Q6: verify 2 `POSTED` journals linked to `payment_id` (`PAYMENT_HOLD` + `PAYMENT_SETTLEMENT`), `SUM(DEBIT) === SUM(CREDIT)` globally and per journal, and note whether `bill_inquiries.status` was updated to `CONSUMED` (currently a known gap in `PaymentsService`).
- **Cleanup:** Clear `idempotencyKey` before starting the next payment workflow.

---

## Workflow C (WF-C) — Payment Idempotency

- **Status:** **PARTIALLY EXECUTABLE TODAY** (executable using an Agent Mode 2 `INITIATED` payment OR an unfunded Customer `REJECTED` payment; full `COMPLETED` payment replay is **BLOCKED** by BLOCKER-01/02).
- **Objective:** Prove identical retries return cached results without duplicate rows/charges, while parameter tampering with a reused key returns `409 DUPLICATE_IDEMPOTENCY_KEY`.
- **Participating Modules:** `AuthModule`, `PaymentsModule`, `FeesModule`, `WalletsModule`.

### Exact Ordered Steps (Runnable Today via Agent Mode 2 `INITIATED` Payment)

1. Set a fresh `idempotencyKey` (e.g., `idem-wf-c-0001`) in `PayLink Local`.
2. Send `POST /api/v1/payments` using **Agent** token with `Idempotency-Key: idem-wf-c-0001` and body `{"billerId":"{{billerId}}","billReference":"MTR-IDEM-01","billAmount":"100.00","assistedCustomerPhone":"{{customerPhoneNumber}}"}` → expect **`202 Accepted`**, `status: "INITIATED"`, `approvalRequired: true`. Save `paymentId`.
3. Re-send the **exact same request** with `Idempotency-Key: idem-wf-c-0001` → expect **`202 Accepted`**, **`idempotentReplay: true`**, identical `data.id === paymentId`, and only 1 `payments` row in DB.
4. Send `POST /api/v1/payments` with the **SAME `Idempotency-Key: idem-wf-c-0001`** but changed `"billAmount": "101.00"` → expect **`409 Conflict`**, `error.code === "DUPLICATE_IDEMPOTENCY_KEY"`.
5. Send `POST /api/v1/payments` with the **SAME `Idempotency-Key: idem-wf-c-0001`** using a **different user's token** (Customer token) → expect **`409 Conflict`**, `error.code === "DUPLICATE_IDEMPOTENCY_KEY"`.
6. *(Post BLOCKER-01/02 fix):* Repeat Steps 1–4 using a funded Customer `COMPLETED` payment via `POST /api/v1/payments — Initiate Bill Payment` + `POST /api/v1/payments — Idempotent Payment Replay` and verify wallet balance is debited **once**.

- **Database Verification:** `SELECT COUNT(*) FROM payments WHERE idempotency_key = 'idem-wf-c-0001';` MUST equal `1`.

---

## Workflow D (WF-D) — Payment Failure, Hold Release & Retry

- **Status:** **BLOCKED** (`BLOCKER-01` & `BLOCKER-02`).
- **Objective:** Verify biller rejection (`FAILED → REFUNDED` automatic hold release) and biller timeout (`UNKNOWN` hold retention + `[1, 5, 15]` min retry schedule via `/refund-check` and `/retries/process-due`).
- **Participating Modules:** `BillersModule`, `PaymentsModule`, `LedgerModule`, `WalletsModule`.
- **Prerequisites (post-fix):** Funded customer wallet; Admin token; mock biller configured via `PATCH /api/v1/billers/:id`.

### Exact Ordered Steps (Post BLOCKER-01 & BLOCKER-02 Fix)

1. **Scenario D1 — Deterministic Biller Rejection (`FAILED → REFUNDED`):**
   - Admin calls `PATCH /api/v1/billers/{{billerId}}` setting `endpointConfig: {"mode":"MOCK","mockBehavior":"REJECT","mockOutstandingAmount":"100.00","timeoutMs":10000}`.
   - Customer calls `POST /api/v1/payments` (`billAmount: "100.00"`, fresh `Idempotency-Key`).
   - **Expected:** `200 OK`, `status: "REFUNDED"`; `GET /api/v1/payments/:id/history` shows `null → INITIATED → FUNDS_HELD → SENT_TO_BILLER → FAILED → REFUNDED`; `GET /api/v1/wallets/me` confirms `availableBalance` fully restored and `heldBalance === "0.00"`; ledger shows `PAYMENT_HOLD` + `PAYMENT_HOLD_RELEASE`.
2. **Scenario D2 — Deterministic Biller Timeout (`UNKNOWN` + Retry Recovery):**
   - Admin calls `PATCH /api/v1/billers/{{billerId}}` setting `endpointConfig: {"mode":"MOCK","mockBehavior":"TIMEOUT","timeoutMs":10000}`.
   - Customer calls `POST /api/v1/payments` (`billAmount: "100.00"`, fresh `Idempotency-Key`).
   - **Expected:** `202 Accepted`, `status: "UNKNOWN"`, `retryCount: 0`, `nextRetryAt` ~ `+1 min`; `GET /api/v1/wallets/me` confirms `heldBalance` **retains `totalAmount`** (funds NOT auto-released!).
   - Admin calls `POST /api/v1/payments/:id/refund-check` while still `TIMEOUT` → `200 OK`, `status: "UNKNOWN"`, `retryCount: 1`, `nextRetryAt` ~ `+5 min`.
   - Admin restores `endpointConfig.mockBehavior: "SUCCESS"` via `PATCH /api/v1/billers/{{billerId}}`, then calls `POST /api/v1/payments/:id/refund-check` (or waits for `nextRetryAt` and calls `POST /api/v1/payments/retries/process-due`) → `200 OK`, `status: "COMPLETED"`, `heldBalance === "0.00"`, `PAYMENT_SETTLEMENT` posted.
3. **Cleanup:** Restore `endpointConfig.mockBehavior: "SUCCESS"`.

---

## Workflow E (WF-E) — Async Biller Callback & Deduplication

- **Status:** **BLOCKED** for creating a live `SENT_TO_BILLER` payment (`BLOCKER-01` & `BLOCKER-02`). Negative tests (`404`, `401`) are executable today.
- **Objective:** Verify `REST_ASYNC` (`TOPUPNET`) payment enters `SENT_TO_BILLER`, settles on valid callback, ignores duplicate `externalEventId`, and rejects invalid signatures (`401`).
- **Participating Modules:** `BillersModule`, `FeesModule`, `PaymentsModule`, `LedgerModule`, `WalletsModule`.

### Exact Ordered Steps

1. Admin creates `TOPUPNET` (`protocol: "REST_ASYNC"`, `endpointConfig: {"mode":"MOCK","mockBehavior":"SUCCESS","mockOutstandingAmount":"350.00"}`) via `POST /api/v1/billers`, and configures fee via `PUT /api/v1/fees`.
2. *(Blocked today by BLOCKER-01/02)* Customer calls `POST /api/v1/payments` (`billerId` = `TOPUPNET`, `billAmount: "350.00"`) → expect `202 Accepted`, `status: "SENT_TO_BILLER"`, `externalTransactionReference: "MOCK-TOPUPNET-PAY-..."`, `heldBalance === "352.50"`.
3. **Invalid Signature Test:** Call `POST /api/v1/payments/callbacks/TOPUPNET — Negative Invalid Signature 401` (`signatureValid: false`, unique `externalEventId`) → expect `401 UNAUTHORIZED`; verify `payment_callbacks` row stored with `processing_status = 'INVALID_SIGNATURE'` and payment stays `SENT_TO_BILLER`.
4. **Valid Callback Test:** Call `POST /api/v1/payments/callbacks/TOPUPNET — Receive Valid Async Callback` (`signatureValid: true`, `eventType: "success"`, `payload: {"billAmount":"350.00"}`) → expect `200 OK`, `processingStatus: "PROCESSED"`, `paymentStatus: "COMPLETED"`; verify `heldBalance === "0.00"` and `PAYMENT_SETTLEMENT` posted.
5. **Duplicate Callback Test:** Call `POST /api/v1/payments/callbacks/TOPUPNET — Duplicate Callback Deduplication` (identical `externalEventId`) → expect `200 OK`, `duplicate: true`, `processingStatus: "DUPLICATE_IGNORED"`, zero extra ledger entries.

---

## Workflow F (WF-F) — Dispute Review & Bill-Only Refund

- **Status:** **BLOCKED** (`BLOCKER-01` & `BLOCKER-02`).
- **Objective:** Verify Customer dispute opening on a `COMPLETED` payment, Support/Admin approval automatically triggering a bill-amount-only `DISPUTE_REFUND` while retaining `serviceFee` & `agentCommission`, and `AMB-01` preservation of `Payment.status = COMPLETED`.
- **Participating Modules:** `DisputesModule`, `RefundsModule`, `PaymentsModule`, `LedgerModule`, `WalletsModule`.

### Exact Ordered Steps (Post BLOCKER-01 & BLOCKER-02 Fix)

1. Prerequisite: Customer owns a `COMPLETED` payment (`billAmount: "350.00"`, `serviceFee: "2.50"`, `totalAmount: "352.50"`). Record Customer's `availableBalance` before dispute.
2. Customer calls `POST /api/v1/disputes` → `201 Created`, `status: "PENDING_SUPPORT_REVIEW"`, saves `disputeId`.
3. Customer calls `GET /api/v1/disputes/me` and `GET /api/v1/disputes/{{disputeId}}` → `200 OK`.
4. Support (or Admin — different user than Customer) calls `GET /api/v1/disputes` → `200 OK`, sees pending ticket.
5. Support/Admin calls `PATCH /api/v1/disputes/{{disputeId}}/approve` → `200 OK`, `status: "APPROVED"`, `refundTransaction.status: "COMPLETED"`, `refundTransaction.refundAmount: "350.00"`, `refundTransaction.retainedServiceFee: "2.50"`, saves `refundId`.
6. Customer calls `GET /api/v1/payments/{{paymentId}}` → verify **`status` is STILL `"COMPLETED"`** (`AMB-01`), `disputeTicket.status === "APPROVED"`, and `refundTransactions[0].status === "COMPLETED"`.
7. Customer calls `GET /api/v1/wallets/me` → verify `availableBalance` increased by **`350.00` EGP ONLY** (NOT `352.50`).
8. Support/Admin calls `POST /api/v1/refunds` again for the same `paymentId` → verify **`409 CONFLICT`** (duplicate refund blocked).
9. *(Optional Rejection Branch):* On a second `COMPLETED` payment, open dispute and call `PATCH /api/v1/disputes/:id/reject` → `200 OK`, `status: "REJECTED"`, `refundTransaction: null`, wallet unchanged.

---

## Workflow G (WF-G) — 4-Role RBAC & Anti-IDOR Integration

- **Status:** **EXECUTABLE TODAY**
- **Objective:** Verify `RolesGuard` and service-level ownership rules across all 4 project roles (`CUSTOMER`, `AGENT`, `SUPPORT`, `ADMIN`) on live endpoints.
- **Participating Modules:** All 12 controllers across Groups 1–4.
- **Prerequisites:** Valid JWTs for Customer A, Customer B (second registered customer), Agent, Support, and Admin.

### Ordered Verification Matrix

| Step | Endpoint | Caller Role | Expected Status & Code | What It Proves |
|---|---|---|---|---|
| 1 | `GET /api/v1/users` | `CUSTOMER` / `AGENT` | `403 FORBIDDEN` | Staff directory restricted to `ADMIN`/`SUPPORT` |
| 2 | `GET /api/v1/users` | `SUPPORT` | `200 OK` | Support can inspect user directory |
| 3 | `POST /api/v1/users` | `SUPPORT` | `403 FORBIDDEN` | Account provisioning is `ADMIN`-only |
| 4 | `GET /api/v1/users/{{customerB_Id}}` | `CUSTOMER` (Customer A) | `403 FORBIDDEN` | Anti-IDOR user profile protection |
| 5 | `PATCH /api/v1/kyc-submissions/:id/review` | `SUPPORT` | `403 FORBIDDEN` | KYC review strictly `ADMIN`-only (APR-09 / DEC-11) |
| 6 | `GET /api/v1/limits` | `CUSTOMER` / `AGENT` / `SUPPORT` | `403 FORBIDDEN` | Tier limit endpoints strictly `ADMIN`-only |
| 7 | `POST /api/v1/billers` | `CUSTOMER` / `SUPPORT` | `403 FORBIDDEN` | Biller management strictly `ADMIN`-only |
| 8 | `GET /api/v1/billers?status=DISABLED` | `CUSTOMER` / `SUPPORT` | `403 FORBIDDEN` | Disabled billers hidden from non-Admin |
| 9 | `POST /api/v1/bill-inquiries` | `ADMIN` / `SUPPORT` | `403 FORBIDDEN` | Bill inquiries restricted to `CUSTOMER`/`AGENT` |
| 10 | `GET /api/v1/wallets/{{customerB_walletId}}` | `CUSTOMER` (Customer A) | `403 FORBIDDEN` | Anti-IDOR wallet protection |
| 11 | `GET /api/v1/wallets/{{customerB_walletId}}` | `SUPPORT` | `200 OK` | Support read access to any wallet |
| 12 | `POST /api/v1/wallets/agent/cash-top-up` | `CUSTOMER` / `ADMIN` | `403 FORBIDDEN` | Agent cash top-up strictly `AGENT`-only |
| 13 | `GET /api/v1/ledger/daily-totals` | `CUSTOMER` / `SUPPORT` | `403 FORBIDDEN` | Daily ledger totals strictly `ADMIN`-only |
| 14 | `PUT /api/v1/fees` | `SUPPORT` | `403 FORBIDDEN` | Fee configuration writes strictly `ADMIN`-only |
| 15 | `GET /api/v1/fees` | `SUPPORT` | `200 OK` | Support can list active fee schedules |
| 16 | `POST /api/v1/payments` | `SUPPORT` / `ADMIN` | `403 FORBIDDEN` | Payment initiation restricted to `CUSTOMER`/`AGENT` |
| 17 | `POST /api/v1/refunds` | `CUSTOMER` / `AGENT` | `403 FORBIDDEN` | Refunds restricted to `SUPPORT`/`ADMIN` |
| 18 | `GET /api/v1/disputes` | `CUSTOMER` | `403 FORBIDDEN` | Global dispute queue restricted to `SUPPORT`/`ADMIN` |
| 19 | `POST /api/v1/disputes` | `AGENT` / `SUPPORT` / `ADMIN` | `403 FORBIDDEN` | Dispute opening strictly `CUSTOMER`-only |
| 20 | `PATCH /api/v1/users/{{adminId}}/block` | `SUPPORT` | `403 FORBIDDEN` | Support cannot block `SUPPORT` or `ADMIN` |

---

## Workflow H — Additional Workflows Discovered from Implementation

### Workflow H1 (WF-H1) — Agent Cash Top-Up Closed-Loop Transfer (**EXECUTABLE TODAY**)
- **Modules:** `UsersModule` → `AuthModule` → `WalletsModule` → `LedgerModule`.
- **Ordered Steps:**
  1. Admin provisions `AGENT` via `POST /api/v1/users` (`role: "AGENT"` → verify `walletId` auto-provisioned).
  2. Agent logs in via `POST /api/v1/auth/login` → copy token to `agentAccessToken`.
  3. Agent funds own wallet with `1000.00` EGP via `POST /api/v1/wallets/me/top-ups/card` (`Authorization: Bearer {{agentAccessToken}}`).
  4. Agent executes `POST /api/v1/wallets/agent/cash-top-up` (`customerPhoneNumber: {{customerPhoneNumber}}`, `amount: "250.00"`, `Idempotency-Key: agent-wf-h1-001`) → `200 OK`, Agent `availableBalance === "750.00"`.
  5. Repeat Step 4 with exact same `Idempotency-Key` → `200 OK`, `idempotentReplay: true`, Agent balance stays `"750.00"`.
  6. Customer calls `GET /api/v1/wallets/me` → Customer `availableBalance` increased by exactly `250.00`.
  7. Agent calls `GET /api/v1/wallets/agent/summary` → `cashTopUpsFundedCount: 1`, `cashTopUpsFundedTotal: "250.00"`.
  8. Admin calls `GET /api/v1/ledger/daily-totals` → `ledgerIntegrity.balanced === true`, `totalAgentCashTopUps >= "250.00"`.

### Workflow H2 (WF-H2) — Dynamic Biller Onboarding + Fee Schedule + Inquiry Preview (**EXECUTABLE TODAY**)
- **Modules:** `BillersModule` → `FeesModule` → `BillInquiriesModule`.
- **Ordered Steps:**
  1. Admin creates `TOPUPNET` (`REST_ASYNC`, `MOCK`, `mockOutstandingAmount: "200.00"`, schema `phone_number` regex `^01[0-9]{9}$`) via `POST /api/v1/billers`.
  2. Customer immediately calls `POST /api/v1/bill-inquiries` for `TOPUPNET` **before** fee configuration → confirms **`404 RESOURCE_NOT_FOUND`** (`"No fee configuration found for biller ..."`).
  3. Admin configures `PERCENTAGE` fee (`percentageRate: "1.50"`, `minFee: "5.00"`) via `PUT /api/v1/fees`.
  4. Customer calls `POST /api/v1/fees/preview` (`billAmount: "200.00"`, `isAgentAssisted: false`) → `200 OK`, `serviceFee: "5.00"` (since 1.5% of 200 = `3.00 < minFee 5.00`!), `totalAmount: "205.00"`.
  5. Customer calls `POST /api/v1/bill-inquiries` (`billReference: "01012345678"`, `parameters: {"phone_number":"01012345678"}`) → `201 Created`, `outstandingAmount: "200.00"`, `feeAmount: "5.00"`, `totalDue: "205.00"`, `inquiryData.feePreviewSource: "FEES_SERVICE"`.
  6. Admin disables `TOPUPNET` via `PATCH /api/v1/billers/:id/status` (`DISABLED`) → Customer inquiry returns `422 BILLER_DISABLED` → Admin reactivates (`ACTIVE`).

### Workflow H3 (WF-H3) — Account Block & Deactivation Cross-Module Enforcement (**EXECUTABLE TODAY**)
- **Modules:** `UsersModule` → `AuthModule` → `KycModule` → `WalletsModule` → `PaymentsModule`.
- **Ordered Steps:**
  1. Register disposable Customer C (`POST /api/v1/users/register`), login (`POST /api/v1/auth/login`), save token `tokenC` and `idC`.
  2. Admin/Support blocks Customer C (`PATCH /api/v1/users/{{idC}}/block`, `blocked: true`).
  3. Using `tokenC`: verify `GET /api/v1/users/me` (`200`), `POST /api/v1/kyc-submissions` (**`403 ACCOUNT_BLOCKED`**), `POST /api/v1/wallets/me/top-ups/card` (**`403 ACCOUNT_BLOCKED`**), and `POST /api/v1/payments` (**`403 ACCOUNT_BLOCKED`**).
  4. Admin unblocks Customer C (`blocked: false`) → verify `POST /api/v1/kyc-submissions` now succeeds (`201`).
  5. Admin soft-deactivates Customer C (`DELETE /api/v1/users/{{idC}}`) → verify `GET /api/v1/auth/me` with existing `tokenC` immediately returns **`401 UNAUTHORIZED`**, and fresh `POST /api/v1/auth/login` returns **`403 ACCOUNT_BLOCKED`**.

---

# PART 9 — COMPLETE NEGATIVE AND SECURITY TESTING

Execute these safe negative tests strictly against your local development environment (`http://localhost:3000`).

## A. Input Validation (`ValidationPipe`: `whitelist: true, forbidNonWhitelisted: true`)

| Test ID | Endpoint | Invalid Input Trigger | Expected Status & Error Code |
|---|---|---|---|
| `NEG-VAL-001` | `POST /api/v1/users/register` | Missing `password` or `password: "short"` (<8 chars) | `400 VALIDATION_ERROR` |
| `NEG-VAL-002` | `POST /api/v1/users/register` | Unexpected property `"role": "ADMIN"` (mass-assignment probe) | `400 VALIDATION_ERROR` (`property role should not exist`) |
| `NEG-VAL-003` | `PATCH /api/v1/users/me` | Empty body `{}` or `"verificationTier": "VERIFIED"` | `400 VALIDATION_ERROR` |
| `NEG-VAL-004` | `GET /api/v1/users/abc` & `/0` | Non-positive-integer path ID (`ParseBigIntPipe`) | `400 VALIDATION_ERROR` |
| `NEG-VAL-005` | `GET /api/v1/users?limit=101` | `limit > 100` or `page=0` | `400 VALIDATION_ERROR` |
| `NEG-VAL-006` | `PUT /api/v1/limits` | `dailyPaymentLimit: "0.00"`, `minSinglePayment: "500.00"`, `maxSinglePayment: "100.00"` *(in Postman)* | `400 VALIDATION_ERROR` |
| `NEG-VAL-007` | `GET /api/v1/limits/PLATINUM` | Invalid `VerificationTier` path param | `400 VALIDATION_ERROR` |
| `NEG-VAL-008` | `POST /api/v1/billers` | Empty `serviceSchemas: []`, invalid regex `"[unclosed"`, or `timeoutMs: 15000` (>10000) | `400 VALIDATION_ERROR` |
| `NEG-VAL-009` | `POST /api/v1/bill-inquiries` | `parameters: {"meter_number": "INVALID"}` *(in Postman)* or unknown parameter `{"extra": "1"}` | `400 VALIDATION_ERROR` |
| `NEG-VAL-010` | `POST /api/v1/wallets/me/top-ups/card` | Invalid Luhn PAN (`4111-1111-1111-1112`), expired date (`expiryYear: 2025, expiryMonth: 1`), or 2-digit CVV | `400 VALIDATION_ERROR` |
| `NEG-VAL-011` | `GET /api/v1/ledger/daily-totals?date=2026-02-31` | Non-existent calendar date | `400 VALIDATION_ERROR` |
| `NEG-VAL-012` | `PUT /api/v1/fees` | `feeType: "FIXED"` with `"percentageRate": "1.50"` or `feeType: "TIERED"` with `tierThreshold: "0.00"` | `400 VALIDATION_ERROR` |
| `NEG-VAL-013` | `POST /api/v1/payments` | Missing `Idempotency-Key` *(in Postman)*, key < 8 chars, `billAmount: "0.00"`, or `billAmount: "10.123"` (3 decimals) | `400 VALIDATION_ERROR` |
| `NEG-VAL-014` | `POST /api/v1/payments` (Customer) | Customer sends `"assistedCustomerPhone": "01012345678"` | `400 VALIDATION_ERROR` |
| `NEG-VAL-015` | `POST /api/v1/payments/:id/approve-otp` | `"otp": "12ab56"` (non-6-digit) | `400 VALIDATION_ERROR` |
| `NEG-VAL-016` | `POST /api/v1/refunds` | Sending unexpected `"refundAmount": "10.00"` or `"reason": "bad"` (<5 chars) | `400 VALIDATION_ERROR` |

## B. Authentication (`BearerAuthGuard` & `AuthService`)

| Test ID | Endpoint | Trigger | Expected Status & Error Code |
|---|---|---|---|
| `NEG-AUTH-001` | `POST /api/v1/auth/login` | Wrong password or unknown phone *(in Postman)* | `401 UNAUTHORIZED` |
| `NEG-AUTH-002` | `GET /api/v1/auth/me` | Missing `Authorization` header *(in Postman)* | `401 UNAUTHORIZED` |
| `NEG-AUTH-003` | `GET /api/v1/wallets/me` | Missing `Authorization` header *(in Postman)* | `401 UNAUTHORIZED` |
| `NEG-AUTH-004` | `GET /api/v1/auth/me` | Malformed header (`Authorization: Basic abc` or `Bearer` with no token) | `401 UNAUTHORIZED` |
| `NEG-AUTH-005` | `GET /api/v1/auth/me` | Tampered JWT signature or `alg: "none"` JWT | `401 UNAUTHORIZED` |
| `NEG-AUTH-006` | `GET /api/v1/auth/me` | Valid JWT belonging to a `DEACTIVATED` user | `401 UNAUTHORIZED` |
| `NEG-AUTH-007` | `POST /api/v1/auth/login` | Valid credentials for a `DEACTIVATED` user | `403 ACCOUNT_BLOCKED` |

## C. Authorization (`RolesGuard` & Ownership / Anti-IDOR)

| Test ID | Endpoint | Trigger | Expected Status & Error Code |
|---|---|---|---|
| `NEG-RBAC-001` | `PATCH /api/v1/kyc-submissions/:id/review` | Customer *(in Postman)* OR Support attempts KYC review | `403 FORBIDDEN` |
| `NEG-RBAC-002` | `POST /api/v1/billers` | Customer *(in Postman)* or Support attempts biller creation | `403 FORBIDDEN` |
| `NEG-RBAC-003` | `POST /api/v1/wallets/agent/cash-top-up` | Customer *(in Postman)* or Admin attempts agent cash top-up | `403 FORBIDDEN` |
| `NEG-RBAC-004` | `GET /api/v1/ledger/daily-totals` | Customer *(in Postman)* or Support views daily totals | `403 FORBIDDEN` |
| `NEG-RBAC-005` | `POST /api/v1/refunds` | Customer *(in Postman)* or Agent attempts refund execution | `403 FORBIDDEN` |
| `NEG-RBAC-006` | `GET /api/v1/users/:otherId`, `/wallets/:otherId`, `/bill-inquiries/:otherId`, `/payments/:otherId`, `/disputes/:otherId`, `/refunds/:otherId` | Customer A accesses Customer B's resource | `403 FORBIDDEN` |
| `NEG-RBAC-007` | `PATCH /api/v1/users/:adminId/role` & `DELETE /api/v1/users/:adminId` | Admin targets own account | `403 FORBIDDEN` |
| `NEG-RBAC-008` | `PATCH /api/v1/users/:adminId/block` | Support targets Support/Admin, or Admin targets another Admin | `403 FORBIDDEN` |

## D. Business Logic & State Machine Violations

| Test ID | Endpoint | Trigger | Expected Status & Error Code |
|---|---|---|---|
| `NEG-BIZ-001` | `POST /api/v1/users/register` | Duplicate `phoneNumber` or duplicate `email` | `409 CONFLICT` |
| `NEG-BIZ-002` | `POST /api/v1/kyc-submissions` | Customer submits KYC while already `PENDING` or `VERIFIED` | `409 CONFLICT` |
| `NEG-BIZ-003` | `PATCH /api/v1/kyc-submissions/:id/review` | Re-reviewing an already `APPROVED` or `REJECTED` submission | `409 INVALID_STATE_TRANSITION` |
| `NEG-BIZ-004` | `PATCH /api/v1/billers/:id/status` | Setting `DISABLED` on an already-`DISABLED` biller | `409 INVALID_STATE_TRANSITION` |
| `NEG-BIZ-005` | `POST /api/v1/bill-inquiries` | Missing biller (`999999999`, *in Postman*) or `DISABLED` biller | `404 RESOURCE_NOT_FOUND` / `422 BILLER_DISABLED` |
| `NEG-BIZ-006` | `POST /api/v1/wallets/me/top-ups/card` | Amount `"4.99"` or `"10000.01"` *(in Postman)* | `422 LIMIT_EXCEEDED` |
| `NEG-BIZ-007` | `POST /api/v1/wallets/me/top-ups/card` | Declined PAN `4000-0000-0000-0002` *(in Postman)* | `422 VALIDATION_ERROR` |
| `NEG-BIZ-008` | `POST /api/v1/wallets/agent/cash-top-up` | Agent balance `< amount`, or Agent targets self / non-Customer | `422 INSUFFICIENT_FUNDS` / `422 VALIDATION_ERROR` |
| `NEG-BIZ-009` | `POST /api/v1/payments` | `billAmount` > Customer `availableBalance` | `422 INSUFFICIENT_FUNDS` (payment saved as `REJECTED`) |
| `NEG-BIZ-010` | `POST /api/v1/payments` | `billAmount < minSinglePayment` (`"4.00"`) or `> dailyPaymentLimit` | `422 LIMIT_EXCEEDED` (payment saved as `REJECTED`) |
| `NEG-BIZ-011` | `POST /api/v1/payments` | `>= 5` payment attempts on same `payerWalletId` within 60s | `422 VELOCITY_BLOCKED` |
| `NEG-BIZ-012` | `POST /api/v1/payments/:id/approve-otp` | 3 consecutive wrong OTPs (`"000000"`) | `422 VALIDATION_ERROR` (3rd locks OTP & sets payment `REJECTED`) |
| `NEG-BIZ-013` | `POST /api/v1/payments/:id/refund-check` & `/release-hold` | Invoked on payment not in `UNKNOWN` / not in `FAILED` | `409 INVALID_STATE_TRANSITION` |
| `NEG-BIZ-014` | `POST /api/v1/disputes` | Non-`COMPLETED` payment or second dispute on same payment | `409 INVALID_STATE_TRANSITION` / `409 CONFLICT` |
| `NEG-BIZ-015` | `POST /api/v1/refunds` | Non-`COMPLETED` payment or duplicate refund on already-refunded payment | `409 INVALID_STATE_TRANSITION` / `409 CONFLICT` |

## E. Idempotency & Concurrency

| Test ID | Endpoint | Trigger | Expected Status & Behavior |
|---|---|---|---|
| `NEG-IDEM-001` | `POST /api/v1/wallets/me/top-ups/card` | Same `Idempotency-Key`, different `amount` | `409 DUPLICATE_IDEMPOTENCY_KEY` |
| `NEG-IDEM-002` | `POST /api/v1/wallets/agent/cash-top-up` | Same `Idempotency-Key`, different `customerPhoneNumber` or `amount` | `409 DUPLICATE_IDEMPOTENCY_KEY` |
| `NEG-IDEM-003` | `POST /api/v1/payments` | Same `Idempotency-Key`, different `billAmount`/`billerId`/`billReference` or different user | `409 DUPLICATE_IDEMPOTENCY_KEY` |
| `NEG-IDEM-004` | `POST /api/v1/payments/callbacks/:billerCode` | Repeated `externalEventId` *(in Postman)* | `200 OK` (`duplicate: true, processingStatus: "DUPLICATE_IGNORED"`) |
| `NEG-IDEM-005` | `POST /api/v1/wallets/agent/cash-top-up` | Two concurrent transfers exceeding Agent balance | `FOR UPDATE` row lock serializes in ascending `walletId` order; one succeeds (`200`), second fails (`422 INSUFFICIENT_FUNDS`) |

## F. Financial Integrity

| Test ID | Verification Target | Expected Invariant |
|---|---|---|
| `NEG-FIN-001` | Declined card top-up (`4000-0000-0000-0002`) | `wallet_funding_transactions` row saved as `FAILED`; **0** `journal_transactions` and **0** `ledger_entries` created; balance unchanged |
| `NEG-FIN-002` | Rejected payment (`INSUFFICIENT_FUNDS` / `LIMIT_EXCEEDED`) | `payments.status = 'REJECTED'`; **0** `PAYMENT_HOLD` journals; `availableBalance` and `heldBalance` unchanged |
| `NEG-FIN-003` | Daily operational totals (`GET /api/v1/ledger/daily-totals`) | `ledgerIntegrity.balanced === true` and `totalDebits === totalCredits` across all operations |
| `NEG-FIN-004` | PostgreSQL immutability triggers (`20261207120000`) | Direct `UPDATE`/`DELETE` on `ledger_entries` or `POSTED` `journal_transactions` is blocked by PostgreSQL (`SQLSTATE 23000`); do NOT execute destructive SQL outside verifying trigger presence via `pg_trigger` (see Part 11 Query Q9) |

## G. API & HTTP Status Behavior

- Confirmed HTTP codes implemented across PayLink: **`200 OK`**, **`201 Created`**, **`202 Accepted`** (async/OTP/UNKNOWN payments), **`400 Bad Request`**, **`401 Unauthorized`**, **`403 Forbidden`**, **`404 Not Found`**, **`409 Conflict`**, **`422 Unprocessable Entity`** (`DomainException` default), **`500 Internal Server Error`**, **`501 Not Implemented`** (unresolved stubs/missing adapter), **`502 Bad Gateway`**, **`503 Service Unavailable`**, **`504 Gateway Timeout`**.

## H. Security Checks (Local Safe Verification Only)

| Test ID | Security Area | Check & Expected Result |
|---|---|---|
| `NEG-SEC-001` | Password Exposure | Inspect all `auth/*` and `users/*` JSON responses: `passwordHash` must NEVER appear. In DB, `users.password_hash` must start with `scrypt$16384$8$1$`. |
| `NEG-SEC-002` | Card PAN & CVV Handling | After `WAL-002`, inspect `wallet_funding_transactions`, `journal_transactions.description`, and server logs: full 16-digit PAN and CVV must NEVER appear (only `****1111`). |
| `NEG-SEC-003` | OTP Secret Protection | Inspect `POST /api/v1/payments` (Agent Mode 2) and `GET /api/v1/payments/:id`: `otpHash` must NEVER appear in responses; DB stores only `salt:scryptHash`. |
| `NEG-SEC-004` | Biller Secret Redaction | Create/update biller with `endpointConfig: {"mode":"MOCK","apiKey":"super-secret","password":"abc"}`: Admin response must redact secret keys to `"[REDACTED]"`; Customer `GET /billers` must omit `endpointConfig` entirely. *(Known edge case: `sanitizeEndpointConfig` does not recurse into arrays.)* |
| `NEG-SEC-005` | Error Information Leakage | Trigger `404` (`SYS-003`), `400`, `401`, and `503` (`/health/db`): responses must never expose stack traces (`at `), SQL statements, `DATABASE_URL`, or `JWT_SECRET`. |
| `NEG-SEC-006` | Callback Authenticity | `POST /api/v1/payments/callbacks/:billerCode` with `signatureValid: false` *(in Postman)* MUST return `401 UNAUTHORIZED` and leave payment state untouched. *(Flag for External Phase: replace body boolean with real cryptographic HMAC header verification per `OQ-03`.)* |
| `NEG-SEC-007` | KYC Document Reference Safety | `POST /api/v1/kyc-submissions` stores only opaque `documentReference` string (max 255 chars), never raw binary PII. |

---

# PART 10 — POSTMAN AUTOMATION, VARIABLES & MANUAL EXECUTION GUIDE

## A. Environment vs. Collection Variables

1. **`PayLink Local` Environment (`backend/postman/environments/PayLink Local.environment.yaml`)** holds 11 shared variables: `baseUrl`, `accessToken`, `adminAccessToken`, `idempotencyKey`, `customerPhoneNumber`, `customerPassword`, `targetPhoneNumber`, `targetPassword`, `userId`, `targetUserId`, `kycSubmissionId`.
2. **Collection-Scoped Variables** (isolated per collection — MUST be copied manually when moving across collections):
   - Group 2 (`paylink-biller-management`): `billerId`, `billerCode`, `inquiryId`, `inquiryReference`.
   - Group 3 (`paylink-wallet-financial`): `agentAccessToken`, `walletId`, `billerId`, `targetCustomerPhone`.
   - Group 4 (`paylink-payment-processing`): `billerId` (defaults to `"1"`!), `billerCode` (defaults to `"TOPUPNET"`!), `paymentId`, `paymentReference`, `externalTransactionReference`, `refundId`, `disputeId`.
3. **Precedence Rule in Postman:** Environment Variables override Collection Variables of the same name. Keep `baseUrl` consistent (`http://localhost:3000`).

## B. Automatic Token Storage (Grounded in Actual Login Response)

`POST /api/v1/auth/login` returns `{ "success": true, "data": { "accessToken": "...", "tokenType": "Bearer", "expiresIn": 3600, "user": { "id": "...", "role": "..." } } }`.

- **Existing script in `POST /api/v1/auth/login — Authenticate User`** (already present):
  ```javascript
  const body = pm.response.json();
  pm.environment.set('accessToken', body.data.accessToken);
  pm.environment.set('userId', body.data.user.id);
  ```
- **Role-Aware Tip (if you duplicate the login request locally for Admin/Agent/Support — do NOT edit tracked YAML unless approved):**
  ```javascript
  const body = pm.response.json();
  if (pm.response.code === 200 && body?.data?.accessToken) {
    const role = body.data.user?.role;
    if (role === 'ADMIN') {
      pm.environment.set('adminAccessToken', body.data.accessToken);
    } else if (role === 'AGENT') {
      pm.environment.set('agentAccessToken', body.data.accessToken);
    } else if (role === 'SUPPORT') {
      pm.environment.set('supportAccessToken', body.data.accessToken);
    } else {
      pm.environment.set('accessToken', body.data.accessToken);
      pm.environment.set('userId', body.data.user.id);
    }
  }
  ```

## C. Automatic ID Storage (Existing Collection Scripts)

| Request | Existing Script Writes | Scope | Consumed By |
|---|---|---|---|
| `POST /api/v1/users/register` | `userId` (`body.data.id`) | Environment | `GET /users/{{userId}}`, `PATCH /users/{{userId}}/block` |
| `POST /api/v1/users` (Admin) | `targetUserId` (`body.data.id`) | Environment | `PATCH /users/{{targetUserId}}/role`, `DELETE /users/{{targetUserId}}` |
| `POST /api/v1/kyc-submissions` | `kycSubmissionId` (`body.data.id`) | Environment | `GET/PATCH /kyc-submissions/{{kycSubmissionId}}` |
| `POST /api/v1/billers` | `billerId`, `billerCode` | Group 2 Collection | `GET/PATCH/PUT /billers/{{billerId}}`, `POST /bill-inquiries` |
| `POST /api/v1/bill-inquiries` | `inquiryId`, `inquiryReference` | Group 2 Collection | `GET /bill-inquiries/{{inquiryId}}`, `/reference/{{inquiryReference}}` |
| `GET /api/v1/wallets/me` | `walletId` | Group 3 Collection | `GET /wallets/{{walletId}}`, `GET /wallets/{{walletId}}/transactions` |
| `POST /api/v1/payments` | `idempotencyKey` (`beforeRequest`, Env); `paymentId`, `paymentReference`, `externalTransactionReference` (`afterResponse`, Group 4 Collection) | Env + Group 4 Collection | Replay, `GET /payments/{{paymentId}}`, Callbacks, Retries, Disputes, Refunds |
| `POST /api/v1/disputes` | `disputeId` | Group 4 Collection | `GET/PATCH /disputes/{{disputeId}}` |
| `PATCH /api/v1/disputes/:id/approve` & `POST /api/v1/refunds` | `refundId` | Group 4 Collection | `GET /refunds/{{refundId}}` |

## D. Existing Assertions vs. Recommended Additions

- **Already Present in All 85 Existing Requests:** Every single request has an `afterResponse` script checking HTTP status code, `{ success: true, data }` (or `{ success: false, error: { code } }`), BigInt string formatting, 2-decimal money regex `/^\d+\.\d{2}$/`, `passwordHash` absence, and `ledgerIntegrity.balanced === true`.
- **Recommended Optional Assertions (not yet in collections):**
  - Assert `responseTime < 2000` ms on local DB endpoints.
  - On `POST /api/v1/bill-inquiries`, assert `Number(data.totalDue) === Number((Number(data.outstandingAmount) + Number(data.feeAmount)).toFixed(2))`.
  - On `GET /api/v1/payments/:id`, assert no `otpHash` key exists inside `data.agentApprovals`.

## E. Beginner Step-by-Step Manual Execution Procedure

1. Select **`PayLink Local`** in the top-right Environment dropdown.
2. Open the target Collection in the left sidebar (start with `paylink-system`, then Groups 1 → 2 → 3 → 4).
3. Open the folder and click the request.
4. Inspect **Authorization** (check whether it uses `No Auth`, `{{accessToken}}`, `{{adminAccessToken}}`, or `{{agentAccessToken}}`), **Headers** (`Idempotency-Key` where required), and **Body** (verify `{{variables}}` resolve by hovering over them).
5. Click **Send**.
6. Inspect the **Status Code** (top-right of response pane) and **Body (Pretty JSON)**.
7. Click the **Test Results** tab to confirm all Postman assertions turned green.
8. Open the **Environment quick look** (eye icon) or the Collection's **Variables** tab to verify saved IDs/tokens, and manually copy cross-collection variables (`billerId`, `agentAccessToken`, `targetCustomerPhone`) when switching collections.
9. Record your result in the Part 13 tracking table and proceed to the next request.

## F. Postman Coverage Gap Register (0 Uncovered Base Routes; 17 Missing Scenario/Helper Requests)

All **66 implemented HTTP endpoints** have at least one existing Postman request (**85 requests total**). However, the following **17 practical manual test requests are missing** from the existing collections (execute them manually using the exact configs in Parts 3–9; do **not** modify tracked collection files without team approval):

| # | Missing Postman Request / Scenario | Endpoint | Why It Matters |
|---|---|---|---|
| 1 | Admin Login (save to `adminAccessToken`) | `POST /api/v1/auth/login` | Existing Login overwrites `accessToken` using `customerPhoneNumber` |
| 2 | Agent Login (save to `agentAccessToken`) | `POST /api/v1/auth/login` | Needed for Group 3 `Agent Wallet` & Group 4 Agent payments |
| 3 | Support Login (save to `supportAccessToken`) | `POST /api/v1/auth/login` | Needed for Workflow G (RBAC) and Dispute/Block tests |
| 4 | Unblock User (`blocked: false`) | `PATCH /api/v1/users/:id/block` | Existing request only blocks (`blocked: true`), leaving customer blocked |
| 5 | Reject KYC Submission (`decision: "REJECTED"`) | `PATCH /api/v1/kyc-submissions/:id/review` | Existing request only tests `APPROVED` |
| 6 | Duplicate Registration (`409 CONFLICT`) | `POST /api/v1/users/register` | Missing negative test |
| 7 | Duplicate KYC Submission (`409 CONFLICT`) | `POST /api/v1/kyc-submissions` | Missing negative test |
| 8 | Get `VERIFIED` Tier Limit | `GET /api/v1/limits/VERIFIED` | Only `BASIC` exists in Postman |
| 9 | Create `AQUACO` (`SOAP_XML`), `TOPUPNET` (`REST_ASYNC`), `NETCO` (`BATCH_CSV`) Billers | `POST /api/v1/billers` | Only `ELECTROCO` (`REST_SYNC`) exists in Postman |
| 10 | Inquiry on Disabled Biller (`422 BILLER_DISABLED`) | `POST /api/v1/bill-inquiries` | Missing negative test |
| 11 | Upsert `PERCENTAGE` & `TIERED` Fee Configurations | `PUT /api/v1/fees` | Only `FIXED` exists in Postman |
| 12 | Card Top-Up Idempotent Replay (`200`) & Payload Conflict (`409`) | `POST /api/v1/wallets/me/top-ups/card` | Missing idempotency tests for funding |
| 13 | Agent Cash Top-Up Insufficient Funds (`422`) & Idempotent Replay | `POST /api/v1/wallets/agent/cash-top-up` | Missing negative & replay tests |
| 14 | Payment Initiation with `billInquiryId` | `POST /api/v1/payments` | Existing request omits `billInquiryId` (no Group 2→4 link tested) |
| 15 | Agent Mode 2 Payment Initiation (`assistedCustomerPhone`) | `POST /api/v1/payments` | Existing `approve-otp` request has no matching Mode 2 initiation request |
| 16 | Payment Idempotency Payload Mismatch (`409`) & Insufficient Funds (`422`) | `POST /api/v1/payments` | Missing critical negative payment cases |
| 17 | Async Callback Failure Event (`eventType: "FAILED"`) | `POST /api/v1/payments/callbacks/:billerCode` | Existing callbacks only send `eventType: "success"` |

*(Also note: the `Reconciliation` folder in `paylink-wallet-financial` has 0 requests because `ReconciliationModule` has no implemented controller yet.)*

---

# PART 11 — FINANCIAL AND DATABASE VERIFICATION

All queries below are **strictly read-only (`SELECT`)** and use exact PostgreSQL table and column names from [`backend/prisma/schema.prisma`](../../backend/prisma/schema.prisma) and [`backend/prisma/migrations/20261206204110_init_paylink_schema/migration.sql`](../../backend/prisma/migrations/20261206204110_init_paylink_schema/migration.sql).

Run any query locally via:
```powershell
docker compose exec db psql -U paylink_user -d paylink -c "<SQL_QUERY>"
```

## Entity Relationship Summary

```
users (1) ── (0..1) wallets (1) ── (2) ledger_accounts [AVAILABLE, HELD]
                                            │
                                            │ (1..N)
                                            ▼
                                      ledger_entries (append-only, immutable)
                                            ▲
                                            │ (2..N balanced lines: SUM(DEBIT)=SUM(CREDIT))
                                            │
                                   journal_transactions (single-source FK CHECK)
                           ┌────────────────┼────────────────┐
                           ▼                ▼                ▼
         wallet_funding_transactions     payments     refund_transactions
                                         (1) │  ▲ (0..1)     ▲ (0..1)
                                             │  └────┬───────┘
                                             ▼       │
                                  payment_state_history
                                             └─ dispute_tickets (unique payment_id)
```

## Read-Only Verification SQL Queries

### Q1 — Derive Wallet `availableBalance` and `heldBalance` (Matches `LedgerService.computeWalletBalance`)
- **Checks:** Exact derived balances for every wallet from `POSTED` `ledger_entries`.
- **Expected:** Matches `GET /api/v1/wallets/me` to the cent; neither bucket is ever `< 0.00`.
- **Unexpected Result:** Negative balance or mismatch with API indicates missing `POSTED` filter or broken journal leg.
```sql
SELECT
  w.id AS wallet_id,
  u.phone_number,
  u.role,
  la.balance_bucket,
  COALESCE(SUM(
    CASE
      WHEN jt.status = 'POSTED' AND le.entry_side = la.normal_side THEN le.amount
      WHEN jt.status = 'POSTED' AND le.entry_side <> la.normal_side THEN -le.amount
      ELSE 0
    END
  ), 0.00)::NUMERIC(18,2) AS derived_balance
FROM wallets w
JOIN users u ON u.id = w.user_id
JOIN ledger_accounts la ON la.wallet_id = w.id
LEFT JOIN ledger_entries le ON le.ledger_account_id = la.id
LEFT JOIN journal_transactions jt ON jt.id = le.journal_transaction_id
GROUP BY w.id, u.phone_number, u.role, la.balance_bucket
ORDER BY w.id, la.balance_bucket;
```

### Q2 — Verify Customer Onboarding, KYC & Wallet Provisioning
- **Checks:** Every `CUSTOMER`/`AGENT` has 1 wallet + 2 ledger accounts; `APPROVED` KYC rows have `reviewed_by_user_id <> user_id` and `users.verification_tier = 'VERIFIED'`.
- **Expected:** `ledger_account_count = 2` for `CUSTOMER`/`AGENT`, `0` for `ADMIN`/`SUPPORT`.
```sql
SELECT
  u.id, u.phone_number, u.role, u.status, u.kyc_status, u.verification_tier,
  w.id AS wallet_id,
  COUNT(la.id) AS ledger_account_count
FROM users u
LEFT JOIN wallets w ON w.user_id = u.id
LEFT JOIN ledger_accounts la ON la.wallet_id = w.id
GROUP BY u.id, w.id
ORDER BY u.id;
```

### Q3 — Global Double-Entry Trial Balance Invariant
- **Checks:** Total `DEBIT` equals total `CREDIT` across all `POSTED` ledger entries.
- **Expected:** `imbalance = 0.00` (always!).
- **Unexpected Result:** Any non-zero `imbalance` is a P0 critical accounting defect.
```sql
SELECT
  COALESCE(SUM(CASE WHEN le.entry_side = 'DEBIT' THEN le.amount ELSE 0 END), 0.00)::NUMERIC(18,2) AS total_debits,
  COALESCE(SUM(CASE WHEN le.entry_side = 'CREDIT' THEN le.amount ELSE 0 END), 0.00)::NUMERIC(18,2) AS total_credits,
  (COALESCE(SUM(CASE WHEN le.entry_side = 'DEBIT' THEN le.amount ELSE 0 END), 0.00)
   - COALESCE(SUM(CASE WHEN le.entry_side = 'CREDIT' THEN le.amount ELSE 0 END), 0.00))::NUMERIC(18,2) AS imbalance
FROM ledger_entries le
JOIN journal_transactions jt ON jt.id = le.journal_transaction_id
WHERE jt.status = 'POSTED';
```

### Q4 — Per-Journal Balance & Minimum-2-Lines Check
- **Checks:** Every individual `journal_transactions` row has `>= 2` entries and `SUM(DEBIT) = SUM(CREDIT)`.
- **Expected:** **0 rows returned** (query finds only violating journals).
```sql
SELECT
  jt.id, jt.reference_number, jt.transaction_type,
  COUNT(le.id) AS line_count,
  SUM(CASE WHEN le.entry_side = 'DEBIT' THEN le.amount ELSE 0 END) AS debits,
  SUM(CASE WHEN le.entry_side = 'CREDIT' THEN le.amount ELSE 0 END) AS credits
FROM journal_transactions jt
LEFT JOIN ledger_entries le ON le.journal_transaction_id = jt.id
GROUP BY jt.id
HAVING COUNT(le.id) < 2
   OR SUM(CASE WHEN le.entry_side = 'DEBIT' THEN le.amount ELSE 0 END)
   <> SUM(CASE WHEN le.entry_side = 'CREDIT' THEN le.amount ELSE 0 END);
```

### Q5 — Wallet Funding ↔ Journal Consistency
- **Checks:** Every `COMPLETED` funding has exactly 1 `POSTED` journal; every `FAILED` funding has **0** journals.
- **Expected:** `COMPLETED` rows have `journal_count = 1`; `FAILED` rows have `journal_count = 0`.
```sql
SELECT
  wft.id, wft.reference_number, wft.transaction_type, wft.status, wft.amount,
  wft.wallet_id, wft.source_wallet_id,
  COUNT(jt.id) AS journal_count
FROM wallet_funding_transactions wft
LEFT JOIN journal_transactions jt ON jt.wallet_funding_transaction_id = wft.id
GROUP BY wft.id
ORDER BY wft.id DESC
LIMIT 20;
```

### Q6 — Payment Lifecycle, State History & Linked Journals
- **Checks:** Payment amounts (`total_amount = bill_amount + service_fee`), current status, state history count, and linked journals.
- **Expected:** `REJECTED` payments have `0` journals; `COMPLETED` payments have `PAYMENT_HOLD` + `PAYMENT_SETTLEMENT` (+ `AGENT_COMMISSION` if agent-assisted); `REFUNDED` payments have `PAYMENT_HOLD` + `PAYMENT_HOLD_RELEASE`.
```sql
SELECT
  p.id, p.payment_reference, p.status, p.bill_amount, p.service_fee, p.agent_commission, p.total_amount,
  (SELECT COUNT(*) FROM payment_state_history psh WHERE psh.payment_id = p.id) AS history_steps,
  (SELECT STRING_AGG(jt.transaction_type::TEXT, ', ' ORDER BY jt.id)
   FROM journal_transactions jt WHERE jt.payment_id = p.id) AS journals
FROM payments p
ORDER BY p.id DESC
LIMIT 20;
```

### Q7 — Dispute ↔ Refund ↔ Original Payment Status Invariant (`AMB-01`)
- **Checks:** Approved disputes link to `COMPLETED` `refund_transactions` where `refund_amount = payments.bill_amount`, and `payments.status` remains `'COMPLETED'`.
- **Expected:** `payment_status = 'COMPLETED'` and `refund_amount = bill_amount` for every completed dispute refund.
```sql
SELECT
  dt.id AS dispute_id, dt.status AS dispute_status,
  rt.id AS refund_id, rt.status AS refund_status, rt.refund_amount, rt.biller_cancellation_status,
  p.id AS payment_id, p.status AS payment_status, p.bill_amount, p.service_fee
FROM dispute_tickets dt
JOIN payments p ON p.id = dt.payment_id
LEFT JOIN refund_transactions rt ON rt.dispute_ticket_id = dt.id
ORDER BY dt.id DESC;
```

### Q8 — System Ledger Account Balances
- **Checks:** Running balances of `SYS_EXTERNAL_CARD_CLEARING`, `SYS_BILLER_SETTLEMENT_CLEARING`, `SYS_FEE_REVENUE`, `SYS_AGENT_COMMISSION_EXPENSE`, and `SYS_REFUND_EXPENSE`.
```sql
SELECT
  la.account_code, la.account_type, la.normal_side,
  COALESCE(SUM(
    CASE
      WHEN jt.status = 'POSTED' AND le.entry_side = la.normal_side THEN le.amount
      WHEN jt.status = 'POSTED' AND le.entry_side <> la.normal_side THEN -le.amount
      ELSE 0
    END
  ), 0.00)::NUMERIC(18,2) AS balance
FROM ledger_accounts la
LEFT JOIN ledger_entries le ON le.ledger_account_id = la.id
LEFT JOIN journal_transactions jt ON jt.id = le.journal_transaction_id
WHERE la.balance_bucket = 'SYSTEM'
GROUP BY la.id
ORDER BY la.account_code;
```

### Q9 — Verify Immutability Triggers Are Active (`20261207120000`)
- **Checks:** Confirms all 6 PostgreSQL immutability/PK-protection triggers exist and are enabled (`tgenabled = 'O'`).
- **Expected:** 6 rows: `trg_ledger_entries_immutable`, `trg_journal_transactions_immutable`, `trg_wallet_funding_transactions_immutable`, `trg_wallets_pk_immutable`, `trg_ledger_accounts_pk_immutable`, `trg_fee_configurations_pk_immutable`.
```sql
SELECT tgname, tgrelid::regclass AS table_name, tgenabled
FROM pg_trigger
WHERE NOT tgisinternal AND tgname LIKE 'trg_%'
ORDER BY tgname;
```

---

# PART 12 — TEST DATA MANAGEMENT

## Dependency Order for Creating Local Test Data

1. **Bootstrap Admin** (local SQL `INSERT` with Node `scrypt` hash — see Part 1.C) → log in → save `adminAccessToken`.
2. **Customer A & Customer B** (`POST /api/v1/users/register`) → auto-creates `wallets` + 2 `ledger_accounts` each.
3. **Retail Agent & Support Officer** (`POST /api/v1/users` as Admin) → auto-creates wallet for Agent (`null` for Support).
4. **Tier Limits** (optional `PUT /api/v1/limits`; defaults exist in code).
5. **Billers** (`POST /api/v1/billers` as Admin, with `"endpointConfig": {"mode": "MOCK", "mockOutstandingAmount": "350.00", "timeoutMs": 10000}`).
6. **Fee Configurations** (`PUT /api/v1/fees` as Admin — **mandatory before Bill Inquiries or Payments**).
7. **Wallet Funding** (`POST /api/v1/wallets/me/top-ups/card` as Customer and as Agent, using `4111-1111-1111-1111` + `Idempotency-Key: ...-{{$guid}}`).
8. **Bill Inquiries** (`POST /api/v1/bill-inquiries`, 15-minute TTL).
9. **Payments → Callbacks → Disputes → Refunds** (once BLOCKER-01 & BLOCKER-02 are resolved).

## Isolation Rules (Preventing Test Interference)

- Use distinct phone numbers per persona (`01000000001` Admin, `01012345678` Customer A, `01012345679` Customer B, `01098765432` Agent, `01098765433` Support, `01098765499` disposable user for `DELETE /users/:id`).
- Use Postman's `{{$guid}}` or timestamps in `Idempotency-Key` and `externalEventId` for every non-replay request.
- Always unblock (`blocked: false`) a user after testing `USR-008`, and always reactivate (`status: "ACTIVE"`) a biller after testing `BIL-006`, before proceeding to dependent workflows.

## Safe Local-Only Reset Strategy

Because `ledger_entries`, `POSTED` `journal_transactions`, and `COMPLETED`/`FAILED` `wallet_funding_transactions` cannot be deleted via SQL (blocked by PostgreSQL immutability triggers), the **only clean local reset** is recreating the local Docker volume:

> [!WARNING]
> **LOCAL DEVELOPMENT ONLY — NEVER run against shared, staging, or production databases.**

```powershell
docker compose down -v
docker compose up -d db
cd backend
npm run db:migrate:deploy
```

---

# PART 13 — MASTER TEST EXECUTION TRACKING CHECKLIST

**Allowed Status Values:** `NOT RUN` | `PASS` | `FAIL` | `BLOCKED` | `NOT IMPLEMENTED` | `NOT APPLICABLE`

| Test ID | Module | Test Name | Type | Status |
|---|---|---|---|---|
| `SYS-001` | System | Root Service Probe (`GET /`) | Positive | NOT RUN |
| `SYS-002` | System | Database Health Check (`GET /health/db`) | Positive | NOT RUN |
| `SYS-003` | System | Nonexistent Route 404 Envelope (`GET /nonexistent-route`) | Negative | NOT RUN |
| `USR-001` | Identity | Register Customer (`POST /api/v1/users/register`) | Positive | NOT RUN |
| `AUTH-001` | Identity | Authenticate User (`POST /api/v1/auth/login`) | Positive | NOT RUN |
| `AUTH-002` | Identity | Current Authenticated User (`GET /api/v1/auth/me`) | Positive | NOT RUN |
| `USR-002` | Identity | Get Own Profile (`GET /api/v1/users/me`) | Positive | NOT RUN |
| `USR-003` | Identity | Update Own Profile (`PATCH /api/v1/users/me`) | Positive | NOT RUN |
| `USR-004` | Identity | List Users Admin/Support (`GET /api/v1/users`) | Positive | NOT RUN |
| `USR-005` | Identity | Provision User Account Admin (`POST /api/v1/users`) | Positive | NOT RUN |
| `USR-006` | Identity | Get User By ID (`GET /api/v1/users/:id`) | Positive | NOT RUN |
| `USR-007` | Identity | Update User Role Admin (`PATCH /api/v1/users/:id/role`) | Positive | NOT RUN |
| `USR-008` | Identity | Manual Block & Unblock User (`PATCH /api/v1/users/:id/block`) | Positive | NOT RUN |
| `USR-009` | Identity | Soft Deactivate User Admin (`DELETE /api/v1/users/:id`) | Positive | NOT RUN |
| `KYC-001` | Identity | Submit Customer KYC Documents (`POST /api/v1/kyc-submissions`) | Positive | NOT RUN |
| `KYC-002` | Identity | List Own KYC Submissions (`GET /api/v1/kyc-submissions/me`) | Positive | NOT RUN |
| `KYC-003` | Identity | List All KYC Submissions Admin (`GET /api/v1/kyc-submissions`) | Positive | NOT RUN |
| `KYC-004` | Identity | Get KYC Submission By ID (`GET /api/v1/kyc-submissions/:id`) | Positive | NOT RUN |
| `KYC-005` | Identity | Review KYC Submission Admin (`PATCH /api/v1/kyc-submissions/:id/review`) | Positive | NOT RUN |
| `LIM-001` | Identity | List All Tier Limits Admin (`GET /api/v1/limits`) | Positive | NOT RUN |
| `LIM-002` | Identity | Get Tier Limit By Tier Admin (`GET /api/v1/limits/:tier`) | Positive | NOT RUN |
| `LIM-003` | Identity | Update Tier Limit Configuration Admin (`PUT /api/v1/limits`) | Positive | NOT RUN |
| `BIL-001` | Billers | Create Biller With Service Schemas (`POST /api/v1/billers`) | Positive | NOT RUN |
| `BIL-002` | Billers | List Active Biller Catalog (`GET /api/v1/billers`) | Positive | NOT RUN |
| `BIL-003` | Billers | Get Biller By Code (`GET /api/v1/billers/code/:code`) | Positive | NOT RUN |
| `BIL-004` | Billers | Get Biller By ID (`GET /api/v1/billers/:id`) | Positive | NOT RUN |
| `BIL-005` | Billers | Update Biller Configuration (`PATCH /api/v1/billers/:id`) | Positive | NOT RUN |
| `BIL-006` | Billers | Disable & Reactivate Biller (`PATCH /api/v1/billers/:id/status`) | Positive | NOT RUN |
| `BIL-007` | Billers | Inspect Biller Service Schemas (`GET /api/v1/billers/:id/schemas`) | Positive | NOT RUN |
| `BIL-008` | Billers | Replace Biller Service Schemas (`PUT /api/v1/billers/:id/schemas`) | Positive | NOT RUN |
| `INQ-001` | Billers | Execute Bill Inquiry (`POST /api/v1/bill-inquiries`) | Positive | NOT RUN |
| `INQ-002` | Billers | List Own Bill Inquiries (`GET /api/v1/bill-inquiries/me`) | Positive | NOT RUN |
| `INQ-003` | Billers | Get Bill Inquiry By ID (`GET /api/v1/bill-inquiries/:id`) | Positive | NOT RUN |
| `INQ-004` | Billers | Get Bill Inquiry By Reference (`GET /api/v1/bill-inquiries/reference/:ref`) | Positive | NOT RUN |
| `WAL-001` | Wallet | Get Own Wallet & Derived Balances (`GET /api/v1/wallets/me`) | Positive | NOT RUN |
| `WAL-002` | Wallet | Simulated Card Top-Up Approved (`POST /api/v1/wallets/me/top-ups/card`) | Positive | NOT RUN |
| `WAL-003` | Wallet | List Own Funding Transactions (`GET /api/v1/wallets/me/fundings`) | Positive | NOT RUN |
| `WAL-004` | Wallet | List Own Ledger History (`GET /api/v1/wallets/me/transactions`) | Positive | NOT RUN |
| `WAL-005` | Wallet | Get Wallet By ID (`GET /api/v1/wallets/:id`) | Positive | NOT RUN |
| `WAL-006` | Wallet | Get Wallet Ledger History By ID (`GET /api/v1/wallets/:id/transactions`) | Positive | NOT RUN |
| `WAL-007` | Wallet | Agent Cash Deposit Top-Up (`POST /api/v1/wallets/agent/cash-top-up`) | Positive | NOT RUN |
| `WAL-008` | Wallet | Agent Wallet Summary (`GET /api/v1/wallets/agent/summary`) | Positive | NOT RUN |
| `WAL-009` | Wallet | List Agent Commissions (`GET /api/v1/wallets/agent/commissions`) | Positive | NOT RUN |
| `LED-001` | Ledger | Daily Operational Totals Admin (`GET /api/v1/ledger/daily-totals`) | Positive | NOT RUN |
| `FEE-001` | Fees | List Active Fee Configurations (`GET /api/v1/fees`) | Positive | NOT RUN |
| `FEE-002` | Fees | Upsert Biller Fee Configuration (`PUT /api/v1/fees`) | Positive | NOT RUN |
| `FEE-003` | Fees | Get Active Fee Configuration By Biller (`GET /api/v1/fees/billers/:billerId`) | Positive | NOT RUN |
| `FEE-004` | Fees | Calculate Fee & Commission Preview (`POST /api/v1/fees/preview`) | Positive | NOT RUN |
| `REC-001` | Reconciliation | Settlement File Ingestion & Report Endpoints | Positive | NOT IMPLEMENTED |
| `PAY-001` | Payments | Initiate Bill Payment (`POST /api/v1/payments`) | Positive | BLOCKED *(BLOCKER-01/02)* |
| `PAY-002` | Payments | Idempotent Payment Replay (`POST /api/v1/payments`) | Positive | NOT RUN *(Mode 2 / Rejected runnable; Completed BLOCKED)* |
| `PAY-003` | Payments | Verify Customer OTP Agent Mode 2 (`POST /api/v1/payments/:id/approve-otp`) | Positive | BLOCKED *(BLOCKER-03 + BLOCKER-01)* |
| `PAY-004` | Payments | List Payments (`GET /api/v1/payments`) | Positive | NOT RUN |
| `PAY-005` | Payments | Get Payment Detail (`GET /api/v1/payments/:id`) | Positive | NOT RUN |
| `PAY-006` | Payments | Search Payment By Reference (`GET /api/v1/payments/reference/:ref`) | Positive | NOT RUN |
| `PAY-007` | Payments | Get Payment State History (`GET /api/v1/payments/:id/history`) | Positive | NOT RUN |
| `PAY-008` | Payments | Receive Async Biller Callback (`POST /api/v1/payments/callbacks/:billerCode`) | Positive | BLOCKED *(BLOCKER-01/02)* |
| `PAY-009a` | Payments | Re-query UNKNOWN Payment (`POST /api/v1/payments/:id/refund-check`) | Positive | BLOCKED *(BLOCKER-01/02)* |
| `PAY-009b` | Payments | Process Due UNKNOWN Retries (`POST /api/v1/payments/retries/process-due`) | Positive | NOT RUN |
| `PAY-010` | Payments | Retry Hold Release for FAILED (`POST /api/v1/payments/:id/release-hold`) | Positive | BLOCKED *(BLOCKER-01/02)* |
| `DSP-001` | Disputes | Open Dispute Ticket (`POST /api/v1/disputes`) | Positive | BLOCKED *(requires COMPLETED payment)* |
| `DSP-002` | Disputes | List Own Dispute Tickets (`GET /api/v1/disputes/me`) | Positive | NOT RUN |
| `DSP-003` | Disputes | List All Dispute Tickets (`GET /api/v1/disputes`) | Positive | NOT RUN |
| `DSP-004` | Disputes | Get Dispute Ticket By ID (`GET /api/v1/disputes/:id`) | Positive | BLOCKED *(requires DSP-001)* |
| `DSP-005` | Disputes | Approve Dispute & Trigger Refund (`PATCH /api/v1/disputes/:id/approve`) | Positive | BLOCKED *(BLOCKER-01/02)* |
| `DSP-006` | Disputes | Reject Dispute Ticket (`PATCH /api/v1/disputes/:id/reject`) | Positive | BLOCKED *(requires DSP-001)* |
| `REF-001` | Refunds | Execute Completed-Payment Refund (`POST /api/v1/refunds`) | Positive | BLOCKED *(BLOCKER-01/02)* |
| `REF-002` | Refunds | List Refund Transactions (`GET /api/v1/refunds`) | Positive | NOT RUN |
| `REF-003` | Refunds | Get Refund Transaction By ID (`GET /api/v1/refunds/:id`) | Positive | BLOCKED *(requires REF-001)* |
| `WF-A` | Cross-Module | Workflow A — Customer Onboarding & KYC Upgrade | Integration | NOT RUN |
| `WF-B` | Cross-Module | Workflow B — End-to-End Bill Payment | Integration | BLOCKED *(BLOCKER-01/02)* |
| `WF-C` | Cross-Module | Workflow C — Payment Idempotency & Conflict | Integration | NOT RUN *(Mode 2/Rejected runnable; Completed BLOCKED)* |
| `WF-D` | Cross-Module | Workflow D — Payment Failure, Hold Release & Retry | Integration | BLOCKED *(BLOCKER-01/02)* |
| `WF-E` | Cross-Module | Workflow E — Async Biller Callback & Deduplication | Integration | BLOCKED *(BLOCKER-01/02)* |
| `WF-F` | Cross-Module | Workflow F — Dispute Review & Bill-Only Refund | Integration | BLOCKED *(BLOCKER-01/02)* |
| `WF-G` | Cross-Module | Workflow G — 4-Role RBAC & Anti-IDOR Matrix | Integration | NOT RUN |
| `WF-H1` | Cross-Module | Workflow H1 — Agent Cash Top-Up Closed-Loop Transfer | Integration | NOT RUN |
| `WF-H2` | Cross-Module | Workflow H2 — Biller Onboarding + Fee Schedule + Inquiry | Integration | NOT RUN |
| `WF-H3` | Cross-Module | Workflow H3 — Account Block & Deactivation Enforcement | Integration | NOT RUN |
| `NEG-VAL-001`..`016` | All Modules | Input Validation Suite (16 cases — Part 9.A) | Negative | NOT RUN |
| `NEG-AUTH-001`..`007` | Identity | Authentication Suite (7 cases — Part 9.B) | Negative | NOT RUN |
| `NEG-RBAC-001`..`008` | All Modules | Authorization & Anti-IDOR Suite (8 cases — Part 9.C) | Negative | NOT RUN |
| `NEG-BIZ-001`..`015` | All Modules | Business Logic & State Machine Suite (15 cases — Part 9.D) | Negative | NOT RUN |
| `NEG-IDEM-001`..`005` | Wallet/Pay | Idempotency & Concurrency Suite (5 cases — Part 9.E) | Negative | NOT RUN |
| `NEG-FIN-001`..`004` | Financial | Financial Integrity Suite (4 cases — Part 9.F) | Negative | NOT RUN |
| `NEG-SEC-001`..`007` | Security | Security & Data Protection Suite (7 cases — Part 9.H) | Security | NOT RUN |

## Result-Record Template

Copy this table for each failed, blocked, or formally logged test case (use alongside [`docs/testing/BUG_REPORT_TEMPLATE.md`](./BUG_REPORT_TEMPLATE.md)):

| Field | Value |
|---|---|
| Test ID | |
| Execution Date | |
| Environment | `PayLink Local (http://localhost:3000, PostgreSQL 17)` |
| Actual Status | `PASS \| FAIL \| BLOCKED \| NOT IMPLEMENTED` |
| Actual Response | *(HTTP status + key JSON fields; redact tokens/passwords)* |
| Expected Result | |
| Actual Result | |
| Notes | *(DB query output, correlation/logs, or defect ticket link)* |
