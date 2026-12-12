# PayLink — Biller Runtime & External Integration TDD Evidence & Verification Record

**Module / Scope:** Biller Runtime Integration (`backend/src/modules/biller-management/`, `backend/src/config/env.validation.ts`, `mock-billers/`, `docker-compose.yml`)  
**Owner:** Ahmed  
**Branch:** `feat/biller-runtime-integration`  
**Requirements:** `FR-06`–`FR-15`, `BR-BIL-01`–`BR-BIL-04`, `NFR-MOD-01`, `NFR-RESI-01`, Hard Cases #2, #3, #6, #8  
**Date:** 2026-12-12  

---

## 1. Baseline Reuse & Cross-Module Coordination Verified

Before writing code, `main` (`87dc179`) was inspected:
- **Reused existing adapters & factory (not recreated):** `ElectroCoAdapter`, `AquaCoAdapter`, `TopUpNetAdapter`, `NetCoAdapter`, and `BillerAdapterFactory`.
- **DEF-02 already wired on `main` (PR #43):** `DefaultPaymentBillerGateway` injects `BillersService`, `BillInquiriesService`, and `BillerAdapterFactory`, removes the empty `PAYMENT_BILLER_ADAPTERS: []` binding, and passes `BillerAdapterRequestContext` (`billerCode`, `protocol`, `endpointConfig`).
- **DEF-03 already wired on `main` (PR #43):** `BillInquiriesService.validateInquiryForPayment` supports `allowedRequesterUserIds` (Mode 1/Mode 2 ownership), `markInquiryConsumed(inquiryId, tx)` atomically marks inquiries `CONSUMED` inside the payment transaction, and `outstandingAmount = "0.00"` resolves `0.00` fee cleanly.
- **DEF-07 already wired on `main` (PR #43):** `DefaultPaymentCallbackSignatureVerifier` enforces server-side canonical JSON HMAC-SHA256 via `X-Biller-Signature` (`BILLER_CALLBACK_SECRET_<CODE>` / `BILLER_CALLBACK_SECRET`).
- **ElectroCo API v2 (Separate Stage):** Not implemented in this PR because exact v2 field names, signing algorithm, canonicalization, and header specification (`OQ-03` / `DEC-16`) are not defined in the Student Brief or repository.

---

## 2. TDD Commit Sequence (Git Evidence)

| Phase | Commit Hash | Commit Message | Outcome Recorded |
| :--- | :--- | :--- | :--- |
| **RED** | `976a1ee` | `test(billers): add failing TDD tests for transient error normalization, AquaCo SOAP fields/faults, TopUpNet pending/callbackUrl, and biller env validation` | Executed `npx vitest run src/modules/biller-management/billers/adapters/biller-adapters.spec.ts src/config/env.validation.spec.ts` → **5 failed, 22 passed (27 total)**: HTTP 500 returned `REJECTED` instead of `TIMEOUT`, AquaCo `<BalanceDue>` threw `BILLER_INVALID_RESPONSE`, TopUpNet `status: 'pending'` threw `BILLER_INVALID_RESPONSE`, and `validateEnv` ignored/did not validate biller URLs. |
| **GREEN** | `10d62cf` | `feat(billers): normalize transient 5xx/network errors, AquaCo SOAP fields/faults, TopUpNet pending/callbackUrl, and biller env validation` | Executed `npx vitest run src/modules/biller-management/billers/adapters/biller-adapters.spec.ts src/config/env.validation.spec.ts && npm run typecheck && npx eslint src/modules/biller-management/ src/config/` → **2 files, 27/27 passed**, 0 typecheck errors, 0 lint errors. |
| **REFACTOR** | `78e6164` | `refactor(billers): extract shared transient error normalization and JSON response parsing helpers` | Extracted `isTransientHttpStatus`, `normalizeTransientAdapterError`, and `parseJsonResponseObject` in `biller-adapter.helpers.ts`; executed `npx vitest run src/modules/biller-management/ src/config/ && npx tsc --noEmit --incremental false -p tsconfig.json && npx eslint src/modules/biller-management/ src/config/` → **5 files, 47/47 passed**, 0 typecheck errors, 0 lint errors. |
| **MOCK SERVERS + COMPOSE + E2E** | `af14d57` | `feat(billers): add runnable ElectroCo/AquaCo/TopUpNet mock servers, Docker Compose services, and PostgreSQL E2E tests` | Added deterministic `mock-billers/` servers (`electroco`, `aquaco`, `topupnet`, shared runtime & HMAC callback signer with retry), per-component Dockerfiles, `docker-compose.yml` services with healthchecks, and unmocked PostgreSQL 17 E2E suite `backend/test/biller-mock-servers.e2e-spec.ts` (7/7 passed). |

---

## 3. Verified Mock Biller URLs, Ports & Safety Controls

| Service | Container URL (Docker Network) | Host URL (Localhost-Bound) | Protocol | Health Endpoint |
| :--- | :--- | :--- | :--- | :--- |
| `mock-electroco` | `http://mock-electroco:4001` | `http://127.0.0.1:4001` | REST / JSON synchronous | `GET /health` |
| `mock-aquaco` | `http://mock-aquaco:4002/soap` | `http://127.0.0.1:4002/soap` | SOAP 1.1 XML over HTTP | `GET /health` |
| `mock-topupnet` | `http://mock-topupnet:4003` | `http://127.0.0.1:4003` | REST / JSON async + HMAC callback | `GET /health` |

- **Deterministic test modes (local/test only):** `SUCCESS`, `REJECT`, `DELAY`, `TIMEOUT`, `MALFORMED`, `TRANSIENT_5XX`, `DUPLICATE_CALLBACK`, `ASYNC_FAIL`, plus callback delivery retry (`deliverSignedCallbackWithRetry`).
- **Production safety guard:** When `NODE_ENV=production`, `/_control/*` returns HTTP `403 Forbidden`, `X-Mock-Mode` headers are ignored, and `/health` reports `failureTogglesEnabled: false`.

---

## 4. Executed Verification Results

Executed inside `node:26-alpine` (`paylink-app:latest`, Node `v26.14.0`) against live PostgreSQL 17 (`paylink-db-1`, isolated database `paylink_test`):

| Check | Command | Actual Result |
| :--- | :--- | :--- |
| Schema validation | `npm run db:validate` | **PASSED** (`prisma/schema.prisma` valid) |
| Migrations | `npm run db:migrate:deploy` | **PASSED** (4/4 migrations applied) |
| Typecheck | `npm run typecheck` | **PASSED** (0 errors) |
| Lint | `npm run lint` | **PASSED** (0 errors, 0 warnings) |
| Build | `npm run build` | **PASSED** (`nest build` clean) |
| Unit tests | `npx vitest run --testTimeout=20000` | **PASSED** — 36/36 files, **211/211 tests** |
| PostgreSQL 17 E2E tests | `npx vitest run --config ./vitest.config.e2e.ts --testTimeout=30000 --maxWorkers=2` | **PASSED** — 8/8 files, **63/63 tests** (including 7/7 in `test/biller-mock-servers.e2e-spec.ts`) |
| Docker Compose validation | `docker compose config --quiet` | **PASSED** (5 services: `db`, `app`, `mock-electroco`, `mock-aquaco`, `mock-topupnet`) |
