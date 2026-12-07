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

## 1. Implemented Endpoints (40 Live Routes)

### 1.1 Infrastructure Probes (2 Routes — Outside `/api/v1`)

#### Root Service Probe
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

### 1.3 Group 1 — Identity & Administration (19 Routes — Owner: Shimaa)

All routes below mount under `/api/v1`, return the standard `{ success: true, data, meta? }` envelope (and `{ success: false, error: { code, message, details? }, timestamp, path }` on errors), serialize `BigInt` IDs and `DECIMAL(18, 2)` money values as strings, and serialize timestamps as ISO-8601 UTC. Covered by unit tests (`*.spec.ts`), E2E tests (`backend/test/identity-admin.e2e-spec.ts`), and Postman Native Git collection (`backend/postman/collections/paylink-identity-administration/`).

| Module | Method & Route | Auth / Roles | Request DTO / Params | Success Status | Key Error Statuses | Requirements |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `auth` | `POST /api/v1/auth/login` | Public (`@Public()`) | `LoginCredentialsDto` | `200 OK` | `400`, `401`, `403` (deactivated) | `ASM-07`, `AMB-06`, `NFR-SEC-01` |
| `auth` | `GET /api/v1/auth/me` | Bearer (any active role) | — | `200 OK` | `401` | `ASM-07`, `NFR-SEC-01` |
| `users` | `POST /api/v1/users/register` | Public (`@Public()`) | `RegisterCustomerDto` | `201 Created` | `400`, `409` (duplicate phone/email) | `FR-01`, `US-01`, `UC-08` |
| `users` | `GET /api/v1/users/me` | Bearer (any active role) | — | `200 OK` | `401`, `404` | `FR-01`, `NFR-SEC-01` |
| `users` | `PATCH /api/v1/users/me` | Bearer (any active role) | `UpdateOwnProfileDto` | `200 OK` | `400`, `401`, `403`, `409` | `NFR-SEC-01` |
| `users` | `GET /api/v1/users` | Bearer (`ADMIN`, `SUPPORT`) | `ListUsersQueryDto` | `200 OK` *(paginated)* | `400`, `401`, `403` | `STK-03`, `STK-04` |
| `users` | `POST /api/v1/users` | Bearer (`ADMIN`) | `CreateUserByAdminDto` | `201 Created` | `400`, `401`, `403`, `409` | `STK-04` |
| `users` | `GET /api/v1/users/:id` | Bearer (owner or `ADMIN`/`SUPPORT`) | `:id` (`ParseBigIntPipe`) | `200 OK` | `400`, `401`, `403`, `404` | `STK-03`, `STK-04`, `NFR-SEC-01` |
| `users` | `PATCH /api/v1/users/:id/role` | Bearer (`ADMIN`) | `:id`, `UpdateUserRoleDto` | `200 OK` | `400`, `401`, `403`, `404`, `409` | `STK-04`, `FR-25` |
| `users` | `PATCH /api/v1/users/:id/block` | Bearer (`SUPPORT`, `ADMIN`) | `:id`, `UpdateAccountBlockDto` | `200 OK` | `400`, `401`, `403`, `404`, `409` | `FR-21`, `US-29`, `FR-25` |
| `users` | `DELETE /api/v1/users/:id` | Bearer (`ADMIN`) | `:id`, `DeactivateUserDto` | `200 OK` *(soft-delete)* | `400`, `401`, `403`, `404`, `409` | `APR-03`, `DEC-07`, `FR-25` |
| `kyc` | `POST /api/v1/kyc-submissions` | Bearer (`CUSTOMER`) | `SubmitKycDto` | `201 Created` | `400`, `401`, `403`, `409` | `FR-02`, `US-02`, `ASM-06`, `APR-09` |
| `kyc` | `GET /api/v1/kyc-submissions/me` | Bearer (`CUSTOMER`) | `PaginationQueryDto` | `200 OK` *(paginated)* | `400`, `401`, `403` | `FR-02`, `US-02` |
| `kyc` | `GET /api/v1/kyc-submissions` | Bearer (`ADMIN`) | `ListKycSubmissionsQueryDto` | `200 OK` *(paginated)* | `400`, `401`, `403` | `FR-02`, `US-03`, `APR-09` |
| `kyc` | `GET /api/v1/kyc-submissions/:id` | Bearer (`CUSTOMER` owner or `ADMIN`) | `:id` (`ParseBigIntPipe`) | `200 OK` | `400`, `401`, `403`, `404` | `FR-02`, `APR-09` |
| `kyc` | `PATCH /api/v1/kyc-submissions/:id/review` | Bearer (`ADMIN` — see `DEC-11`) | `:id`, `ReviewKycSubmissionDto` | `200 OK` | `400`, `401`, `403`, `404`, `409` | `FR-02`, `US-03`, `APR-09`, `DEC-11` |
| `limits` | `GET /api/v1/limits` | Bearer (`ADMIN`) | — | `200 OK` | `401`, `403` | `FR-18`, `FR-24`, `DEC-03` |
| `limits` | `GET /api/v1/limits/:tier` | Bearer (`ADMIN`) | `:tier` (`BASIC` \| `VERIFIED`) | `200 OK` | `400`, `401`, `403` | `FR-18`, `FR-24`, `DEC-03` |
| `limits` | `PUT /api/v1/limits` | Bearer (`ADMIN`) | `UpdateLimitConfigurationDto` | `200 OK` | `400`, `401`, `403` | `FR-18`, `FR-24`, `US-30`, `UC-11`, `DEC-03` |

> [!NOTE]
> - **KYC Reviewer Role (`DEC-11`):** `PATCH /api/v1/kyc-submissions/:id/review` enforces `ADMIN` per the approved database design (`APR-09` / Agreement §5.6 / `kyc_submissions_reviewer_rule_chk`). Reconciliation with `FR-02` / `ASM-06` (which mention Support or Admin) remains tracked in `DEC-11`.
> - **KYC Document Storage (`ASM-06` / `AMB-05`):** Per `ASM-06`, KYC submission stores validated document metadata (`documentType`, `documentReference`); binary file upload storage is not defined in the current requirements.
> - **Audit Bridge (`FR-25`):** All privileged Identity & Administration writes invoke `AuditService.record(input, tx)` inside their ACID transaction. Because `modules/supporting/audit/` is unowned and still throws `NotImplementedException`, the Identity audit bridge logs a warning on `NotImplementedException` while re-throwing any real error; full DB audit persistence activates automatically once `AuditService.record` is implemented.

### 1.4 Group 4 — Payments & Transaction Processing (19 Routes — Owner: Osama)

All routes below mount under `/api/v1`, return the standard `{ success: true, data, meta? }` envelope (and `{ success: false, error: { code, message, details? }, timestamp, path }` on errors), serialize `BigInt` IDs and `DECIMAL(18, 2)` money values as strings, and serialize timestamps as ISO-8601 UTC. Covered by unit tests (`*.spec.ts`), E2E tests (`backend/test/payment-processing.e2e-spec.ts`), and Postman Native Git collection (`backend/postman/collections/paylink-payment-processing/`).

| Module | Method & Route | Auth / Roles | Request DTO / Params / Headers | Success Status | Key Error Statuses | Requirements |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `payments` | `POST /api/v1/payments` | Bearer (`CUSTOMER`, `AGENT`) | `Idempotency-Key` header, `InitiatePaymentDto` | `200 OK` (`COMPLETED` / `REFUNDED` / replay) or `202 Accepted` (`UNKNOWN` / `SENT_TO_BILLER` async / `INITIATED` OTP) | `400`, `401`, `403`, `404`, `409`, `422` | `FR-09`–`FR-13`, `FR-17`, `UC-01`, `UC-02`, `UC-04`, `UC-05` |
| `payments` | `POST /api/v1/payments/:id/approve-otp` | Bearer (`AGENT` initiator) | `:id` (`ParseBigIntPipe`), `ApproveAgentPaymentOtpDto` | `200 OK` or `202 Accepted` | `400`, `401`, `403`, `404`, `409`, `422` | `FR-17`, `UC-02` Mode 2 |
| `payments` | `GET /api/v1/payments` | Bearer (`CUSTOMER`/`AGENT` own; `SUPPORT`/`ADMIN` all) | `ListPaymentsQueryDto` | `200 OK` *(paginated)* | `400`, `401`, `403` | `FR-20`, `US-25`, `UC-12` |
| `payments` | `GET /api/v1/payments/:id` | Bearer (owner or `SUPPORT`/`ADMIN`) | `:id` (`ParseBigIntPipe`) | `200 OK` | `400`, `401`, `403`, `404` | `FR-20`, `UC-12` |
| `payments` | `GET /api/v1/payments/reference/:paymentReference` | Bearer (owner or `SUPPORT`/`ADMIN`) | `:paymentReference` | `200 OK` | `401`, `403`, `404` | `FR-20`, `US-25`, `UC-12` |
| `payments` | `GET /api/v1/payments/:id/history` | Bearer (owner or `SUPPORT`/`ADMIN`) | `:id` (`ParseBigIntPipe`) | `200 OK` | `400`, `401`, `403`, `404` | `FR-11`, `FR-20`, `UC-12` |
| `payments` | `POST /api/v1/payments/callbacks/:billerCode` | `@Public()` + signature verification | `:billerCode`, `ReceiveBillerCallbackBodyDto` | `200 OK` | `400`, `401` (invalid sig), `404`, `409`, `422` | `FR-14`, `US-19`, `BR-BIL-04` |
| `payments` | `POST /api/v1/payments/:id/refund-check` | Bearer (`SUPPORT`, `ADMIN`) | `:id` (`ParseBigIntPipe`) | `200 OK` | `400`, `401`, `403`, `404`, `409` | `FR-13`, `BR-BIL-02`, `UC-05` |
| `payments` | `POST /api/v1/payments/retries/process-due` | Bearer (`SUPPORT`, `ADMIN`) | — | `200 OK` | `401`, `403` | `FR-13`, `BR-BIL-02`, `UC-05` |
| `payments` | `POST /api/v1/payments/:id/release-hold` | Bearer (`SUPPORT`, `ADMIN`) | `:id` (`ParseBigIntPipe`) | `200 OK` | `400`, `401`, `403`, `404`, `409` | `FR-12`, `UC-04` Exception 4a |
| `refunds` | `POST /api/v1/refunds` | Bearer (`SUPPORT`, `ADMIN`) | `CreateCompletedPaymentRefundDto` | `201 Created` | `400`, `401`, `403`, `404`, `409`, `422` | `FR-27`, `BR-REF-01`, `AMB-01`, `UC-06` |
| `refunds` | `GET /api/v1/refunds` | Bearer (`CUSTOMER`/`AGENT` own; `SUPPORT`/`ADMIN` all) | `ListRefundsQueryDto` | `200 OK` *(paginated)* | `400`, `401`, `403` | `FR-27`, `UC-06`, `UC-12` |
| `refunds` | `GET /api/v1/refunds/:id` | Bearer (payment owner or `SUPPORT`/`ADMIN`) | `:id` (`ParseBigIntPipe`) | `200 OK` | `400`, `401`, `403`, `404` | `FR-27`, `UC-06` |
| `disputes` | `POST /api/v1/disputes` | Bearer (`CUSTOMER`) | `OpenDisputeTicketDto` | `201 Created` | `400`, `401`, `403`, `404`, `409` | `FR-27`, `US-28`, `UC-06`, `APR-04`, `DEC-09` |
| `disputes` | `GET /api/v1/disputes/me` | Bearer (`CUSTOMER`) | `ListDisputesQueryDto` | `200 OK` *(paginated)* | `400`, `401`, `403` | `FR-27`, `US-28`, `UC-06` |
| `disputes` | `GET /api/v1/disputes` | Bearer (`SUPPORT`, `ADMIN`) | `ListDisputesQueryDto` | `200 OK` *(paginated)* | `400`, `401`, `403` | `FR-27`, `UC-06`, `DEC-11` |
| `disputes` | `GET /api/v1/disputes/:id` | Bearer (`CUSTOMER` owner or `SUPPORT`/`ADMIN`) | `:id` (`ParseBigIntPipe`) | `200 OK` | `400`, `401`, `403`, `404` | `FR-27`, `UC-06` |
| `disputes` | `PATCH /api/v1/disputes/:id/approve` | Bearer (`SUPPORT`, `ADMIN`) | `:id`, `ResolveDisputeTicketDto` | `200 OK` | `400`, `401`, `403`, `404`, `409`, `422` | `FR-27`, `UC-06`, `APR-04`, `DEC-11` |
| `disputes` | `PATCH /api/v1/disputes/:id/reject` | Bearer (`SUPPORT`, `ADMIN`) | `:id`, `ResolveDisputeTicketDto` | `200 OK` | `400`, `401`, `403`, `404`, `409` | `FR-27`, `UC-06` Alt 4a, `APR-04`, `DEC-11` |

> [!NOTE]
> - **Cross-Module Integration Ports:** Payment Processing consumes Group 2 (`PAYMENT_BILLER_GATEWAY` / `PAYMENT_BILLER_ADAPTERS`) and Group 3 (`PAYMENT_FINANCIAL_GATEWAY`) through hexagonal ports without direct writes to Biller, Wallet, or Ledger tables. Live execution of financial postings (`holdFunds`, `settleHold`, `releaseHold`, `postCompletedPaymentRefund`) and concrete biller protocol adapters activates automatically once Group 2 (Ahmed) and Group 3 (Mohammed) bind their implementations.
> - **Callback Signing (`OQ-03`):** `POST /api/v1/payments/callbacks/:billerCode` validates authenticity via `PAYMENT_CALLBACK_SIGNATURE_VERIFIER` honoring `signatureValid` without inventing provider-specific signing headers or hash algorithms.

---

## 2. Partial Endpoints

None. No unfinished or placeholder routes are exposed.

---

## 3. Planned Domain Operations (Not Implemented — Excluded from Postman)

The following operations are derived from `docs/requirements.md` (`FR-01`–`FR-28`, `UC-01`–`UC-12`), `docs/design/class_diagram_v02.md`, and sequence diagrams. Exact route paths and versioning prefix (`/api/v1/...`) await team confirmation under `DEC-15` and initial schema migration (`DEC-01`–`DEC-08`).

| Owning Module | Planned Capability | Requirements / Use Cases | Planned Roles / Auth | Status |
| :--- | :--- | :--- | :--- | :--- |
| `wallets` | View wallet available balance, held balance, and ledger history | `FR-03`, `FR-05`, `US-04`, `US-05` | `CUSTOMER`, `AGENT` | **Planned** |
| `wallets` | Simulated credit/debit card wallet top-up (`5–10,000 EGP`) | `FR-04`, `US-06`, `UC-03`, `AMB-03` | `CUSTOMER` | **Planned** |
| `wallets` | Agent cash deposit wallet top-up (`Agent -> Customer`) | `FR-04`, `US-07`, `UC-03`, `ASM-05` | `AGENT` | **Planned** |
| `billers` | List active billers & inspect service input schemas | `FR-07`, `US-10`, `UC-10` | `CUSTOMER`, `AGENT` | **Planned** |
| `billers` | Create, update, and enable/disable billers & schemas | `FR-06`, `US-08`, `US-09`, `UC-10` | `ADMIN` | **Planned** |
| `bill-inquiries` | Execute live bill inquiry (amount + fee + total due) | `FR-08`, `US-11`, `US-12`, `APR-07` | `CUSTOMER`, `AGENT` | **Planned** |
| `fees` | Dynamically update fixed, percentage, or tiered fee formulas | `FR-16`, `FR-24`, `US-30`, `UC-11` | `ADMIN` | **Planned** |
| `promotions` | Configure promotional zero-fee campaign windows per biller | `FR-16`, `FR-24`, `US-31`, `APR-08` | `ADMIN` | **Planned** |
| `reconciliation` | Ingest daily settlement file & view discrepancy reports | `FR-26`, `US-27`, `UC-07` | `SUPPORT`, `ADMIN` | **Planned** |
| `audit` | Inspect immutable audit trail for entity/transaction | `FR-25`, `UC-12`, `NFR-AUD-01` | `SUPPORT`, `ADMIN` | **Planned** |
| `ledger` | Daily operational totals rollup (payments, fees, commissions, failures) | `FR-28`, `US-32` | `ADMIN` | **Planned** |
