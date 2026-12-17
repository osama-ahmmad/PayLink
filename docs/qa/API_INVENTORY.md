# PayLink — Complete Backend API Inventory

**Source of Truth:** Extracted directly from all 17 NestJS controllers in `backend/src/` and cross-checked against `docs/openapi.json` (`GET /api/docs-json`).
**Total Discovered HTTP Endpoints:** **78** (across **17 controllers**, **65 unique URL paths**).
**Global Prefix (`backend/src/app.setup.ts`):** `/api/v1` for all business routes; `GET /` and `GET /health/db` excluded for Docker healthchecks and backward compatibility.
**Global Middleware & Pipeline:**
- Correlation ID middleware (`X-Correlation-Id` / `X-Request-Id` propagated & echoed on every response)
- `ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true })`
- `ApiResponseInterceptor` (`{ success: true, data, meta? }` with `BigInt` / `Decimal` / ISO-8601 serialization)
- `SafeHttpExceptionFilter` (`{ success: false, error: { code, message, details? }, timestamp, path }` + sanitized structured server diagnostics)
- Global Guards: `BearerAuthGuard` (skips `@Public()`) -> `RolesGuard` (enforces `@Roles(...)`)

> **Non-HTTP Internal Modules:** `FraudModule` (synchronous Chain of Responsibility inside `POST /api/v1/payments`) and `NotificationsModule` (transactional outbox + Redis Streams + standalone `notification-worker`) intentionally expose **0 HTTP endpoints**.

---

## 1. Infrastructure Probes (2 Endpoints — Outside `/api/v1`)

| # | Method | Path | Auth | Allowed Roles | DTO / Params | Success | Expected Errors | Business Rules & Coverage |
|---|---|---|---|---|---|---|---|---|
| 1 | `GET` | `/` | `@Public()` | Public | None | `200` (`text/plain`) | None | Docker/liveness root probe. Covered: `app.e2e-spec.ts`, `health-and-prefix.e2e-spec.ts`. |
| 2 | `GET` | `/health/db` | `@Public()` | Public | None | `200` (`{ status: 'ok', database: 'up' }`) | `503` (`{ status: 'error', database: 'down' }`) | Executes `SELECT 1` via PrismaService without leaking DSN. Covered: `app.e2e-spec.ts`, `health-and-prefix.e2e-spec.ts`, `stack-integration.e2e-spec.ts`. |

---

## 2. Identity & Administration — 19 Endpoints (`auth`, `users`, `kyc`, `limits`)

| # | Method | Path | Auth | Allowed Roles | DTO / Params | Success | Expected Errors | Business Rules & Automated Coverage |
|---|---|---|---|---|---|---|---|---|
| 3 | `POST` | `/api/v1/auth/login` | `@Public()` | Public | `LoginCredentialsDto` | `200` | `400`, `401`, `403` (`ACCOUNT_BLOCKED`) | Issues HS256 JWT; allows `VELOCITY_BLOCKED`, blocks `DEACTIVATED`. Covered: `registration-and-login.e2e-spec.ts`, `auth-token-lifecycle.e2e-spec.ts`, `identity-admin.e2e-spec.ts`. |
| 4 | `GET` | `/api/v1/auth/me` | Bearer | Any active role | None | `200` | `401`, `404` | Returns authenticated user summary. Covered: `registration-and-login.e2e-spec.ts`, `rbac-permission-matrix.e2e-spec.ts`, `complete-endpoint-coverage.e2e-spec.ts`. |
| 5 | `POST` | `/api/v1/users/register` | `@Public()` | Public | `RegisterCustomerDto` | `201` | `400`, `409` | Registers `CUSTOMER` + provisions EGP wallet & ledger accounts atomically; blocks mass-assignment of `role`. Covered: `registration-and-login.e2e-spec.ts`, `financial-lifecycle.e2e-spec.ts`, `idor-and-privilege-escalation.e2e-spec.ts`. |
| 6 | `GET` | `/api/v1/users/me` | Bearer | Any active role | None | `200` | `401`, `404` | Self-scoped profile without `passwordHash`. Covered: `profile-and-rbac.e2e-spec.ts`, `auth-token-lifecycle.e2e-spec.ts`. |
| 7 | `PATCH` | `/api/v1/users/me` | Bearer | Any active role | `UpdateOwnProfileDto` | `200` | `400`, `401`, `403`, `404`, `409` | Updates `fullName`/`email`; rejects empty body & duplicate email. Covered: `profile-and-rbac.e2e-spec.ts`, `rbac-permission-matrix.e2e-spec.ts`. |
| 8 | `GET` | `/api/v1/users` | Bearer | `ADMIN`, `SUPPORT` | `ListUsersQueryDto` | `200` (paginated) | `400`, `401`, `403` | Paginated user listing with role/status/tier filters. Covered: `profile-and-rbac.e2e-spec.ts`, `rbac-permission-matrix.e2e-spec.ts`. |
| 9 | `POST` | `/api/v1/users` | Bearer | `ADMIN` | `CreateUserByAdminDto` | `201` | `400`, `401`, `403`, `409` | Creates staff/agent/customer + wallet if `CUSTOMER`/`AGENT`; writes audit log. Covered: `complete-endpoint-coverage.e2e-spec.ts`, `rbac-permission-matrix.e2e-spec.ts`. |
| 10 | `GET` | `/api/v1/users/:id` | Bearer | Owner, `SUPPORT`, `ADMIN` | `:id` (`ParseBigIntPipe`) | `200` | `400`, `401`, `403`, `404` | In-service ownership check prevents cross-user IDOR. Covered: `profile-and-rbac.e2e-spec.ts`, `idor-and-privilege-escalation.e2e-spec.ts`. |
| 11 | `PATCH` | `/api/v1/users/:id/role` | Bearer | `ADMIN` | `:id`, `UpdateUserRoleDto` | `200` | `400`, `401`, `403`, `404`, `409` | Forbids self-role-change; writes immutable audit log. Covered: `complete-endpoint-coverage.e2e-spec.ts`, `idor-and-privilege-escalation.e2e-spec.ts`, `rbac-permission-matrix.e2e-spec.ts`. |
| 12 | `PATCH` | `/api/v1/users/:id/block` | Bearer | `SUPPORT`, `ADMIN` | `:id`, `UpdateAccountBlockDto` | `200` | `400`, `401`, `403`, `404`, `409` | Forbids self-block, `SUPPORT` blocking staff, and blocking `ADMIN`. Covered: `profile-and-rbac.e2e-spec.ts`, `idor-and-privilege-escalation.e2e-spec.ts`, `rbac-permission-matrix.e2e-spec.ts`. |
| 13 | `DELETE` | `/api/v1/users/:id` | Bearer | `ADMIN` | `:id`, `DeactivateUserDto` | `200` | `400`, `401`, `403`, `404`, `409` | Soft-deactivates user, revokes active JWTs immediately; forbids self-deactivation. Covered: `auth-token-lifecycle.e2e-spec.ts`, `idor-and-privilege-escalation.e2e-spec.ts`, `rbac-permission-matrix.e2e-spec.ts`. |
| 14 | `POST` | `/api/v1/kyc-submissions` | Bearer | `CUSTOMER` | `SubmitKycDto` | `201` | `400`, `401`, `403`, `404`, `409` | Prevents duplicate pending or already-verified submissions. Covered: `complete-endpoint-coverage.e2e-spec.ts`, `kyc-and-limits.e2e-spec.ts`, `financial-lifecycle.e2e-spec.ts`. |
| 15 | `GET` | `/api/v1/kyc-submissions/me` | Bearer | `CUSTOMER` | `PaginationQueryDto` | `200` (paginated) | `400`, `401`, `403` | Lists own KYC submissions. Covered: `complete-endpoint-coverage.e2e-spec.ts`, `rbac-permission-matrix.e2e-spec.ts`. |
| 16 | `GET` | `/api/v1/kyc-submissions` | Bearer | `ADMIN` | `ListKycSubmissionsQueryDto` | `200` (paginated) | `400`, `401`, `403` | Admin KYC review queue with status/userId filters. Covered: `complete-endpoint-coverage.e2e-spec.ts`, `rbac-permission-matrix.e2e-spec.ts`. |
| 17 | `GET` | `/api/v1/kyc-submissions/:id` | Bearer | `CUSTOMER` (owner), `ADMIN` | `:id` (`ParseBigIntPipe`) | `200` | `400`, `401`, `403`, `404` | Owner or Admin only; IDOR returns `403`. Covered: `complete-endpoint-coverage.e2e-spec.ts`, `idor-and-privilege-escalation.e2e-spec.ts`. |
| 18 | `PATCH` | `/api/v1/kyc-submissions/:id/review` | Bearer | `ADMIN` (`DEC-11`) | `:id`, `ReviewKycSubmissionDto` | `200` | `400`, `401`, `403`, `404`, `409` | Upgrades approved customer to `VERIFIED` tier; rejects re-review (`409`). Covered: `complete-endpoint-coverage.e2e-spec.ts`, `financial-lifecycle.e2e-spec.ts`. |
| 19 | `GET` | `/api/v1/limits` | Bearer | `ADMIN` | None | `200` | `401`, `403` | Returns all tier limit configs (`BASIC`, `VERIFIED`). Covered: `complete-endpoint-coverage.e2e-spec.ts`, `rbac-permission-matrix.e2e-spec.ts`. |
| 20 | `GET` | `/api/v1/limits/:tier` | Bearer | `ADMIN` | `:tier` (`BASIC` \| `VERIFIED`) | `200` | `400`, `401`, `403` | Rejects unknown tier with `400 VALIDATION_ERROR`. Covered: `complete-endpoint-coverage.e2e-spec.ts`, `kyc-and-limits.e2e-spec.ts`. |
| 21 | `PUT` | `/api/v1/limits` | Bearer | `ADMIN` | `UpdateLimitConfigurationDto` | `200` | `400`, `401`, `403` | Validates `min <= max <= daily`. Covered: `kyc-and-limits.e2e-spec.ts`, `rbac-permission-matrix.e2e-spec.ts`. |

---

## 3. Biller Management — 12 Endpoints (`billers`, `bill-inquiries`)

| # | Method | Path | Auth | Allowed Roles | DTO / Params | Success | Expected Errors | Business Rules & Automated Coverage |
|---|---|---|---|---|---|---|---|---|
| 22 | `GET` | `/api/v1/billers` | Bearer | `CUSTOMER`, `AGENT`, `SUPPORT`, `ADMIN` | `ListBillersQueryDto` | `200` (paginated) | `400`, `401`, `403` | Non-admin querying `status=DISABLED` -> `403`; strips `endpointConfig` for non-admins. Covered: `complete-endpoint-coverage.e2e-spec.ts`, `rbac-permission-matrix.e2e-spec.ts`. |
| 23 | `GET` | `/api/v1/billers/code/:code` | Bearer | `CUSTOMER`, `AGENT`, `SUPPORT`, `ADMIN` | `:code` | `200` | `401`, `404`, `422` (`BILLER_DISABLED`) | Non-admin requesting disabled biller gets `422`. Covered: `billers-crud-and-rbac.e2e-spec.ts`. |
| 24 | `GET` | `/api/v1/billers/:id` | Bearer | `CUSTOMER`, `AGENT`, `SUPPORT`, `ADMIN` | `:id` (`ParseBigIntPipe`) | `200` | `400`, `401`, `404`, `422` (`BILLER_DISABLED`) | Strips `endpointConfig` for non-admins; disabled biller returns `422` to non-admins. Covered: `complete-endpoint-coverage.e2e-spec.ts`. |
| 25 | `POST` | `/api/v1/billers` | Bearer | `ADMIN` | `CreateBillerDto` | `201` | `400`, `401`, `403`, `409` | Atomic biller + schema creation + audit log; unique `code`. Covered: `complete-endpoint-coverage.e2e-spec.ts`, `billers-crud-and-rbac.e2e-spec.ts`. |
| 26 | `PATCH` | `/api/v1/billers/:id` | Bearer | `ADMIN` | `:id`, `UpdateBillerDto` | `200` | `400`, `401`, `403`, `404` | Updates biller metadata/config with audit trail. Covered: `complete-endpoint-coverage.e2e-spec.ts`, `rbac-permission-matrix.e2e-spec.ts`. |
| 27 | `PATCH` | `/api/v1/billers/:id/status` | Bearer | `ADMIN` | `:id`, `UpdateBillerStatusDto` | `200` | `400`, `401`, `403`, `404`, `409` | Toggles `ACTIVE`/`DISABLED`; rejects redundant transition (`409`). Covered: `complete-endpoint-coverage.e2e-spec.ts`, `billers-crud-and-rbac.e2e-spec.ts`. |
| 28 | `GET` | `/api/v1/billers/:id/schemas` | Bearer | `CUSTOMER`, `AGENT`, `SUPPORT`, `ADMIN` | `:id` (`ParseBigIntPipe`) | `200` | `400`, `401`, `404`, `422` | Lists service input field schemas. Covered: `complete-endpoint-coverage.e2e-spec.ts`, `billers-crud-and-rbac.e2e-spec.ts`. |
| 29 | `PUT` | `/api/v1/billers/:id/schemas` | Bearer | `ADMIN` | `:id`, `UpdateBillerServiceSchemasDto` | `200` | `400`, `401`, `403`, `404` | Atomically replaces biller schemas and returns updated biller. Covered: `complete-endpoint-coverage.e2e-spec.ts`, `rbac-permission-matrix.e2e-spec.ts`. |
| 30 | `POST` | `/api/v1/bill-inquiries` | Bearer | `CUSTOMER`, `AGENT` | `CreateBillInquiryDto` | `201` | `400`, `401`, `403`, `404`, `422`, `502`, `503`, `504` | Validates dynamic schema, queries adapter (ElectroCo v2/AquaCo SOAP/TopUpNet/NetCo), previews fee & promo. Covered: `complete-endpoint-coverage.e2e-spec.ts`, `financial-lifecycle.e2e-spec.ts`, `stack-integration.e2e-spec.ts`. |
| 31 | `GET` | `/api/v1/bill-inquiries/me` | Bearer | `CUSTOMER`, `AGENT` | `ListBillInquiriesQueryDto` | `200` (paginated) | `400`, `401`, `403` | Paginated own inquiries. Covered: `bill-inquiries-api.e2e-spec.ts`, `rbac-permission-matrix.e2e-spec.ts`. |
| 32 | `GET` | `/api/v1/bill-inquiries/reference/:inquiryReference` | Bearer | Owner, `SUPPORT`, `ADMIN` | `:inquiryReference` | `200` | `401`, `403`, `404` | Ownership enforced; IDOR returns `403`. Covered: `complete-endpoint-coverage.e2e-spec.ts`, `idor-and-privilege-escalation.e2e-spec.ts`. |
| 33 | `GET` | `/api/v1/bill-inquiries/:id` | Bearer | Owner, `SUPPORT`, `ADMIN` | `:id` (`ParseBigIntPipe`) | `200` | `400`, `401`, `403`, `404` | Ownership enforced; IDOR returns `403`. Covered: `complete-endpoint-coverage.e2e-spec.ts`, `idor-and-privilege-escalation.e2e-spec.ts`. |

---

## 4. Wallet, Ledger, Fees & Reconciliation — 20 Endpoints

| # | Method | Path | Auth | Allowed Roles | DTO / Params / Headers | Success | Expected Errors | Business Rules & Automated Coverage |
|---|---|---|---|---|---|---|---|---|
| 34 | `GET` | `/api/v1/wallets/me` | Bearer | `CUSTOMER`, `AGENT` | None | `200` | `401`, `403`, `404` | Ledger-derived `availableBalance` & `heldBalance`. Covered: `wallet-balance-and-idor.e2e-spec.ts`, `rbac-permission-matrix.e2e-spec.ts`. |
| 35 | `GET` | `/api/v1/wallets/me/transactions` | Bearer | `CUSTOMER`, `AGENT` | `ListLedgerEntriesQueryDto` | `200` (paginated) | `400`, `401`, `403`, `404` | Paginated immutable ledger entries. Covered: `wallet-balance-and-idor.e2e-spec.ts`, `rbac-permission-matrix.e2e-spec.ts`. |
| 36 | `GET` | `/api/v1/wallets/me/fundings` | Bearer | `CUSTOMER`, `AGENT` | `ListWalletFundingsQueryDto` | `200` (paginated) | `400`, `401`, `403`, `404` | Paginated wallet funding history. Covered: `top-ups-and-agent-cash.e2e-spec.ts`, `rbac-permission-matrix.e2e-spec.ts`. |
| 37 | `POST` | `/api/v1/wallets/me/top-ups/card` | Bearer | `CUSTOMER`, `AGENT` | `Idempotency-Key`, `SimulatedCardTopUpDto` | `200` | `400`, `401`, `403`, `404`, `409`, `422` | Enforces Luhn, 5.00–10,000.00 EGP, 2-decimal precision, idempotency replay/conflict, simulated decline (`4000-0000-0000-0002`). Covered: `complete-endpoint-coverage.e2e-spec.ts`, `top-ups-and-agent-cash.e2e-spec.ts`, `financial-lifecycle.e2e-spec.ts`. |
| 38 | `POST` | `/api/v1/wallets/agent/cash-top-up` | Bearer | `AGENT` | `Idempotency-Key`, `AgentCashTopUpDto` | `200` | `400`, `401`, `403`, `404`, `409`, `422` | Atomic transfer from Agent wallet to Customer wallet with double-entry ledger. Covered: `top-ups-and-agent-cash.e2e-spec.ts`, `financial-lifecycle.e2e-spec.ts`. |
| 39 | `GET` | `/api/v1/wallets/agent/summary` | Bearer | `AGENT` | None | `200` | `401`, `403`, `404` | Agent balances + commission totals. Covered: `top-ups-and-agent-cash.e2e-spec.ts`, `financial-lifecycle.e2e-spec.ts`. |
| 40 | `GET` | `/api/v1/wallets/agent/commissions` | Bearer | `AGENT` | `PaginationQueryDto` | `200` (paginated) | `400`, `401`, `403`, `404` | Paginated agent commission entries (40% of service fee). Covered: `financial-lifecycle.e2e-spec.ts`, `rbac-permission-matrix.e2e-spec.ts`. |
| 41 | `GET` | `/api/v1/wallets/:id` | Bearer | Owner, `SUPPORT`, `ADMIN` | `:id` (`ParseBigIntPipe`) | `200` | `400`, `401`, `403`, `404` | Cross-user IDOR returns `403`. Covered: `wallet-balance-and-idor.e2e-spec.ts`, `idor-and-privilege-escalation.e2e-spec.ts`. |
| 42 | `GET` | `/api/v1/wallets/:id/transactions` | Bearer | Owner, `SUPPORT`, `ADMIN` | `:id`, `ListLedgerEntriesQueryDto` | `200` (paginated) | `400`, `401`, `403`, `404` | Happy path for owner/Support/Admin; IDOR returns `403`. Covered: `complete-endpoint-coverage.e2e-spec.ts`, `idor-and-privilege-escalation.e2e-spec.ts`. |
| 43 | `GET` | `/api/v1/fees` | Bearer | `ADMIN`, `SUPPORT` | None | `200` | `401`, `403` | Lists active fee configurations across billers. Covered: `complete-endpoint-coverage.e2e-spec.ts`, `rbac-permission-matrix.e2e-spec.ts`. |
| 44 | `GET` | `/api/v1/fees/billers/:billerId` | Bearer | `CUSTOMER`, `AGENT`, `SUPPORT`, `ADMIN` | `:billerId` (`ParseBigIntPipe`) | `200` | `400`, `401`, `404` | Active fee strategy for biller. Covered: `complete-endpoint-coverage.e2e-spec.ts`, `rbac-permission-matrix.e2e-spec.ts`. |
| 45 | `PUT` | `/api/v1/fees` | Bearer | `ADMIN` | `UpsertFeeConfigurationDto` | `200` | `400`, `401`, `403`, `404` | Supports `FIXED`, `PERCENTAGE`, `TIERED` strategies with exact decimal validation. Covered: `complete-endpoint-coverage.e2e-spec.ts`, `fees-config-and-preview.e2e-spec.ts`. |
| 46 | `POST` | `/api/v1/fees/preview` | Bearer | `CUSTOMER`, `AGENT`, `SUPPORT`, `ADMIN` | `CalculateFeePreviewDto` | `200` | `400`, `401`, `404`, `409` | Computes exact decimal serviceFee, totalAmount, active promo override, and 40% agent commission. Covered: `complete-endpoint-coverage.e2e-spec.ts`, `fees-config-and-preview.e2e-spec.ts`. |
| 47 | `GET` | `/api/v1/ledger/daily-totals` | Bearer | `ADMIN` | `DailyTotalsQueryDto` (`?date=YYYY-MM-DD`) | `200` | `400`, `401`, `403` | Daily aggregated ledger totals by UTC date. Covered: `ledger-and-audit-api.e2e-spec.ts`, `financial-lifecycle.e2e-spec.ts`. |
| 48 | `POST` | `/api/v1/reconciliation/settlement-files` | Bearer | `SUPPORT`, `ADMIN` | `IngestSettlementFileDto` | `201` / `200` (replay) | `400`, `401`, `403`, `404`, `409` | Parses settlement CSV, matches payments, flags discrepancies, publishes outbox event to Redis Streams. Covered: `financial-lifecycle.e2e-spec.ts`, `reconciliation-api.e2e-spec.ts`, `stack-integration.e2e-spec.ts`. |
| 49 | `GET` | `/api/v1/reconciliation/reports` | Bearer | `SUPPORT`, `ADMIN` | `ListReconciliationReportsQueryDto` | `200` (paginated) | `400`, `401`, `403` | Lists reconciliation reports. Covered: `reconciliation-api.e2e-spec.ts`, `reconciliation.e2e-spec.ts`. |
| 50 | `GET` | `/api/v1/reconciliation/discrepancies` | Bearer | `SUPPORT`, `ADMIN` | `ListDiscrepanciesQueryDto` | `200` (paginated) | `400`, `401`, `403` | Lists unresolved/matched discrepancy entries. Covered: `reconciliation-api.e2e-spec.ts`, `reconciliation.e2e-spec.ts`. |
| 51 | `GET` | `/api/v1/reconciliation/reports/:id` | Bearer | `SUPPORT`, `ADMIN` | `:id` (`ParseBigIntPipe`) | `200` | `400`, `401`, `403`, `404` | Report detail with summary metrics. Covered: `reconciliation-api.e2e-spec.ts`, `reconciliation.e2e-spec.ts`. |
| 52 | `GET` | `/api/v1/reconciliation/reports/:id/entries` | Bearer | `SUPPORT`, `ADMIN` | `:id`, `ListReconciliationEntriesQueryDto` | `200` (paginated) | `400`, `401`, `403`, `404` | Paginated per-report entries. Covered: `reconciliation-api.e2e-spec.ts`, `reconciliation.e2e-spec.ts`. |
| 53 | `PATCH` | `/api/v1/reconciliation/reports/:id/status` | Bearer | `SUPPORT`, `ADMIN` | `:id`, `UpdateReconciliationReportStatusDto` | `200` | `400`, `401`, `403`, `404`, `409` | Enforces `GENERATED -> IN_REVIEW -> RESOLVED`. Covered: `financial-lifecycle.e2e-spec.ts`, `reconciliation.e2e-spec.ts`. |

---

## 5. Payments, Disputes & Refunds — 19 Endpoints

| # | Method | Path | Auth | Allowed Roles | DTO / Params / Headers | Success | Expected Errors | Business Rules & Automated Coverage |
|---|---|---|---|---|---|---|---|---|
| 54 | `POST` | `/api/v1/payments` | Bearer | `CUSTOMER`, `AGENT` | `Idempotency-Key`, `InitiatePaymentDto` | `200` / `202` | `400`, `401`, `403`, `404`, `409`, `422` | Atomic wallet lock, Fraud Chain (`BR-FRD-01`), fund hold, biller execution, double-entry ledger, outbox notification, UC-02 Mode 1 & Mode 2 OTP. Covered: `complete-endpoint-coverage.e2e-spec.ts`, `financial-lifecycle.e2e-spec.ts`, `stack-integration.e2e-spec.ts`. |
| 55 | `GET` | `/api/v1/payments` | Bearer | `CUSTOMER`, `AGENT`, `SUPPORT`, `ADMIN` | `ListPaymentsQueryDto` | `200` (paginated) | `400`, `401`, `403` | Scoped to own/initiated for Customer/Agent; all for Support/Admin. Covered: `payments-disputes-refunds-api.e2e-spec.ts`, `rbac-permission-matrix.e2e-spec.ts`. |
| 56 | `GET` | `/api/v1/payments/reference/:paymentReference` | Bearer | Owner, `SUPPORT`, `ADMIN` | `:paymentReference` | `200` | `401`, `403`, `404` | Ownership enforced; IDOR returns `403`. Covered: `complete-endpoint-coverage.e2e-spec.ts`, `idor-and-privilege-escalation.e2e-spec.ts`. |
| 57 | `POST` | `/api/v1/payments/callbacks/:billerCode` | `@Public()` + HMAC | External Biller (`X-Biller-Signature`) | `:billerCode`, `X-Biller-Signature`, `ReceiveBillerCallbackBodyDto` | `200` | `400`, `401`, `404`, `409`, `422` | Constant-time HMAC-SHA256 verified BEFORE deduplication (security fix applied); ignores spoofed `signatureValid`; deduplicates by `externalEventId`. Covered: `idor-and-privilege-escalation.e2e-spec.ts`, `stack-integration.e2e-spec.ts`. |
| 58 | `POST` | `/api/v1/payments/retries/process-due` | Bearer | `SUPPORT`, `ADMIN` | None | `200` | `401`, `403` | Triggers due `UNKNOWN` re-query retries (`BR-BIL-02`). Covered: `payments-disputes-refunds-api.e2e-spec.ts`, `rbac-permission-matrix.e2e-spec.ts`. |
| 59 | `GET` | `/api/v1/payments/:id` | Bearer | Owner, `SUPPORT`, `ADMIN` | `:id` (`ParseBigIntPipe`) | `200` | `400`, `401`, `403`, `404` | Ownership enforced; IDOR returns `403`. Covered: `complete-endpoint-coverage.e2e-spec.ts`, `idor-and-privilege-escalation.e2e-spec.ts`, `stack-integration.e2e-spec.ts`. |
| 60 | `GET` | `/api/v1/payments/:id/history` | Bearer | Owner, `SUPPORT`, `ADMIN` | `:id` (`ParseBigIntPipe`) | `200` | `400`, `401`, `403`, `404` | Chronological payment state transitions. Covered: `complete-endpoint-coverage.e2e-spec.ts`, `idor-and-privilege-escalation.e2e-spec.ts`. |
| 61 | `POST` | `/api/v1/payments/:id/approve-otp` | Bearer | `AGENT` (initiator) | `:id`, `ApproveAgentPaymentOtpDto` | `200` / `202` | `400`, `401`, `403`, `404`, `409`, `422` | Verifies salted scrypt 6-digit OTP (max 3 attempts, 5m TTL) for UC-02 Mode 2. Covered: `financial-lifecycle.e2e-spec.ts`, `rbac-permission-matrix.e2e-spec.ts`. |
| 62 | `POST` | `/api/v1/payments/:id/refund-check` | Bearer | `SUPPORT`, `ADMIN` | `:id` (`ParseBigIntPipe`) | `200` | `400`, `401`, `403`, `404`, `409` | Re-queries `UNKNOWN` payment against biller adapter; resolves `COMPLETED` or releases hold (`FAILED -> REFUNDED`). Covered: `complete-endpoint-coverage.e2e-spec.ts`, `stack-integration.e2e-spec.ts`. |
| 63 | `POST` | `/api/v1/payments/:id/release-hold` | Bearer | `SUPPORT`, `ADMIN` | `:id` (`ParseBigIntPipe`) | `200` | `400`, `401`, `403`, `404`, `409` | Retries failed hold release on `FAILED` payment. Covered: `complete-endpoint-coverage.e2e-spec.ts`, `payment-processing.e2e-spec.ts`, `rbac-permission-matrix.e2e-spec.ts`. |
| 64 | `POST` | `/api/v1/disputes` | Bearer | `CUSTOMER` (payment owner) | `OpenDisputeTicketDto` | `201` | `400`, `401`, `403`, `404`, `409` | Max 1 dispute per `COMPLETED` payment (`DEC-09`); blocks cross-user dispute. Covered: `complete-endpoint-coverage.e2e-spec.ts`, `financial-lifecycle.e2e-spec.ts`, `idor-and-privilege-escalation.e2e-spec.ts`. |
| 65 | `GET` | `/api/v1/disputes/me` | Bearer | `CUSTOMER` | `ListDisputesQueryDto` | `200` (paginated) | `400`, `401`, `403` | Paginated customer disputes. Covered: `payments-disputes-refunds-api.e2e-spec.ts`, `rbac-permission-matrix.e2e-spec.ts`. |
| 66 | `GET` | `/api/v1/disputes` | Bearer | `SUPPORT`, `ADMIN` | `ListDisputesQueryDto` | `200` (paginated) | `400`, `401`, `403` | Support/Admin dispute queue. Covered: `payments-disputes-refunds-api.e2e-spec.ts`, `rbac-permission-matrix.e2e-spec.ts`. |
| 67 | `GET` | `/api/v1/disputes/:id` | Bearer | Owner, `SUPPORT`, `ADMIN` | `:id` (`ParseBigIntPipe`) | `200` | `400`, `401`, `403`, `404` | Ownership enforced; IDOR returns `403`. Covered: `complete-endpoint-coverage.e2e-spec.ts`, `idor-and-privilege-escalation.e2e-spec.ts`. |
| 68 | `PATCH` | `/api/v1/disputes/:id/approve` | Bearer | `SUPPORT`, `ADMIN` | `:id`, `ResolveDisputeTicketDto` | `200` | `400`, `401`, `403`, `404`, `409`, `422` | Anti-self-review; triggers atomic bill-only refund (`BR-REF-01`). Covered: `complete-endpoint-coverage.e2e-spec.ts`, `financial-lifecycle.e2e-spec.ts`. |
| 69 | `PATCH` | `/api/v1/disputes/:id/reject` | Bearer | `SUPPORT`, `ADMIN` | `:id`, `ResolveDisputeTicketDto` | `200` | `400`, `401`, `403`, `404`, `409` | Anti-self-review; rejects pending dispute with rationale. Covered: `payment-processing.e2e-spec.ts`, `rbac-permission-matrix.e2e-spec.ts`. |
| 70 | `POST` | `/api/v1/refunds` | Bearer | `SUPPORT`, `ADMIN` | `CreateCompletedPaymentRefundDto` | `201` | `400`, `401`, `403`, `404`, `409`, `422` | Executes bill-only refund retaining service fee (`BR-REF-01`). Covered: `payment-processing.e2e-spec.ts`, `rbac-permission-matrix.e2e-spec.ts`. |
| 71 | `GET` | `/api/v1/refunds` | Bearer | `CUSTOMER`, `AGENT`, `SUPPORT`, `ADMIN` | `ListRefundsQueryDto` | `200` (paginated) | `400`, `401`, `403` | Scoped to own payments for Customer/Agent; all for Support/Admin. Covered: `payments-disputes-refunds-api.e2e-spec.ts`, `rbac-permission-matrix.e2e-spec.ts`. |
| 72 | `GET` | `/api/v1/refunds/:id` | Bearer | Payment owner, `SUPPORT`, `ADMIN` | `:id` (`ParseBigIntPipe`) | `200` | `400`, `401`, `403`, `404` | Ownership enforced; IDOR returns `403`. Covered: `complete-endpoint-coverage.e2e-spec.ts`, `idor-and-privilege-escalation.e2e-spec.ts`. |

---

## 6. Supporting Modules — 6 Endpoints (`promotions`, `audit`)

| # | Method | Path | Auth | Allowed Roles | DTO / Params | Success | Expected Errors | Business Rules & Automated Coverage |
|---|---|---|---|---|---|---|---|---|
| 73 | `POST` | `/api/v1/promotions` | Bearer | `ADMIN` | `ConfigurePromotionDto` | `201` | `400`, `401`, `403`, `404`, `422` (`BILLER_DISABLED`) | Creates promotional fee override window (`BR-FEE-04`, `APR-08`); rejects disabled billers (`422`). Covered: `complete-endpoint-coverage.e2e-spec.ts`, `promotions-api.e2e-spec.ts`, `financial-lifecycle.e2e-spec.ts`. |
| 74 | `GET` | `/api/v1/promotions` | Bearer | `ADMIN` | `ListPromotionsQueryDto` | `200` (paginated) | `400`, `401`, `403` | Paginated promotion list with `billerId` & `isPromoActive` filters. Covered: `complete-endpoint-coverage.e2e-spec.ts`, `rbac-permission-matrix.e2e-spec.ts`. |
| 75 | `GET` | `/api/v1/promotions/billers/:billerId` | Bearer | `ADMIN` | `:billerId` (`ParseBigIntPipe`) | `200` | `400`, `401`, `403`, `404` | Biller-specific promotions. Covered: `complete-endpoint-coverage.e2e-spec.ts`, `promotions.e2e-spec.ts`. |
| 76 | `GET` | `/api/v1/audit-logs` | Bearer | `ADMIN` | `ListAuditLogsQueryDto` | `200` (paginated) | `400`, `401`, `403` | Global immutable audit search (sanitized; never leaks passwords/tokens/KYC refs). Covered: `complete-endpoint-coverage.e2e-spec.ts`, `ledger-and-audit-api.e2e-spec.ts`. |
| 77 | `GET` | `/api/v1/audit-logs/entities/:entityType/:entityId` | Bearer | `ADMIN`, `SUPPORT` | `:entityType` (`User`/`Payment`/etc.), `:entityId` | `200` | `400`, `401`, `403` | Entity-scoped audit timeline (`UC-12`). Covered: `ledger-and-audit-api.e2e-spec.ts`, `rbac-permission-matrix.e2e-spec.ts`. |
| 78 | `GET` | `/api/v1/audit-logs/:id` | Bearer | `ADMIN` | `:id` (`ParseBigIntPipe`) | `200` | `400`, `401`, `403`, `404` | Single immutable audit entry by ID. Covered: `complete-endpoint-coverage.e2e-spec.ts`, `audit.e2e-spec.ts`. |

---

## 7. OpenAPI Parity & Minor Swagger Documentation Discrepancies

- **Path & Method Parity:** **78/78 (100%)** match between live NestJS controllers and `docs/openapi.json` (verified by `backend/test/openapi.e2e-spec.ts`).
- **Observed Swagger Annotation Discrepancies (documented without breaking OpenAPI snapshot):**
  1. `POST /api/v1/promotions` Swagger annotation lists `409` instead of `422` (`BILLER_DISABLED` is thrown at runtime when targeting a disabled biller).
  2. `DELETE /api/v1/users/:id` OpenAPI marks request body `required: true`, while runtime `DeactivateUserDto` accepts an optional `rationale` (`{}`).
  3. `POST /api/v1/payments/callbacks/:billerCode` still exposes optional `signatureValid?: boolean` on the DTO, though server-side HMAC verification (`DefaultPaymentCallbackSignatureVerifier`) strictly ignores it and fails closed on `X-Biller-Signature`.
