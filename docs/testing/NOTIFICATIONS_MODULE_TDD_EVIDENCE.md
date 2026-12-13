# PayLink — NotificationsModule TDD Evidence & Verification Record

**Module:** `NotificationsModule` (`backend/src/modules/supporting/notifications/`)  
**Owner:** Osama  
**Branch:** `feat/notifications-module`  
**Requirements:** `FR-22`, `FR-23`, `BR-NOT-01`, `NFR-RESI-01`, `NFR-CORR-01`, `NFR-TEST-01`, Hard Case #5, Brief §3.4 (Design Pattern #6 — Observer / Event-Driven) & Phase 2 Architecture Evolution (`ADR-002`)  
**Date:** 2026-12-13  

---

## 1. TDD Commit Sequence (Git Evidence)

| Phase | Commit Hash | Commit Message | Outcome Recorded |
| :--- | :--- | :--- | :--- |
| **RED** | `d9004960506c5b32ebc89238d0a64502c26ddb99` | `test(notifications): add failing TDD tests for Hard Case #5 and durable notification retry` | Executed `npx vitest run src/modules/supporting/notifications/notifications.service.spec.ts` → **4/4 failed** as expected (`NotImplementedException: NotificationsService.enqueueNotification is ready for sprint implementation`). |
| **GREEN** | `64ab7c3b871e42c919585a6f4a3d28f84d584b89` | `feat(notifications): implement durable outbox notification enqueueing and 3-retry UNDELIVERED pipeline` | Implemented minimum durable `outbox_events` enqueueing (participating in `tx`), idempotent materialization into `notifications`, provider dispatch, exponential backoff retry (1 initial + 3 automatic retries → `UNDELIVERED`), and destination validation; executed `vitest` (`notifications.service.spec.ts`, `app.module.spec.ts`) → **2 files, 5/5 passed**. |
| **REFACTOR** | `01af56903e9260829e1e18359f59d402fd681f47` | `refactor(notifications): extract Observer, provider adapters, templates, retry policy, broker port, and transactional payment outbox` | Extracted Observer Pattern (`PaymentNotificationObserver`), isolated channel adapters (`SmsNotificationAdapter`, `PushNotificationAdapter`, `EmailNotificationAdapter`, `NotificationAdapterRegistry`, `notification-error.util`), safe `NotificationTemplateEngine`, pure `notification-retry.policy`, broker ports (`InMemoryNotificationBroker`, `RedisStreamsNotificationBroker`), `OutboxRelayService`, and wired transactional outbox writes inside `PaymentsService` payment outcome transactions (`PAID`, `REJECTED`/`REFUNDED`, `TIMEOUT`/`UNKNOWN`); executed `vitest` (`notifications/`, `payment-processing/`, `app.module.spec.ts`) → **11 files, 55/55 passed**. |
| **WORKER / BROKER / E2E** | `347f34ed696a06d558a1f4281a39e997c6f6ddb4` | `feat(notifications): add Redis Streams broker, standalone worker, Docker Compose services, ADR-002, and Hard Case #5 E2E suite` | Added standalone worker entrypoint (`backend/src/worker/notifications.worker.ts`), env validation (`REDIS_URL`, provider URLs/keys, retry/poll settings), Docker Compose `redis` + `notification-worker` services, `docs/adr/ADR-002-notification-broker-and-outbox-worker.md`, adapter unit tests, real loopback TCP Redis Streams RESP2 integration test (`redis-streams-notification.broker.spec.ts`), and PostgreSQL Hard Case #5 E2E suite (`backend/test/notifications.e2e-spec.ts`). |

---

## 2. Architecture, Event Contract & Retry Semantics

### Schema & Migration Verification
- **Zero schema modifications and zero migrations added or modified.** Existing `outbox_events` and `notifications` tables (`backend/prisma/schema.prisma`) support full transactional outbox, retry tracking (`retry_count`, `next_retry_at`, `last_error`, `sent_at`), and optional FK (`notifications.outbox_event_id` with `ON DELETE SET NULL`).
- Preserved `NotificationsModule` as a leaf supporting module (depends only on `PrismaModule` and global `ConfigModule`); `AppModule` remains strictly acyclic (`app.module.spec.ts` passed).

### Recorded Retry Interpretation (`FR-23`, `BR-NOT-01`, Hard Case #5)
- **Interpretation:** **1 initial delivery attempt (`retryCount = 0`) + up to 3 automatic retries (`retryCount = 1, 2, 3`) = 4 total delivery attempts**, with exponential backoff (`baseDelayMs * 2^(retryNumber - 1)`, default `1000ms` → `1s, 2s, 4s`). After retry #3 fails, `status` becomes `UNDELIVERED` with `nextRetryAt = null`.
- Configurable via `NOTIFICATION_MAX_RETRIES` (default `3`) and `NOTIFICATION_RETRY_BASE_DELAY_MS` (default `1000`).
- Recorded in `docs/adr/ADR-002-notification-broker-and-outbox-worker.md` for team/instructor visibility.

### Event Contract (`outbox_events`)
- `notification.dispatch.requested`
- `payment.completed`
- `payment.failed`
- `payment.refunded`
- `payment.unknown`
- `payment.otp.requested`
- `refund.completed`
- `dispute.rejected`

---

## 3. Hard Case #5 E2E Investigation & Hardening

During live PostgreSQL 17 E2E execution of `backend/test/notifications.e2e-spec.ts`, Hard Case #5 initially observed **8** total SMS send calls instead of **4**. Inspecting live PostgreSQL `outbox_events` and `notifications` records revealed:

- **Original 8 SMS Calls Root Cause:** The payment itself created only **1 SMS notification** (4 attempts: 1 initial + 3 retries → `UNDELIVERED`) and **1 Push notification** (`SENT`). The other 4 SMS attempts came from a **second, separate notification** enqueued during `beforeAll` when funding the test wallet (`POST /api/v1/wallets/me/top-ups/card` via `WalletsService.topUpBySimulatedCard`), which had not been drained before enabling `smsShouldFail = true`.
- **Payment-Scoped E2E Assertions & Setup Draining:** Updated `backend/test/notifications.e2e-spec.ts` to drain setup/pre-existing pending outbox events in `beforeAll` and added payment-scoped assertions (`paymentSmsNotifs.length === 1` and `smsCallsByPaymentId.get(paymentId) === 4`) alongside the global `expect(smsSendCalls - smsCallsBefore).toBe(4)` assertion.
- **Outbox Relay Broker-Bypass Fix:** Fixed `OutboxRelayService.runWorkerCycle()` and `NotificationsService.processPendingRetries()` so relay cycles pass `{ materializePendingOutbox: false }` (preventing `processPendingRetries()` from bypassing the broker when `broker.publish()` fails or >100 events are queued), while standalone `processPendingRetries()` honors `nextAttemptAt <= now`.
- **Strict Duplicate Broker Redelivery Idempotency:** Tightened `NotificationsService.handleConsumedOutboxEvent()` so duplicate broker redelivery for an existing `(outboxEventId, channel)` notification record never triggers extra out-of-band delivery attempts (even when status is `FAILED` and `nextRetryAt` has elapsed); retries remain owned exclusively by `processPendingRetries()`. Added regression unit coverage in `outbox-relay.service.spec.ts`.

---

## 4. Executed Verification Results

| Check | Command | Actual Result |
| :--- | :--- | :--- |
| Schema validation | `npm run db:validate` | **PASSED** (`prisma/schema.prisma` valid) |
| Typecheck | `npm run typecheck` | **PASSED** (0 errors) |
| Lint | `npm run lint` | **PASSED** (0 errors, 0 warnings across `src/**/*.ts` & `test/**/*.ts`) |
| Build | `npm run build` | **PASSED** (`nest build` clean, including `dist/worker/notifications.worker.js`) |
| Full Unit & Broker Test Suite | `npx vitest run --testTimeout=20000` | **PASSED** — **50/50 files, 293/293 tests** (including `notifications.service.spec.ts` 4/4, `outbox-relay.service.spec.ts` 4/4, `notification-template.engine.spec.ts` 3/3, `notification-adapters.spec.ts` 3/3, `redis-streams-notification.broker.spec.ts` 1/1 over loopback TCP, `payments.service.spec.ts` 12/12, `app.module.spec.ts` 1/1) |
| NotificationsModule Coverage | `npx vitest run --coverage --coverage.include="src/modules/supporting/notifications/**/*.ts" src/modules/supporting/notifications/` | **PASSED** — **85.31% lines / 84.61% statements** (exceeds 70% `NFR-TEST-01` target; `outbox-relay.service.ts` 100%, `observers/` 100%, `policy/` 100%, `adapters/` 96.15%, `templates/` 88.88%, `notifications.service.ts` 84.41%, `broker/` 80.00%) |
| Notifications PostgreSQL 17 E2E | `npx vitest run --config ./vitest.config.e2e.ts test/notifications.e2e-spec.ts --testTimeout=30000` | **PASSED** — **1/1 file, 3/3 tests** (Hard Case #5 verified against live PostgreSQL 17 with exactly 4 SMS attempts, `UNDELIVERED` after 3 retries, Push `SENT`, Payment `COMPLETED`, atomic rollback, worker restart durability, EMAIL templates, and duplicate delivery idempotency) |
| Full PostgreSQL 17 E2E Suite | `npx vitest run --config ./vitest.config.e2e.ts --testTimeout=30000 --maxWorkers=2` | **PASSED** — **12/12 files, 85/85 tests** |
