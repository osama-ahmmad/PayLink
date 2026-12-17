# PayLink — External Integration Discovery & Deferred Test Checklist

> **Document Purpose:** Separate register of all external provider integrations discovered in the PayLink backend repository, their current implementation classification, missing work, future integration contracts, deferred test scenarios, and readiness gates before starting the External Integration phase.
> **Scope Notice:** PayLink has **NOT** started its external provider integration phase. No live sandbox connectivity exists, no real provider credentials are configured, and all external test scenarios below are marked **`FUTURE / BLOCKED`** until the required integrations and Core Module wiring blockers are resolved.

---

## A. External Integration Discovery (Evidence from Repository)

An exhaustive inspection of `backend/src/`, `backend/prisma/`, `backend/.env.example`, `backend/src/config/env.validation.ts`, and `docs/database/DECISION_REGISTER.md` uncovered the following integration surfaces:

1. **Dual-Mode Biller Adapters (`backend/src/modules/biller-management/billers/adapters/`):**
   - [`electroco.adapter.ts`](../../backend/src/modules/biller-management/billers/adapters/electroco.adapter.ts) (`ElectroCoAdapter`, `REST_SYNC`)
   - [`aquaco.adapter.ts`](../../backend/src/modules/biller-management/billers/adapters/aquaco.adapter.ts) (`AquaCoAdapter`, `SOAP_XML`)
   - [`topupnet.adapter.ts`](../../backend/src/modules/biller-management/billers/adapters/topupnet.adapter.ts) (`TopUpNetAdapter`, `REST_ASYNC`)
   - [`netco.adapter.ts`](../../backend/src/modules/biller-management/billers/adapters/netco.adapter.ts) (`NetCoAdapter`, `BATCH_CSV`)
   - Shared HTTP transport & timeout helpers: [`biller-adapter.helpers.ts`](../../backend/src/modules/biller-management/billers/adapters/biller-adapter.helpers.ts) (uses `globalThis.fetch` via injectable `BILLER_HTTP_TRANSPORT` symbol with `AbortController`, default `10000` ms / `BR-BIL-01`), [`biller-adapter.factory.ts`](../../backend/src/modules/biller-management/billers/adapters/biller-adapter.factory.ts), [`biller-integration.exception.ts`](../../backend/src/modules/biller-management/common/biller-integration.exception.ts).
   - **Important Gap:** None of the 4 biller env var pairs (`*_BASE_URL`, `*_API_KEY`) are documented in `backend/.env.example` or validated in `backend/src/config/env.validation.ts`, and `PaymentsModule` (`payments.module.ts:55-58`) currently binds `PAYMENT_BILLER_ADAPTERS` to `[]` (empty array).
2. **Inbound Webhook / Callback Endpoint & Signature Verifier (`backend/src/modules/payment-processing/`):**
   - Public route: `POST /api/v1/payments/callbacks/:billerCode` ([`payments.controller.ts`](../../backend/src/modules/payment-processing/payments/payments.controller.ts)).
   - Verifier port: [`payment-callback-signature.verifier.ts`](../../backend/src/modules/payment-processing/common/payment-callback-signature.verifier.ts) (`PAYMENT_CALLBACK_SIGNATURE_VERIFIER`, `DefaultPaymentCallbackSignatureVerifier`) — currently a **stub** returning `dto.signatureValid === true` (`OQ-03` pending real provider signing specification).
3. **In-Process Mock Card Payment Gateway (`backend/src/modules/wallet-financial/wallets/utils/`):**
   - [`mock-card-gateway.util.ts`](../../backend/src/modules/wallet-financial/wallets/utils/mock-card-gateway.util.ts) — deterministic local card simulator (`4000000000000002` declines; all other valid 16-digit Luhn non-expired cards approve with `MOCK-CARD-AUTH-<12hex>`). Zero external PSP/HTTP client exists.
4. **Outbound Notification Channels & Transactional Outbox (`backend/src/modules/supporting/notifications/`):**
   - Hexagonal port [`notification-adapter.interface.ts`](../../backend/src/modules/supporting/notifications/interfaces/notification-adapter.interface.ts) (`NotificationAdapter` supporting `NotificationChannel`: `SMS`, `PUSH`, `EMAIL`).
   - [`notifications.service.ts`](../../backend/src/modules/supporting/notifications/notifications.service.ts) throws `NotImplementedException` on `enqueueNotification` and `processPendingRetries`; zero provider adapters or outbox relay workers exist.
5. **Settlement File Storage / SFTP & Reconciliation Ingestion (`backend/src/modules/wallet-financial/reconciliation/`):**
   - [`reconciliation.service.ts`](../../backend/src/modules/wallet-financial/reconciliation/reconciliation.service.ts) throws `NotImplementedException` on `ingestAndReconcile` and `getReportByDate`.
   - [`reconciliation.dto.ts`](../../backend/src/modules/wallet-financial/reconciliation/dto/reconciliation.dto.ts) references `storageKey` (`IngestSettlementFileDto`); `NetCoAdapter` provides pure `formatBatchCsv` / `parseBatchResultCsv` helpers, while file transport/naming remains open under `OQ-01` / `DEC-16`.
6. **KYC Document Object Storage (`backend/src/modules/identity-administration/kyc/`):**
   - [`kyc-submission.dto.ts`](../../backend/src/modules/identity-administration/kyc/dto/kyc-submission.dto.ts) accepts opaque string `documentReference`; no binary upload, antivirus scan, or S3/GCS/MinIO storage integration exists.
7. **Retry & Background Scheduling:**
   - [`payment-retry.policy.ts`](../../backend/src/modules/payment-processing/payments/policies/payment-retry.policy.ts) defines `[1, 5, 15]` min backoff (max 3 attempts), exposed only via manual HTTP endpoint `POST /api/v1/payments/retries/process-due`. No automated cron/job scheduler or message broker exists.

---

## B. External Integration Inventory

| # | Integration | Purpose | Existing Implementation (File Evidence) | Status | Missing Work |
|---|---|---|---|---|---|
| 1 | **ElectroCo Electricity API (`REST_SYNC`)** | Sync bill inquiry, payment execution, status re-query, and refund cancellation | `ElectroCoAdapter` (`billers/adapters/electroco.adapter.ts`) — dual-mode `fetch` JSON client + `MOCK` mode | **SKELETON** | Wire into `PaymentsModule` with `endpointConfig` context; validate `ELECTROCO_BASE_URL`/`ELECTROCO_API_KEY` in `env.validation.ts`; verify real provider contract & sandbox connectivity |
| 2 | **AquaCo Water API (`SOAP_XML`)** | SOAP/XML bill inquiry, strict-amount payment execution (`BR-BIL-03`), status re-query, cancellation | `AquaCoAdapter` (`billers/adapters/aquaco.adapter.ts`) — dual-mode `fetch` SOAP 1.1 client + `MOCK` mode | **SKELETON** | Wire into `PaymentsModule`; validate `AQUACO_BASE_URL`/`AQUACO_API_KEY`; confirm real WSDL/namespaces/SOAPAction headers against provider sandbox |
| 3 | **TopUpNet Telecom API (`REST_ASYNC`)** | Async recharge inquiry, `202` recharge submission, status re-query, cancellation | `TopUpNetAdapter` (`billers/adapters/topupnet.adapter.ts`) — dual-mode `fetch` JSON client + `MOCK` mode | **SKELETON** | Wire into `PaymentsModule`; validate `TOPUPNET_BASE_URL`/`TOPUPNET_API_KEY`; configure live callback URL & cryptographic webhook signature verification |
| 4 | **NetCo Internet API & Batch CSV (`BATCH_CSV`)** | Bill inquiry (REST) + daily batch CSV payment export & next-morning result ingestion | `NetCoAdapter` (`billers/adapters/netco.adapter.ts`) — REST inquiry + pure CSV format/parse helpers; `executePayment`/`queryPaymentStatus`/`notifyCancellation` are non-HTTP stubs | **SKELETON** | Define batch filename/transport contract (`OQ-01`/`DEC-16`); implement SFTP/object storage export & daily cut-off job; handle RFC-4180 quoted commas in `parseBatchResultCsv`; wire into `PaymentsModule` |
| 5 | **Inbound Biller Webhook Signature Verification** | Cryptographically authenticate public `POST /api/v1/payments/callbacks/:billerCode` payloads | `DefaultPaymentCallbackSignatureVerifier` (`payment-processing/common/payment-callback-signature.verifier.ts`) — checks `dto.signatureValid === true` | **MOCK ONLY** | Finalize provider HMAC/mTLS signing algorithm (`OQ-03`), header name, raw-body verification, timestamp/replay window, and per-biller secret management |
| 6 | **Card Acquirer / Payment Gateway (PSP)** | Real card authorization/3DS/tokenization for wallet top-ups (`POST /api/v1/wallets/me/top-ups/card`) | `mock-card-gateway.util.ts` — deterministic in-process mock (`4000-0000-0000-0002` declines) | **MOCK ONLY** | Replace direct PAN/CVV submission with PCI-DSS tokenized PSP integration (e.g., Paymob/Fawry/Stripe — **REQUIRES TEAM DECISION**), 3DS/webhook settlement, and PSP secret config |
| 7 | **Outbound SMS Gateway** | Deliver Agent Mode 2 OTPs (`PaymentsService`), top-up, payment, dispute, and refund SMS alerts | `NotificationAdapter` interface (`supporting/notifications/interfaces/notification-adapter.interface.ts`); `NotificationsService` throws `NotImplementedException` | **NOT IMPLEMENTED** | Implement `NotificationsService` transactional outbox + retry worker + concrete SMS provider adapter (e.g., Twilio/Vodafone/VictoryLink — **REQUIRES TEAM DECISION**) |
| 8 | **Outbound Push Notification Gateway** | Deliver real-time wallet funding and payment status push alerts | `NotificationChannel.PUSH` enum & `NotificationAdapter` port only | **NOT IMPLEMENTED** | Implement Push adapter (e.g., FCM/APNs — **REQUIRES TEAM DECISION**), device token storage, and outbox worker |
| 9 | **Outbound Email Gateway** | Deliver email receipts / operational alerts | `NotificationChannel.EMAIL` enum & `NotificationAdapter` port only | **NOT IMPLEMENTED** | Implement Email adapter (e.g., SMTP/SendGrid/SES — **REQUIRES TEAM DECISION**) and outbox worker |
| 10 | **Settlement File Storage & Daily Reconciliation** | Fetch/store biller settlement CSV files (`storageKey`) and match against `payments` | `ReconciliationService` (`wallet-financial/reconciliation/reconciliation.service.ts`) throws `NotImplementedException`; no controller | **NOT IMPLEMENTED** | Implement file ingestion transport (SFTP/S3), checksum deduplication, matching engine (`RECONCILED`, `CRITICAL_DISCREPANCY`, etc.), and Admin HTTP endpoints |
| 11 | **KYC Document Object Storage** | Securely upload, store, and retrieve customer KYC document files referenced by `documentReference` | `KycSubmission.documentReference` opaque string column only | **NOT IMPLEMENTED** | Implement presigned upload/download service against encrypted object storage (S3/MinIO/GCS — **REQUIRES TEAM DECISION**) with access control & retention policy |

---

## C. Future Integration Requirements (Per Discovered Integration)

### 1. ElectroCo (`REST_SYNC` API v2 — `ElectroCoAdapter`)
1. **Purpose:** Real-time synchronous electricity bill inquiry, bill payment, status verification, and cancellation (upgraded to API v2 in `feat/electroco-v2`, proving `NFR-MOD-01`).
2. **Dependent Internal Modules:** `BillInquiriesModule`, `PaymentsModule`, `RefundsModule` *(zero modifications required for v1 → v2 upgrade)*.
3. **Expected External Communication (API v2):**
   - Inquiry: `GET ${baseUrl}/v2/bills/inquire?meter_number=<ref>` → `{ meter_number, amount_due_piasters, currency, subscriber_name, meter_status }`
   - Payment: `POST ${baseUrl}/v2/payments` with `Idempotency-Key` header and `{ merchant_tx_id, meter_number, amount_piasters }` (integer piasters via exact `BigInt` math) → `{ payment_status, merchant_tx_id, meter_number, amount_piasters, provider_tx_id, failure_reason? }`
   - Status Check: `GET ${baseUrl}/v2/payments/<merchant_tx_id>`
   - Cancel: `POST ${baseUrl}/v2/payments/<merchant_tx_id>/cancel`
4. **Required Provider Credentials:** Mandatory `ELECTROCO_SIGNING_SECRET` (HMAC-SHA256, ≥16 chars) for live v2 calls; optional `ELECTROCO_API_KEY` (`X-API-Key`).
5. **Required Environment Variables:** `ELECTROCO_BASE_URL`, `ELECTROCO_SIGNING_SECRET`, optional `ELECTROCO_API_KEY` (validated in `env.validation.ts`, documented in `.env.example` and `backend/.env.example`).
6. **Sandbox Requirements:** Local containerized `mock-electroco` (`http://mock-electroco:4001`, API v2 + HMAC-SHA256 verification) runs in `docker-compose.yml` and PostgreSQL E2E tests; external production sandbox credentials remain vendor-dependent.
7. **Request/Response Contracts:** Implemented and verified end-to-end in `electroco.adapter.ts`, `electroco-v2.util.ts`, and `mock-billers/electroco/server.mjs` (converts integer piasters ↔ exact EGP strings with zero floating-point arithmetic; rejects fractional piasters and non-integers).
8. **Authentication & Request Signing (`DEC-16` / `OQ-03` Resolved):** Every live v2 request includes `X-ElectroCo-Timestamp` (Unix seconds, ±300s skew check) and `X-ElectroCo-Signature` (lowercase 64-char hex HMAC-SHA256 over `${timestamp}.${METHOD}.${pathAndQuery}.${rawBody}`), verified in constant time via `crypto.timingSafeEqual`. Fails closed (`503 BILLER_UNAVAILABLE`) if `ELECTROCO_SIGNING_SECRET` is unset; never logs secrets.
9. **Callback/Webhook:** None expected for `REST_SYNC` v2; outbound requests are HMAC-signed synchronously.
10. **Timeout Behavior:** Hard cap `10,000` ms (`DEFAULT_BILLER_TIMEOUT_MS`, `BR-BIL-01`); inquiry throws `504 BILLER_TIMEOUT`; payment transitions `SENT_TO_BILLER → UNKNOWN`.
11. **Retry Behavior:** Zero retries inside adapter; `PaymentsService` schedules `UNKNOWN` re-queries at `+1m`, `+5m`, `+15m` (max 3 attempts).
12. **Idempotency:** Sends `Idempotency-Key: <payment.idempotencyKey>` on `POST /v2/payments`.
13. **Error Handling:** `401`/`403` signature rejection → `502 BILLER_UNAVAILABLE` (inquiry) / `REJECTED` with `error_code`/`failure_reason` (payment, releasing held funds); other 4xx → `422 BILLER_REJECTED` (inquiry) / `REJECTED` (payment); 5xx/network → `502 BILLER_UNAVAILABLE` (inquiry) / `TIMEOUT` (`UNKNOWN`) (payment).
14. **Security:** Never store secrets in plaintext `endpointConfig`; read signing secrets/API keys exclusively from env/secret manager; enforce HTTPS in production.
15. **Required Integration Tests:** Verified in `biller-adapters.spec.ts`, `electroco-v2.util.spec.ts`, `env.validation.spec.ts`, and live PostgreSQL 17 `biller-mock-servers.e2e-spec.ts`.

### 2. AquaCo (`SOAP_XML` — `AquaCoAdapter`)
1. **Purpose:** Synchronous SOAP/XML water bill inquiry, strict non-overpayment execution (`paid <= due`, `BR-BIL-03`), status query, and cancellation.
2. **Dependent Internal Modules:** `BillInquiriesModule`, `PaymentsModule`, `RefundsModule`.
3. **Expected External Communication:** `POST ${baseUrl}` (`Content-Type: text/xml; charset=utf-8`) with `SOAPAction`: `InquireBill`, `ExecutePayment`, `QueryPaymentStatus`, `CancelPayment`.
4. **Required Provider Credentials:** `X-API-Key` or SOAP WS-Security credentials (**UNKNOWN** until WSDL received).
5. **Required Environment Variables:** `AQUACO_BASE_URL`, `AQUACO_API_KEY`.
6. **Sandbox Requirements:** AquaCo SOAP sandbox endpoint, WSDL, and test subscriber numbers (**NOT FOUND IN SOURCE**).
7. **Request/Response Contracts:** Placeholder SOAP envelopes in `aquaco.adapter.ts`; exact production XML namespaces/WSDL **UNKNOWN**.
8. **Authentication:** Optional `X-API-Key` header currently coded.
9. **Callback/Webhook:** None (`SOAP_XML` synchronous).
10. **Timeout Behavior:** `10,000` ms `AbortController` cap (`BR-BIL-01`).
11. **Retry Behavior:** Adapter non-retrying; `PaymentsService` `[1, 5, 15]` min re-query on `UNKNOWN`.
12. **Idempotency:** Includes `<IdempotencyKey>` element inside `<ExecutePaymentRequest>`.
13. **Error Handling:** XML `<Fault>` / `<faultstring>` → `422 BILLER_REJECTED` (inquiry) or `REJECTED` (payment); non-XML/malformed amount → `502 BILLER_INVALID_RESPONSE`.
14. **Security:** XML entity escaping (`escapeXml`) and regex tag extraction prevent XXE; enforce TLS and verify WSDL schema compliance.
15. **Required Integration Tests:** `EXT-001`..`EXT-005`, plus `SOAP_XML` overpayment rejection test (`BR-BIL-03`).

### 3. TopUpNet (`REST_ASYNC` — `TopUpNetAdapter` + Inbound Callbacks)
1. **Purpose:** Asynchronous telecom top-up inquiry, `202 Accepted` submission, webhook settlement, status re-query, and cancellation.
2. **Dependent Internal Modules:** `BillInquiriesModule`, `PaymentsModule`, `RefundsModule`.
3. **Expected External Communication:**
   - Inquiry: `GET ${baseUrl}/inquiries?phoneNumber=<ref>`
   - Recharge: `POST ${baseUrl}/recharges` (returns HTTP `202` or `status: ACCEPTED|ACCEPTED_ASYNC`)
   - Status Check: `GET ${baseUrl}/recharges/<paymentReference>`
   - Cancel: `POST ${baseUrl}/recharges/<paymentReference>/cancel`
   - Inbound Webhook: Provider calls `POST /api/v1/payments/callbacks/TOPUPNET`
4. **Required Provider Credentials:** Outbound `TOPUPNET_API_KEY` + inbound webhook signing secret (**UNKNOWN** — `OQ-03`).
5. **Required Environment Variables:** `TOPUPNET_BASE_URL`, `TOPUPNET_API_KEY`, plus future webhook secret env var (e.g., `TOPUPNET_WEBHOOK_SECRET` — **REQUIRES TEAM DECISION**).
6. **Sandbox Requirements:** TopUpNet sandbox endpoint, webhook simulator/trigger, and public tunnel or staging URL (**NOT FOUND IN SOURCE**).
7. **Request/Response Contracts:** Outbound draft in `topupnet.adapter.ts`; inbound DTO in `ReceiveBillerCallbackBodyDto`; real provider webhook JSON format **UNKNOWN**.
8. **Authentication:** Outbound `X-API-Key`; inbound currently **STUBBED** (`signatureValid` boolean in body).
9. **Callback/Webhook:** Must support `externalEventId` deduplication (`DUPLICATE_IGNORED`), amount validation, and cryptographic signature verification before processing.
10. **Timeout Behavior:** `10,000` ms outbound cap; delayed callbacks reconciled via `queryPaymentStatus` / reconciliation.
11. **Retry Behavior:** Outbound `UNKNOWN` retries at `[1, 5, 15]` min; inbound webhook must tolerate provider retries idempotently.
12. **Idempotency:** Outbound `Idempotency-Key` header; inbound unique `payment_callbacks.external_event_id`.
13. **Error Handling:** 4xx/5xx → `REJECTED`; invalid signature → `401 UNAUTHORIZED` (`INVALID_SIGNATURE` logged); amount mismatch → `422`.
14. **Security:** Replace `DefaultPaymentCallbackSignatureVerifier` with constant-time HMAC-SHA256 over raw request bytes + timestamp replay window + IP allowlist if supported.
15. **Required Integration Tests:** `EXT-001`..`EXT-010`.

### 4. NetCo (`BATCH_CSV` — `NetCoAdapter` & `ReconciliationService`)
1. **Purpose:** REST inquiry plus daily batch CSV export of queued payments and next-morning result CSV ingestion & reconciliation.
2. **Dependent Internal Modules:** `BillInquiriesModule`, `PaymentsModule`, `ReconciliationModule`.
3. **Expected External Communication:** Inquiry `GET ${baseUrl}/bills/inquire?accountRef=<ref>`; batch payment export & settlement result file retrieval via SFTP/object storage (**UNKNOWN / `OQ-01`**).
4. **Required Provider Credentials:** `NETCO_API_KEY` (inquiry) + SFTP SSH key / storage credentials (**UNKNOWN**).
5. **Required Environment Variables:** `NETCO_BASE_URL`, `NETCO_API_KEY`, plus SFTP/storage variables (**NOT FOUND IN SOURCE**).
6. **Sandbox Requirements:** NetCo inquiry sandbox + SFTP test dropbox + sample result CSV files (**NOT FOUND IN SOURCE**).
7. **Request/Response Contracts:** Draft CSV columns in `netco.adapter.ts` (`payment_reference,bill_reference,bill_amount,idempotency_key` and result `paymentReference,billReference,amount,status,externalRef?`); official NetCo file spec **UNKNOWN (`OQ-01`)**.
8. **Authentication:** `X-API-Key` for inquiry; SFTP key/credentials for batch (**UNKNOWN**).
9. **Callback/Webhook:** None (next-morning settlement CSV replaces callbacks).
10. **Timeout / Retry / Idempotency:** File-level checksum uniqueness (`settlement_files.file_checksum @unique`) prevents duplicate ingestion; batch export must be idempotent per business date.
11. **Error Handling:** Malformed CSV rows fail with `BILLER_INVALID_RESPONSE`; amount/status mismatches produce `ReconciliationEntry` (`AMOUNT_MISMATCH`, `CRITICAL_DISCREPANCY`, `MISSING_IN_BILLER`).
12. **Security:** Checksum verification, encrypted transit (SFTP/TLS), restricted storage access.
13. **Required Integration Tests:** `EXT-010` (batch export + next-morning CSV reconciliation).

### 5. Inbound Callback Cryptographic Signature Verifier (`PAYMENT_CALLBACK_SIGNATURE_VERIFIER`)
1. **Purpose:** Authenticate all webhook calls hitting `@Public()` `POST /api/v1/payments/callbacks/:billerCode`.
2. **Dependent Internal Modules:** `PaymentsModule`.
3. **Missing Contract Details:** Exact header name (e.g., `X-PayLink-Signature` or provider-specific header), algorithm (HMAC-SHA256 vs RSA), raw-body middleware in Express/NestJS, timestamp tolerance, and per-biller secret rotation — **REQUIRES TEAM DECISION (`OQ-03`)**.
4. **Required Integration Tests:** `EXT-006`, `EXT-007`, `EXT-008`.

### 6. Card Acquirer / Payment Service Provider (PSP)
1. **Purpose:** Replace `mock-card-gateway.util.ts` with real card funding authorization (and optional 3DS / capture callbacks).
2. **Dependent Internal Modules:** `WalletsModule`, `LedgerModule`.
3. **Missing Contract Details:** Selected PSP vendor, API contract, PCI-DSS tokenization flow (raw PAN/CVV must NOT traverse PayLink backend in production!), webhook settlement URL, credentials, sandbox test cards — **NOT FOUND IN SOURCE / REQUIRES TEAM DECISION**.
4. **Security:** Remove raw `cardPan`/`cvv` handling before production; verify PSP webhook signatures; preserve `wallet_funding_transactions.idempotency_key` deduplication.
5. **Required Integration Tests:** `EXT-001`..`EXT-005`, `EXT-007`, `EXT-010`.

### 7–9. Outbound Notification Gateways (`SMS`, `PUSH`, `EMAIL` — `NotificationsModule`)
1. **Purpose:** Persist `outbox_events` + `notifications` and deliver SMS (including **Agent Mode 2 OTPs** — unblocks BLOCKER-03!), Push alerts, and Email receipts via concrete `NotificationAdapter` implementations.
2. **Dependent Internal Modules:** `WalletsModule`, `PaymentsModule`, `DisputesModule`, `RefundsModule`, `ReconciliationModule`.
3. **Missing Contract Details:** Vendor choices (SMS/Push/Email), API keys, sender IDs, rate limits, delivery webhooks, template specs — **NOT FOUND IN SOURCE / REQUIRES TEAM DECISION**.
4. **Timeout / Retry / Error Handling:** `BR-NOT-01` strictly mandates that outbound notification failures MUST NEVER roll back or fail financial commits; failed deliveries must retry via `NotificationsService.processPendingRetries` (`retry_count`, `next_retry_at`, `last_error`, `UNDELIVERED` after exhaustion).
5. **Bug Note for Future Implementation:** `DisputesService.rejectDispute` and `RefundsService.executeCompletedPaymentRefund` currently pass `userId.toString()` as `destination` instead of the customer's `phoneNumber` — fix when wiring real SMS delivery!
6. **Required Integration Tests:** `EXT-001`, `EXT-002`, `EXT-003`, `EXT-005`, `EXT-009` (including verifying OTP delivery unblocks `PAY-003` and notification outage does not roll back payment).

### 10–11. Settlement File Storage & KYC Document Object Storage
1. **Purpose:** Store/retrieve KYC identity artifacts (`kyc_submissions.document_reference`) and daily biller settlement files (`settlement_files.storage_key`).
2. **Dependent Internal Modules:** `KycModule`, `ReconciliationModule`.
3. **Missing Contract Details:** Storage provider (S3/GCS/MinIO/SFTP), bucket names, encryption keys, presigned URL TTL, malware scanning, retention periods — **NOT FOUND IN SOURCE / REQUIRES TEAM DECISION**.
4. **Required Integration Tests:** Upload/download authz isolation, checksum verification, encrypted-at-rest verification, and reconciliation file ingestion (`EXT-010`).

---

## D. External Integration Testing Strategy (All Scenarios: `FUTURE / BLOCKED`)

| Test ID | Scenario | Target Integration(s) | Preconditions & Expected Behavior | Status |
|---|---|---|---|---|
| `EXT-001` | **Successful Provider Communication** | ElectroCo, AquaCo, TopUpNet, Card PSP, SMS/Push | Sandbox inquiry, payment, top-up, and SMS OTP succeed end-to-end; internal DB records match external sandbox transaction references | **FUTURE / BLOCKED** |
| `EXT-002` | **Provider Timeout (>10s, `BR-BIL-01`)** | ElectroCo, AquaCo, TopUpNet, Card PSP | Sandbox delays >10s; inquiry returns `504 BILLER_TIMEOUT` (`FAILED` inquiry saved); payment transitions `SENT_TO_BILLER → UNKNOWN` with funds retained in `HELD` and `nextRetryAt = +1m` | **FUTURE / BLOCKED** |
| `EXT-003` | **Provider Unavailable (5xx / Connection Refused)** | All Billers, Card PSP, SMS/Push | Inquiry returns `502 BILLER_UNAVAILABLE`; payment classifies transient vs terminal cleanly without corrupting ledger; notification outage does NOT roll back payment (`BR-NOT-01`) | **FUTURE / BLOCKED** |
| `EXT-004` | **Invalid / Malformed Provider Response** | ElectroCo, AquaCo, TopUpNet, NetCo CSV | Non-JSON, broken XML, negative/NaN amounts, or malformed CSV rows are rejected with `502 BILLER_INVALID_RESPONSE` / `400` without creating unbalanced journals | **FUTURE / BLOCKED** |
| `EXT-005` | **Provider Authentication Failure (401/403)** | All Billers, Card PSP, SMS/Push | Bad/rotated `*_API_KEY` produces clean internal error without leaking API keys in responses or logs | **FUTURE / BLOCKED** |
| `EXT-006` | **Duplicate Inbound Callbacks** | TopUpNet / Async Billers / Card PSP | Re-delivering identical `externalEventId` returns `200 OK` (`DUPLICATE_IGNORED`) and posts ZERO duplicate settlement/top-up journals | **FUTURE / BLOCKED** |
| `EXT-007` | **Invalid Cryptographic Callback Signature** | TopUpNet / Async Billers / Card PSP | Tampered payload, wrong HMAC header, or expired webhook timestamp returns `401 UNAUTHORIZED`, logs `INVALID_SIGNATURE`, and leaves payment state untouched | **FUTURE / BLOCKED** |
| `EXT-008` | **Delayed / Out-of-Order Callbacks** | TopUpNet / Async Billers | Callback arriving after payment moved to `UNKNOWN` settles cleanly (`UNKNOWN → COMPLETED`); callback arriving after terminal state returns `200 DUPLICATE_IGNORED` | **FUTURE / BLOCKED** |
| `EXT-009` | **Automated Retry & Exhaustion Behavior** | Payments (`UNKNOWN` `[1,5,15]`m) & Notifications | Background scheduler/worker re-queries `UNKNOWN` payments at 1m/5m/15m, settles if resolved, stops at `retryCount = 3` (`nextRetryAt = null`) keeping funds held for reconciliation | **FUTURE / BLOCKED** |
| `EXT-010` | **Internal vs. External Reconciliation** | NetCo CSV, All Billers, Card PSP | Daily settlement file ingestion classifies `RECONCILED`, `RECONCILED_LATE`, `RECONCILED_REFUNDED`, `AMOUNT_MISMATCH`, `MISSING_IN_BILLER`, `CRITICAL_DISCREPANCY`; duplicate file checksum rejected | **FUTURE / BLOCKED** |

---

## E. Readiness Checklist (Gate Before Starting External Integrations)

Do **NOT** start live external provider integration until every gate below is checked off:

### Core Wiring & Runtime Gates (Must Fix First)
- [ ] **BLOCKER-01 Resolved:** `DefaultPaymentFinancialGateway` (`payment-processing/common/payment-financial.gateway.ts`) delegates `holdFunds`, `settleHold`, `releaseHold`, and `postCompletedPaymentRefund` to `LedgerService`.
- [ ] **BLOCKER-02 Resolved:** `PaymentsModule` injects `BillerAdapterFactory` (or all 4 `BillerAdapter`s) instead of `PAYMENT_BILLER_ADAPTERS: []`, and `DefaultPaymentBillerGateway` passes `BillerAdapterRequestContext` (`endpointConfig`, `billerCode`, `protocol`) on every adapter call.
- [ ] **Bill Inquiry Consumption Wired:** `PaymentsService` calls `BillInquiriesService.markInquiryConsumed` inside the payment transaction so `bill_inquiries.status` transitions `ACTIVE → CONSUMED`.
- [ ] **BLOCKER-04 Resolved:** `docker-compose.yml` forwards `JWT_SECRET` (and `JWT_EXPIRES_IN_SECONDS`) into the `app` service.
- [ ] **BLOCKER-05 Resolved:** Reproducible local/staging Admin bootstrap or Prisma seed script exists.
- [ ] **Supporting Core Services Implemented:** `AuditService.record` persists `audit_logs`, `FraudService` replaces temporary fallbacks, `NotificationsService` persists `outbox_events`/`notifications` (unblocking BLOCKER-03 Agent Mode 2 OTP), and `PromotionsService` is live.
- [ ] **All Core Manual Tests Pass:** Parts 2–9 and Workflows A–H in [`CORE_INTEGRATION_TEST_PLAN.md`](./CORE_INTEGRATION_TEST_PLAN.md) achieve `PASS` with `ledgerIntegrity.balanced === true`.

### External Integration Engineering Gates
- [ ] **Open Questions Closed (`DEC-16`):** Team resolves `OQ-01` (NetCo CSV naming & transport) and `OQ-03` (inbound webhook HMAC signing specification & raw-body middleware).
- [ ] **Vendor Decisions Approved:** Team selects sandbox providers for Card PSP (PCI-DSS tokenized flow), SMS, Push, Email, and KYC/Settlement object storage.
- [ ] **Environment & Secrets Hardening:** All provider `*_BASE_URL`, `*_API_KEY`, and webhook secrets added to `.env.example` and validated in `backend/src/config/env.validation.ts`; zero secrets stored in DB `endpoint_config` or committed to Git.
- [ ] **Background Workers Registered:** Scheduled workers exist for `PaymentsService.processDueUnknownRetries`, `NotificationsService.processPendingRetries`, and daily `ReconciliationService` ingestion.
- [ ] **Sandbox Credentials & Test Harness Provisioned:** Isolated non-production sandbox credentials, test accounts, and webhook tunnel/staging URLs verified before executing `EXT-001`..`EXT-010`.
