# ADR-002: Inter-Module Communication, Transactional Outbox, and Notification Broker Selection

**Status:** Accepted  
**Date:** 2026-12-13  
**Author:** Osama (`NotificationsModule` & `Payment Processing` Owner)  
**Related Requirements:** `FR-22`, `FR-23`, `BR-NOT-01`, `NFR-RESI-01`, `NFR-CORR-01`, Hard Case #5, Brief Phase 2 (Architecture Evolution & ADRs)

---

## 1. Context

PayLink began in Phase 1 as a Layered / Hexagonal Modular Monolith (`AppModule`) with synchronous in-process NestJS service calls for core financial operations (`PaymentsService -> FraudService -> LedgerService -> BillerAdapter`).

For `NotificationsModule` (SMS, Push, Email), a strict business invariant applies (`BR-NOT-01`, Hard Case #5):
- **A committed `COMPLETED` payment must NEVER fail or roll back because an SMS, Push, or Email provider is slow or unavailable.**
- Notification delivery must survive application/worker restarts without losing pending notifications or retries.
- Failed deliveries must be retried up to **3 times** with exponential backoff before transitioning to `UNDELIVERED`.
- Phase 2 of the Student Brief requires evolving `Notifications` (and `Reconciliation`) to an asynchronous event-driven / message-broker architecture running in Docker Compose.

---

## 2. Options Considered

### Option A: PostgreSQL Transactional Outbox + Redis Streams Broker + Standalone Worker (**Selected**)
- Payment outcome and `outbox_events` insert execute in the **same PostgreSQL ACID transaction** (`PrismaService.runInTransaction`).
- A standalone `notification-worker` service (`node dist/worker/notifications.worker.js`) runs `OutboxRelayService`:
  1. Polls committed `PENDING` rows from `outbox_events` and publishes them to a **Redis Streams** stream (`paylink:notifications:events`) via `XADD`.
  2. Consumes events via a Redis Streams consumer group (`XREADGROUP` + `XACK`) and dispatches to `NotificationEventObserver`s (**Observer Pattern**).
  3. `NotificationsService` idempotently persists/updates `notifications` rows and invokes isolated channel adapters (`SmsNotificationAdapter`, `PushNotificationAdapter`, `EmailNotificationAdapter`).
  4. Failed deliveries are scheduled with exponential backoff (`baseDelayMs * 2^(retry-1)`) for up to 3 automatic retries before `UNDELIVERED`.
- **Pros:**
  - Lightweight container footprint (`redis:7-alpine` ~40 MB, fast healthcheck in Docker Compose & CI).
  - Native durable log + consumer groups + pending entry list (PEL) crash recovery (`XREADGROUP ... 0`).
  - Clean hexagonal port (`NOTIFICATION_EVENT_BROKER`) allows `RedisStreamsNotificationBroker` in Docker Compose/production and `InMemoryNotificationBroker` in fast unit tests.
  - Zero heavy client dependencies (RESP2 TCP client over `node:net`).
- **Cons:**
  - Less advanced routing topology (exchanges/dead-letter queues) than RabbitMQ; DLQ semantics are instead handled cleanly in PostgreSQL (`notifications.status = UNDELIVERED`, `outbox_events.status = FAILED`).

### Option B: RabbitMQ (AMQP 0-9-1)
- Dedicated AMQP broker (`rabbitmq:3-management-alpine`) with topic exchanges and DLQs.
- **Pros:** Mature AMQP routing, built-in management UI, native per-queue DLX.
- **Cons:** Significantly heavier container memory/startup time in local Docker Compose and CI runners (~250+ MB RAM, 15–30s boot), requires AMQP client library (`amqplib`) and connection/channel lifecycle management, overkill for PayLink's single-stream payment notification fan-out.

### Option C: PostgreSQL-Only Polling (No Broker)
- Worker polls `outbox_events` and `notifications` directly without a message broker.
- **Pros:** Zero extra infrastructure containers.
- **Cons:** Does not satisfy Phase 2 Brief requirement to evolve `Notifications` to a message broker; mixes event distribution with relational storage polling and limits fan-out to future independent consumers (e.g., Reconciliation / Analytics).

---

## 3. Decision

Adopt **Option A: PostgreSQL Transactional Outbox + Redis Streams (`redis:7-alpine`) + Standalone `notification-worker` Service**.

### Recorded Retry Interpretation (`FR-23`, `BR-NOT-01`, Hard Case #5)
- `FR-23` states: *"retry failed outbound notifications (SMS, Push, or Email) up to 3 times before marking the notification record as `undelivered`."*
- `BR-NOT-01` states: *"must be retried up to 3 times with exponential backoff before being marked as `undelivered`."*
- **Approved interpretation:** **1 initial delivery attempt (`retryCount = 0`) + up to 3 automatic retries (`retryCount = 1, 2, 3`) = 4 total delivery attempts.** After the 3rd automatic retry fails, `status` transitions to `UNDELIVERED` with `nextRetryAt = null`.
- Configurable via `NOTIFICATION_MAX_RETRIES` (default `3`) and `NOTIFICATION_RETRY_BASE_DELAY_MS` (default `1000`, exponential backoff `1s -> 2s -> 4s`).

### Event Contract (`outbox_events`)
- `notification.dispatch.requested` (generic notification enqueue)
- `payment.completed`
- `payment.failed`
- `payment.refunded`
- `payment.unknown`
- `payment.otp.requested`
- `refund.completed`
- `dispute.rejected`

---

## 4. Consequences & Quality Attribute Impact

- **Availability / Resilience (`NFR-RESI-01`):** External SMS/Push/Email outages are 100% isolated from the synchronous payment HTTP request path and PostgreSQL transaction.
- **Correctness (`NFR-CORR-01`):** Transactional outbox guarantees zero lost events when a payment commits and zero phantom notifications when a payment rolls back. Idempotency on `(outboxEventId, channel)` guarantees duplicate broker delivery never produces duplicate notifications.
- **Modifiability (`NFR-MOD-01`):** Adding a new notification channel or replacing Redis Streams with RabbitMQ requires implementing only `NotificationAdapter` or `NotificationEventBroker` with zero changes to `PaymentsModule` or `LedgerModule`.
