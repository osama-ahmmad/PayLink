# PayLink — FraudModule TDD Evidence & Verification Record

**Module:** `FraudModule` (`backend/src/modules/supporting/fraud/`)  
**Owner:** Shimaa  
**Branch:** `Shimaa/FraudModule`  
**Requirements:** `FR-18`, `FR-19`, `FR-21`, `FR-24`, `FR-25`, `UC-09`, `US-23`, `US-24`, `BR-PAY-01`, `BR-PAY-02`, `BR-FRD-01`, `NFR-CORR-01`, `NFR-NUM-01`, `NFR-TEST-01`, Brief §3.4 (Design Pattern #5 — Chain of Responsibility)  
**Date:** 2026-12-12  

---

## 1. TDD Commit Sequence (Git Evidence)

| Phase | Commit Hash | Commit Message | Outcome Recorded |
| :--- | :--- | :--- | :--- |
| **RED** | `24211537c125d59db03b967caa2c22deff18e5cd` | `test(fraud): add failing TDD tests for velocity blocking and fraud eligibility checks` | Executed `npx vitest run src/modules/supporting/fraud/fraud.service.spec.ts` → **13/13 failed** as expected (`NotImplementedException: FraudService.evaluatePaymentEligibility is ready for sprint implementation` and `NotImplementedException: FraudService.evaluateVelocityWindow is ready for sprint implementation`). |
| **GREEN** | `f3d1fff647cd0f3e8a15c0b879d44851c3db4661` | `feat(fraud): implement payment eligibility, rolling 24h limits, and 5-in-60s velocity blocking` | Added atomic conditional `UsersService.applyVelocityBlock` and `UsersService.clearExpiredVelocityBlock` (with `AuditService` records) and implemented `FraudService.evaluatePaymentEligibility` and `FraudService.evaluateVelocityWindow`; executed `vitest` (`fraud/`, `users.service.spec.ts`, `app.module.spec.ts`) + `tsc` + `eslint` → **3 files, 21/21 passed**, 0 typecheck errors, 0 lint errors. |
| **REFACTOR** | `48a47943d001e33a5cdcda551a5e8badc2ae1b8d` | `refactor(fraud): extract Chain of Responsibility fraud check handlers` | Extracted immutable, concurrency-safe Chain of Responsibility (`interfaces/fraud-check.interface.ts`, `handlers/abstract-fraud-check.handler.ts`, `handlers/account-status.fraud-check.ts`, `handlers/single-payment-limit.fraud-check.ts`, `handlers/rolling-daily-limit.fraud-check.ts`, `handlers/velocity-limit.fraud-check.ts`) plus `handlers/fraud-check-chain.spec.ts`; executed `vitest` (`fraud/`, `app.module.spec.ts`) + `tsc` + `eslint` → **3 files, 20/20 passed**, 0 typecheck errors, 0 lint errors. |
| **INTEGRATION / E2E** | `b5e4ce82036ad5190b31530ab7eb86acf868755c` | `feat(fraud): integrate FraudService with PaymentsService and add PostgreSQL concurrency E2E tests` | Wired `PaymentsService.evaluateFraudAndLimits` to invoke `FraudService.evaluatePaymentEligibility(payerUser.id, billAmount, { payerWalletId, currentPaymentId, now, tx, ipAddress })` inside the payer wallet `FOR UPDATE` transaction; added unit tests in `users.service.spec.ts` and `payments.service.spec.ts` plus unmocked PostgreSQL 17 integration & concurrency suite `backend/test/fraud.e2e-spec.ts` (**6/6 passed**). |

---

## 2. Architecture, Schema & Concurrency Decisions

### Schema & Migration Verification
- **Zero schema changes and zero migrations modified or added.** Verified existing foundation schema (`backend/prisma/schema.prisma`) already expresses all fraud/velocity state safely:
  - `users.status` (`AccountStatus`: `ACTIVE`, `VELOCITY_BLOCKED`, `MANUALLY_BLOCKED`, `DEACTIVATED`)
  - `users.velocity_blocked_until` (`TIMESTAMPTZ(6)`)
  - `users.deleted_at` (`TIMESTAMPTZ(6)`)
  - `limit_configurations` (`verification_tier @unique`, `daily_payment_limit`, `min_single_payment`, `max_single_payment`, all `DECIMAL(18, 2)`)
  - `payments` indexes `@@index([payerWalletId, createdAt])` and `@@index([initiatedByUserId, createdAt])`
  - `audit_logs` immutable trail (`trg_audit_logs_immutable`)
- Preserved no-cascade deletion (`ON DELETE RESTRICT`), restricted PK updates, and immutability triggers untouched.

### Chain of Responsibility Pipeline (Exact Execution Order)
1. **`AccountStatusFraudCheck`:** Reads live user inside `tx`; rejects `DEACTIVATED`/`deletedAt` and `MANUALLY_BLOCKED` (`403 ACCOUNT_BLOCKED`), rejects active `VELOCITY_BLOCKED` (`422 VELOCITY_BLOCKED`), and conditionally clears expired `VELOCITY_BLOCKED` via `UsersService.clearExpiredVelocityBlock` (`WHERE status = 'VELOCITY_BLOCKED' AND (velocity_blocked_until IS NULL OR velocity_blocked_until <= now)`) without ever clearing `MANUALLY_BLOCKED` or `DEACTIVATED`.
2. **`SinglePaymentLimitFraudCheck`:** Delegates exact-decimal bounds validation (default `5.00..10,000.00 EGP`, dynamically updated via `PUT /api/v1/limits`) to `LimitsService.assertPaymentWithinLimits`.
3. **`RollingDailyLimitFraudCheck`:** Sums exact-decimal `billAmount` via `sumMoneyAmounts` across qualifying statuses (`COMPLETED`, `FUNDS_HELD`, `SENT_TO_BILLER`, `UNKNOWN`) in the rolling 24-hour window (`[now - 24h, now]`, excluding `currentPaymentId`) and validates against tier limit (`5,000.00` BASIC / `30,000.00` VERIFIED) via `LimitsService`.
4. **`VelocityLimitFraudCheck`:** Counts already-evaluated attempts (`status != INITIATED`, excluding `currentPaymentId`) in the rolling 60-second window (`[now - 60s, now]`). On the 6th attempt (`priorAttempts >= 5`), calls `UsersService.applyVelocityBlock` (setting `VELOCITY_BLOCKED` for 10 minutes + `USER_VELOCITY_BLOCKED` audit record without ever downgrading `MANUALLY_BLOCKED`/`DEACTIVATED`) and throws `422 VELOCITY_BLOCKED`.

### Concurrency & Locking Invariants
- Runs strictly **inside** `PaymentsService`'s `prisma.runInTransaction` **after** `LedgerService.lockWalletsForUpdate([payerWalletId], tx)` (preserving Mohammed's ascending wallet-ID `FOR UPDATE` lock order; lock graph `wallets -> users` is strictly acyclic and deadlock-free).
- Counting `status != INITIATED` under the payer wallet lock eliminates lock-order inversion races: when 7 concurrent payments arrive simultaneously, exactly 5 succeed (`COMPLETED`), 2 are rejected (`422 VELOCITY_BLOCKED`), **0 remain stuck in `INITIATED`**, and zero holds are created for rejected attempts.
- When `FraudService` throws inside `PaymentsService`'s wallet-locked transaction, `PaymentsService` catches the domain rejection, transitions `INITIATED -> REJECTED`, writes `PAYMENT_REJECTED` audit, and **commits** the transaction — durably persisting both `users.status = VELOCITY_BLOCKED` and `payments.status = REJECTED` atomically with zero wallet hold.

### Coordination Notes / Remaining Team Reviews
- **Osama (`PaymentsModule`):** Review the surgical update in `PaymentsService.evaluateFraudAndLimits` passing `{ payerWalletId, currentPaymentId, now, tx, ipAddress }` to `FraudService.evaluatePaymentEligibility` (and keeping the `NotImplementedException` fallback intact so existing mocked unit tests remain green).
- **Mohammed (`WalletsModule` / `LedgerModule`):** Confirmed `LedgerService.lockWalletsForUpdate` ascending wallet lock order is preserved unmodified and `WalletsService` already allows `VELOCITY_BLOCKED` top-ups & balance inquiries per `BR-FRD-01`.

---

## 3. Executed Verification Results

Executed inside `node:26-alpine` (Node `v26.14.0`) against live PostgreSQL 17 (`paylink-db-1`, isolated database `paylink_test`):

| Check | Command | Actual Result |
| :--- | :--- | :--- |
| Schema validation | `npm run db:validate` | **PASSED** (`prisma/schema.prisma` valid) |
| Migrations | `npm run db:migrate:deploy` | **PASSED** (4/4 applied; 0 new/modified migrations) |
| Typecheck | `npm run typecheck` | **PASSED** (0 errors) |
| Lint | `npm run lint` | **PASSED** (0 errors, 0 warnings across `src/**/*.ts` & `test/**/*.ts`) |
| Build | `npm run build` | **PASSED** (`nest build` clean) |
| All Unit Tests | `npx vitest run --testTimeout=20000` | **PASSED** — **44/44 files, 271/271 tests** (including `fraud.service.spec.ts` 13/13, `fraud-check-chain.spec.ts` 6/6, `users.service.spec.ts` 9/9, `payments.service.spec.ts` 14/14, `app.module.spec.ts` 1/1) |
| FraudModule Coverage | `npx vitest run --coverage --coverage.include='src/modules/supporting/fraud/**/*.ts' src/modules/supporting/fraud/` | **PASSED** — **91.11% lines / 100% functions** (`fraud.service.ts` 100%, `abstract-fraud-check.handler.ts` 100%, `fraud-check.interface.ts` 100%, `velocity-limit.fraud-check.ts` 92.85%, `account-status.fraud-check.ts` 87.50%, `rolling-daily-limit.fraud-check.ts` 85.71%, `single-payment-limit.fraud-check.ts` 75.00% — exceeds 70% `NFR-TEST-01` target) |
| All PostgreSQL 17 E2E Suites | `npx vitest run --config ./vitest.config.e2e.ts --testTimeout=30000 --maxWorkers=2` | **PASSED** — **10/10 files, 77/77 tests** (including **6/6** in `test/fraud.e2e-spec.ts` covering single bounds, BASIC/VERIFIED rolling 24h limits, 5-vs-6 velocity block, login/balance/top-up allowed during velocity block, 10m auto-expiry, manual block protection, concurrent daily-limit race, and 7-way concurrent velocity race) |
