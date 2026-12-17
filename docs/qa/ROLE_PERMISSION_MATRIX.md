# PayLink — Role-Based Access Control (RBAC) & Security Test Matrix

**Actual Roles Extracted From Source (`backend/src/common/enums/domain.enums.ts`):**
- `CUSTOMER` — End-user wallet holder
- `AGENT` — Assisted payment & cash-in operator
- `SUPPORT` — Customer support, dispute review, reconciliation & investigation staff
- `ADMIN` — System administrator (users, KYC approval, limits, billers, fees, promotions, global audit, ledger totals)

No synthetic roles or permissions were invented. Every entry below is enforced by `BearerAuthGuard`, `RolesGuard` (`@Roles(...)`), and in-service ownership/anti-escalation policies, and is verified automatically by `backend/test/security/`.

---

## 1. Authentication & Token Lifecycle Matrix (`auth-token-lifecycle.e2e-spec.ts`)

| Test ID | Scenario | Expected Status & Code | Automated Status |
|---|---|---|---|
| `TC-SEC-AUTH-01` | Missing `Authorization` header | `401 UNAUTHORIZED` | Automated |
| `TC-SEC-AUTH-01` | Malformed headers (`Basic ...`, `Bearer`, `Bearer invalid`, `Token ...`) | `401 UNAUTHORIZED` | Automated |
| `TC-SEC-AUTH-02` | Expired HS256 JWT (`exp` in past, signed with real secret) | `401 UNAUTHORIZED` | Automated |
| `TC-SEC-AUTH-03` | Valid-structure JWT signed with wrong secret | `401 UNAUTHORIZED` | Automated |
| `TC-SEC-AUTH-04` | Unsigned `alg: "none"` JWT | `401 UNAUTHORIZED` | Automated |
| `TC-SEC-AUTH-04` | Tampered JWT payload (`CUSTOMER` -> `ADMIN`) with original signature | `401 UNAUTHORIZED` | Automated |
| `TC-SEC-AUTH-05` | Deactivated user token replay on `/auth/me`, `/users/me`, `/wallets/me` | `401 UNAUTHORIZED` | Automated |
| `TC-SEC-AUTH-05` | Deactivated user fresh login attempt on `/auth/login` | `403 ACCOUNT_BLOCKED` | Automated |

---

## 2. Endpoint RBAC Permission Matrix (`rbac-permission-matrix.e2e-spec.ts`)

Legend: **ALLOW** = Guard permits access (never `401`/`403`) · **401** = `401 UNAUTHORIZED` · **403** = `403 FORBIDDEN` · **OWN** = Allowed for resource owner only (cross-user returns `403`)

| Route Group / Endpoint | Unauth | `CUSTOMER` | `AGENT` | `SUPPORT` | `ADMIN` |
|---|:---:|:---:|:---:|:---:|:---:|
| `GET /`, `GET /health/db`, `POST /auth/login`, `POST /users/register` | ALLOW | ALLOW | ALLOW | ALLOW | ALLOW |
| `POST /payments/callbacks/:billerCode` | HMAC (`401` if invalid) | HMAC | HMAC | HMAC | HMAC |
| `GET /auth/me`, `GET /users/me`, `PATCH /users/me` | 401 | ALLOW | ALLOW | ALLOW | ALLOW |
| `GET /users` | 401 | 403 | 403 | ALLOW | ALLOW |
| `POST /users`, `PATCH /users/:id/role`, `DELETE /users/:id` | 401 | 403 | 403 | 403 | ALLOW |
| `GET /users/:id` | 401 | OWN | OWN | ALLOW | ALLOW |
| `PATCH /users/:id/block` | 401 | 403 | 403 | ALLOW (non-staff) | ALLOW (non-admin) |
| `POST /kyc-submissions`, `GET /kyc-submissions/me` | 401 | ALLOW | 403 | 403 | 403 |
| `GET /kyc-submissions`, `PATCH /kyc-submissions/:id/review` | 401 | 403 | 403 | 403 | ALLOW |
| `GET /kyc-submissions/:id` | 401 | OWN | 403 | 403 | ALLOW |
| `GET /limits`, `GET /limits/:tier`, `PUT /limits` | 401 | 403 | 403 | 403 | ALLOW |
| `GET /billers` (active), `GET /billers/:id`, `GET /billers/code/:code`, `GET /billers/:id/schemas` | 401 | ALLOW | ALLOW | ALLOW | ALLOW |
| `GET /billers?status=DISABLED` | 401 | 403 | 403 | 403 | ALLOW |
| `POST /billers`, `PATCH /billers/:id`, `PATCH /billers/:id/status`, `PUT /billers/:id/schemas` | 401 | 403 | 403 | 403 | ALLOW |
| `POST /bill-inquiries`, `GET /bill-inquiries/me` | 401 | ALLOW | ALLOW | 403 | 403 |
| `GET /bill-inquiries/:id`, `GET /bill-inquiries/reference/:ref` | 401 | OWN | OWN | ALLOW | ALLOW |
| `GET /wallets/me`, `GET /wallets/me/transactions`, `GET /wallets/me/fundings`, `POST /wallets/me/top-ups/card` | 401 | ALLOW | ALLOW | 403 | 403 |
| `POST /wallets/agent/cash-top-up`, `GET /wallets/agent/summary`, `GET /wallets/agent/commissions` | 401 | 403 | ALLOW | 403 | 403 |
| `GET /wallets/:id`, `GET /wallets/:id/transactions` | 401 | OWN | OWN | ALLOW | ALLOW |
| `GET /fees` | 401 | 403 | 403 | ALLOW | ALLOW |
| `GET /fees/billers/:billerId`, `POST /fees/preview` | 401 | ALLOW | ALLOW | ALLOW | ALLOW |
| `PUT /fees` | 401 | 403 | 403 | 403 | ALLOW |
| `GET /ledger/daily-totals` | 401 | 403 | 403 | 403 | ALLOW |
| `POST /promotions`, `GET /promotions`, `GET /promotions/billers/:billerId` | 401 | 403 | 403 | 403 | ALLOW |
| `POST /payments` | 401 | ALLOW | ALLOW | 403 | 403 |
| `GET /payments`, `GET /refunds` | 401 | OWN | OWN | ALLOW (all) | ALLOW (all) |
| `GET /payments/:id`, `GET /payments/:id/history`, `GET /payments/reference/:ref`, `GET /refunds/:id` | 401 | OWN | OWN | ALLOW | ALLOW |
| `POST /payments/:id/approve-otp` | 401 | 403 | OWN (initiator) | 403 | 403 |
| `POST /payments/:id/refund-check`, `POST /payments/:id/release-hold`, `POST /payments/retries/process-due` | 401 | 403 | 403 | ALLOW | ALLOW |
| `POST /disputes`, `GET /disputes/me` | 401 | ALLOW | 403 | 403 | 403 |
| `GET /disputes`, `PATCH /disputes/:id/approve`, `PATCH /disputes/:id/reject`, `POST /refunds` | 401 | 403 | 403 | ALLOW | ALLOW |
| `GET /disputes/:id` | 401 | OWN | 403 | ALLOW | ALLOW |
| `GET /audit-logs`, `GET /audit-logs/:id` | 401 | 403 | 403 | 403 | ALLOW |
| `GET /audit-logs/entities/:entityType/:entityId` | 401 | 403 | 403 | ALLOW | ALLOW |
| `POST /reconciliation/settlement-files`, `GET /reconciliation/*`, `PATCH /reconciliation/reports/:id/status` | 401 | 403 | 403 | ALLOW | ALLOW |

---

## 3. Cross-User IDOR, Privilege Escalation & Webhook Security Matrix (`idor-and-privilege-escalation.e2e-spec.ts`)

| Test ID | Attack Vector | Expected Result |
|---|---|---|
| `TC-SEC-IDOR-01` | Customer B reads Customer A's user profile, KYC submission, wallet, wallet transactions, bill inquiry (ID & ref), payment (ID, history & ref), dispute, and refund | `403 FORBIDDEN` on all 11 cross-user endpoints |
| `TC-SEC-IDOR-02` | Customer B attempts to pay using Customer A's `billInquiryId` | `403 FORBIDDEN` |
| `TC-SEC-IDOR-02` | Customer B attempts to open a dispute against Customer A's `paymentId` | `403 FORBIDDEN` |
| `TC-SEC-PRIVESC-01` | `SUPPORT` attempts to manually block `ADMIN` | `403 FORBIDDEN` |
| `TC-SEC-PRIVESC-01` | `ADMIN` attempts self-role-change or self-deactivation | `403 FORBIDDEN` |
| `TC-SEC-PRIVESC-01` | Public caller injects `role: "ADMIN"` during registration (mass assignment) | `400 VALIDATION_ERROR` |
| `TC-SEC-PRIVESC-01` | `CUSTOMER` spoofs `assistedCustomerPhone` on `POST /payments` | `400 VALIDATION_ERROR` |
| `TC-SEC-CALLBACK-01` | Public webhook missing `X-Biller-Signature`, wrong HMAC secret, or replayed `externalEventId` with spoofed `signatureValid: true` | `401 UNAUTHORIZED` (never `200 OK`) |
