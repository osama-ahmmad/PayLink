# PayLink — API Endpoint Inventory (Implemented vs. Planned)

**Document date:** 2026-12-17
**Branch:** `main` (`docs/phase2-architecture-deliverables` audit; exact parity with `docs/openapi.json`)
**Base URL (local default):** `http://localhost:3000` (`PORT` defaults to `3000` in `backend/src/config/env.validation.ts`).
**API Prefix & Envelopes (`backend/src/app.setup.ts`):** All business controllers automatically mount under `/api/v1` with standard `{ success: true, data, meta? }` and `{ success: false, error: { code, message, details? }, timestamp, path }` envelopes (see `docs/backend/API_STANDARDS.md`). The two existing infrastructure routes (`GET /`, `GET /health/db`) are excluded from `/api/v1` to preserve backward compatibility and Docker healthchecks.
**Interactive OpenAPI / Swagger Documentation:**
- **Swagger UI:** `GET /api/docs` (`http://localhost:3000/api/docs`)
- **Live OpenAPI 3.0 JSON:** `GET /api/docs-json` (`http://localhost:3000/api/docs-json`)
- **Static Snapshot:** `docs/openapi.json` (generated programmatically from the live NestJS Swagger document via `cd backend && npm run docs:openapi`)
- **Coverage:** 17 controllers, 78 HTTP endpoints (5 `@Public()` + 73 Bearer JWT protected), 104 component schemas, zero fabricated internal worker routes (`FraudModule` and `NotificationsModule` are non-HTTP modules).

---

## Status Definitions

- **Implemented:** Actively exposed by a NestJS controller registered in `AppModule`, verified in source code, OpenAPI 3.0 specification (`docs/openapi.json`), and automated tests.
- **Partial:** Route exists in code but lacks complete service/persistence implementation. *(Currently: **0** endpoints.)*
- **Planned:** Supported by `docs/requirements.md` / design diagrams, **not** yet exposed by any NestJS controller. *(All HTTP endpoints across the 17 controllers are implemented.)*

---

## 1. Implemented Endpoints (78 Live Routes across 17 Controllers)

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
> - **Audit Persistence (`FR-25`, `NFR-AUD-01`):** All privileged Identity & Administration writes delegate directly to `AuditService.record(input, tx)` inside their PostgreSQL ACID transaction (`IdentityAuditBridge`), committing immutable `audit_logs` protected by `trg_audit_logs_immutable`.

### 1.4 Group 3 — Wallet & Financial Management (14 Routes — Owner: Mohammed)

All routes below mount under `/api/v1`, return the standard `{ success: true, data, meta? }` envelope, serialize `BigInt` IDs and `DECIMAL(18, 2)` / `DECIMAL(5, 2)` values as exact strings, and enforce double-entry ledger balance invariants and PostgreSQL immutability triggers. Covered by unit tests (`*.spec.ts`), E2E tests (`backend/test/wallet-financial.e2e-spec.ts`), and Postman Native Git collection (`backend/postman/collections/paylink-wallet-financial/`).

| Module | Method & Route | Auth / Roles | Request DTO / Params / Headers | Success Status | Key Error Statuses | Requirements |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `wallets` | `GET /api/v1/wallets/me` | Bearer (`CUSTOMER`, `AGENT`) | — | `200 OK` | `401`, `403`, `404` | `FR-03`, `FR-05`, `US-04`, `APR-05`, `DEC-05` |
| `wallets` | `GET /api/v1/wallets/me/transactions` | Bearer (`CUSTOMER`, `AGENT`) | `ListLedgerEntriesQueryDto` | `200 OK` *(paginated)* | `400`, `401`, `403`, `404` | `FR-03`, `FR-05`, `US-05` |
| `wallets` | `GET /api/v1/wallets/me/fundings` | Bearer (`CUSTOMER`, `AGENT`) | `ListWalletFundingsQueryDto` | `200 OK` *(paginated)* | `400`, `401`, `403`, `404` | `FR-03`, `FR-04`, `UC-03` |
| `wallets` | `POST /api/v1/wallets/me/top-ups/card` | Bearer (`CUSTOMER`, `AGENT`) | `Idempotency-Key` header, `SimulatedCardTopUpDto` | `200 OK` | `400`, `401`, `403`, `409`, `422` | `FR-04`, `FR-05`, `US-06`, `UC-03`, `AMB-03`, `ASM-04` |
| `wallets` | `POST /api/v1/wallets/agent/cash-top-up` | Bearer (`AGENT`) | `Idempotency-Key` header, `AgentCashTopUpDto` | `200 OK` | `400`, `401`, `403`, `404`, `409`, `422` | `FR-04`, `FR-05`, `US-07`, `UC-03`, `ASM-05`, `DEC-08` |
| `wallets` | `GET /api/v1/wallets/agent/summary` | Bearer (`AGENT`) | — | `200 OK` | `401`, `403`, `404` | `FR-03`, `FR-04`, `FR-17`, `UC-02`, `UC-03`, `APR-06`, `DEC-08` |
| `wallets` | `GET /api/v1/wallets/agent/commissions` | Bearer (`AGENT`) | `PaginationQueryDto` | `200 OK` *(paginated)* | `400`, `401`, `403`, `404` | `FR-17`, `BR-FEE-05`, `UC-02` |
| `wallets` | `GET /api/v1/wallets/:id` | Bearer (owner or `SUPPORT`/`ADMIN`) | `:id` (`ParseBigIntPipe`) | `200 OK` | `400`, `401`, `403`, `404` | `FR-03`, `UC-12`, `NFR-SEC-01` |
| `wallets` | `GET /api/v1/wallets/:id/transactions` | Bearer (owner or `SUPPORT`/`ADMIN`) | `:id`, `ListLedgerEntriesQueryDto` | `200 OK` *(paginated)* | `400`, `401`, `403`, `404` | `FR-03`, `FR-05`, `UC-12` |
| `ledger` | `GET /api/v1/ledger/daily-totals` | Bearer (`ADMIN`) | `DailyTotalsQueryDto` (`?date=YYYY-MM-DD`) | `200 OK` | `400`, `401`, `403` | `FR-28`, `US-32`, `BR-FIN-02` |
| `fees` | `GET /api/v1/fees` | Bearer (`ADMIN`, `SUPPORT`) | — | `200 OK` | `401`, `403` | `FR-16`, `FR-24`, `UC-11` |
| `fees` | `GET /api/v1/fees/billers/:billerId` | Bearer (`CUSTOMER`, `AGENT`, `SUPPORT`, `ADMIN`) | `:billerId` (`ParseBigIntPipe`) | `200 OK` | `400`, `401`, `404` | `FR-16`, `US-11` |
| `fees` | `PUT /api/v1/fees` | Bearer (`ADMIN`) | `UpsertFeeConfigurationDto` | `200 OK` | `400`, `401`, `403`, `404` | `FR-16`, `FR-24`, `US-30`, `UC-11`, `DEC-01` |
| `fees` | `POST /api/v1/fees/preview` | Bearer (`CUSTOMER`, `AGENT`, `SUPPORT`, `ADMIN`) | `CalculateFeePreviewDto` | `200 OK` | `400`, `401`, `404` | `FR-16`, `FR-17`, `BR-FEE-01..05` |
### 1.5 Group 2 — Biller Management (12 Routes — Owner: Ahmed)

All routes below mount under `/api/v1`, return the standard `{ success: true, data, meta? }` envelope (and `{ success: false, error: { code, message, details? }, timestamp, path }` on errors), serialize `BigInt` IDs and `DECIMAL(18, 2)` money values as strings, and serialize timestamps as ISO-8601 UTC. Covered by unit tests (`*.spec.ts`), E2E tests (`backend/test/biller-management.e2e-spec.ts`), and Postman Native Git collection (`backend/postman/collections/paylink-biller-management/`).

| Module | Method & Route | Auth / Roles | Request DTO / Params | Success Status | Key Error Statuses | Requirements |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `billers` | `GET /api/v1/billers` | Bearer (`CUSTOMER`, `AGENT`, `SUPPORT`, `ADMIN`) | `ListBillersQueryDto` | `200 OK` *(paginated)* | `400`, `401`, `403` (non-admin querying `DISABLED`) | `FR-06`, `FR-07`, `US-10`, `UC-10` |
| `billers` | `GET /api/v1/billers/code/:code` | Bearer (`CUSTOMER`, `AGENT`, `SUPPORT`, `ADMIN`) | `:code` | `200 OK` | `401`, `404`, `422` (`BILLER_DISABLED`) | `FR-07`, `US-10` |
| `billers` | `GET /api/v1/billers/:id` | Bearer (`CUSTOMER`, `AGENT`, `SUPPORT`, `ADMIN`) | `:id` (`ParseBigIntPipe`) | `200 OK` | `400`, `401`, `404`, `422` (`BILLER_DISABLED`) | `FR-06`, `FR-07`, `US-10` |
| `billers` | `POST /api/v1/billers` | Bearer (`ADMIN`) | `CreateBillerDto` | `201 Created` | `400`, `401`, `403`, `409` (duplicate code) | `FR-06`, `US-08`, `UC-10`, `FR-25` |
| `billers` | `PATCH /api/v1/billers/:id` | Bearer (`ADMIN`) | `:id`, `UpdateBillerDto` | `200 OK` | `400`, `401`, `403`, `404` | `FR-06`, `US-08`, `UC-10`, `FR-25` |
| `billers` | `PATCH /api/v1/billers/:id/status` | Bearer (`ADMIN`) | `:id`, `UpdateBillerStatusDto` | `200 OK` | `400`, `401`, `403`, `404`, `409` (redundant transition) | `FR-06`, `US-09`, `UC-10`, `FR-25` |
| `billers` | `GET /api/v1/billers/:id/schemas` | Bearer (`CUSTOMER`, `AGENT`, `SUPPORT`, `ADMIN`) | `:id` (`ParseBigIntPipe`) | `200 OK` | `400`, `401`, `404`, `422` (`BILLER_DISABLED`) | `FR-07`, `US-10`, `UC-10` |
| `billers` | `PUT /api/v1/billers/:id/schemas` | Bearer (`ADMIN`) | `:id`, `UpdateBillerServiceSchemasDto` | `200 OK` | `400`, `401`, `403`, `404` | `FR-06`, `FR-07`, `UC-10`, `FR-25` |
| `bill-inquiries` | `POST /api/v1/bill-inquiries` | Bearer (`CUSTOMER`, `AGENT`) | `CreateBillInquiryDto` (mandatory `billerId` per `APR-07`) | `201 Created` | `400`, `401`, `403`, `404`, `422` (`BILLER_DISABLED` / `BILLER_REJECTED`), `502`, `503`, `504` | `FR-08`, `FR-15`, `US-11`, `US-12`, `APR-07` |
| `bill-inquiries` | `GET /api/v1/bill-inquiries/me` | Bearer (`CUSTOMER`, `AGENT`) | `ListBillInquiriesQueryDto` | `200 OK` *(paginated)* | `400`, `401`, `403` | `FR-08`, `APR-07` |
| `bill-inquiries` | `GET /api/v1/bill-inquiries/reference/:inquiryReference` | Bearer (owner or `SUPPORT`/`ADMIN`) | `:inquiryReference` | `200 OK` | `401`, `403`, `404` | `FR-08`, `UC-12` |
| `bill-inquiries` | `GET /api/v1/bill-inquiries/:id` | Bearer (owner or `SUPPORT`/`ADMIN`) | `:id` (`ParseBigIntPipe`) | `200 OK` | `400`, `401`, `403`, `404` | `FR-08`, `APR-07`, `UC-12` |

> [!NOTE]
> - **Audit Persistence (`FR-25`):** All privileged Biller Management writes invoke `AuditService.record(input, tx)` inside their ACID transaction, persisting immutable `audit_logs` rows.
> - **Live Fee & Promotion Preview (`FR-08`, `FR-16`):** `BillInquiriesService.inquireBill` calls `FeesService.calculateFeeBreakdown` (which evaluates `PromotionsService.findActivePromotionForBiller`) to compute exact decimal service fees and total due.
> - **External Providers (`FR-15`, `NFR-MOD-01`):** Concrete adapters for `ElectroCo` (`REST_SYNC` API v2 with renamed fields, exact `BigInt` EGP ↔ integer piaster conversion, and HMAC-SHA256 request signing), `AquaCo` (`SOAP_XML`), `TopUpNet` (`REST_ASYNC` + HMAC-SHA256 webhooks), and `NetCo` (`BATCH_CSV`) run against containerized mock servers (`mock-electroco`, `mock-aquaco`, `mock-topupnet` in `docker-compose.yml`) and also support explicit `mode: 'MOCK'` test doubles.
> - **Bill Inquiry `expiresAt` Default:** Because `bill_inquiries.expires_at` is `NOT NULL` in the applied foundation migration, inquiries default to `BILL_INQUIRY_TTL_SECONDS` (`900`s) when the external adapter does not provide an explicit expiry timestamp.

### 1.6 Group 4 — Payments & Transaction Processing (19 Routes — Owner: Osama)

All routes below mount under `/api/v1`, return the standard `{ success: true, data, meta? }` envelope (and `{ success: false, error: { code, message, details? }, timestamp, path }` on errors), serialize `BigInt` IDs and `DECIMAL(18, 2)` money values as strings, and serialize timestamps as ISO-8601 UTC. Covered by unit tests (`*.spec.ts`), E2E tests (`backend/test/payment-processing.e2e-spec.ts`), and Postman Native Git collection (`backend/postman/collections/paylink-payment-processing/`).

| Module | Method & Route | Auth / Roles | Request DTO / Params / Headers | Success Status | Key Error Statuses | Requirements |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `payments` | `POST /api/v1/payments` | Bearer (`CUSTOMER`, `AGENT`) | `Idempotency-Key` header, `InitiatePaymentDto` | `200 OK` (`COMPLETED` / `REFUNDED` / replay) or `202 Accepted` (`UNKNOWN` / `SENT_TO_BILLER` async / `INITIATED` OTP) | `400`, `401`, `403`, `404`, `409`, `422` | `FR-09`–`FR-13`, `FR-17`, `UC-01`, `UC-02`, `UC-04`, `UC-05` |
| `payments` | `POST /api/v1/payments/:id/approve-otp` | Bearer (`AGENT` initiator) | `:id` (`ParseBigIntPipe`), `ApproveAgentPaymentOtpDto` | `200 OK` or `202 Accepted` | `400`, `401`, `403`, `404`, `409`, `422` | `FR-17`, `UC-02` Mode 2 |
| `payments` | `GET /api/v1/payments` | Bearer (`CUSTOMER`/`AGENT` own; `SUPPORT`/`ADMIN` all) | `ListPaymentsQueryDto` | `200 OK` *(paginated)* | `400`, `401`, `403` | `FR-20`, `US-25`, `UC-12` |
| `payments` | `GET /api/v1/payments/:id` | Bearer (owner or `SUPPORT`/`ADMIN`) | `:id` (`ParseBigIntPipe`) | `200 OK` | `400`, `401`, `403`, `404` | `FR-20`, `UC-12` |
| `payments` | `GET /api/v1/payments/reference/:paymentReference` | Bearer (owner or `SUPPORT`/`ADMIN`) | `:paymentReference` | `200 OK` | `401`, `403`, `404` | `FR-20`, `US-25`, `UC-12` |
| `payments` | `GET /api/v1/payments/:id/history` | Bearer (owner or `SUPPORT`/`ADMIN`) | `:id` (`ParseBigIntPipe`) | `200 OK` | `400`, `401`, `403`, `404` | `FR-11`, `FR-20`, `UC-12` |
| `payments` | `POST /api/v1/payments/callbacks/:billerCode` | `@Public()` + `X-Biller-Signature` HMAC verification | `:billerCode`, `X-Biller-Signature` header, `ReceiveBillerCallbackBodyDto` | `200 OK` | `400`, `401` (invalid sig), `404`, `409`, `422` | `FR-14`, `US-19`, `BR-BIL-04` |
| `payments` | `POST /api/v1/payments/:id/refund-check` | Bearer (`SUPPORT`, `ADMIN`) | `:id` (`ParseBigIntPipe`) | `200 OK` | `400`, `401`, `403`, `404`, `409` | `FR-13`, `BR-BIL-02`, `UC-05` |
| `payments` | `POST /api/v1/payments/retries/process-due` | Bearer (`SUPPORT`, `ADMIN`) | — | `200 OK` | `401`, `403` | `FR-13`, `BR-BIL-02`, `UC-05` |
| `payments` | `POST /api/v1/payments/:id/release-hold` | Bearer (`SUPPORT`, `ADMIN`) | `:id` (`ParseBigIntPipe`) | `200 OK` | `400`, `401`, `403`, `404`, `409` | `FR-12`, `UC-04` Exception 4a |
| `refunds` | `POST /api/v1/refunds` | Bearer (`SUPPORT`, `ADMIN`) | `CreateCompletedPaymentRefundDto` | `201 Created` | `400`, `401`, `403`, `404`, `409`, `422` | `FR-27`, `BR-REF-01`, `AMB-01`, `UC-06` |
| `refunds` | `GET /api/v1/refunds` | Bearer (`CUSTOMER`/`AGENT` own; `SUPPORT`/`ADMIN` all) | `ListRefundsQueryDto` | `200 OK` *(paginated)* | `400`, `401`, `403` | `FR-27`, `UC-06`, `UC-12` |
| `refunds` | `GET /api/v1/refunds/:id` | Bearer (payment owner or `SUPPORT`/`ADMIN`) | `:id` (`ParseBigIntPipe`) | `200 OK` | `400`, `401`, `403`, `404` | `FR-27`, `UC-06` |
| `disputes` | `POST /api/v1/disputes` | Bearer (`CUSTOMER`) | `OpenDisputeTicketDto` | `201 Created` | `400`, `401`, `403`, `404`, `409` | `FR-27`, `US-28`, `UC-06`, `APR-04`, `DEC-09` |
| `disputes` | `GET /api/v1/disputes/me` | Bearer (`CUSTOMER`) | `ListDisputesQueryDto` | `200 OK` *(paginated)* | `400`, `401`, `403` | `FR-27`, `US-28`, `UC-06` |
| `disputes` | `GET /api/v1/disputes` | Bearer (`SUPPORT`, `ADMIN`) | `ListDisputesQueryDto` | `200 OK` *(paginated)* | `400`, `401`, `403` | `FR-27`, `UC-06`, `DEC-11` |
| `disputes` | `GET /api/v1/disputes/:id` | Bearer (ticket owner or `SUPPORT`/`ADMIN`) | `:id` (`ParseBigIntPipe`) | `200 OK` | `400`, `401`, `403`, `404` | `FR-27`, `UC-06` |
| `disputes` | `PATCH /api/v1/disputes/:id/approve` | Bearer (`SUPPORT`, `ADMIN`) | `:id`, `ResolveDisputeTicketDto` | `200 OK` | `400`, `401`, `403`, `404`, `409`, `422` | `FR-27`, `UC-06`, `APR-04`, `DEC-11` |
| `disputes` | `PATCH /api/v1/disputes/:id/reject` | Bearer (`SUPPORT`, `ADMIN`) | `:id`, `ResolveDisputeTicketDto` | `200 OK` | `400`, `401`, `403`, `404`, `409` | `FR-27`, `UC-06` Alt 4a, `APR-04`, `DEC-11` |

> [!NOTE]
> - **Wired Cross-Module Integration Ports:** Payment Processing consumes Group 2 (`DefaultPaymentBillerGateway` → `BillersService`, `BillInquiriesService`, `BillerAdapterFactory`) and Group 3 (`DefaultPaymentFinancialGateway` → `LedgerService`) through hexagonal ports, and invokes `FraudService.evaluatePaymentEligibility` atomically inside the wallet-locked transaction (`ADR-001`, `ADR-003`). `RefundsService` and `DisputesService` resolve customer SMS phone numbers via `UsersService.findById()` (DEF-13).
> - **Callback Signing (`FR-14`, `BR-BIL-04`):** `POST /api/v1/payments/callbacks/:billerCode` enforces server-side canonical JSON HMAC-SHA256 verification via `DefaultPaymentCallbackSignatureVerifier` (`X-Biller-Signature` header using `BILLER_CALLBACK_SECRET_<CODE>` / `BILLER_CALLBACK_SECRET`) with constant-time comparison and deduplicates callbacks by `externalEventId`.

### 1.7 Supporting — AuditModule (3 Routes — Owner: Shimaa)

All routes below mount under `/api/v1`, are strictly read-only (immutable append-only `audit_logs` protected by `trg_audit_logs_immutable`), return the standard `{ success: true, data, meta? }` envelope, serialize `BigInt` IDs as strings and timestamps as ISO-8601 UTC, and never expose secrets or raw sensitive KYC document references. Covered by unit tests (`backend/src/modules/supporting/audit/**/*.spec.ts`) and PostgreSQL 17 integration/E2E tests (`backend/test/audit.e2e-spec.ts`).

| Module | Method & Route | Auth / Roles | Request DTO / Params | Success Status | Key Error Statuses | Requirements |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `audit` | `GET /api/v1/audit-logs` | Bearer (`ADMIN`) | `ListAuditLogsQueryDto` (`entityType`, `entityId`, `actorUserId`, `actorType`, `action`, `correlationId`, `ledgerEntryId`, `from`, `to`, `page`, `limit`) | `200 OK` *(paginated)* | `400`, `401`, `403` | `FR-25`, `NFR-AUD-01`, `APR-11`, `DEC-06` |
| `audit` | `GET /api/v1/audit-logs/entities/:entityType/:entityId` | Bearer (`ADMIN`, `SUPPORT`) | `:entityType` (`AUDIT_ENTITY_TYPES`), `:entityId` (`ParseBigIntPipe`) | `200 OK` | `400`, `401`, `403` | `FR-25`, `UC-12`, `NFR-AUD-01` |
| `audit` | `GET /api/v1/audit-logs/:id` | Bearer (`ADMIN`) | `:id` (`ParseBigIntPipe`) | `200 OK` | `400`, `401`, `403`, `404` | `FR-25`, `NFR-AUD-01`, `APR-11` |

> [!NOTE]
> - **RBAC Scope (`UC-12` vs Admin Query):** Global paginated audit log search (`GET /api/v1/audit-logs`) and direct ID lookup (`GET /api/v1/audit-logs/:id`) require `ADMIN`, while entity-scoped trail inspection (`GET /api/v1/audit-logs/entities/:entityType/:entityId`) permits `ADMIN` and `SUPPORT` per `UC-12`. `CUSTOMER` and `AGENT` receive `403 Forbidden` on all audit endpoints.
> - **Identity Audit Bridge (`FR-25`):** `IdentityAuditBridge` (`backend/src/modules/identity-administration/common/safe-audit.util.ts`) now delegates directly to `AuditService.record(input, tx)` without swallowing errors, guaranteeing transactional atomicity on Identity mutations.

### 1.8 Supporting — ReconciliationModule (6 Routes + Redis Streams Worker — Owner: Ahmed / Broker Evolution: Shimaa)

All routes below mount under `/api/v1/reconciliation`, require Bearer authentication with `SUPPORT` or `ADMIN` role (`401` unauthenticated, `403` `CUSTOMER`/`AGENT`), return the standard `{ success: true, data, meta? }` envelope, serialize `BigInt` IDs and `DECIMAL(18, 2)` EGP amounts as exact strings, and persist `SettlementFile`, `ReconciliationReport`, `ReconciliationEntry`, `AuditLog`, and `OutboxEvent` (`PENDING`) records atomically. Asynchronous settlement ingestion (`reconciliation.settlement_file.received`) and outbound event relay (`reconciliation.report.generated`, `reconciliation.discrepancy.detected`) run through Redis Streams (`paylink:reconciliation:events`) and the standalone `reconciliation-worker` (`dist/worker/reconciliation.worker.js`, `ADR-002`). Covered by unit tests (`backend/src/modules/wallet-financial/reconciliation/**/*.spec.ts`, 88.38% combined broker+reconciliation coverage) and PostgreSQL 17 + Redis 7 E2E tests (`backend/test/reconciliation.e2e-spec.ts`, `backend/test/reconciliation-broker.e2e-spec.ts`).

| Module | Method & Route | Auth / Roles | Request DTO / Params | Success Status | Key Error Statuses | Requirements |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `reconciliation` | `POST /api/v1/reconciliation/settlement-files` | Bearer (`SUPPORT`, `ADMIN`) | `IngestSettlementFileDto` | `201 Created` (new) or `200 OK` (`idempotentReplay: true`) | `400`, `401`, `403`, `404`, `409` | `FR-26`, `US-27`, `UC-07`, Hard Case #7 |
| `reconciliation` | `GET /api/v1/reconciliation/reports` | Bearer (`SUPPORT`, `ADMIN`) | `ListReconciliationReportsQueryDto` (`reportDate`, `billerId`, `status`, `hasDiscrepancies`, `page`, `limit`) | `200 OK` *(paginated)* | `400`, `401`, `403` | `FR-26`, `US-27`, `UC-07` |
| `reconciliation` | `GET /api/v1/reconciliation/discrepancies` | Bearer (`SUPPORT`, `ADMIN`) | `ListDiscrepanciesQueryDto` (`matchResult`, `reportDate`, `billerId`, `reportStatus`, `page`, `limit`) | `200 OK` *(paginated)* | `400`, `401`, `403` | `FR-26`, `US-27`, Hard Case #7 |
| `reconciliation` | `GET /api/v1/reconciliation/reports/:id` | Bearer (`SUPPORT`, `ADMIN`) | `:id` (`ParseBigIntPipe`) | `200 OK` | `400`, `401`, `403`, `404` | `FR-26`, `US-27`, `UC-07` |
| `reconciliation` | `GET /api/v1/reconciliation/reports/:id/entries` | Bearer (`SUPPORT`, `ADMIN`) | `:id`, `ListReconciliationEntriesQueryDto` (`matchResult`, `onlyDiscrepancies`, `paymentId`, `billerTransactionRef`, `page`, `limit`) | `200 OK` *(paginated)* | `400`, `401`, `403`, `404` | `FR-26`, `US-27`, `UC-07` |
| `reconciliation` | `PATCH /api/v1/reconciliation/reports/:id/status` | Bearer (`SUPPORT`, `ADMIN`) | `:id`, `UpdateReconciliationReportStatusDto` (`GENERATED -> IN_REVIEW -> RESOLVED`) | `200 OK` | `400`, `401`, `403`, `404`, `409` | `FR-26`, `US-27`, `FR-25` |

### 1.9 Supporting — PromotionsModule (3 Routes)

All routes below mount under `/api/v1/promotions`, require Bearer authentication with `ADMIN` role, return the standard `{ success: true, data, meta? }` envelope, and persist promotional fee override windows (`BR-FEE-04`, `APR-08`) with immutable audit logs. Covered by unit tests and PostgreSQL 17 E2E tests (`backend/test/promotions.e2e-spec.ts`, `backend/test/api/e2e/fees-and-promotions/promotions-api.e2e-spec.ts`).

| Module | Method & Route | Auth / Roles | Request DTO / Params | Success Status | Key Error Statuses | Requirements |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `promotions` | `POST /api/v1/promotions` | Bearer (`ADMIN`) | `ConfigurePromotionDto` | `201 Created` | `400`, `401`, `403`, `404`, `409` | `FR-16`, `FR-24`, `US-31`, `BR-FEE-04`, `APR-08` |
| `promotions` | `GET /api/v1/promotions` | Bearer (`ADMIN`) | `ListPromotionsQueryDto` (`billerId`, `isPromoActive`, `page`, `limit`) | `200 OK` *(paginated)* | `400`, `401`, `403` | `FR-16`, `FR-24`, `US-31`, `APR-08` |
| `promotions` | `GET /api/v1/promotions/billers/:billerId` | Bearer (`ADMIN`) | `:billerId` (`ParseBigIntPipe`) | `200 OK` | `400`, `401`, `403`, `404` | `FR-16`, `US-31`, `APR-08` |

---

## 2. Partial Endpoints

None. No unfinished or placeholder routes are exposed.

---

## 3. Non-HTTP Internal Modules, Standalone Workers & OpenAPI Documentation Notes

- **Exact OpenAPI Parity Summary (`docs/openapi.json`):** `2` infrastructure + `19` Identity & Admin + `12` Biller Management + `14` Wallet/Ledger/Fees + `6` Reconciliation + `19` Payment Processing + `3` Audit Logs + `3` Promotions = **78 HTTP operations across 65 paths and 17 controllers (104 component schemas)**.
- **`FraudModule` (`backend/src/modules/supporting/fraud/`):** Implemented as an internal synchronous Chain of Responsibility (`AccountStatus` → `SinglePaymentLimit` → `RollingDailyLimit` → `VelocityLimit`) invoked atomically inside `POST /api/v1/payments`. Intentionally exposes **0 HTTP endpoints**.
- **`NotificationsModule` (`backend/src/modules/supporting/notifications/`):** Implemented via transactional outbox + Redis Streams (`paylink:notifications:events`) + standalone `notification-worker` (`dist/worker/notifications.worker.js`, `ADR-002`). Intentionally exposes **0 HTTP endpoints** in OpenAPI.
- **`ReconciliationModule` Worker (`dist/worker/reconciliation.worker.js`):** Supplements the 6 HTTP endpoints above with asynchronous Redis Streams consumption (`paylink:reconciliation:events`) and transactional outbox relay (`ADR-002`); internal worker methods are intentionally not documented as HTTP routes.
- **OpenAPI Snapshot Regeneration:** Run `cd backend && npm run docs:openapi` to rebuild `backend/` and regenerate `docs/openapi.json` deterministically from the live NestJS Swagger document. Verified by `backend/src/common/swagger/swagger.config.spec.ts` and `backend/test/openapi.e2e-spec.ts`.
