# Task DEF-13 — Fix Refund and Dispute SMS Destinations

**Branch:** `fix/refund-dispute-notification-phone`  
**Base Commit:** `b655a14` (`main` / `origin/main`)  
**Status:** Completed (Implementation, unit tests, PostgreSQL E2E tests, typecheck, lint, build, and docs verified)

---

## 1. Task Objective

Fix defect **DEF-13** where `RefundsService.executeCompletedPaymentRefund()` and `DisputesService.rejectDispute()` pass a numeric `userId` string (`payment.payerUserId.toString()` and `rejected.requestedByUserId.toString()`) as the SMS `destination` instead of the recipient customer's actual registered phone number.

Resolve the real recipient phone number through the approved `UsersService.findById()` cross-module contract, validate the SMS destination without bypassing `NotificationsModule` validation, handle missing or invalid phone numbers safely without logging sensitive phone values, and guarantee that notification or recipient-lookup failures never reverse or fail a committed refund or dispute resolution.

---

## 2. Official Student Brief & Specification References

- **Explicit Requirements (`docs/PayLink-Requirement.pdf` & `docs/requirements.md`):**
  - **FR-22:** Multi-channel notification dispatch (SMS, Push, Email) to customers on payment/refund outcomes.
  - **FR-23 / BR-NOT-01:** Outbound notifications retry up to 3 times before marking `UNDELIVERED`, and notification failures must **never** roll back or fail a financial transaction.
  - **FR-27 / US-28 / BR-REF-01 / AMB-01 / UC-06:** Completed-payment refunds credit strictly the bill amount (retaining service fee and agent commission), keep original `Payment.status = COMPLETED`, and dispatch an SMS notification confirming the refund credit (UC-06 step 20).
  - **UC-06 Alternative Flow 4a:** Support rejects an invalid dispute ticket with zero ledger impact and notifies the customer.
- **Audit Defect Record (`docs/testing/CORE_MODULE_DEPENDENCY_AUDIT.md`, lines 524–533):**
  - **DEF-13 (P2):** `RefundsService` (`refunds.service.ts:425-431`) and `DisputesService` (`disputes.service.ts:525-531`) pass `userId.toString()` as SMS `destination` instead of `phoneNumber`, causing SMS delivery to fail `validateNotificationDestination` in `NotificationsService`.
- **Cross-Module Contracts (`docs/backend/MODULE_CONTRACTS.md`, `docs/backend/MODULE_DEPENDENCY_MAP.md`):**
  - Cross-module access to `User` records MUST go through `UsersModule` / `UsersService.findById()`, never direct cross-module Prisma queries on `users`.
  - Acyclic DI graph enforced by `backend/src/app.module.spec.ts` (zero `forwardRef`).

---

## 3. Current Implementation Findings

1. **Defect in `RefundsService` (`backend/src/modules/payment-processing/refunds/refunds.service.ts:425-431`):**
   - After committing the completed refund transaction, calls `enqueuePaymentNotification` with:
     - `recipientUserId: payment.payerUserId` (derived from `Payment.payerWallet.userId` via `PaymentsService.findPaymentForInternalWorkflow`)
     - `channel: NotificationChannel.SMS`
     - `destination: payment.payerUserId.toString()` (BUG: numeric user ID, not a phone number)
2. **Defect in `DisputesService` (`backend/src/modules/payment-processing/disputes/disputes.service.ts:525-531`):**
   - After committing the rejected dispute ticket, calls `enqueuePaymentNotification` with:
     - `recipientUserId: rejected.requestedByUserId` (`DisputeTicket.requestedByUserId` -> `User`)
     - `channel: NotificationChannel.SMS`
     - `destination: rejected.requestedByUserId.toString()` (BUG: numeric user ID, not a phone number)
   - `approveDispute()` delegates refund execution (and its SMS) to `RefundsService.executeCompletedPaymentRefund()`.
3. **User-to-Payment / Dispute Relationship Verification (`backend/prisma/schema.prisma`):**
   - `Payment.payerWalletId -> Wallet.userId -> User.phoneNumber` (for self-paid customer payments, `payerWallet.userId === initiatedByUserId`; for Mode 2 agent-assisted customer-wallet payments, `payerWallet.userId` is the customer whose wallet is debited and refunded; for Mode 1 agent-wallet payments, `payerWallet.userId` is the agent whose wallet is debited and refunded).
   - `DisputeTicket.requestedByUserId -> User.phoneNumber` (the customer who submitted the dispute).
4. **Phone Storage & Normalization (`backend/src/modules/identity-administration/users/users.service.ts` & `dto/user-account.dto.ts`):**
   - Stored in `users.phone_number` (`String @unique`).
   - Normalized via `phoneNumber.trim()` with length 10–20 characters (`RegisterCustomerDto`, `CreateUserByAdminDto`, `normalizePhoneNumber`). No regex validation is enforced at user creation time, meaning legacy/seeded records could theoretically contain non-phone strings or whitespace.
5. **Notification Validation (`backend/src/modules/supporting/notifications/adapters/notification-error.util.ts` & `notifications.service.ts`):**
   - `NotificationsService.enqueueNotification()` trims `destination` and inserts an `OutboxEvent`.
   - `NotificationsService.attemptDelivery()` validates `destination` via `validateNotificationDestination(NotificationChannel.SMS, destination)` requiring `/^\+?[0-9]{7,20}$/`.
   - Note: `validateNotificationDestination` embeds the raw destination string in its error message (`Invalid SMS phone destination: "${trimmed}"`), so callers MUST NOT log that raw validation message verbatim to avoid leaking phone data in logs.
6. **Module Dependencies:**
   - `UsersModule` (Group 1) depends only on `PrismaModule` and `AuditModule`.
   - Adding `UsersModule` to `RefundsModule` and `DisputesModule` preserves the strict acyclic DAG verified by `app.module.spec.ts` and follows `MODULE_CONTRACTS.md` Rule 1.
   - Other services (`PaymentsService`, `WalletsService`, `ReconciliationService`) already pass real `phoneNumber` values for SMS notifications.

---

## 4. Exact Files Allowed to Change

### Production Code
- `backend/src/modules/payment-processing/common/payment-audit-notification.util.ts`
- `backend/src/modules/payment-processing/refunds/refunds.module.ts`
- `backend/src/modules/payment-processing/refunds/refunds.service.ts`
- `backend/src/modules/payment-processing/disputes/disputes.module.ts`
- `backend/src/modules/payment-processing/disputes/disputes.service.ts`

### Tests
- `backend/src/modules/payment-processing/refunds/refunds.service.spec.ts`
- `backend/src/modules/payment-processing/disputes/disputes.service.spec.ts`
- `backend/test/payment-processing.e2e-spec.ts`
- `backend/test/notifications.e2e-spec.ts` (if adding unmocked outbox/notification delivery E2E assertion for refund & dispute rejection)

### Official Documentation (Relevant Only)
- `docs/backend/MODULE_CONTRACTS.md`
- `docs/backend/MODULE_CATALOG.md`
- `docs/backend/MODULE_DEPENDENCY_MAP.md`
- `docs/testing/CORE_MODULE_DEPENDENCY_AUDIT.md` (optional/status note only if appropriate — avoid disturbing historical baseline unless needed)
- `docs/prompt-log.md`

### Agent Execution Record (Uncommitted / Excluded from PR)
- `agent-workplans/DEF-13/INSTRUCTIONS.md`

---

## 5. Files and Modules Forbidden to Change

- `backend/prisma/schema.prisma` and `backend/prisma/migrations/**` (no schema changes needed)
- `backend/src/modules/identity-administration/**` (read-only contract consumer of `UsersService.findById`)
- `backend/src/modules/supporting/notifications/**` (do not bypass or weaken notification validation)
- `backend/src/modules/payment-processing/payments/**` (no changes needed to `PaymentsService` financial logic)
- `backend/src/modules/wallet-financial/**` and `backend/src/modules/biller-management/**`
- Pre-existing local uncommitted Postman files (`backend/.postman/resources.yaml`, `backend/postman/globals/`) — MUST remain completely untouched and uncommitted.

---

## 6. Implementation Plan

1. **Shared SMS Resolution Helper (`payment-audit-notification.util.ts`):**
   - Add `enqueueUserSmsNotification(usersService, notificationsService, params, tx?)`:
     - Looks up recipient via `usersService.findById(params.recipientUserId, tx)` inside a `try/catch` so lookup failures never propagate and never affect committed financial/dispute state.
     - Trims `recipient?.phoneNumber`.
     - If user is not found or phone number is empty/whitespace: logs a warning referencing only `User#<id>` (no phone number) and returns without enqueueing. Never falls back to `userId`.
     - Validates trimmed phone number with `validateNotificationDestination(NotificationChannel.SMS, destination)` (reusing `NotificationsModule`'s authoritative validator without bypassing it).
     - If invalid: logs a warning referencing only `User#<id>` (NEVER logging the raw phone string or the raw error string containing it) and returns without enqueueing.
     - If valid: delegates to `enqueuePaymentNotification(notificationsService, { recipientUserId, paymentId, channel: NotificationChannel.SMS, destination, messageBody, eventType, ... }, tx)`.
2. **Wire `UsersModule` / `UsersService` into `RefundsModule` & `RefundsService`:**
   - Import `UsersModule` in `RefundsModule`.
   - Inject `UsersService` in `RefundsService`.
   - Replace `enqueuePaymentNotification(..., destination: payment.payerUserId.toString(), ...)` with `enqueueUserSmsNotification(this.usersService, this.notificationsService, { recipientUserId: payment.payerUserId, paymentId: payment.id, messageBody: ..., eventType: NOTIFICATION_EVENT_TYPES.REFUND_COMPLETED })`.
3. **Wire `UsersModule` / `UsersService` into `DisputesModule` & `DisputesService`:**
   - Import `UsersModule` in `DisputesModule`.
   - Inject `UsersService` in `DisputesService`.
   - Replace `enqueuePaymentNotification(..., destination: rejected.requestedByUserId.toString(), ...)` with `enqueueUserSmsNotification(this.usersService, this.notificationsService, { recipientUserId: rejected.requestedByUserId, paymentId: rejected.paymentId, messageBody: ..., eventType: NOTIFICATION_EVENT_TYPES.DISPUTE_REJECTED })`.

---

## 7. TDD Plan (RED → GREEN → REFACTOR)

1. **RED:** Write failing regression tests in `refunds.service.spec.ts` and `disputes.service.spec.ts` asserting:
   - Refund SMS uses resolved `phoneNumber` (never `payerUserId.toString()`).
   - Dispute-rejection SMS uses resolved `phoneNumber` (never `requestedByUserId.toString()`).
   - Missing user / empty phone skips SMS safely without throwing or passing `userId`, and logs no phone value.
   - Invalid phone number skips SMS safely without throwing or passing invalid destination, and logs no sensitive phone value.
   - Notification enqueue failure or user-lookup failure does not reverse or fail a completed refund or rejected dispute.
   - Run `vitest` to confirm tests fail against current implementation.
2. **GREEN:** Implement `enqueueUserSmsNotification`, wire `UsersModule` / `UsersService` into `RefundsModule`, `RefundsService`, `DisputesModule`, `DisputesService`, and re-run tests until green.
3. **REFACTOR & E2E:** Verify clean helper structure, no sensitive phone logging, add PostgreSQL E2E regression assertions in `payment-processing.e2e-spec.ts` and `notifications.e2e-spec.ts`, and verify full test suite + `app.module.spec.ts`.

---

## 8. Required Tests

1. Unit tests (`refunds.service.spec.ts`):
   - Successful refund SMS destination resolution (trimmed customer `phoneNumber`, never `userId`).
   - Missing user / empty phone number handled safely (no enqueue, refund remains `COMPLETED`).
   - Invalid phone number handled safely (no enqueue, no sensitive phone string logged, refund remains `COMPLETED`).
   - Notification enqueue error and `UsersService` lookup error do not reverse or fail a completed refund.
2. Unit tests (`disputes.service.spec.ts`):
   - Successful dispute-rejection SMS destination resolution (trimmed customer `phoneNumber`, never `userId`).
   - Missing user / empty phone number handled safely (no enqueue, dispute remains `REJECTED`).
   - Invalid phone number handled safely (no enqueue, no sensitive phone string logged, dispute remains `REJECTED`).
   - Notification enqueue error and `UsersService` lookup error do not reverse or fail a rejected dispute.
3. Module DI graph test (`app.module.spec.ts`):
   - Compiles and resolves all providers with zero circular dependencies.
4. PostgreSQL E2E tests (`payment-processing.e2e-spec.ts`, `notifications.e2e-spec.ts`):
   - End-to-end approved-dispute refund & rejected-dispute SMS destinations match registered `customerAPhone` (never numeric `userId`).
   - End-to-end real `NotificationsService` + `OutboxRelayService` delivery of refund & dispute-rejection SMS marks `NotificationStatus.SENT` (passing `validateNotificationDestination`), and provider outage leaves refund `COMPLETED`.

---

## 9. Acceptance Criteria

- Neither `RefundsService` nor `DisputesService` ever passes `userId` as an SMS `destination`.
- All existing refund and dispute business logic, invariants, and HTTP responses remain unchanged.
- `UsersModule` is the only added module dependency (strictly acyclic, documented in module contracts).
- Missing and invalid phone numbers are handled safely without throwing or reversing financial/dispute state.
- No raw or sensitive phone number strings are emitted in logs by the new resolution/error handling paths.
- `NotificationsService` destination validation (`validateNotificationDestination`) is preserved and never bypassed.
- Unit tests, PostgreSQL E2E tests, `typecheck`, `lint`, and `build` all pass.

---

## 10. Dependencies and Risks

- **Dependencies:** PostgreSQL 17 running locally (or via Docker) for E2E tests; `UsersService.findById()` public contract.
- **Risks:**
  - *Constructor signature change in `RefundsService` / `DisputesService`:* Verified only `refunds.service.spec.ts` and `disputes.service.spec.ts` instantiate these services directly; NestJS DI handles runtime injection via `UsersModule`.
  - *Log leakage of PII/phone numbers:* `validateNotificationDestination` includes the raw destination in its returned error string; mitigated by logging only `User#<id>` and a static reason string, verified by logger spy assertions in unit tests.
  - *Dirty working tree (`backend/.postman/resources.yaml`, `backend/postman/globals/`):* Mitigated by staging only explicit DEF-13 files and checking `git diff --stat` and `git status -sb` before committing.

---

## 11. Expected PR Contents

- **PR Title:** `fix(notifications): resolve customer phone numbers for refunds and disputes`
- **PR Description:** Root cause (DEF-13), exact fix (`UsersModule` + `UsersService.findById` + shared safe SMS resolution helper using `validateNotificationDestination`), regression unit & PostgreSQL E2E tests, verification command results, and remaining limitations (e.g., `UsersService` registration does not yet reject non-numeric phone characters at signup; `SmsNotificationAdapter` mock debug log in `NotificationsModule` is out of DEF-13 scope).
- **Excluded from PR:** `agent-workplans/DEF-13/INSTRUCTIONS.md` and pre-existing uncommitted Postman files.
