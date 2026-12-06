# PayLink — API Endpoint Inventory (Implemented vs. Planned)

**Document date:** 2026-12-06  
**Branch:** `feat/paylink-foundation`  
**Base URL (local default):** `http://localhost:3000` (`PORT` defaults to `3000` in `backend/src/config/env.validation.ts`).  
**API Prefix & Envelopes (`backend/src/app.setup.ts`):** All new business controllers automatically mount under `/api/v1` with standard `{ success: true, data, meta? }` and `{ success: false, error: { code, message, details? }, timestamp, path }` envelopes (see `docs/backend/API_STANDARDS.md`). The two existing infrastructure routes (`GET /`, `GET /health/db`) are excluded from `/api/v1` to preserve backward compatibility and Docker healthchecks.

---

## Status Definitions

- **Implemented:** Actively exposed by a NestJS controller registered in `AppModule`, verified in source code and automated tests. Included in Postman collections.
- **Partial:** Route exists in code but lacks complete service/persistence implementation. *(Currently: **0** endpoints.)*
- **Planned:** Supported by `docs/requirements.md` / design diagrams, **not** yet exposed by any NestJS controller. **Excluded** from Postman collections until implemented.

---

## 1. Implemented Endpoints (2 Live Routes)

### 1.1 Root Service Probe
- **Module:** `app` (`AppModule`)
- **Status:** **Implemented**
- **HTTP Method & Effective URL:** `GET /` (local: `http://localhost:3000/`)
- **Required Headers:** None
- **Authentication / Authorization:** Public (no guards)
- **Path / Query Parameters:** None
- **Request Body:** None
- **Success Response:**
  - Status: `200 OK`
  - Content-Type: `text/plain; charset=utf-8`
  - Body: `Hello World!`
- **Error Responses:** None defined for valid `GET /` requests (invalid HTTP methods return NestJS default `404 Not Found` JSON).
- **Operational Note:** Probed by `docker-compose.yml` container healthcheck (`fetch('http://127.0.0.1:3000/')`).
- **Source References:**
  - Controller: `backend/src/app.controller.ts` (`AppController.getHello`)
  - Service: `backend/src/app.service.ts` (`AppService.getHello`)
  - Unit Test: `backend/src/app.controller.spec.ts`
  - E2E Test: `backend/test/app.e2e-spec.ts`

### 1.2 PostgreSQL Connectivity Health Check
- **Module:** `health` (`HealthModule`)
- **Status:** **Implemented**
- **HTTP Method & Effective URL:** `GET /health/db` (local: `http://localhost:3000/health/db`)
- **Required Headers:** None
- **Authentication / Authorization:** Public (no guards)
- **Path / Query Parameters:** None
- **Request Body:** None
- **Success Response:**
  - Status: `200 OK`
  - Content-Type: `application/json; charset=utf-8`
  - Body:
    ```json
    {
      "status": "ok",
      "database": "up"
    }
    ```
- **Error Responses:**
  - Status: `503 Service Unavailable` (when PostgreSQL is unreachable or `SELECT 1` fails; never leaks connection string or credentials)
  - Content-Type: `application/json; charset=utf-8`
  - Body:
    ```json
    {
      "status": "error",
      "database": "down"
    }
    ```
- **Source References:**
  - Controller: `backend/src/health/health.controller.ts` (`HealthController.checkDatabase`)
  - Service: `backend/src/health/health.service.ts` (`HealthService.checkDatabase`)
  - Persistence: `backend/src/prisma/prisma.service.ts` (`PrismaService.checkHealth`)
  - Unit Test: `backend/src/health/health.controller.spec.ts`
  - E2E Test: `backend/test/app.e2e-spec.ts`

---

## 2. Partial Endpoints

None. No unfinished or placeholder routes are exposed.

---

## 3. Planned Domain Operations (Not Implemented — Excluded from Postman)

The following operations are derived from `docs/requirements.md` (`FR-01`–`FR-28`, `UC-01`–`UC-12`), `docs/design/class_diagram_v02.md`, and sequence diagrams. Exact route paths and versioning prefix (`/api/v1/...`) await team confirmation under `DEC-15` and initial schema migration (`DEC-01`–`DEC-08`).

| Owning Module | Planned Capability | Requirements / Use Cases | Planned Roles / Auth | Status |
| :--- | :--- | :--- | :--- | :--- |
| `users` / `auth` | Customer self-registration (`basic` tier + initial wallet) | `FR-01`, `US-01`, `UC-08` | Public | **Planned** |
| `auth` | User login & JWT issuance | `ASM-07`, `NFR-SEC-01` | Public | **Planned** |
| `users` | Manual account block / unblock with rationale | `FR-21`, `US-29`, `FR-25` | `SUPPORT`, `ADMIN` | **Planned** |
| `kyc` | Submit customer KYC identity document metadata | `FR-02`, `US-02`, `ASM-06` | `CUSTOMER` | **Planned** |
| `kyc` | Approve / reject KYC submission (`APR-09`) | `FR-02`, `US-03`, `APR-09`, `DEC-11` | `ADMIN` *(reconcile `DEC-11`)* | **Planned** |
| `wallets` | View wallet available balance, held balance, and ledger history | `FR-03`, `FR-05`, `US-04`, `US-05` | `CUSTOMER`, `AGENT` | **Planned** |
| `wallets` | Simulated credit/debit card wallet top-up (`5–10,000 EGP`) | `FR-04`, `US-06`, `UC-03`, `AMB-03` | `CUSTOMER` | **Planned** |
| `wallets` | Agent cash deposit wallet top-up (`Agent -> Customer`) | `FR-04`, `US-07`, `UC-03`, `ASM-05` | `AGENT` | **Planned** |
| `billers` | List active billers & inspect service input schemas | `FR-07`, `US-10`, `UC-10` | `CUSTOMER`, `AGENT` | **Planned** |
| `billers` | Create, update, and enable/disable billers & schemas | `FR-06`, `US-08`, `US-09`, `UC-10` | `ADMIN` | **Planned** |
| `bill-inquiries` | Execute live bill inquiry (amount + fee + total due) | `FR-08`, `US-11`, `US-12`, `APR-07` | `CUSTOMER`, `AGENT` | **Planned** |
| `payments` | Initiate bill payment with `Idempotency-Key` (personal & agent-assisted) | `FR-09`–`FR-12`, `FR-17`, `UC-01`, `UC-02` *(seq diagram shows `POST /api/v1/payments`)* | `CUSTOMER`, `AGENT` | **Planned** |
| `payments` | Query payment status / search by reference & lifecycle history | `FR-20`, `US-25`, `UC-12` | Owner / `SUPPORT` | **Planned** |
| `payments` | Receive TopUpNet asynchronous webhook callbacks | `FR-14`, `US-19`, `BR-BIL-04` | Webhook signature auth | **Planned** |
| `payments` | Manual / reconciliation status check for `UNKNOWN` payments | `FR-13`, `UC-05` *(seq diagram shows `POST /api/v1/payments/{paymentId}/refund-check`)* | `SUPPORT` / System | **Planned** |
| `fees` | Dynamically update fixed, percentage, or tiered fee formulas | `FR-16`, `FR-24`, `US-30`, `UC-11` | `ADMIN` | **Planned** |
| `promotions` | Configure promotional zero-fee campaign windows per biller | `FR-16`, `FR-24`, `US-31`, `APR-08` | `ADMIN` | **Planned** |
| `fraud` | Dynamically update verification-tier daily limits | `FR-18`, `FR-24`, `US-30`, `DEC-03` | `ADMIN` | **Planned** |
| `disputes` | Customer opens dispute ticket for a `Completed` payment | `FR-27`, `US-28`, `UC-06`, `APR-04` | `CUSTOMER` | **Planned** |
| `disputes` / `refunds` | Support approves or rejects dispute; approved triggers bill-amount refund | `FR-27`, `UC-06`, `AMB-01`, `BR-REF-01`, `DEC-11` | `SUPPORT` *(reconcile `DEC-11`)* | **Planned** |
| `reconciliation` | Ingest daily settlement file & view discrepancy reports | `FR-26`, `US-27`, `UC-07` | `SUPPORT`, `ADMIN` | **Planned** |
| `audit` | Inspect immutable audit trail for entity/transaction | `FR-25`, `UC-12`, `NFR-AUD-01` | `SUPPORT`, `ADMIN` | **Planned** |
| `ledger` | Daily operational totals rollup (payments, fees, commissions, failures) | `FR-28`, `US-32` | `ADMIN` | **Planned** |
