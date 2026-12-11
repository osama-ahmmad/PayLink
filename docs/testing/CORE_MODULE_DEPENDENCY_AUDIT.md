# PayLink — Core Modules Dependency & Integration Audit

**Audit Date:** 2026-12-11
**Scope:** Read-only Core Modules Dependency & Integration Audit (`backend/src`, `backend/prisma`, `backend/test`)
**Audited Core Groups:**
1. Identity & Administration (`backend/src/modules/identity-administration/`)
2. Wallet & Financial (`backend/src/modules/wallet-financial/`)
3. Biller Management (`backend/src/modules/biller-management/`)
4. Payment Processing (`backend/src/modules/payment-processing/`)

*(Supporting modules under `backend/src/modules/supporting/` and provisional `reconciliation/` are assessed strictly as cross-module dependencies of the core modules.)*

---

## A. Executive Summary

### Overall Integration Status: **NOT INTEGRATED (BLOCKED AT RUNTIME)**

Although `AppModule` compiles cleanly without circular dependencies (`backend/src/app.module.ts:29-68`), TypeScript typechecking (`npm run typecheck`), ESLint (`npm run lint`), Prisma schema validation (`npm run db:validate`), and all **177 unit tests across 32 files** (`npm test`) pass, **the core modules are NOT genuinely integrated end-to-end**.

Every individual core domain group has substantial internal functionality, but the **central orchestration layer (`PaymentsModule`, `RefundsModule`, `DisputesModule`) is still disconnected from both `Wallet & Financial` (`LedgerService`) and `Biller Management` (`BillersService`, `BillInquiriesService`, `BillerAdapterFactory`)**:

1. **P0 Blocker — Broken Financial Gateway (`PaymentsModule` -> `LedgerModule`):** `DefaultPaymentFinancialGateway` (`backend/src/modules/payment-processing/common/payment-financial.gateway.ts:127-169`) still rejects every call to `holdFunds()`, `settleHold()`, `releaseHold()`, and `postCompletedPaymentRefund()` with `501 NotImplementedException`, even though `LedgerService` (`backend/src/modules/wallet-financial/ledger/ledger.service.ts:885-1401`) already implements and exports all four atomic, row-locked double-entry posting methods. **No real payment or completed-payment refund can succeed in production `AppModule`.**
2. **P0 Blocker — Unwired Biller Adapters (`PaymentsModule` -> `BillersModule`):** `PaymentsModule` binds `PAYMENT_BILLER_ADAPTERS` to an empty array `[]` (`backend/src/modules/payment-processing/payments/payments.module.ts:55-58`) instead of using `BillerAdapterFactory` exported by `BillersModule` (`backend/src/modules/biller-management/billers/billers.module.ts:25`). In addition, `DefaultPaymentBillerGateway` (`payment-biller.gateway.ts:220-243`) omits the second `context` argument (`endpointConfig`, `protocol`, `billerCode`) required by all four adapters. **Every real payment dispatch, status re-query, and refund cancellation fails with `503 SERVICE_UNAVAILABLE`.**
3. **P1 Lifecycle, Concurrency, and Security Defects:**
   - `PaymentsService` bypasses `BillInquiriesService` and **never calls `markInquiryConsumed()`**, leaving paid inquiries permanently `ACTIVE`.
   - Concurrent payments can bypass 24h daily tier limits and velocity limits (checked outside any lock), and a concurrent insufficient-funds failure inside `holdFunds()` rolls back leaving `Payment` permanently stuck in `INITIATED` instead of `REJECTED`.
   - Concurrent `RefundsService.executeCompletedPaymentRefund()` calls can double-refund a `COMPLETED` payment (no row lock or uniqueness constraint on active `refund_transactions.payment_id`).
   - A failed refund on an approved dispute permanently blocks any retry of that dispute because the `FAILED` `RefundTransaction` retains the `@unique` `disputeTicketId` while `DisputeTicket` reverts to `PENDING_SUPPORT_REVIEW`.
   - `DefaultPaymentCallbackSignatureVerifier` trusts a client-supplied `signatureValid: true` boolean on the `@Public()` webhook endpoint `POST /api/v1/payments/callbacks/:billerCode`.
   - `classifyBillerError()` ignores `HttpException.getStatus()` and `BillerIntegrationErrorCode.BILLER_UNAVAILABLE`, and adapters return `REJECTED` on HTTP 5xx responses, risking premature hold release on indeterminate upstream failures.
4. **Why Existing Tests Masked These Failures:**
   - `backend/test/payment-processing.e2e-spec.ts:244-253` overrides `PAYMENT_FINANCIAL_GATEWAY` with an in-memory `Map` and overrides `PAYMENT_BILLER_ADAPTERS` with inline test fakes.
   - `backend/test/biller-management.e2e-spec.ts:58-77` overrides `FeesService` with a hardcoded mock.
   - `backend/test/wallet-financial.e2e-spec.ts:720-872` calls `LedgerService` directly rather than exercising `POST /api/v1/payments` or `POST /api/v1/refunds`.
   - **Zero tests exercise `PaymentsModule` against real `LedgerService`, real `FeesService`, real `BillersService`, real `BillInquiriesService`, and real `BillerAdapterFactory`.**

---

## B. Dependency Matrix

Status legend:
- **CORRECT** — Module imports/exports and runtime delegation work through the public service contract.
- **BROKEN** — Wired in NestJS DI, but runtime calls fail (`NotImplementedException` / `503` / empty binding).
- **BYPASSED** — Target module is imported (or should be), but source reads/writes target's Prisma tables directly instead of using the exported service contract.
- **UNUSED IMPORT** — Module is listed in `@Module({ imports })` (or injected in constructor) without being used.
- **STUB TARGET** — Source delegates to the contract correctly, but target is an unimplemented supporting scaffold throwing `NotImplementedException` (gracefully caught or fallen back).

| Source Module | Target Module | Dependency | Actual Status | Evidence |
| :--- | :--- | :--- | :--- | :--- |
| `AppModule` | `AuthModule` | Global `BearerAuthGuard` -> `TOKEN_VERIFIER` (`AuthService`) | **CORRECT** | `backend/src/app.module.ts:58-61`, `backend/src/common/guards/bearer-auth.guard.ts:29-30`, `backend/src/modules/identity-administration/auth/auth.module.ts:12-17` |
| `AuthModule` | `UsersModule` | `AuthService` & `AuthController` -> `UsersService` | **CORRECT** | `auth.module.ts:8`, `auth.service.ts:46,89,116,147`, `auth.controller.ts:26,40` |
| `KycModule` | `UsersModule` | `KycService` -> `UsersService.findById`, `updateKycState` | **CORRECT** | `kyc.module.ts:9`, `kyc.service.ts:59,91,157,316,372` |
| `UsersModule` | `WalletsModule` / `LedgerModule` | Wallet + `AVAILABLE`/`HELD` `LedgerAccount` provisioning on user registration/creation/role change | **BYPASSED** | `users.service.ts:166-210,277,352,671` directly executes `tx.wallet.create` and `tx.ledgerAccount.createMany`; duplicates `LedgerService.getWalletLedgerAccounts` (`ledger.service.ts:284-308`) |
| `UsersModule`, `KycModule`, `LimitsModule` | `AuditModule` | `recordIdentityAudit()` -> `AuditService.record(input, tx)` | **STUB TARGET** | `identity-administration/common/safe-audit.util.ts:20-35`, `supporting/audit/audit.service.ts:17-24` (throws `NotImplementedException`; silently skipped with warning) |
| `WalletsModule` | `UsersModule` | `WalletsService` -> `UsersService.findById`, `findByPhoneNumber` | **CORRECT** | `wallets.module.ts:13`, `wallets.service.ts:161,421,692-693` |
| `WalletsModule` | `LedgerModule` | `WalletsService` -> `LedgerService` (`computeWalletBalance`, `getWalletLedgerAccounts`, `ensureSystemLedgerAccount`, `lockWalletsForUpdate`, `postBalancedJournal`, `listWalletEntries`) | **CORRECT** (partial read bypass on commissions) | `wallets.module.ts:14`, `wallets.service.ts:162,239,251-252,331,550-582,791-870`; minor direct read `prisma.ledgerEntry.aggregate` at `wallets.service.ts:962-973` |
| `WalletsModule` | `AuditModule`, `NotificationsModule` | `recordFinancialAudit()`, `enqueueFinancialNotification()` | **STUB TARGET** | `wallet-financial/common/safe-supporting.util.ts:19-61`, `audit.service.ts:17-24`, `notifications.service.ts:17-24` |
| `LedgerModule` | `AuditModule` | `LedgerService.postBalancedJournal` -> `recordFinancialAudit()` | **STUB TARGET** | `ledger.module.ts:8`, `ledger.service.ts:665-692` |
| `LedgerModule` | `PaymentsModule` (data) | `LedgerService.getDailyOperationalTotals` reads `payments` and `billers` | **BYPASSED** (read-only) | `ledger.service.ts:1434-1451` queries `this.prisma.payment.findMany` directly (deliberately avoids circular dependency with `PaymentsModule`) |
| `FeesModule` | `BillersModule` | `FeesService` constructor injects `BillersService` | **UNUSED IMPORT / BYPASSED** | `fees.module.ts:10`, `fees.service.ts:117` (never referenced); `fees.service.ts:358-361` queries `tx.biller.findUnique` directly instead of `billersService.findById` |
| `FeesModule` | `PromotionsModule` | `FeesService.resolveActivePromotion` -> `PromotionsService.findActivePromotionForBiller` | **STUB TARGET (with Prisma fallback)** | `fees.module.ts:10`, `fees.service.ts:167-209`, `promotions.service.ts:22-29` (catches `NotImplementedException` and queries `db.promotion.findFirst`) |
| `FeesModule` | `AuditModule` | `FeesService.upsertFeeConfiguration` -> `recordFinancialAudit()` | **STUB TARGET** | `fees.module.ts:10`, `fees.service.ts:396-431` |
| `BillersModule` | `AuditModule` | `BillersService` -> `recordBillerAudit()` | **STUB TARGET** | `billers.module.ts:14`, `biller-management/common/safe-audit.util.ts:19-35` |
| `BillInquiriesModule` | `BillersModule` | `BillInquiriesService` -> `BillersService.getActiveBillerOrThrow`, `BillerSchemaValidationService`, `BillerAdapterFactory` | **CORRECT** | `bill-inquiries.module.ts:9`, `bill-inquiries.service.ts:131-133,175-185` |
| `BillInquiriesModule` | `FeesModule` | `BillInquiriesService.resolveFeePreview` -> `FeesService.calculateFeeBreakdown` | **CORRECT** (untested in E2E; edge-case defect on `0.00` amount) | `bill-inquiries.module.ts:9`, `bill-inquiries.service.ts:134,580-584` (note: mocked out in `biller-management.e2e-spec.ts:58-77`) |
| `PaymentsModule` | `UsersModule` | `PaymentsService` -> `UsersService.findById`, `findByPhoneNumber`, `getProfileById` | **CORRECT** | `payments.module.ts:37`, `payments.service.ts:290,1122,1167,1564,1669,1727,2017,2201,2302` |
| `PaymentsModule` | `LimitsModule` | `PaymentsService.evaluateFraudAndLimits` -> `LimitsService.assertPaymentWithinLimits` | **CORRECT** (fallback path; race condition exists) | `payments.module.ts:38`, `payments.service.ts:291,502-506` |
| `PaymentsModule` | `WalletsModule` | `PaymentsModule` imports `WalletsModule` | **UNUSED IMPORT / BYPASSED** | `payments.module.ts:39`; `PaymentsService` never injects `WalletsService` and queries `prisma.wallet.findUnique` directly at `payments.service.ts:1553,1999,2190,2297` (+ join at `1629`) |
| `PaymentsModule` | `FeesModule` | `DefaultPaymentFinancialGateway.calculateFeeBreakdown` -> `FeesService.calculateFeeBreakdown` | **CORRECT** | `payments.module.ts:43`, `payment-financial.gateway.ts:104,108-118`, `payments.service.ts:1279-1283` |
| `PaymentsModule` | `LedgerModule` | `DefaultPaymentFinancialGateway` -> `LedgerService` (`computeWalletBalance` works; `holdFunds`, `settleHold`, `releaseHold`, `postCompletedPaymentRefund` throw `501`) | **BROKEN** | `payments.module.ts:40,51-54`, `payment-financial.gateway.ts:105,120-169` vs `ledger.service.ts:885-1401` |
| `PaymentsModule` | `BillersModule` | `DefaultPaymentBillerGateway` -> `BillersService` & `BillerAdapterFactory` | **BROKEN / BYPASSED** | `payments.module.ts:41,55-62` (`PAYMENT_BILLER_ADAPTERS: []`); `payment-biller.gateway.ts:104-166` queries `prisma.biller` directly and `resolveAdapter()` always fails with `503` |
| `PaymentsModule` | `BillInquiriesModule` | `DefaultPaymentBillerGateway` -> `BillInquiriesService` (`validateInquiryForPayment`, `markInquiryConsumed`) | **BYPASSED / INCOMPLETE** | `payments.module.ts:42`; `payment-biller.gateway.ts:168-204` queries `prisma.billInquiry` directly; `markInquiryConsumed()` is never called (`payments.service.ts:1218-1378`) |
| `PaymentsModule` | `FraudModule` | `PaymentsService.evaluateFraudAndLimits` -> `FraudService` | **STUB TARGET** (with fallback) | `payments.module.ts:44`, `payments.service.ts:462-474`, `fraud.service.ts:24-37` |
| `PaymentsModule` | `AuditModule`, `NotificationsModule` | `recordPaymentAudit()`, `enqueuePaymentNotification()` | **STUB TARGET** | `payments.module.ts:45-46`, `payment-audit-notification.util.ts:20-65` |
| `RefundsModule` | `PaymentsModule` | `RefundsService` -> `PaymentsService.findPaymentForInternalWorkflow`, `PAYMENT_FINANCIAL_GATEWAY`, `PAYMENT_BILLER_GATEWAY` | **BROKEN** (via broken gateways) | `refunds.module.ts:14`, `refunds.service.ts:111-118,156,257-264,334-346` |
| `RefundsModule` | `LedgerModule`, `BillersModule` | Listed in `RefundsModule.imports` | **UNUSED IMPORT** | `refunds.module.ts:15-16`; `RefundsService` does not inject `LedgerService` or `BillersService` |
| `RefundsModule` | `AuditModule`, `NotificationsModule` | `recordPaymentAudit()`, `enqueuePaymentNotification()` | **STUB TARGET** | `refunds.module.ts:17-18`, `refunds.service.ts:300,366,403` |
| `DisputesModule` | `PaymentsModule`, `RefundsModule` | `DisputesService` -> `PaymentsService.findPaymentForInternalWorkflow`, `RefundsService.executeCompletedPaymentRefund` | **CORRECT** (blocked downstream by broken refund gateway + retry deadlock bug) | `disputes.module.ts:13-14`, `disputes.service.ts:97-98,128,396-404` |
| `ReconciliationModule` | `BillersModule`, `PaymentsModule`, `AuditModule`, `NotificationsModule` | Provisional reconciliation scaffold | **NOT IMPLEMENTED** | `reconciliation.module.ts:10-16`, `reconciliation.service.ts:24-34` (throws `NotImplementedException`) |

**Circular Dependencies Check:** **Zero circular dependencies** exist in the NestJS module graph (zero `forwardRef` usages across `backend/src/`; verified by `backend/src/app.module.spec.ts:29-93`, which executed and passed).

---

## C. Module-by-Module Analysis

### 1. Group 1 — Identity & Administration (`backend/src/modules/identity-administration/`)

#### 1.1 `UsersModule` (`users/users.module.ts`, `users.service.ts`, `users.controller.ts`)
- **Responsibility:** Customer self-registration (`POST /api/v1/users/register`), admin user provisioning (`POST /api/v1/users`), self-profile read/update (`/users/me`), paginated directory listing, RBAC role updates, Support/Admin manual block/unblock (`PATCH /api/v1/users/:id/block`), soft-delete deactivation (`DELETE /api/v1/users/:id`), and internal credential/profile lookup contracts.
- **Dependencies:** `PrismaModule`, `AuditModule` (`users.module.ts:8`).
- **Public Interfaces:** `registerCustomer`, `createUserByAdmin`, `findById`, `findByPhoneNumber`, `findCredentialsByPhoneNumber`, `toUserReference`, `getProfileById`, `getUserByIdForRequester`, `updateOwnProfile`, `listUsers`, `updateUserRole`, `updateKycState`, `updateVerificationTier`, `setManualBlock`, `deactivateUser`.
- **Consumers:** `AuthModule`, `KycModule`, `WalletsModule`, `PaymentsModule`, `FraudModule`.
- **Database Interactions:** Reads/writes `users`; **also directly writes `wallets` and `ledger_accounts`** in `ensureWalletWithLedgerAccounts()` (`users.service.ts:166-210`).
- **Integration Problems:**
  - **Duplicated wallet/ledger provisioning logic (P2):** `UsersService.ensureWalletWithLedgerAccounts()` (`users.service.ts:166-210`) creates `Wallet` and `WALLET_<id>_AVAILABLE` / `WALLET_<id>_HELD` `LedgerAccount` rows directly via Prisma instead of invoking a provisioning contract in `WalletsService`/`LedgerService`, duplicating account code and normal-side rules from `LedgerService.getWalletLedgerAccounts()` (`ledger.service.ts:284-308`).
  - **Audit persistence skipped:** Calls `recordIdentityAudit()` (`safe-audit.util.ts:20-35`), which catches `NotImplementedException` from `AuditService.record()`.
  - **No `VELOCITY_BLOCKED` update method:** `UsersService` has `setManualBlock()` for `MANUALLY_BLOCKED` and clears `velocityBlockedUntil` on unblock (`users.service.ts:893`), but exposes no contract for `FraudService`/`PaymentsService` to transition a user to `VELOCITY_BLOCKED` for 10 minutes.
- **Relevant Tests:** `users.service.spec.ts` (7 unit tests — passed; mocks Prisma & Audit), `password-hasher.util.spec.ts` (2 tests — passed), `test/identity-admin.e2e-spec.ts` (9 E2E tests — skipped due to absent local PostgreSQL).

#### 1.2 `AuthModule` (`auth/auth.module.ts`, `auth.service.ts`, `auth.controller.ts`)
- **Responsibility:** Phone/password login (`POST /api/v1/auth/login`), HS256 JWT issuance/verification (`jwt.util.ts`), current-user introspection (`GET /api/v1/auth/me`), and providing `TOKEN_VERIFIER` for the global `BearerAuthGuard`.
- **Dependencies:** `UsersModule`, global `ConfigModule`.
- **Public Interfaces:** `AuthService.authenticate`, `AuthService.verifyAccessToken` (exported as both `AuthService` and `TOKEN_VERIFIER`).
- **Consumers:** Global `BearerAuthGuard` (`app.module.ts:59-60`).
- **Database Interactions:** None directly; delegates all lookups to `UsersService`.
- **Integration Problems:**
  - `verifyAccessToken()` (`auth.service.ts:146-154`) verifies live DB state and rejects `DEACTIVATED`/`deletedAt !== null`, but **permits `MANUALLY_BLOCKED` users** to retain valid tokens. While `WalletsService` (`wallets.service.ts:184`) and `PaymentsService` (`payments.service.ts:346`) and `KycService` (`kyc.service.ts:103`) re-check `MANUALLY_BLOCKED`, **`BillInquiriesService` (`bill-inquiries.service.ts:150-265`) and `DisputesService` (`disputes.service.ts:103-207`) do not**, allowing manually blocked customers to execute live bill inquiries and open disputes.
- **Relevant Tests:** `auth.service.spec.ts` (8 unit tests — passed), `bearer-auth.guard.spec.ts` (4 tests — passed), `roles.guard.spec.ts` (4 tests — passed), `test/identity-admin.e2e-spec.ts`.

#### 1.3 `KycModule` (`kyc/kyc.module.ts`, `kyc.service.ts`, `kyc.controller.ts`)
- **Responsibility:** Customer KYC document metadata submission (`POST /api/v1/kyc-submissions`), customer/admin listing, and atomic Admin review (`PATCH /api/v1/kyc-submissions/:id/review`) enforcing `APR-09` (non-self Admin reviewer) and upgrading user `verificationTier` to `VERIFIED`.
- **Dependencies:** `PrismaModule`, `UsersModule`, `AuditModule`.
- **Public Interfaces:** `submitDocuments`, `listMySubmissions`, `listSubmissions`, `getSubmissionByIdForRequester`, `reviewSubmission`.
- **Consumers:** HTTP clients only (`KycController`).
- **Database Interactions:** Reads/writes `kyc_submissions`; delegates `users` state updates to `UsersService.updateKycState(userId, ..., tx)` inside the same ACID transaction (`kyc.service.ts:157-161, 372-376`). Uses atomic conditional `updateMany` (`kyc.service.ts:341-352`) to prevent concurrent double-review.
- **Integration Problems:**
  - Audit writes skipped due to unimplemented `AuditService`.
  - Note on role policy: `KycController` restricts review to `UserRole.ADMIN` (`kyc.controller.ts:60,77`, `kyc-review.policy.ts:45-49`) per `APR-09` / `DEC-11`, whereas `docs/requirements.md` `US-03`/`UC-08` mentions Support; this divergence is explicitly documented in `kyc-review.policy.ts:14` under `DEC-11`.
- **Relevant Tests:** `kyc.service.spec.ts` (7 tests — passed), `kyc-review.policy.spec.ts` (8 tests — passed), `test/identity-admin.e2e-spec.ts`.

#### 1.4 `LimitsModule` (`limits/limits.module.ts`, `limits.service.ts`, `limits.controller.ts`)
- **Responsibility:** Tier-keyed daily and single-payment limit configurations (`BASIC`: 5,000 EGP/day, `VERIFIED`: 30,000 EGP/day; min 5.00 EGP, max 10,000.00 EGP), Admin read/update API (`GET/PUT /api/v1/limits`), and exact-decimal limit validation contract.
- **Dependencies:** `PrismaModule`, `AuditModule`.
- **Public Interfaces:** `getTierLimit`, `listAllTierLimits`, `updateTierLimit`, `assertPaymentWithinLimits`.
- **Consumers:** `PaymentsModule` (`payments.service.ts:502-506`), `FraudModule` (`fraud.service.ts:20`).
- **Database Interactions:** Reads/upserts `limit_configurations`.
- **Integration Problems:**
  - `LimitsService.assertPaymentWithinLimits()` itself is cleanly implemented using `Prisma.Decimal`. However, its consumer (`PaymentsService.evaluateFraudAndLimits`) calls it **outside any lock** with an unlocked `rolling24hTotal` query (see DEF-04).
  - Audit writes skipped due to unimplemented `AuditService`.
- **Relevant Tests:** `limits.service.spec.ts` (4 tests — passed), `test/identity-admin.e2e-spec.ts`.

---

### 2. Group 3 — Wallet & Financial (`backend/src/modules/wallet-financial/`)

#### 2.1 `WalletsModule` (`wallets/wallets.module.ts`, `wallets.service.ts`, `wallets.controller.ts`)
- **Responsibility:** Wallet inspection (`/wallets/me`, `/wallets/:id`), ledger transaction history, simulated card top-ups (`POST /api/v1/wallets/me/top-ups/card`), closed-loop agent cash top-ups (`POST /api/v1/wallets/agent/cash-top-up`), and transaction-based agent wallet summaries and commission history (`/wallets/agent/summary`, `/wallets/agent/commissions`).
- **Dependencies:** `PrismaModule`, `UsersModule`, `LedgerModule`, `AuditModule`, `NotificationsModule`.
- **Public Interfaces:** `getWalletByUserId`, `getWalletBalanceForUser`, `getOwnWalletDetails`, `getWalletByIdForRequester`, `listOwnWalletTransactions`, `getWalletTransactionsForRequester`, `listOwnFundingTransactions`, `topUpBySimulatedCard`, `topUpByAgentCash`, `getAgentWalletSummary`, `listAgentCommissions`.
- **Consumers:** Imported by `PaymentsModule` (`payments.module.ts:39`), **but NOT actually injected or called by `PaymentsService`**.
- **Database Interactions:** Reads `wallets`, reads/writes `wallet_funding_transactions`, and performs one direct read aggregate on `ledger_entries` (`wallets.service.ts:962-973`). All ledger postings and balance derivations delegate to `LedgerService`.
- **Integration Problems:**
  - **Unused by Payment Processing (DEF-09):** `WalletsService.getWalletByUserId()` and `getWalletBalanceForUser()` exist specifically as cross-module contracts (`wallets.service.ts:194-240`), yet `PaymentsService` queries `prisma.wallet.findUnique()` directly in four methods and reads `user.walletId` directly.
  - **Idempotency race on top-ups (minor risk):** In `topUpBySimulatedCard()` (`wallets.service.ts:434-500`) and `topUpByAgentCash()` (`wallets.service.ts:744-830`), idempotency lookup happens before `runInTransaction`; concurrent identical requests hit the DB unique constraint on `idempotency_key` (`P2002` -> HTTP 409 `DATABASE_CONFLICT`) rather than returning an idempotent replay (unlike `PaymentsService` which catches `P2002` and replays).
  - **Minor encapsulation leak:** `getAgentWalletSummary()` queries `prisma.ledgerEntry.aggregate` directly (`wallets.service.ts:962-973`) instead of calling a method on `LedgerService`.
- **Relevant Tests:** `wallets.service.spec.ts` (7 unit tests — passed), `test/wallet-financial.e2e-spec.ts` (12 E2E tests — skipped due to absent local PostgreSQL).

#### 2.2 `LedgerModule` (`ledger/ledger.module.ts`, `ledger.service.ts`, `ledger.controller.ts`)
- **Responsibility:** Authoritative double-entry accounting engine (`ledger_accounts`, `journal_transactions`, `ledger_entries`), dynamic balance derivation, wallet row-locking (`SELECT ... FOR UPDATE` in ascending wallet ID order), system clearing/revenue/expense account management, high-level payment/refund financial posting contracts, and Admin daily operational rollups (`GET /api/v1/ledger/daily-totals`).
- **Dependencies:** `PrismaModule`, `AuditModule`.
- **Public Interfaces:** `lockWalletsForUpdate`, `ensureSystemLedgerAccount`, `getWalletLedgerAccounts`, `postBalancedJournal`, `computeWalletBalance`, `listWalletEntries`, `holdFundsForPayment`, `settlePaymentHold`, `releasePaymentHold`, `postCompletedPaymentRefund`, `getDailyOperationalTotals`.
- **Consumers:** `WalletsModule` (fully integrated); `PaymentsModule` (via `DefaultPaymentFinancialGateway`, which **only delegates `computeWalletBalance` and stubs out all four posting methods!**); `RefundsModule` (imported in module, unused).
- **Database Interactions:** Reads/writes `ledger_accounts`, `journal_transactions`, `ledger_entries`; locks `wallets` via raw SQL `FOR UPDATE` (`ledger.service.ts:204-206`); reads `payments` & `billers` in `getDailyOperationalTotals()` (`ledger.service.ts:1434-1451`). Protected by PostgreSQL immutability triggers (`backend/prisma/migrations/20261207120000_financial_ledger_immutability_triggers/migration.sql`).
- **Integration Problems:**
  - **Contract shape mismatch with `PaymentFinancialGateway` (DEF-01):** `LedgerService.holdFundsForPayment()`, `settlePaymentHold()`, `releasePaymentHold()`, and `postCompletedPaymentRefund()` require a caller-supplied unique `referenceNumber` (and `recipientWalletId` on refund), whereas `PaymentFinancialGateway` inputs (`payment-financial.gateway.ts:11-48`) supply `paymentReference` and `payerWalletId` (without `referenceNumber`). `DefaultPaymentFinancialGateway` was never updated to adapt and delegate to `LedgerService`.
  - **Read-only cross-domain query:** `getDailyOperationalTotals()` reads `prisma.payment` directly (`ledger.service.ts:1434-1451`) — acceptable read-only reporting to avoid circular dependency, though worth noting.
- **Relevant Tests:** `ledger.service.spec.ts` (9 unit tests — passed), `test/wallet-financial.e2e-spec.ts` (verifies DB immutability triggers and calls all 4 payment/refund contracts directly — skipped without local DB).

#### 2.3 `FeesModule` (`fees/fees.module.ts`, `fees.service.ts`, `fees.controller.ts`)
- **Responsibility:** Strategy-based fee calculation (`FIXED`, `PERCENTAGE` with `minFee`, `TIERED`, `PromoZeroFeeStrategy`), 40% exact-decimal agent commission calculation (`BR-FEE-05`), Admin versioned fee configuration (`PUT /api/v1/fees`), and fee preview API (`POST /api/v1/fees/preview`).
- **Dependencies:** `PrismaModule`, `BillersModule`, `PromotionsModule`, `AuditModule`.
- **Public Interfaces:** `calculateAgentCommission`, `getActiveFeeConfiguration`, `listActiveFeeConfigurations`, `calculateFeeBreakdown`, `upsertFeeConfiguration`.
- **Consumers:** `BillInquiriesModule` (`bill-inquiries.service.ts:580`), `PaymentsModule` via `DefaultPaymentFinancialGateway` (`payment-financial.gateway.ts:113`).
- **Database Interactions:** Reads/appends `fee_configurations`; **directly reads `billers`** (`fees.service.ts:358-361`); falls back to **directly reading `promotions`** (`fees.service.ts:188-199`) when `PromotionsService` throws `NotImplementedException`.
- **Integration Problems:**
  - **Injects `BillersService` without using it (DEF-09):** `fees.service.ts:117` injects `billersService` but `upsertFeeConfiguration()` queries `tx.biller.findUnique()` directly (`fees.service.ts:358-361`).
  - **Zero-amount rejection breaks zero-due bill inquiries (DEF-12):** `calculateFeeBreakdown()` rejects `billAmount <= 0` with `400 VALIDATION_ERROR` (`fees.service.ts:305-311`), which crashes `BillInquiriesService.inquireBill()` if a biller returns `outstandingAmount = "0.00"` (e.g., an already-settled bill), even though `schema.prisma` (`migration.sql:862`) explicitly permits `outstanding_amount >= 0`.
  - **Missing fee configuration returns 404 during inquiry/payment:** Any newly created biller without a `FeeConfiguration` row causes `calculateFeeBreakdown()` to throw `404 RESOURCE_NOT_FOUND` (`fees.service.ts:248-254`), breaking both `BillInquiriesService.inquireBill` and `PaymentsService.initiatePayment`.
- **Relevant Tests:** `fees.service.spec.ts` (9 unit tests — passed), `test/wallet-financial.e2e-spec.ts`.

#### 2.4 `ReconciliationModule` (`reconciliation/reconciliation.module.ts`, `reconciliation.service.ts`)
- **Status:** **NOT IMPLEMENTED** scaffold (both `ingestAndReconcile` and `getReportByDate` throw `NotImplementedException`; no controller). Imports `PrismaModule`, `BillersModule`, `PaymentsModule`, `AuditModule`, `NotificationsModule`.

---

### 3. Group 2 — Biller Management (`backend/src/modules/biller-management/`)

#### 3.1 `BillersModule` (`billers/billers.module.ts`, `billers.service.ts`, `billers.controller.ts`, `adapters/*`, `services/biller-schema-validation.service.ts`)
- **Responsibility:** Admin biller onboarding/update/enable-disable (`POST/PATCH /api/v1/billers`), dynamic `BillerServiceSchema` CRUD (`GET/PUT /api/v1/billers/:id/schemas`), active biller catalog (`GET /api/v1/billers`), secret-redacted `endpointConfig` exposure, schema parameter validation (`BillerSchemaValidationService`), and concrete external protocol adapters (`ElectroCoAdapter`, `AquaCoAdapter`, `TopUpNetAdapter`, `NetCoAdapter`) resolved via `BillerAdapterFactory`.
- **Dependencies:** `PrismaModule`, `AuditModule`.
- **Public Interfaces (Exported):** `BillersService` (`listActiveBillers`, `listBillersForRequester`, `findById`, `findByCode`, `getActiveBillerOrThrow`, `toBillerReference`, `createBiller`, `updateBiller`, `updateBillerStatus`, `replaceServiceSchemas`), `BillerSchemaValidationService`, `BillerAdapterFactory`.
- **Consumers:** `BillInquiriesModule` (fully integrated); `FeesModule` (imported, injected, unused); `PaymentsModule` (imported, **bypassed**); `RefundsModule` (imported, unused); `PromotionsModule` (stub); `ReconciliationModule` (stub).
- **Database Interactions:** Reads/writes `billers` and `biller_service_schemas`.
- **Integration Problems:**
  - **Exported `BillersService` and `BillerAdapterFactory` are completely ignored by `PaymentsModule` (DEF-02, DEF-09).**
  - **Adapters return `REJECTED` on HTTP 5xx in `executePayment` (DEF-08):** `ElectroCoAdapter.executePayment` (`electroco.adapter.ts:161-166`), `TopUpNetAdapter.executePayment` (`topupnet.adapter.ts:161-166`), and `AquaCoAdapter.executePayment` (`aquaco.adapter.ts:205-213`) return `{ outcome: 'REJECTED' }` on any `!response.ok` (including HTTP 500/502/503/504), whereas HTTP 502/503/504 after a payment POST represents an uncertain outcome that should transition to `UNKNOWN` (`TIMEOUT`) rather than triggering immediate hold release (`UC-04`/`UC-05`).
- **Relevant Tests:** `billers.service.spec.ts` (7 tests — passed), `biller-schema-validation.service.spec.ts` (5 tests — passed), `biller-adapters.spec.ts` (12 tests — passed), `test/biller-management.e2e-spec.ts` (skipped without local PostgreSQL).

#### 3.2 `BillInquiriesModule` (`bill-inquiries/bill-inquiries.module.ts`, `bill-inquiries.service.ts`, `bill-inquiries.controller.ts`)
- **Responsibility:** Live bill inquiries (`POST /api/v1/bill-inquiries`), inquiry history/lookup (`/bill-inquiries/me`, `/reference/:ref`, `/:id`), schema validation via `BillerSchemaValidationService`, adapter invocation via `BillerAdapterFactory`, fee preview via `FeesService`, and payment-handoff contracts (`validateInquiryForPayment`, `markInquiryConsumed`).
- **Dependencies:** `PrismaModule`, `BillersModule`, `FeesModule`.
- **Public Interfaces:** `inquireBill`, `listMyInquiries`, `getInquiryByIdForRequester`, `getInquiryByReferenceForRequester`, `findByReference`, `findById`, `validateInquiryForPayment`, `markInquiryConsumed`.
- **Consumers:** Imported by `PaymentsModule` (`payments.module.ts:42`), **but NEVER injected or called by `PaymentsService` or `DefaultPaymentBillerGateway`**.
- **Database Interactions:** Reads/writes `bill_inquiries` (always linking required `billerId` per `APR-07`).
- **Integration Problems:**
  - **Payment handoff contracts unused (DEF-03):** `validateInquiryForPayment()` (`bill-inquiries.service.ts:394-481`) and `markInquiryConsumed()` (`bill-inquiries.service.ts:488-539`) were built specifically for `PaymentsModule` but are never called.
  - **No `MANUALLY_BLOCKED` check (DEF-12):** Does not inject `UsersService` or verify account block status before executing external biller inquiries.
  - **Note on agent-assisted inquiries:** `validateInquiryForPayment()` checks `row.requestedByUserId !== requesterUserId` (`bill-inquiries.service.ts:414`), whereas `PaymentsService` permits either the initiating agent (`actor.userId`) OR the assisted customer (`payerUser.id`) to own the inquiry (`payments.service.ts:1241-1250`). When wiring `PaymentsService` to `BillInquiriesService`, this ownership rule for UC-02 Mode 2 must be aligned so customer-initiated inquiries can still be paid by an assisting agent (or vice versa).
  - **E2E tests mock `FeesService`:** `test/biller-management.e2e-spec.ts:58-77` replaces `FeesService` with a mock, leaving the live `BillInquiriesService -> FeesService` integration unverified in E2E.
- **Relevant Tests:** `bill-inquiries.service.spec.ts` (7 unit tests — passed), `test/biller-management.e2e-spec.ts`.

---

### 4. Group 4 — Payment Processing (`backend/src/modules/payment-processing/`)

#### 4.1 `PaymentsModule` (`payments/payments.module.ts`, `payments.service.ts`, `payments.controller.ts`, `common/*`, `state/*`, `policies/*`)
- **Responsibility:** End-to-end utility bill payment orchestration (`POST /api/v1/payments`), idempotency enforcement (`Idempotency-Key`), authoritative payment state machine (`PaymentStateMachine`), agent-assisted Mode 1 & Mode 2 OTP approval (`POST /api/v1/payments/:id/approve-otp`), asynchronous biller webhook callbacks (`POST /api/v1/payments/callbacks/:billerCode`), `UNKNOWN` timeout retry scheduling & execution (`POST /api/v1/payments/:id/refund-check`, `POST /api/v1/payments/retries/process-due`), failed hold-release recovery (`POST /api/v1/payments/:id/release-hold`), and customer/support payment lookup & state history (`GET /api/v1/payments`, `/reference/:ref`, `/:id`, `/:id/history`).
- **Dependencies:** `PrismaModule`, `UsersModule`, `LimitsModule`, `WalletsModule`, `LedgerModule`, `BillersModule`, `BillInquiriesModule`, `FeesModule`, `FraudModule`, `AuditModule`, `NotificationsModule`.
- **Public Interfaces (Exported):** `PaymentStateMachine`, `PaymentsService`, `PAYMENT_FINANCIAL_GATEWAY`, `PAYMENT_BILLER_GATEWAY`.
- **Consumers:** `RefundsModule`, `DisputesModule`, `ReconciliationModule`.
- **Database Interactions:** Reads/writes `payments`, `payment_state_history`, `payment_callbacks`, `agent_payment_approvals`; **also directly reads `wallets`** (`payments.service.ts:1553,1629,1999,2190,2297`) and (via `DefaultPaymentBillerGateway`) **directly reads `billers` and `bill_inquiries`** (`payment-biller.gateway.ts:109,141,173`).
- **Integration Problems:**
  - **DEF-01 (P0):** `DefaultPaymentFinancialGateway` throws `NotImplementedException` on `holdFunds`, `settleHold`, `releaseHold`, and `postCompletedPaymentRefund`.
  - **DEF-02 (P0):** `PAYMENT_BILLER_ADAPTERS` is `[]`; `BillerAdapterFactory` is not wired; `DefaultPaymentBillerGateway` omits `BillerAdapterRequestContext`.
  - **DEF-03 (P1):** Never marks `BillInquiry` as `CONSUMED`.
  - **DEF-04 (P1):** Concurrent payments race on unlocked balance pre-check (leaving stuck `INITIATED` payments) and unlocked rolling 24h limit + velocity checks.
  - **DEF-07 (P1):** `@Public()` callback endpoint trusts body `signatureValid: true`.
  - **DEF-08 (P1):** `classifyBillerError()` fails to extract status from NestJS `HttpException` / `BillerIntegrationException` and misclassifies `BILLER_UNAVAILABLE`.
  - **DEF-09 (P2):** Directly queries `prisma.wallet`, `prisma.biller`, `prisma.billInquiry` despite importing `WalletsModule`, `BillersModule`, `BillInquiriesModule`.
  - **DEF-10 (P2):** No `BillerServiceSchema` validation when paying without `billInquiryId`; non-`SOAP_XML` inquiries do not enforce `billAmount` consistency with `inquiry.outstandingAmount`.
  - **DEF-11 (P2):** Disabled biller during `approveAgentPaymentOtp` leaves payment stuck in `INITIATED`.
  - **DEF-15 (P3):** Payment lookup does not include linked ledger journal references (`FR-20`).
- **Relevant Tests:** `payments.service.spec.ts` (9 unit tests — passed; all dependencies mocked), `payment-state-machine.spec.ts` (13 tests — passed), `payment-retry.policy.spec.ts` (4 tests — passed), `otp.util.spec.ts` (1 test — passed), `test/payment-processing.e2e-spec.ts` (overrides `PAYMENT_FINANCIAL_GATEWAY` and `PAYMENT_BILLER_ADAPTERS` with mocks; skipped without local PostgreSQL).

#### 4.2 `RefundsModule` (`refunds/refunds.module.ts`, `refunds.service.ts`, `refunds.controller.ts`)
- **Responsibility:** Support/Admin-approved refunds for `COMPLETED` payments (`POST /api/v1/refunds`), strictly refunding `billAmount` only while retaining service fees and agent commissions (`BR-REF-01`, `AMB-01`) and preserving `Payment.status = COMPLETED`, plus biller cancellation notification and paginated/single refund lookup (`GET /api/v1/refunds`, `/:id`).
- **Dependencies:** `PrismaModule`, `PaymentsModule`, `LedgerModule` (unused), `BillersModule` (unused), `AuditModule`, `NotificationsModule`.
- **Public Interfaces:** `executeCompletedPaymentRefund`, `listRefunds`, `getRefundByIdForRequester`.
- **Consumers:** `DisputesModule`.
- **Database Interactions:** Reads/writes `refund_transactions`; directly reads `dispute_tickets` (`refunds.service.ts:195-203`) and joins `payment.payerWallet` (`refunds.service.ts:355-361,426-431,472-479`).
- **Integration Problems:**
  - **DEF-01 & DEF-02 (P0):** Depends on `PAYMENT_FINANCIAL_GATEWAY` (`postCompletedPaymentRefund` -> `501 NotImplementedException`) and `PAYMENT_BILLER_GATEWAY` (`notifyCancellation` -> `503` caught and silently downgraded to `BillerCancellationStatus.NOT_SENT` at `refunds.service.ts:271-275`!).
  - **DEF-05 (P1):** Concurrent refund requests for the same `paymentId` (without `disputeTicketId`) can pass `existingRefund` check simultaneously and double-refund because there is no row lock on `Payment` and no unique index preventing multiple active `RefundTransaction` rows per `paymentId`.
  - **DEF-06 (P1):** When `postCompletedPaymentRefund` fails, `RefundTransaction` is updated to `FAILED` while retaining its `@unique` `disputeTicketId`, blocking future retries of the dispute.
  - **DEF-13 (P2):** Sends `payment.payerUserId.toString()` as SMS `destination` instead of customer `phoneNumber` (`refunds.service.ts:403-409`).
- **Relevant Tests:** `refunds.service.spec.ts` (4 unit tests — passed; all dependencies mocked), `test/payment-processing.e2e-spec.ts` (mocked gateways).

#### 4.3 `DisputesModule` (`disputes/disputes.module.ts`, `disputes.service.ts`, `disputes.controller.ts`)
- **Responsibility:** Customer dispute submission for `COMPLETED` payments (`POST /api/v1/disputes`), listing/inspection (`/disputes/me`, `/disputes`, `/disputes/:id`), and Support/Admin approval (`PATCH /api/v1/disputes/:id/approve` -> triggers `RefundsService.executeCompletedPaymentRefund`) or rejection (`PATCH /api/v1/disputes/:id/reject` with zero ledger impact).
- **Dependencies:** `PrismaModule`, `PaymentsModule`, `RefundsModule`, `AuditModule`, `NotificationsModule`.
- **Public Interfaces:** `openDispute`, `listMyDisputes`, `listDisputes`, `getDisputeByIdForRequester`, `approveDispute`, `rejectDispute`.
- **Consumers:** HTTP clients only (`DisputesController`).
- **Database Interactions:** Reads/writes `dispute_tickets`.
- **Integration Problems:**
  - **DEF-06 (P1):** Compensation rollback on `NotImplementedException` (`disputes.service.ts:408-417`) resets `DisputeTicket` to `PENDING_SUPPORT_REVIEW` while leaving behind a `FAILED` `RefundTransaction` with unique `disputeTicketId`, permanently deadlocking re-approval. Also, if `executeCompletedPaymentRefund` fails with any non-`NotImplementedException` error (e.g., biller cancellation rejection or transient DB failure), `DisputeTicket` stays `APPROVED` with a `FAILED` refund and no retry endpoint exists on `DisputesController`.
  - **DEF-13 (P2):** Sends `rejected.requestedByUserId.toString()` as SMS `destination` instead of `phoneNumber` (`disputes.service.ts:523-529`).
- **Relevant Tests:** `disputes.service.spec.ts` (3 unit tests — passed), `test/payment-processing.e2e-spec.ts`.

### 5. Supporting Modules Status (`backend/src/modules/supporting/`)
All four supporting modules are **foundation scaffolds whose methods throw `NotImplementedException`**:
- `AuditService` (`supporting/audit/audit.service.ts:17-33`): `record()`, `findByEntity()` -> `NotImplementedException`.
- `FraudService` (`supporting/fraud/fraud.service.ts:24-37`): `evaluatePaymentEligibility()`, `evaluateVelocityWindow()` -> `NotImplementedException`.
- `NotificationsService` (`supporting/notifications/notifications.service.ts:17-30`): `enqueueNotification()`, `processPendingRetries()` -> `NotImplementedException`.
- `PromotionsService` (`supporting/promotions/promotions.service.ts:22-38`): `findActivePromotionForBiller()`, `configurePromotion()` -> `NotImplementedException`.

---

## D. Business Flow Verification

### Flow A: Customer Identity and Verification — **PARTIALLY VERIFIED**

| Step | Status | Source Evidence & Findings |
| :--- | :--- | :--- |
| Customer registration | Implemented (DB E2E unexecuted) | `UsersController.registerCustomer` (`users.controller.ts:47-55`) -> `UsersService.registerCustomer` (`users.service.ts:251-309`). Enforces `CUSTOMER`/`BASIC`/`ACTIVE`/`UNVERIFIED`, hashes password with `scrypt`, creates `Wallet` + `AVAILABLE`/`HELD` `LedgerAccount`s atomically (via direct Prisma bypass rather than `WalletsService`/`LedgerService`). |
| Authentication | Implemented | `AuthController.login` (`auth.controller.ts:29-34`) -> `AuthService.authenticate` (`auth.service.ts:85-132`) issues HS256 JWT; `BearerAuthGuard` (`bearer-auth.guard.ts:58-60`) calls `AuthService.verifyAccessToken` (`auth.service.ts:138-161`) which re-queries `UsersService.findById` on every request. |
| Verification status (KYC) | Implemented | `KycService.submitDocuments` (`kyc.service.ts:67-188`) sets `kycStatus = PENDING_REVIEW`; `KycService.reviewSubmission` (`kyc.service.ts:279-415`) atomically enforces non-self `ADMIN` reviewer (`APR-09`/`DEC-11`), prevents double-review via conditional `updateMany`, and upgrades `verificationTier = VERIFIED` via `UsersService.updateKycState`. |
| Account status | Partially enforced | `DEACTIVATED` is blocked in `AuthService.authenticate` & `verifyAccessToken`. `MANUALLY_BLOCKED` is blocked in `UsersService.updateOwnProfile` (only `DEACTIVATED`), `KycService.submitDocuments` (`kyc.service.ts:103`), `WalletsService.assertUserEligibleForFunding` (`wallets.service.ts:184`), and `PaymentsService.assertAccountEligibleForPayment` (`payments.service.ts:346`), **but NOT in `BillInquiriesService.inquireBill` or `DisputesService.openDispute`**. `VELOCITY_BLOCKED` is checked in `PaymentsService` (`payments.service.ts:355-365`) and permitted for top-ups in `WalletsService` (`wallets.service.ts:182-184`), **but nothing in the codebase ever writes `status = VELOCITY_BLOCKED` or `velocityBlockedUntil`** because `FraudService` is unimplemented. |
| Role & permission checks | Implemented | Global `BearerAuthGuard` + `RolesGuard` (`app.module.ts:58-65`); ownership/IDOR checks verified in `UsersService`, `KycService`, `WalletsService`, `BillInquiriesService`, `PaymentsService`, `RefundsService`, `DisputesService`. |
| Verification status -> payment limits | Partially integrated | `PaymentsService.evaluateFraudAndLimits` (`payments.service.ts:476-506`) falls back to `LimitsService.assertPaymentWithinLimits({ verificationTier: payerUser.verificationTier, amount: billAmount, rolling24hTotal })` (`limits.service.ts:244-284`). Works for sequential requests in mocked tests, **but has a concurrency race (no lock on 24h aggregate)** and cannot complete an end-to-end payment due to DEF-01/DEF-02. |

---

### Flow B: Biller Catalog and Payment Inquiry — **PARTIALLY VERIFIED**

| Step | Status | Source Evidence & Findings |
| :--- | :--- | :--- |
| Retrieve available billers | Implemented | `BillersController.listBillers` (`billers.controller.ts:46-55`) -> `BillersService.listBillersForRequester` (`billers.service.ts:189-226`). Non-admins see only `ACTIVE` billers with `endpointConfig` omitted; Admins see redacted `endpointConfig`. |
| Retrieve required input fields | Implemented | `BillersController.listServiceSchemas` (`billers.controller.ts:123-130`) -> `BillersService.listServiceSchemasForRequester` (`billers.service.ts:374-380`) returns ordered `BillerServiceSchema[]`. |
| Submit biller-specific inquiry info | Implemented (with edge-case defects) | `BillInquiriesController.inquireBill` (`bill-inquiries.controller.ts:34-42`) -> `BillInquiriesService.inquireBill` (`bill-inquiries.service.ts:150-265`): verifies `ACTIVE` biller via `BillersService.getActiveBillerOrThrow`, validates `dto.parameters` via `BillerSchemaValidationService.validateInquiryParameters`, resolves adapter via `BillerAdapterFactory.resolveAdapter`, calls `adapter.inquireBill(billReference, context)`, computes fee preview via `FeesService.calculateFeeBreakdown`, persists `BillInquiry`. **Gaps:** fails with `400` if `outstandingAmount === "0.00"`, fails with `404` if biller has no `FeeConfiguration`, and E2E suite mocks `FeesService`. |
| Payment Processing obtains biller config | **BROKEN / BYPASSED** | `PaymentsService.initiatePayment` (`payments.service.ts:1201`) calls `DefaultPaymentBillerGateway.getBillerById()` (`payment-biller.gateway.ts:104-134`), which **queries `prisma.biller` directly** (bypassing `BillersService`) and **never passes `endpointConfig`/`protocol` to any adapter** because `PAYMENT_BILLER_ADAPTERS` is `[]` (`payments.module.ts:56-57`). |
| Inquiry validation & handoff contract | **INCOMPLETE / BYPASSED** | `PaymentsService.initiatePayment` (`payments.service.ts:1218-1276`) reads `billInquiry` via direct Prisma query in `DefaultPaymentBillerGateway.getBillInquiryById()`, **bypassing `BillInquiriesService.validateInquiryForPayment()`**, **never calling `BillInquiriesService.markInquiryConsumed()`**, skipping schema validation when `billInquiryId` is omitted, and only checking `billAmount <= inquiry.outstandingAmount` for `SOAP_XML`. |

---

### Flow C: Payment Processing and Wallet — **NOT VERIFIED (BROKEN IN REAL `AppModule`)**

#### Exact Actual Implementation Order (`PaymentsService.initiatePayment` + `executeInitiatedPaymentPipeline`)

Tracing `backend/src/modules/payment-processing/payments/payments.service.ts` lines `1082-1431` and `567-1026`:

1. **Role & Input Validation (`L1088-1100`):** Verifies `CUSTOMER`/`AGENT` role, normalizes `Idempotency-Key` (8–128 chars), parses `billerId`, optional `billInquiryId`, `billReference`, and positive `billAmount`.
2. **Idempotency Check (`L1103-1119`):** Queries `prisma.payment.findUnique({ where: { idempotencyKey } })`. Replays original payment if parameters match; throws `409 DUPLICATE_IDEMPOTENCY_KEY` on mismatch. *(Occurs BEFORE customer/biller validation.)*
3. **Initiator & Payer/Agent Resolution (`L1121-1198`):** Loads initiator via `UsersService.findById`, checks account status (`assertAccountEligibleForPayment`), resolves Mode 1 (agent wallet) vs Mode 2 (customer wallet + OTP via `assistedCustomerPhone`), resolves `payerWalletId` from `user.walletId` (does not call `WalletsService`).
4. **Biller Validation (`L1200-1215`):** Loads biller via `billerGateway.getBillerById()` (direct Prisma read), rejects missing (`404`) or `DISABLED` (`422 BILLER_DISABLED`).
5. **Optional BillInquiry Validation (`L1218-1276`):** If `billInquiryId` is supplied, checks existence, biller match, `billReference` match, ownership (`actor.userId` or `payerUser.id`), `ACTIVE` status, non-expiration, and `SOAP_XML` `billAmount <= outstandingAmount`. *(Does NOT mark inquiry `CONSUMED`; if `billInquiryId` is null, no `BillerServiceSchema` validation occurs.)*
6. **Fee & Commission Calculation (`L1279-1297`):** Calls `financialGateway.calculateFeeBreakdown()` -> `FeesService.calculateFeeBreakdown()`. Verifies `totalAmount === billAmount + serviceFee`.
7. **Persist `Payment` (`INITIATED`) + Initial `PaymentStateHistory` (+ OTP if Mode 2) (`L1306-1378`):** Commits `Payment` in `INITIATED` **BEFORE** running limit, fraud, or balance checks! *(Differs from audit checklist order: payment is persisted before limit/fraud validation and before wallet hold. If Mode 2 OTP is required, returns `202 Accepted` here and defers Steps 8–13 until `approveAgentPaymentOtp`.)*
8. **Fraud, Daily Tier Limit, and Velocity Checks (`L584-622`, `evaluateFraudAndLimits` `L452-525`):** Calls `FraudService` (throws `NotImplementedException`), falls back to unlocked `prisma.payment` 24h sum + `LimitsService.assertPaymentWithinLimits()` + unlocked 60s count. On failure, transitions `INITIATED -> REJECTED` and rethrows.
9. **Unlocked Balance Pre-Check + Wallet Hold (`L624-696`):** Inside `runInTransaction`:
   - Calls `financialGateway.computeWalletBalance()` -> `LedgerService.computeWalletBalance()` (unlocked read). If insufficient, transitions `INITIATED -> REJECTED`.
   - Calls `financialGateway.holdFunds()` -> **`DefaultPaymentFinancialGateway.holdFunds()` (`payment-financial.gateway.ts:127-136`) -> THROWS `501 NotImplementedException`!** Transaction rolls back; **real execution terminates here**, leaving `Payment` permanently stuck in `INITIATED`!
   - *(If `holdFunds` succeeded)*: transitions `INITIATED -> FUNDS_HELD` atomically with the hold.
10. **Transition to `SENT_TO_BILLER` (`L706-716`):** Separate transaction transitions `FUNDS_HELD -> SENT_TO_BILLER` before external I/O.
11. **Dispatch to External Biller (`L718-750`):** Calls `billerGateway.executePayment()` under 10s timeout guard -> **`DefaultPaymentBillerGateway.resolveAdapter()` (`payment-biller.gateway.ts:206-218`) searches empty `[]` -> THROWS `503 SERVICE_UNAVAILABLE`!** *(Further compounded by `classifyBillerError` misclassifying `DomainException` 503 as `TERMINAL_NON_RETRYABLE` -> `REJECTED`!)*
12. **Apply Outcome & Finalize/Release Hold (`L768-1026`):**
    - `PAID`: calls `financialGateway.settleHold()` (**throws `501 NotImplementedException`**) + transitions `SENT_TO_BILLER -> COMPLETED` in one transaction, then enqueues SMS/Push notifications (stub).
    - `ACCEPTED_ASYNC`: stores `externalTransactionReference`, stays `SENT_TO_BILLER`, returns `202`.
    - `REJECTED`: Tx1 transitions `SENT_TO_BILLER -> FAILED`; Tx2 calls `financialGateway.releaseHold()` (**throws `501 NotImplementedException`**) + transitions `FAILED -> REFUNDED` (caught at `L947-954`, leaving payment in `FAILED`).
    - `TIMEOUT`: transitions `SENT_TO_BILLER -> UNKNOWN`, sets `retryCount = 0, nextRetryAt = now + 1m`, keeps funds held, returns `202`.
13. **Audit & Notifications:** All `recordPaymentAudit` and `enqueuePaymentNotification` calls hit unimplemented supporting stubs and are logged and skipped.

**Verdict for Flow C:** **NOT VERIFIED** — Completely blocked at Steps 9, 11, and 12 in production `AppModule`. Passing unit and E2E tests in `payment-processing.e2e-spec.ts` only pass because both `PAYMENT_FINANCIAL_GATEWAY` and `PAYMENT_BILLER_ADAPTERS` are replaced with mocks.

---

### Flow D: Payment Failure and Refund — **NOT VERIFIED (BROKEN IN REAL `AppModule`)**

| Area | Status | Source Evidence & Findings |
| :--- | :--- | :--- |
| Biller refusal -> hold release (`UC-04`) | **BROKEN** | `PaymentsService.applyBillerExecutionOutcome` (`payments.service.ts:898-969`) transitions `SENT_TO_BILLER -> FAILED` (Tx1), then attempts `executeFailedHoldReleaseInternal` (`L1028-1080`) which calls `financialGateway.releaseHold()` -> **throws `501 NotImplementedException`**. The `catch` block (`L947-954`) retains `FAILED` status as designed for retry recovery (`POST /api/v1/payments/:id/release-hold`), which also fails with `501`. |
| `UNKNOWN` premature refund prevention | Implemented | `PaymentStateMachine` (`payment-state-machine.ts:26`) strictly allows `UNKNOWN -> COMPLETED | FAILED` (never `REFUNDED`). `RefundsService` (`refunds.service.ts:169-176`) requires `Payment.status === COMPLETED`. `DisputesService` (`disputes.service.ts:152-159`) requires `Payment.status === COMPLETED`. Confirmed sound. |
| Completed payment refund (`UC-06`, `BR-REF-01`) | **BROKEN** | `RefundsService.executeCompletedPaymentRefund` (`refunds.service.ts:120-412`): Step 1 creates `RefundTransaction` (`INITIATED`) for `payment.billAmount` only; Step 2 calls `billerGateway.notifyCancellation()` (**throws `503` because `PAYMENT_BILLER_ADAPTERS` is `[]`, silently caught at `L271-275` as `NOT_SENT`**); Step 3 calls `financialGateway.postCompletedPaymentRefund()` (**throws `501 NotImplementedException`**, marking `RefundTransaction` `FAILED` at `L393-399`). |
| Dispute approval + refund coordination | **BROKEN (deadlock bug)** | `DisputesService.approveDispute` (`disputes.service.ts:395-419`) commits `DisputeTicket = APPROVED` (Tx1), calls `refundsService.executeCompletedPaymentRefund`, catches `NotImplementedException`, and reverts `DisputeTicket = PENDING_SUPPORT_REVIEW` — **leaving the `FAILED` `RefundTransaction` with `@unique disputeTicketId` in DB**, making future re-approval impossible (DEF-06). |
| Duplicate refund prevention | **DEFECTIVE under concurrency** | `RefundsService` checks `tx.refundTransaction.findFirst({ where: { paymentId, status: { in: [INITIATED, COMPLETED] } } })` (`refunds.service.ts:178-192`) without locking the `Payment` row and without a DB unique constraint on `refund_transactions.payment_id` (DEF-05). |
| Ledger consistency (in `LedgerService` itself) | Implemented (unwired) | `LedgerService.releasePaymentHold` (`ledger.service.ts:1204-1294`) and `postCompletedPaymentRefund` (`ledger.service.ts:1302-1401`) enforce balanced double-entry postings, wallet row locks, and idempotency by `referenceNumber`, but are never invoked by `PaymentsModule`/`RefundsModule`. |

---

### Flow E: Payment History and Administration — **PARTIALLY VERIFIED**

| Area | Status | Source Evidence & Findings |
| :--- | :--- | :--- |
| Customer payment history | Implemented (DB E2E unexecuted) | `PaymentsController.listPayments` (`payments.controller.ts:72-79`) -> `PaymentsService.listPayments` (`payments.service.ts:1718-1769`). Scopes `CUSTOMER`/`AGENT` to `initiatedByUserId === userId OR payerWalletId === profile.walletId` (covering both self-initiated and Mode 2 agent-assisted payments). |
| Support payment lookup | Implemented (partial FR-20 gap) | `GET /api/v1/payments/reference/:paymentReference`, `GET /api/v1/payments/:id`, `GET /api/v1/payments?status=&billerId=&paymentReference=&billReference=` allow `SUPPORT` and `ADMIN` global lookup (`payments.service.ts:1658-1663, 1722-1723`). **Gap (DEF-15):** response includes `stateHistory`, `callbacks`, `agentApprovals`, `refundTransactions`, `disputeTicket`, but omits linked `journalTransactions` (`FR-20`/`US-25`). |
| Payment state transition history | Implemented | `GET /api/v1/payments/:id/history` (`payments.controller.ts:141-148`) returns append-only `PaymentStateHistory[]` ordered ascending by `changedAt, id`, written atomically inside every `transitionPaymentInTx()` (`payments.service.ts:440-449`). |
| Authorization boundaries | Implemented | Global `BearerAuthGuard` + `RolesGuard` plus service-level IDOR checks across `Users`, `Kyc`, `Wallets`, `BillInquiries`, `Payments`, `Refunds`, `Disputes`. Admin-only endpoints (`/limits`, `/ledger/daily-totals`, `/billers` mutations, `/fees` upsert) strictly enforced. |
| Audit logging | **NOT IMPLEMENTED** | All core modules call `AuditService.record(input, tx)` through `record*Audit` wrappers (`safe-audit.util.ts`, `safe-supporting.util.ts`, `payment-audit-notification.util.ts`), but `AuditService.record()` (`supporting/audit/audit.service.ts:17-24`) throws `NotImplementedException`. **Zero rows are written to `audit_logs`.** |

---

## E. Integration Defects

### DEF-01 — `DefaultPaymentFinancialGateway` stubs out all Ledger postings despite `LedgerService` being implemented
- **Severity:** **P0 (Blocker)**
- **Responsible Module:** `PaymentsModule` (`backend/src/modules/payment-processing/`) — coordinating with `LedgerModule` (`backend/src/modules/wallet-financial/`)
- **Exact File & Methods:** `backend/src/modules/payment-processing/common/payment-financial.gateway.ts` — `DefaultPaymentFinancialGateway.holdFunds` (L127-136), `settleHold` (L138-147), `releaseHold` (L149-158), `postCompletedPaymentRefund` (L160-169).
- **Actual Behavior:** All four methods return `Promise.reject(new NotImplementedException(...))`. Only `calculateFeeBreakdown()` and `computeWalletBalance()` delegate to `FeesService` and `LedgerService`.
- **Expected Behavior:** Each method must delegate atomically (passing `tx`) to `LedgerService.holdFundsForPayment()`, `LedgerService.settlePaymentHold()`, `LedgerService.releasePaymentHold()`, and `LedgerService.postCompletedPaymentRefund()` (`backend/src/modules/wallet-financial/ledger/ledger.service.ts:885-1401`) and return `{ journalReference }`.
- **Why Integration Is Incorrect:** Both modules are implemented and merged, yet the adapter bridging them was left as a pre-merge stub. Every live payment fails at funds reservation with HTTP `501`, leaving an orphaned `Payment` in `INITIATED`, and every completed-payment refund fails with HTTP `501`.
- **Recommended Correction:** Wire `DefaultPaymentFinancialGateway` to `LedgerService`:
  - `holdFunds(input, tx)` -> `this.ledgerService.holdFundsForPayment({ paymentId: input.paymentId, payerWalletId: input.payerWalletId, totalAmount: input.totalAmount, referenceNumber: `HOLD-${input.paymentReference}` }, tx)` and return `{ journalReference: res.journal.referenceNumber }`.
  - `settleHold(input, tx)` -> `this.ledgerService.settlePaymentHold({ ..., referenceNumber: `SETTLE-${input.paymentReference}`, commissionReferenceNumber: `COMM-${input.paymentReference}` }, tx)`.
  - `releaseHold(input, tx)` -> `this.ledgerService.releasePaymentHold({ ..., referenceNumber: `RELEASE-${input.paymentReference}` }, tx)`.
  - `postCompletedPaymentRefund(input, tx)` -> `this.ledgerService.postCompletedPaymentRefund({ refundTransactionId: input.refundTransactionId, recipientWalletId: input.payerWalletId, refundAmount: input.refundAmount, referenceNumber: `REFUND-${input.refundTransactionId.toString()}`, reason: input.reason }, tx)`.

---

### DEF-02 — `PaymentsModule` binds `PAYMENT_BILLER_ADAPTERS` to `[]` and `DefaultPaymentBillerGateway` bypasses `BillerAdapterFactory` & omits `BillerAdapterRequestContext`
- **Severity:** **P0 (Blocker)**
- **Responsible Module:** `PaymentsModule` (`backend/src/modules/payment-processing/`) — coordinating with `BillersModule` (`backend/src/modules/biller-management/`)
- **Exact File & Methods:**
  - `backend/src/modules/payment-processing/payments/payments.module.ts:55-62`
  - `backend/src/modules/payment-processing/common/payment-biller.gateway.ts` — `DefaultPaymentBillerGateway.constructor` (L97-102), `resolveAdapter` (L206-218), `executePayment` (L220-225), `queryPaymentStatus` (L227-234), `notifyCancellation` (L236-243).
- **Actual Behavior:**
  1. `PaymentsModule` registers `{ provide: PAYMENT_BILLER_ADAPTERS, useValue: [] }`.
  2. `DefaultPaymentBillerGateway` does not inject `BillerAdapterFactory` (already exported by `BillersModule` at `billers.module.ts:25`), only searches `this.adapters` (`[]`) by `billerCode` (ignoring protocol fallback), and always throws `503 SERVICE_UNAVAILABLE`.
  3. `executePayment`, `queryPaymentStatus`, and `notifyCancellation` omit the second `context?: BillerAdapterRequestContext` parameter (`{ billerCode, protocol, endpointConfig }`), so adapters cannot read `endpointConfig` (`mode: 'MOCK'`, `baseUrl`, `timeoutMs`, `mockBehavior`).
- **Expected Behavior:** `DefaultPaymentBillerGateway` should inject `BillerAdapterFactory`, resolve the concrete adapter by `{ code: biller.code, protocol: biller.protocol }`, and pass `{ billerCode: biller.code, protocol: biller.protocol, endpointConfig: biller.endpointConfig }` to `executePayment`, `queryPaymentStatus`, and `notifyCancellation`.
- **Why Integration Is Incorrect:** `PaymentsModule` already imports `BillersModule`, which exports `BillerAdapterFactory`, yet `PaymentsModule` hardcodes an empty adapter list and drops `endpointConfig` context required by all 4 concrete adapters (`electroco.adapter.ts:121`, `aquaco.adapter.ts:161`, `topupnet.adapter.ts:121`, `netco.adapter.ts:164`).
- **Recommended Correction:** Inject `BillerAdapterFactory` (and `BillersService` / `BillInquiriesService`) into `DefaultPaymentBillerGateway`, pass `BillerAdapterRequestContext` on all 3 adapter calls, and keep `PAYMENT_BILLER_ADAPTERS` only as an optional test override if needed.

---

### DEF-03 — `PaymentsService` bypasses `BillInquiriesService` and never transitions paid `BillInquiry` records to `CONSUMED`
- **Severity:** **P1 (High)**
- **Responsible Module:** `PaymentsModule` (`backend/src/modules/payment-processing/`) — coordinating with `BillInquiriesModule` (`backend/src/modules/biller-management/`)
- **Exact File & Methods:**
  - `backend/src/modules/payment-processing/payments/payments.service.ts:1218-1378` (`initiatePayment`)
  - `backend/src/modules/payment-processing/common/payment-biller.gateway.ts:168-204` (`getBillInquiryById`)
  - Contrast with `backend/src/modules/biller-management/bill-inquiries/bill-inquiries.service.ts:394-539` (`validateInquiryForPayment`, `markInquiryConsumed`).
- **Actual Behavior:** `PaymentsService.initiatePayment` reads `bill_inquiries` via Prisma directly in `DefaultPaymentBillerGateway`, never calls `BillInquiriesService.markInquiryConsumed(billInquiryId, tx)` when creating the payment, and never updates expired inquiries to `EXPIRED`. After payment succeeds, `bill_inquiries.status` remains `ACTIVE`. Attempting a second payment with the same `billInquiryId` fails with an unhandled `P2002` on `payments.bill_inquiry_id` (`payments.service.ts:1380-1401` only handles `P2002` for `idempotencyKey`), surfacing generic `DATABASE_CONFLICT` instead of domain `INVALID_STATE_TRANSITION`.
- **Expected Behavior:** Inside the payment-creation transaction, `PaymentsService` must validate and atomically consume the `BillInquiry` via `BillInquiriesService.markInquiryConsumed(billInquiryId, tx)` (supporting both customer-owned and agent-owned inquiries in UC-02 Mode 2).
- **Why Integration Is Incorrect:** Violates cross-module ownership (`BillInquiriesService` owns `bill_inquiries` lifecycle) and leaves inquiry state permanently out of sync with payment state.
- **Recommended Correction:** Delegate inquiry lookup/validation and consumption to `BillInquiriesService` (`validateInquiryForPayment` adjusted for optional `allowedRequesterUserIds` to support agent-assisted Mode 2 + `markInquiryConsumed(billInquiryId, tx)` inside the `Payment` creation transaction).

---

### DEF-04 — Concurrent payment race conditions: stuck `INITIATED` payments on insufficient funds & daily/velocity limit bypass
- **Severity:** **P1 (High)**
- **Responsible Module:** `PaymentsModule` (`backend/src/modules/payment-processing/`)
- **Exact File & Methods:** `backend/src/modules/payment-processing/payments/payments.service.ts` — `evaluateFraudAndLimits` (L452-525) and `executeInitiatedPaymentPipeline` (L624-696).
- **Actual Behavior:**
  1. **Stuck `INITIATED` Payment on Race:** At `L626-670`, `computeWalletBalance` reads the balance **without acquiring a wallet lock (`FOR UPDATE`)**. When two concurrent payments for the same wallet both pass `L632`, `LedgerService.holdFundsForPayment` (once wired) will serialize them via `lockWalletsForUpdate` (`ledger.service.ts:595`) — preventing a negative balance — and throw `DomainException(INSUFFICIENT_FUNDS)` for the losing request. However, because `L661` is inside `runInTransaction` with no catch/transition handler, the transaction rolls back and **the losing `Payment` stays permanently in `INITIATED`** instead of transitioning to `REJECTED` (violating `US-13` / `UC-01` Exception `6a`).
  2. **24h Daily Limit & 60s Velocity Bypass:** `evaluateFraudAndLimits` (`L479-524`) runs **outside any transaction or row lock**. Two concurrent requests from a `BASIC` user (limit 5,000 EGP/day) for 4,000 EGP each both observe `rolling24hTotal = 0.00`, both pass `LimitsService.assertPaymentWithinLimits()`, and both proceed to settle 8,000 EGP in one day. Similarly, >5 concurrent requests within 60s can bypass the velocity threshold.
- **Expected Behavior:** Acquire the payer wallet lock (`LedgerService.lockWalletsForUpdate`) before evaluating the rolling 24h limit, velocity count, and available balance + hold inside a single atomic transaction (or catch `INSUFFICIENT_FUNDS` from `holdFunds()` and transition the payment `INITIATED -> REJECTED` in a dedicated transaction).
- **Why Integration Is Incorrect:** Fails `FR-18`, `US-13`, `UC-01` Exception `6a`, and `NFR-CORR-01` under concurrent requests.
- **Recommended Correction:** Combine wallet row lock (`FOR UPDATE`), limit/velocity check, funds hold, and `INITIATED -> FUNDS_HELD` transition inside a single transaction, and explicitly transition `INITIATED -> REJECTED` whenever `LIMIT_EXCEEDED`, `VELOCITY_BLOCKED`, or `INSUFFICIENT_FUNDS` occurs.

---

### DEF-05 — Concurrent completed-payment refunds can double-credit a customer wallet
- **Severity:** **P1 (High)**
- **Responsible Module:** `RefundsModule` (`backend/src/modules/payment-processing/`) + Prisma schema (`backend/prisma/schema.prisma`)
- **Exact File & Methods:**
  - `backend/src/modules/payment-processing/refunds/refunds.service.ts:155-250` (`executeCompletedPaymentRefund`)
  - `backend/prisma/schema.prisma:593-610` (`RefundTransaction` model)
- **Actual Behavior:** `executeCompletedPaymentRefund` checks `tx.refundTransaction.findFirst({ where: { paymentId, status: { in: [INITIATED, COMPLETED] } } })` (`L178-192`) and inserts a new `RefundTransaction` (`L238-247`) without locking the `Payment` row (`SELECT ... FOR UPDATE`) and without a database partial unique index on `(payment_id) WHERE status IN ('INITIATED', 'COMPLETED')`. Two concurrent `POST /api/v1/refunds` requests for the same `paymentId` (with `disputeTicketId: null`) both observe `existingRefund === null`, create two `RefundTransaction` rows with distinct IDs, and (once DEF-01 is fixed) both credit `billAmount` to the customer wallet.
- **Expected Behavior:** At most one active (`INITIATED` or `COMPLETED`) refund may ever exist per `COMPLETED` payment, enforced both by row locking (`SELECT id FROM payments WHERE id = $1 FOR UPDATE`) and a PostgreSQL partial unique index.
- **Why Integration Is Incorrect:** Directly violates `NFR-CORR-01` and `BR-REF-01` (duplicate financial credit risk).
- **Recommended Correction:** Lock the `payments` row with `FOR UPDATE` inside Step 1's transaction and add a PostgreSQL partial unique index on `refund_transactions(payment_id) WHERE status IN ('INITIATED', 'COMPLETED')` (or derive the ledger refund `referenceNumber` deterministically from `paymentId`, e.g., `REFUND-PAY-<paymentId>`, so `LedgerService` also rejects any second refund posting).

---

### DEF-06 — Failed refund on an approved dispute permanently deadlocks dispute re-approval
- **Severity:** **P1 (High)**
- **Responsible Module:** `DisputesModule` & `RefundsModule` (`backend/src/modules/payment-processing/`)
- **Exact File & Methods:**
  - `backend/src/modules/payment-processing/refunds/refunds.service.ts:229-247, 392-401`
  - `backend/src/modules/payment-processing/disputes/disputes.service.ts:395-419` (`approveDispute`)
  - `backend/prisma/schema.prisma:596` (`disputeTicketId BigInt? @unique`)
- **Actual Behavior:**
  1. `DisputesService.approveDispute` commits `DisputeTicket.status = APPROVED`, then calls `RefundsService.executeCompletedPaymentRefund`.
  2. `RefundsService` creates a `RefundTransaction` with `disputeTicketId = ticket.id` (`@unique` in DB).
  3. When `financialGateway.postCompletedPaymentRefund` throws `NotImplementedException` (or any transient failure), `RefundsService` catches it and updates the `RefundTransaction` to `status = FAILED` while keeping `disputeTicketId = ticket.id`.
  4. `DisputesService` catches `NotImplementedException` and resets `DisputeTicket` back to `PENDING_SUPPORT_REVIEW`.
  5. On any subsequent retry of `PATCH /api/v1/disputes/:id/approve`, `RefundsService` (`L229`) sees `ticket.refundTransaction !== null` and permanently fails with `409 CONFLICT` (and DB unique constraint on `dispute_ticket_id` blocks creating a second `RefundTransaction`).
  6. Furthermore, if `executeCompletedPaymentRefund` fails with any non-`NotImplementedException` error (e.g., biller cancellation timeout or DB error), `DisputeTicket` stays `APPROVED` with a `FAILED` refund and no retry workflow exists.
- **Expected Behavior:** Either create/update the `RefundTransaction` idempotently (reusing a `FAILED` refund record for retry instead of inserting a duplicate row) or do not leave a `FAILED` row holding the unique `disputeTicketId` without a supported retry path.
- **Why Integration Is Incorrect:** Cross-service transaction split between `DisputesService` and `RefundsService` leaves inconsistent state on failure and breaks dispute recovery.
- **Recommended Correction:** Allow `RefundsService.executeCompletedPaymentRefund` to transition an existing `FAILED` `RefundTransaction` (linked to the same `disputeTicketId` / `paymentId`) back to `INITIATED` on authorized retry, or perform the `DisputeTicket` approval atomically with refund posting after biller cancellation succeeds.

---

### DEF-07 — `@Public()` biller callback endpoint trusts client-supplied `signatureValid` boolean
- **Severity:** **P1 (High — Security & Financial Integrity)**
- **Responsible Module:** `PaymentsModule` (`backend/src/modules/payment-processing/`)
- **Exact File & Methods:**
  - `backend/src/modules/payment-processing/common/payment-callback-signature.verifier.ts:29-32` (`DefaultPaymentCallbackSignatureVerifier.verify`)
  - `backend/src/modules/payment-processing/payments/payments.controller.ts:93-123` (`receiveBillerCallback`)
- **Actual Behavior:** `POST /api/v1/payments/callbacks/:billerCode` is decorated with `@Public()` (bypassing `BearerAuthGuard`), and `DefaultPaymentCallbackSignatureVerifier.verify()` returns `input.dto.signatureValid === true` — blindly trusting a JSON field sent by the HTTP caller.
- **Expected Behavior:** Webhook authenticity must be verified cryptographically server-side (e.g., HMAC-SHA256 over raw payload using a biller-configured secret / env key) using constant-time comparison, never trusting a client-supplied boolean (`FR-14`, `BR-BIL-04`, `NFR-SEC-01`).
- **Why Integration Is Incorrect:** Once `PaymentsModule` is wired to `LedgerService` (DEF-01), any unauthenticated caller can forge `PAID` or `FAILED` callbacks for `SENT_TO_BILLER`/`UNKNOWN` payments by sending `"signatureValid": true`, causing unauthorized fund settlement or premature hold release. *(Note: `OQ-03` documents that provider signing details were open; this must be resolved before exposing webhooks outside isolated tests.)*
- **Recommended Correction:** Implement HMAC signature verification in `DefaultPaymentCallbackSignatureVerifier` using a biller webhook secret (from env/config) and signature header, rejecting requests when no valid server-verified signature is present.

---

### DEF-08 — Upstream biller HTTP 5xx & `BillerIntegrationException` errors are misclassified as terminal `REJECTED` instead of `UNKNOWN` (`TIMEOUT`)
- **Severity:** **P1 (High — Financial Correctness)**
- **Responsible Module:** `PaymentsModule` (`backend/src/modules/payment-processing/`) & `BillersModule` (`backend/src/modules/biller-management/`)
- **Exact File & Methods:**
  - `backend/src/modules/payment-processing/payments/policies/payment-retry.policy.ts:69-116` (`classifyBillerError`)
  - `backend/src/modules/biller-management/billers/adapters/electroco.adapter.ts:161-166`
  - `backend/src/modules/biller-management/billers/adapters/topupnet.adapter.ts:161-166`
  - `backend/src/modules/biller-management/billers/adapters/aquaco.adapter.ts:205-213`
- **Actual Behavior:**
  1. `classifyBillerError()` checks `candidate.status` and `candidate.statusCode` (`L104-109`), which are **`undefined` on NestJS `HttpException` subclasses** (`BillerIntegrationException` and `DomainException` expose HTTP status via `.getStatus()`). It also omits `BillerIntegrationErrorCode.BILLER_UNAVAILABLE` from `TRANSIENT_ERROR_CODES` (`L21-32`). Thus, a thrown `BillerIntegrationException(BILLER_UNAVAILABLE, ..., 502/503)` is misclassified as `TERMINAL_NON_RETRYABLE` -> `REJECTED`!
  2. In `ElectroCoAdapter.executePayment` (`L161-166`), `TopUpNetAdapter.executePayment` (`L161-166`), and `AquaCoAdapter.executePayment` (`L205-213`), HTTP 5xx responses (e.g., `502`/`503`/`504`) return `{ outcome: 'REJECTED' }` instead of `{ outcome: 'TIMEOUT' }`.
- **Expected Behavior:** Network drops (`BILLER_UNAVAILABLE`) and upstream 5xx gateway errors (`502`/`503`/`504`) during `executePayment` have indeterminate biller-side outcome and must be classified as `TRANSIENT_RETRYABLE` -> `TIMEOUT` -> `UNKNOWN` (keeping funds held until re-query or reconciliation per `UC-05` / Strict Rule 2.5), NOT `REJECTED` (which auto-releases funds and risks paying the biller without charging the customer!).
- **Why Integration Is Incorrect:** Contract mismatch between `BillersModule` exception/response semantics and `PaymentsModule` retry classification.
- **Recommended Correction:** Update `classifyBillerError()` to inspect `error instanceof HttpException ? error.getStatus() : ...` and include `'BILLER_UNAVAILABLE'` in `TRANSIENT_ERROR_CODES`; update biller adapters' `executePayment()` to return `{ outcome: 'TIMEOUT' }` on HTTP 502/503/504 (and malformed/dropped responses after POST).

---

### DEF-09 — Direct cross-module Prisma access & unused module imports violate modular monolith boundaries
- **Severity:** **P2 (Medium)**
- **Responsible Modules:** `PaymentsModule`, `RefundsModule`, `FeesModule`, `UsersModule`, `WalletsModule`
- **Exact Files & Methods:**
  - `payments.module.ts:39,41-42` + `payments.service.ts:1553,1629,1999,2190,2297`: Imports `WalletsModule`, `BillersModule`, `BillInquiriesModule`, never injects their services, and queries `prisma.wallet.findUnique` directly 4 times.
  - `payment-biller.gateway.ts:104-204`: Directly queries `prisma.biller` and `prisma.billInquiry` instead of delegating to `BillersService` and `BillInquiriesService`.
  - `fees.service.ts:117,358-361`: Injects `BillersService` in constructor and never calls it; queries `tx.biller.findUnique` directly.
  - `users.service.ts:166-210`: `ensureWalletWithLedgerAccounts()` directly creates `wallets` and `ledger_accounts` rows, duplicating account code and normal-side logic from `LedgerService.getWalletLedgerAccounts()` (`ledger.service.ts:284-308`).
  - `refunds.module.ts:15-16`: Imports `LedgerModule` and `BillersModule` without injecting either service in `RefundsService`.
  - `wallets.service.ts:962-973`: Queries `prisma.ledgerEntry.aggregate` directly instead of calling a summary method on `LedgerService`.
- **Actual Behavior:** Modules bypass exported service contracts and reach directly into peer-owned Prisma tables.
- **Expected Behavior:** Cross-module reads/writes must go through exported service contracts per `docs/backend/MODULE_DEPENDENCY_MAP.md` §2.
- **Why Integration Is Incorrect:** Duplicates invariants (e.g., wallet ledger account creation, biller status checks, inquiry expiry checks) and hides missing service contracts.
- **Recommended Correction:** Inject `BillersService` & `BillInquiriesService` into `DefaultPaymentBillerGateway`; expose `WalletsService.getWalletOwnerUserId(walletId)` (or `getWalletById`) for `PaymentsService`; call `billersService.findById` in `FeesService`; remove unused imports from `RefundsModule`; extract a shared wallet/ledger initialization contract if desired (note: avoid circular `UsersModule -> WalletsModule -> UsersModule` by placing account initialization in `LedgerModule`, which does NOT depend on `UsersModule`).

---

### DEF-10 — `PaymentsService` skips `BillerServiceSchema` validation without `billInquiryId` and skips amount validation on non-`SOAP_XML` inquiries
- **Severity:** **P2 (Medium)**
- **Responsible Module:** `PaymentsModule` (`backend/src/modules/payment-processing/`) — coordinating with `BillersModule`
- **Exact File & Methods:** `backend/src/modules/payment-processing/payments/payments.service.ts:1098, 1218-1276`; `backend/src/modules/payment-processing/payments/dto/payment.dto.ts:32-60`.
- **Actual Behavior:**
  1. `InitiatePaymentDto.billInquiryId` is optional (`payment.dto.ts:33-38`). When omitted, `PaymentsService` accepts any 1–128 char `billReference` without validating against the biller's `BillerServiceSchema` rules (`BillerSchemaValidationService`).
  2. When `billInquiryId` IS provided, `PaymentsService` only enforces `billAmount <= inquiry.outstandingAmount` when `biller.protocol === BillerProtocol.SOAP_XML` (`payments.service.ts:1266-1275`). For `REST_SYNC`, `REST_ASYNC`, and `BATCH_CSV` billers, a client can inquire a 350.00 EGP bill and submit `billAmount: "10.00"` or `"9000.00"` against that `billInquiryId`.
- **Expected Behavior:** Either require a valid `billInquiryId` for billers whose schemas mandate inquiry parameters, or validate submitted biller parameters against `BillerSchemaValidationService`; and validate `billAmount` against `inquiry.outstandingAmount` according to biller rules.
- **Why Integration Is Incorrect:** Bypasses the Biller Catalog's dynamic schema validation contract (`FR-07`, `FR-08`).
- **Recommended Correction:** Validate biller parameters via `BillerSchemaValidationService` when `billInquiryId` is omitted (or require `billInquiryId` for inquiry-based billers), and clarify/enforce exact vs partial payment rules against `inquiry.outstandingAmount` across all protocols.

---

### DEF-11 — `approveAgentPaymentOtp` leaves payment stuck in `INITIATED` if biller is disabled after OTP creation
- **Severity:** **P2 (Medium)**
- **Responsible Module:** `PaymentsModule` (`backend/src/modules/payment-processing/`)
- **Exact File & Methods:** `backend/src/modules/payment-processing/payments/payments.service.ts:1533-1551`.
- **Actual Behavior:** `approveAgentPaymentOtp()` marks `AgentPaymentApproval.status = VERIFIED` in a committed transaction (`L1533-1542`), then checks `biller.status !== BillerStatus.ACTIVE` (`L1544-1551`) and throws `422 BILLER_DISABLED` without transitioning the `Payment` from `INITIATED` to `REJECTED`. Because `latestApproval.status` is now `VERIFIED` (not `PENDING`), the payment can neither be retried nor rejected and remains permanently stuck in `INITIATED`.
- **Expected Behavior:** Check biller active status before verifying OTP (or atomically transition `INITIATED -> REJECTED` when the biller is disabled).
- **Why Integration Is Incorrect:** Violates payment lifecycle completeness (`FR-06`, `FR-11`).
- **Recommended Correction:** Validate biller status before committing `ApprovalStatus.VERIFIED`, and transition `Payment` to `REJECTED` with reason `"Biller disabled prior to OTP verification"` if inactive.

---

### DEF-12 — `BillInquiriesService` edge cases: `0.00` outstanding bill crashes `FeesService`, missing `FeeConfiguration` returns `404`, and `MANUALLY_BLOCKED` users are not rejected
- **Severity:** **P2 (Medium)**
- **Responsible Modules:** `BillInquiriesModule` (`backend/src/modules/biller-management/`) & `FeesModule` (`backend/src/modules/wallet-financial/`)
- **Exact File & Methods:**
  - `backend/src/modules/biller-management/bill-inquiries/bill-inquiries.service.ts:150-237, 570-611`
  - `backend/src/modules/wallet-financial/fees/fees.service.ts:248-254, 305-311`
  - `backend/src/modules/identity-administration/auth/auth.service.ts:148-154`
- **Actual Behavior:**
  1. `validateInquiryResult()` (`biller-adapter.helpers.ts:161`) and DB CHECK `bill_inquiries_amounts_chk` (`migration.sql:862`) allow `outstandingAmount = "0.00"`, but `BillInquiriesService.inquireBill()` immediately passes `"0.00"` to `FeesService.calculateFeeBreakdown()`, which throws `400 VALIDATION_ERROR ("billAmount must be strictly greater than 0.00 EGP")` (`fees.service.ts:305-311`).
  2. If an admin creates a biller via `POST /api/v1/billers` before configuring its fee via `PUT /api/v1/fees`, `inquireBill()` fails with `404 RESOURCE_NOT_FOUND` from `FeesService.getActiveFeeConfiguration()`.
  3. `inquireBill()` never checks `UsersService.findById()` for `AccountStatus.MANUALLY_BLOCKED` (and `AuthService.verifyAccessToken` permits `MANUALLY_BLOCKED`).
- **Expected Behavior:** Zero-balance inquiries should record `feeAmount = "0.00"` without calling fee calculation; missing fee configurations should return a clear configuration error (or be prevented on biller activation); `MANUALLY_BLOCKED` users should be rejected consistently.
- **Why Integration Is Incorrect:** Contract mismatch between `BillInquiriesService` (accepts `>= 0`) and `FeesService` (requires `> 0`), masked because `biller-management.e2e-spec.ts` mocked `FeesService`.
- **Recommended Correction:** In `BillInquiriesService.resolveFeePreview`, short-circuit to `'0.00'` when `new Prisma.Decimal(outstandingAmount).eq(0)`; inject `UsersService` (or enforce via guard/policy) to reject `MANUALLY_BLOCKED` accounts if required by security policy.

---

### DEF-13 — `RefundsService` and `DisputesService` pass `userId` as SMS `destination` instead of `phoneNumber`
- **Severity:** **P2 (Medium)**
- **Responsible Modules:** `RefundsModule` & `DisputesModule` (`backend/src/modules/payment-processing/`)
- **Exact File & Methods:**
  - `backend/src/modules/payment-processing/refunds/refunds.service.ts:403-409`
  - `backend/src/modules/payment-processing/disputes/disputes.service.ts:523-529`
- **Actual Behavior:** Both services invoke `enqueuePaymentNotification` with `channel: NotificationChannel.SMS` and `destination: payment.payerUserId.toString()` / `destination: rejected.requestedByUserId.toString()` (numeric BigInt IDs like `"42"`), unlike `WalletsService` (`wallets.service.ts:626`) and `PaymentsService` (`payments.service.ts:555`) which correctly pass `user.phoneNumber`.
- **Expected Behavior:** SMS notifications must pass the recipient's registered `phoneNumber` (resolved via `UsersService.findById()`).
- **Why Integration Is Incorrect:** Will fail SMS delivery as soon as `NotificationsService` is implemented.
- **Recommended Correction:** Inject `UsersService` into `RefundsService` and `DisputesService` (or include `payerPhoneNumber` in `InternalPaymentWorkflowContext`) and pass `phoneNumber` as the SMS `destination`.

---

### DEF-14 — Unimplemented Supporting Modules (`Audit`, `Fraud`, `Notifications`, `Promotions`) & `Reconciliation` Degrade Core Flows
- **Severity:** **P2 (Expected Unimplemented Scaffolds — Tracked Impact)**
- **Responsible Modules:** `supporting/*`, `wallet-financial/reconciliation/`
- **Exact Files:** `audit.service.ts:17-33`, `fraud.service.ts:24-37`, `notifications.service.ts:17-30`, `promotions.service.ts:22-38`, `reconciliation.service.ts:24-34`.
- **Actual Behavior:** All methods throw `NotImplementedException`. Core modules wrap calls in try/catch fallbacks (`recordIdentityAudit`, `recordFinancialAudit`, `recordBillerAudit`, `recordPaymentAudit`, `enqueueFinancialNotification`, `enqueuePaymentNotification`, `FeesService.resolveActivePromotion`, `PaymentsService.evaluateFraudAndLimits`).
- **Concrete Impact on Core Flows:**
  - **Audit (`FR-25`, `NFR-AUD-01`):** Zero rows are persisted in `audit_logs` for any user, KYC, wallet, ledger, biller, payment, dispute, or refund action.
  - **Fraud (`FR-19`, `UC-09`):** 6th payment in 60s is rejected by `PaymentsService` fallback, but `users.status = VELOCITY_BLOCKED` and `velocityBlockedUntil` (10-minute lock) are never persisted.
  - **Notifications (`FR-22`, `FR-23`):** Zero rows are persisted in `notifications`/`outbox_events`.
  - **Promotions (`FR-16`, `US-31`):** `FeesService` reads `promotions` directly via Prisma fallback, so promo override calculation works if rows exist in DB, but no API exists to configure promotions.
  - **Reconciliation (`FR-26`, `UC-07`):** Exhausted `UNKNOWN` payments and `BATCH_CSV` (`NetCo`) payments have no settlement resolution job.

---

### DEF-15 — Support payment lookup omits linked ledger journal records (`FR-20` / `US-25`)
- **Severity:** **P3 (Low)**
- **Responsible Module:** `PaymentsModule` (`backend/src/modules/payment-processing/`)
- **Exact File & Methods:** `backend/src/modules/payment-processing/payments/payments.service.ts:114-128` (`PAYMENT_DETAIL_INCLUDE`), `170-249` (`mapPaymentToDto`).
- **Actual Behavior:** `GET /api/v1/payments/:id` and `GET /api/v1/payments/reference/:paymentReference` return `stateHistory`, `callbacks`, `agentApprovals`, `refundTransactions`, and `disputeTicket`, but omit linked `journalTransactions` (which `FR-20` specifies for support inspection).
- **Expected Behavior:** Include summarized `journalTransactions` (or expose a `LedgerService.listJournalsByPaymentId()` contract) on support payment lookups.
- **Recommended Correction:** Add a read-only `LedgerService.listJournalsForPayment(paymentId)` method and include it in support payment detail responses.

---

### Data Precision & Serialization Verification (Non-Defect Check)
- **Exact Decimals (`NFR-NUM-01`, `DEC-01`):** Confirmed **CORRECT** across all core services (`LimitsService`, `WalletsService`, `LedgerService`, `FeesService`, `BillInquiriesService`, `PaymentsService`, `RefundsService`). All arithmetic uses `Prisma.Decimal` + `toMoneyString()` / `sumMoneyAmounts()` / `applyPercentagePoints()` (`serialization.util.ts:80-114`) with `ROUND_HALF_UP` to 2 decimal places; zero IEEE 754 floating-point math was found in financial calculations.
- **BigInt & Decimal Serialization:** `ApiResponseInterceptor` (`api-response.interceptor.ts:51-80`) recursively applies `serializeApiValue()` (`serialization.util.ts:38-72`), safely converting `bigint` -> base-10 string, `Date` -> ISO-8601 UTC string, and `Prisma.Decimal` -> string. *Minor risk to watch:* `serializeApiValue()` calls `value.toString()` on raw `Prisma.Decimal` instances (which drops trailing `.00`, e.g., `"350"` instead of `"350.00"`), so all services must continue formatting amounts with `toMoneyString()` in DTO mappers (currently done consistently).
- **Consistent API Envelopes:** `configureApp()` (`app.setup.ts:15-26`) registers `ApiResponseInterceptor`, `SafeHttpExceptionFilter`, and `createAppValidationPipe()` globally for both production and E2E suites.

---

## F. Integration Testing Verification & Missing Integration Tests

### 1. Executed Commands & Observed Results

| Command (from `backend/package.json`) | Result | Details |
| :--- | :--- | :--- |
| `npm run db:validate` | **PASSED** (exit 0) | `prisma/schema.prisma` valid. |
| `npm run typecheck` | **PASSED** (exit 0) | `tsc --noEmit` succeeded cleanly. |
| `npm run lint` | **PASSED** (exit 0) | ESLint passed with 0 errors/warnings. |
| `npm test` | **PASSED** (exit 0) | **32 test files passed, 177 tests passed** (includes `app.module.spec.ts` DI graph compilation check). |
| `npm run test:e2e` | **FAILED** (exit 1 — local PostgreSQL not running) | 2 passed (`GET /` and `404` envelope in `app.e2e-spec.ts`), 2 failed (`GET /health/db` returned `503`, `prisma.$queryRaw` failed), 37 skipped across `identity-admin`, `biller-management`, `wallet-financial`, and `payment-processing` E2E specs because `beforeAll` DB seeding could not connect to PostgreSQL. **Therefore, live PostgreSQL E2E behavior could not be verified locally in this audit environment (`INSUFFICIENT DATA TO VERIFY` live DB E2E runtime).** |

### 2. Audit of Existing Test Suites

| Test Suite | What It Actually Verifies | Cross-Module Integration Blind Spots |
| :--- | :--- | :--- |
| `src/app.module.spec.ts` | NestJS DI resolves all 20 services + `TOKEN_VERIFIER` with zero circular dependencies. | Only checks instantiation; does not invoke any method (so `NotImplementedException` stubs and `PAYMENT_BILLER_ADAPTERS: []` pass undetected). |
| Unit tests (`*.spec.ts`, 31 files) | Isolated domain logic (state machine, fee formulas, KYC policy, schema regex, retry backoff, mocked service branches). | Every service unit test mocks Prisma and all peer services. Zero cross-module execution. |
| `test/identity-admin.e2e-spec.ts` | Real `AppModule` HTTP flows for registration, login, KYC review, limits, manual block, soft delete. | Does not test how KYC upgrade or manual block affects real `PaymentsModule` or `WalletsModule`. |
| `test/wallet-financial.e2e-spec.ts` | Real `AppModule` HTTP flows for wallet balances, card/agent top-ups, fees, daily totals, DB immutability triggers, and **direct calls** to `LedgerService` payment/refund contracts. | Never calls `POST /api/v1/payments` or `POST /api/v1/refunds`; therefore never uncovered `DefaultPaymentFinancialGateway` stubs. |
| `test/biller-management.e2e-spec.ts` | Real `AppModule` HTTP flows for biller CRUD, schemas, and inquiries with mock adapters. | **Overrides `FeesService` with `mockFeesService` (`L58-77`)**; never tests `BillInquiriesService -> FeesService` or `BillInquiriesService -> PaymentsService`. |
| `test/payment-processing.e2e-spec.ts` | Real HTTP routing, auth, idempotency, state history, OTP, callbacks, retries, disputes, refunds against DB. | **Overrides `PAYMENT_FINANCIAL_GATEWAY` with an in-memory `Map` (`L96-164, 247-248`) and overrides `PAYMENT_BILLER_ADAPTERS` with 3 inline fakes (`L166-231, 249-250`)**; seeds billers/inquiries via Prisma directly. Completely masks DEF-01, DEF-02, DEF-03, DEF-08, DEF-10, and DEF-12. |

### 3. Missing Integration Tests

To genuinely prove core module integration, the following **unmocked** cross-module tests (real `AppModule` + real PostgreSQL + real `LedgerService`, `FeesService`, `WalletsService`, `BillersService`, `BillInquiriesService`, `BillerAdapterFactory` with `mode: 'MOCK'` biller configs) are missing:

1. **End-to-End Customer Bill Payment Happy Path (`UC-01`):**
   - *Participating Modules:* `UsersModule`, `AuthModule`, `WalletsModule`, `LedgerModule`, `BillersModule`, `FeesModule`, `BillInquiriesModule`, `PaymentsModule`, `LimitsModule`.
   - *Scenario:* Register customer -> Card top-up (`1000.00`) -> Admin creates `ELECTROCO` biller (`mode: 'MOCK'`) + Fixed fee (`2.50`) -> Customer executes `POST /api/v1/bill-inquiries` (`350.00` + `2.50` = `352.50`) -> Customer executes `POST /api/v1/payments` with `billInquiryId` -> Assert: `Payment.status = COMPLETED`, `BillInquiry.status = CONSUMED`, real `LedgerEntry` rows posted (`PAYMENT_HOLD` + `PAYMENT_SETTLEMENT`), `GET /api/v1/wallets/me` shows `availableBalance = "647.50"` and `heldBalance = "0.00"`, `GET /api/v1/ledger/daily-totals` balances (`balanced: true`) with `totalFeesEarned >= 2.50`.
2. **KYC Tier Upgrade -> Daily Limit Unlock Integration (`FR-02`, `FR-18`, `US-02`, `US-03`, `US-23`):**
   - *Participating Modules:* `UsersModule`, `KycModule`, `LimitsModule`, `WalletsModule`, `LedgerModule`, `PaymentsModule`.
   - *Scenario:* `BASIC` customer attempts payment exceeding `5000.00` EGP/24h -> rejected (`422 LIMIT_EXCEEDED`, `Payment.status = REJECTED`, zero ledger hold) -> Customer submits KYC -> Admin approves KYC (`VERIFIED`) -> Customer retries same payment -> succeeds (`COMPLETED`).
3. **Biller Refusal -> Automatic Real Ledger Hold Release (`UC-04`):**
   - *Participating Modules:* `WalletsModule`, `LedgerModule`, `BillersModule` (`AquaCoAdapter` with `mockBehavior: 'REJECT'`), `PaymentsModule`.
   - *Scenario:* Customer with `500.00` pays `350.00` + `2.50` -> `PAYMENT_HOLD` posted -> AquaCo rejects -> `PAYMENT_HOLD_RELEASE` posted -> `Payment.status = REFUNDED`, wallet restored to exact `availableBalance = "500.00"`, `heldBalance = "0.00"`.
4. **Biller Timeout -> `UNKNOWN` Hold Retention -> Re-Query Settlement (`UC-05`):**
   - *Participating Modules:* `WalletsModule`, `LedgerModule`, `BillersModule` (`mockBehavior: 'TIMEOUT'` then `'SUCCESS'`), `PaymentsModule`.
   - *Scenario:* Initial payment times out -> `202 Accepted`, `Payment.status = UNKNOWN`, `heldBalance = "352.50"`, `availableBalance` reduced -> Attempt refund via `POST /api/v1/refunds` -> rejected `409` -> Re-query resolves `PAID` -> `PAYMENT_SETTLEMENT` posted, `heldBalance = "0.00"`, `Payment.status = COMPLETED`.
5. **Async Webhook Callback (`TopUpNetAdapter`) -> Real Settlement & Duplicate Callback Ignored (`FR-14`, `US-19`):**
   - *Participating Modules:* `BillersModule`, `FeesModule` (percentage fee), `WalletsModule`, `LedgerModule`, `PaymentsModule`.
   - *Scenario:* Payment returns `202` (`SENT_TO_BILLER`, funds held in real ledger) -> Valid webhook callback settles hold + credits fee revenue -> Duplicate `externalEventId` returns `DUPLICATE_IGNORED` with zero additional ledger entries.
6. **Agent Mode 1 & Mode 2 (OTP) -> Real 40% Commission Credit (`UC-02`, `FR-17`):**
   - *Participating Modules:* `UsersModule`, `WalletsModule`, `LedgerModule`, `FeesModule`, `BillersModule`, `PaymentsModule`.
   - *Scenario:* Agent pays from agent wallet (Mode 1) and customer wallet with OTP (Mode 2) -> Assert real `AGENT_COMMISSION` ledger entry credits 40% of fee to agent wallet and `GET /api/v1/wallets/agent/summary` reflects exact commission totals.
7. **Completed Payment Dispute & Bill-Only Refund -> Real Ledger Credit & Fee/Commission Retention (`UC-06`, `BR-REF-01`):**
   - *Participating Modules:* `PaymentsModule`, `DisputesModule`, `RefundsModule`, `BillersModule`, `WalletsModule`, `LedgerModule`.
   - *Scenario:* Customer opens dispute on `COMPLETED` agent-assisted payment -> Support approves -> `RefundTransaction` transitions to `COMPLETED`, `DISPUTE_REFUND` ledger journal credits **only `billAmount`** to customer wallet, agent wallet retains 100% of commission, original `Payment.status` remains `COMPLETED`.
8. **Real Concurrency Stress Tests (`NFR-CORR-01`, `US-13`, DEF-04, DEF-05):**
   - *Participating Modules:* `WalletsModule`, `LedgerModule`, `LimitsModule`, `PaymentsModule`, `RefundsModule`.
   - *Scenarios:*
     - Two simultaneous `POST /api/v1/payments` with distinct `Idempotency-Key`s against a wallet with balance sufficient for only one -> Assert exactly 1 `COMPLETED`, 1 `REJECTED` (NOT stuck in `INITIATED`), `availableBalance >= 0.00`, `heldBalance === 0.00`.
     - Two simultaneous `POST /api/v1/payments` with identical `Idempotency-Key` -> Assert single payment & single ledger debit.
     - Two simultaneous `POST /api/v1/payments` each within single limit but combined exceeding `BASIC` 5,000 EGP daily limit -> Assert exactly 1 succeeds and 1 is `REJECTED` with `LIMIT_EXCEEDED`.
     - Two simultaneous `POST /api/v1/refunds` for the same `COMPLETED` payment -> Assert exactly 1 `COMPLETED` refund and 1 `409 CONFLICT` (zero double credit).
9. **Bill Inquiry + Live `FeesService` Integration (`FR-08`, `FR-16`, `BR-FEE-04`):**
   - *Participating Modules:* `BillersModule`, `BillInquiriesModule`, `FeesModule` (unmocked).
   - *Scenario:* Verify `FIXED`, `PERCENTAGE` (including `minFee` floor), `TIERED`, active `Promotion` zero-fee override, and `0.00` outstanding bill amount without mocking `FeesService`.
10. **Disabled Biller Rejection Across Inquiry, Direct Payment, and Pending OTP Payment (`FR-06`, `US-09`, DEF-11):**
    - *Participating Modules:* `BillersModule`, `BillInquiriesModule`, `PaymentsModule`.

---

## G. Recommended Fix Order

Fix these issues **in strict priority order** before starting supporting or external modules:

1. **Step 1 (P0 — Unblock Financial Posting): Wire `DefaultPaymentFinancialGateway` to `LedgerService` (DEF-01).**
   - Implement `holdFunds`, `settleHold`, `releaseHold`, and `postCompletedPaymentRefund` in `payment-financial.gateway.ts` delegating to `LedgerService.holdFundsForPayment`, `settlePaymentHold`, `releasePaymentHold`, and `postCompletedPaymentRefund` with deterministic journal reference numbers.
2. **Step 2 (P0 — Unblock Biller Dispatch): Wire `DefaultPaymentBillerGateway` to `BillersService`, `BillInquiriesService`, and `BillerAdapterFactory` (DEF-02 & DEF-09).**
   - Inject `BillerAdapterFactory`, `BillersService`, and `BillInquiriesService` into `DefaultPaymentBillerGateway`, remove `PAYMENT_BILLER_ADAPTERS: []`, pass `BillerAdapterRequestContext` (`billerCode`, `protocol`, `endpointConfig`) on all adapter calls, and remove direct Prisma reads of `biller` / `billInquiry`.
3. **Step 3 (P1 — Inquiry Lifecycle & Schema Integrity): Consume `BillInquiry` atomically and close validation gaps (DEF-03, DEF-10, DEF-12).**
   - Call `BillInquiriesService.validateInquiryForPayment` (supporting Mode 2 ownership) and `BillInquiriesService.markInquiryConsumed(billInquiryId, tx)` inside `PaymentsService.initiatePayment`.
   - Handle `outstandingAmount = "0.00"` cleanly in `BillInquiriesService.resolveFeePreview`.
   - Decide & enforce `BillerServiceSchema` validation when `billInquiryId` is omitted and `billAmount` consistency against `inquiry.outstandingAmount`.
4. **Step 4 (P1 — Concurrency & Financial Safety): Fix Payment and Refund race conditions & dispute retry deadlock (DEF-04, DEF-05, DEF-06).**
   - Lock payer wallet (`lockWalletsForUpdate`) across 24h limit + velocity + balance hold, and transition competing underfunded payments to `REJECTED` (never leaving `INITIATED`).
   - Lock `Payment` row (`FOR UPDATE`) and add a partial unique index on active `refund_transactions(payment_id)` to prevent concurrent double-refunds.
   - Fix `DisputesService`/`RefundsService` retry handling so a `FAILED` refund does not permanently block a `DisputeTicket`.
5. **Step 5 (P1 — Error Classification & Webhook Security): Fix transient 5xx handling and callback signature verification (DEF-07, DEF-08).**
   - Fix `classifyBillerError()` to inspect `HttpException.getStatus()` and `BILLER_UNAVAILABLE`; update biller adapters to return `TIMEOUT` on HTTP 502/503/504 in `executePayment`.
   - Replace client-trusted `signatureValid: true` with server-side cryptographic verification (HMAC) on `POST /api/v1/payments/callbacks/:billerCode`.
6. **Step 6 (P2/P3 — Boundary Cleanup & Minor Fixes): Clean up remaining leaks and defects (DEF-09, DEF-11, DEF-13, DEF-15).**
   - Replace direct `prisma.wallet` reads in `PaymentsService` with `WalletsService`; use `BillersService` in `FeesService`; remove unused module imports in `RefundsModule`; fix SMS `destination` to use `phoneNumber` in `RefundsService`/`DisputesService`; fix `approveAgentPaymentOtp` disabled-biller state transition; include journal references on support payment lookup.
7. **Step 7 (Verification Gate): Add and execute unmocked cross-module E2E & concurrency tests against PostgreSQL.**
   - Remove provider overrides (`mockFinancialGateway`, `PAYMENT_BILLER_ADAPTERS`, `mockFeesService`) or add a dedicated `test/core-integration.e2e-spec.ts` covering Scenarios 1–10 above and verify it passes in CI against live PostgreSQL.

---

## H. Final Integration Verdict

1. **Are the core modules genuinely integrated?**
   **No.** While `AppModule` compiles cleanly and intra-group modules work well, `PaymentsModule` / `RefundsModule` / `DisputesModule` are disconnected from both `LedgerModule` (`501 NotImplementedException`) and `BillersModule`/`BillInquiriesModule` (`PAYMENT_BILLER_ADAPTERS = []` -> `503`, `BillInquiry` never consumed).

2. **Which dependencies are correct?**
   - `AppModule (BearerAuthGuard)` -> `AuthModule (TOKEN_VERIFIER)` -> `UsersModule`
   - `KycModule` -> `UsersModule`
   - `WalletsModule` -> `UsersModule` and `WalletsModule` -> `LedgerModule`
   - `BillInquiriesModule` -> `BillersModule` (`BillersService`, `BillerSchemaValidationService`, `BillerAdapterFactory`)
   - `BillInquiriesModule` -> `FeesModule` *(wired in code, though unverified in E2E and has `0.00` edge case)*
   - `PaymentsModule` -> `UsersModule`, `PaymentsModule` -> `FeesModule`, `PaymentsModule` -> `LimitsModule` *(wired, though limit check needs locking)*
   - `DisputesModule` -> `PaymentsModule` and `DisputesModule` -> `RefundsModule` *(wired, though blocked by refund gateway & retry deadlock)*

3. **Which dependencies are incomplete or broken?**
   - **Broken (P0):** `PaymentsModule` / `RefundsModule` -> `LedgerModule` (`DefaultPaymentFinancialGateway` stubs); `PaymentsModule` / `RefundsModule` -> `BillersModule` (`PAYMENT_BILLER_ADAPTERS: []`, missing `BillerAdapterFactory` & `BillerAdapterRequestContext`).
   - **Incomplete / Bypassed (P1–P2):** `PaymentsModule` -> `BillInquiriesModule` (`markInquiryConsumed` never called, Prisma bypassed); `PaymentsModule` -> `WalletsModule` (imported, unused, Prisma bypassed); `FeesModule` -> `BillersModule` (injected, unused, Prisma bypassed); `UsersModule` -> `WalletsModule`/`LedgerModule` (duplicated wallet/ledger-account creation); `RefundsModule` -> `LedgerModule`/`BillersModule` (unused imports).
   - **Supporting Scaffolds (Expected Pending):** `AuditModule`, `FraudModule`, `NotificationsModule`, `PromotionsModule`, `ReconciliationModule`.

4. **Which business flows are working?**
   - **Within single-group boundaries (unit-verified; DB E2E requires running PostgreSQL):** Customer registration, JWT authentication, KYC submission & admin review, tier limit CRUD, wallet balance/history & card/agent top-ups, fee configuration & fee preview, biller catalog & schema management.
   - **End-to-end cross-group payment/refund flows:** **None** currently work in real `AppModule`.

5. **Which flows still require fixes?**
   - **Flow C (Payment Processing & Wallet)** and **Flow D (Payment Failure & Refund)** require immediate P0 + P1 fixes before they can run at all.
   - **Flow B (Biller Catalog & Payment Inquiry)** requires P0/P1 fixes for payment handoff (`BillInquiry` consumption, `BillerAdapterFactory` + context wiring, `0.00` inquiry fee handling).
   - **Flow A (Identity & Verification)** and **Flow E (Payment History & Administration)** require concurrency locking on limits, `MANUALLY_BLOCKED` consistency, support journal visibility, and eventual `AuditModule`/`FraudModule` implementation.

6. **Is the system ready to start implementing supporting and external modules?**
   **NO — HOLD.** Do **not** begin implementing supporting modules (`Audit`, `Fraud`, `Notifications`, `Promotions`, `Reconciliation`) or external integrations until **Steps 1–5 (all P0 and P1 defects)** and **Step 7 (unmocked cross-module E2E & concurrency test suite passing against PostgreSQL)** are completed. Building supporting/external modules on top of unwired payment-ledger and payment-biller gateways would compound integration risk and hide core financial correctness bugs.
