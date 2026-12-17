# ADR-002: Inter-Module Communication, Transactional Outbox, and Redis Streams Broker Evolution (Notifications & Reconciliation)

**Status:** Accepted (Extended for Reconciliation Phase 2 Evolution)
**Date:** 2026-12-13 (Updated 2026-12-17)
**Authors:** Osama (`NotificationsModule` & `Payment Processing` Owner), Shimaa (Reconciliation Broker Evolution)
**Related Requirements:** `FR-22`, `FR-23`, `FR-26`, `BR-NOT-01`, `NFR-RESI-01`, `NFR-CORR-01`, `NFR-MOD-01`, `RISK-06`, Hard Case #5, Hard Case #7, Brief Phase 2 (Architecture Evolution & ADRs)
**Related ADRs:** [ADR-001](ADR-001-architecture-style.md) (Architecture Style), [ADR-003](ADR-003-data-ownership-and-ledger.md) (Data Ownership & Double-Entry Ledger)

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

## 3.1 Phase 2 Extension: Reconciliation Broker & Standalone Worker (`2026-12-17`)

To complete the Brief §3.4 requirement (*"evolving Notifications and Reconciliation to an event-driven / service-based style in Phase 2"*) without duplicating Redis infrastructure or coupling `ReconciliationModule` to notification business logic, PayLink extends Option A to `ReconciliationModule` through a shared, domain-agnostic transport layer:

### Shared Transport Abstraction (Zero Domain Coupling)
- Extracted `backend/src/common/broker/redis-streams.client.ts` (`RedisStreamsClient`), encapsulating RESP2/TCP Redis Streams primitives (`PING`, `AUTH`, `XADD`, `XGROUP CREATE ... MKSTREAM`, `XREADGROUP`, `XAUTOCLAIM`, `XACK`) with zero imports from either `NotificationsModule` or `ReconciliationModule`.
- Both `RedisStreamsNotificationBroker` and `RedisStreamsReconciliationBroker` wrap `RedisStreamsClient` as thin domain-specific adapters.

### Stream, Consumer Group & Outbox Isolation
| Concern | Notifications | Reconciliation |
| :--- | :--- | :--- |
| **Redis Instance** | Shared `redis:7-alpine` (`--appendonly yes`) | Shared `redis:7-alpine` (`--appendonly yes`) |
| **Redis Stream** | `paylink:notifications:events` | `paylink:reconciliation:events` |
| **Consumer Group** | `paylink-notification-workers` | `paylink-reconciliation-workers` |
| **Outbox Event Filter** | `ALL_NOTIFICATION_EVENT_TYPES` | `RECONCILIATION_OUTBOX_EVENT_TYPES` (`reconciliation.report.generated`, `reconciliation.discrepancy.detected`) |
| **Standalone Worker** | `notification-worker` (`dist/worker/notifications.worker.js`) | `reconciliation-worker` (`dist/worker/reconciliation.worker.js`) |

### Reconciliation Event Contracts & Guarantees
- **Inbound event:** `reconciliation.settlement_file.received` (triggers asynchronous ingestion via `ReconciliationEventConsumer` → `ReconciliationService.ingestAndReconcile`).
- **Outbound events (transactional outbox):** `reconciliation.report.generated`, `reconciliation.discrepancy.detected`.
- **Strict Transactional Outbox:** `ReconciliationService.ingestAndReconcile` commits `settlement_files`, `reconciliation_reports`, `reconciliation_entries`, `audit_logs`, and `outbox_events (status = PENDING)` in one PostgreSQL ACID transaction and does not dual-publish directly to Redis on the HTTP path. `ReconciliationOutboxRelayService` is the sole authoritative outbox publisher and marks `outbox_events.status = PUBLISHED` **only after** Redis `XADD` succeeds.
- **Publish Retry & Failure Handling:** On broker failure, `outbox_events` stays `PENDING`, increments `retryCount`, and schedules exponential backoff (`RECONCILIATION_PUBLISH_RETRY_BASE_DELAY_MS * 2^(retry-1)`) up to `RECONCILIATION_MAX_PUBLISH_RETRIES` (default `5`) before transitioning to `FAILED`.
- **Safe Acknowledgement & Worker Restart Recovery:** `XACK` is sent only after `ReconciliationEventConsumer.handleBrokerMessage` resolves. Transient consumer failures leave the message unacknowledged in Redis's Pending Entries List (PEL) up to `RECONCILIATION_MAX_CONSUME_RETRIES` (default `3`, 4 total attempts) before dead-lettering/logging and acknowledging poison messages; non-retryable validation/domain errors (`400`/`404`/`409`) are logged and safely acknowledged immediately. On worker restart, pending PEL entries are reclaimed via `XREADGROUP ... 0` (same consumer name) and `XAUTOCLAIM` after `RECONCILIATION_CLAIM_IDLE_MS` (default `30000` ms) for replacement consumers.
- **Duplicate Event Protection:** Inbound settlement files are deduplicated both in-process by `eventId` and durably in PostgreSQL via unique `settlement_files.file_checksum` (`idempotentReplay: true`); outbound report/discrepancy events are deduplicated by `outboxEventId` / `eventId`.

### Trade-Offs Recorded
- **Single Shared Redis Instance vs. Separate Redis per Domain:** Reusing the single AOF-enabled `redis:7-alpine` container with isolated stream keys and consumer groups keeps Docker Compose lightweight and satisfies operational simplicity, at the cost of shared Redis memory/IO budget (acceptable for PayLink's scope; separable later by setting distinct broker URLs).
- **Shared `AppModule` Worker Bootstrap & Shared PostgreSQL `outbox_events` Table:** Both `backend/src/worker/notifications.worker.ts` and `backend/src/worker/reconciliation.worker.ts` currently boot via `NestFactory.createApplicationContext(AppModule)` and share the single PostgreSQL 17 database (`outbox_events` partitioned strictly by disjoint `ALL_NOTIFICATION_EVENT_TYPES` vs. `RECONCILIATION_OUTBOX_EVENT_TYPES`). This provides process-level crash isolation and independent worker loops (`docker-compose.yml`) while preserving ACID outbox writes and in-process `ReconciliationService -> PaymentsService` resolution, at the cost of sharing one container image and DI container (see `ADR-001` and `ADR-003`).
- **In-Process Consumer Retry Counter & Dead-Letter Logging vs. Separate DLQ Table/Stream:** Avoiding schema changes keeps zero migration churn and preserves full compatibility with existing database contract tests; cross-restart crash recovery is guaranteed by Redis PEL (`XREADGROUP ... 0` + `XAUTOCLAIM`) and durable PostgreSQL `file_checksum` idempotency, while persistent dead-letter storage in a dedicated Redis DLQ stream or DB table remains a straightforward future enhancement.

---

## 4. Consequences & Quality Attribute Impact

- **Availability / Resilience (`NFR-RESI-01`):** External SMS/Push/Email outages and Redis broker outages are 100% isolated from synchronous payment and reconciliation HTTP transactions.
- **Correctness (`NFR-CORR-01`):** Transactional outbox guarantees zero lost events when a payment or reconciliation report commits and zero phantom events on rollback. Idempotency on `(outboxEventId, channel)` for Notifications and `settlement_files.file_checksum` / `eventId` / `outboxEventId` for Reconciliation guarantees duplicate broker delivery never causes duplicate side effects.
- **Modifiability (`NFR-MOD-01`):** Replacing Redis Streams with RabbitMQ/Kafka requires implementing only `NotificationEventBroker` or `ReconciliationEventBroker` with zero changes to `PaymentsModule`, `LedgerModule`, or `ReconciliationService` domain matching logic.
