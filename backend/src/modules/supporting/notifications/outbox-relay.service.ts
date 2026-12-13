import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { OutboxEventStatus } from '../../../common/enums/domain.enums.js';
import { PrismaService } from '../../../prisma/prisma.service.js';
import {
  ALL_NOTIFICATION_EVENT_TYPES,
  NOTIFICATION_EVENT_BROKER,
  NOTIFICATION_EVENT_OBSERVERS,
  type NotificationBrokerMessage,
  type NotificationEventBroker,
  type NotificationEventObserver,
  type NotificationOutboxPayload,
} from './interfaces/notification-events.interface.js';
import { NotificationsService } from './notifications.service.js';

const MAX_OUTBOX_PUBLISH_RETRIES = 5;
const OUTBOX_PUBLISH_BASE_DELAY_MS = 1_000;

export interface OutboxWorkerCycleResult {
  readonly publishedOutboxEvents: number;
  readonly consumedBrokerMessages: number;
  readonly processedRetries: number;
}

/**
 * Durable Transactional Outbox Relay & Broker Consumer (Phase 2 Architecture Evolution).
 *
 * 1. Polls committed `PENDING` rows from `outbox_events` and publishes them to
 *    the configured `NotificationEventBroker` (Redis Streams or InMemory).
 * 2. Consumes messages from the broker and fans out to registered
 *    `NotificationEventObserver` instances (Observer Pattern).
 * 3. Triggers due notification delivery retries (`processPendingRetries`).
 *
 * Worker crash/restart safety:
 * - Unpublished events remain `PENDING` in PostgreSQL `outbox_events`.
 * - Unacknowledged broker messages are reclaimed on restart.
 * - Duplicate event delivery is idempotent in `NotificationsService`.
 */
@Injectable()
export class OutboxRelayService {
  private readonly logger = new Logger(OutboxRelayService.name);
  private readonly observers: NotificationEventObserver[];

  constructor(
    private readonly prisma: PrismaService,
    private readonly notificationsService: NotificationsService,
    @Inject(NOTIFICATION_EVENT_BROKER)
    private readonly broker: NotificationEventBroker,
    @Optional()
    @Inject(NOTIFICATION_EVENT_OBSERVERS)
    observers?: NotificationEventObserver[],
  ) {
    this.observers = observers ?? [];
  }

  async publishPendingOutboxEvents(
    limit = 100,
    now: Date = new Date(),
  ): Promise<number> {
    const dueEvents = await this.prisma.outboxEvent.findMany({
      where: {
        status: OutboxEventStatus.PENDING,
        eventType: { in: Array.from(ALL_NOTIFICATION_EVENT_TYPES) },
        OR: [{ nextAttemptAt: null }, { nextAttemptAt: { lte: now } }],
      },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      take: limit,
    });

    let publishedCount = 0;

    for (const event of dueEvents) {
      const message: NotificationBrokerMessage = {
        outboxEventId: event.id.toString(),
        aggregateType: event.aggregateType,
        aggregateId: event.aggregateId.toString(),
        eventType: event.eventType,
        payload: event.payload as unknown as NotificationOutboxPayload,
        occurredAt: event.createdAt.toISOString(),
      };

      try {
        await this.broker.publish(message);
        await this.prisma.outboxEvent.update({
          where: { id: event.id },
          data: {
            status: OutboxEventStatus.PUBLISHED,
            publishedAt: now,
            nextAttemptAt: null,
          },
        });
        publishedCount += 1;
      } catch (error) {
        const nextRetry = event.retryCount + 1;
        const exhausted = nextRetry > MAX_OUTBOX_PUBLISH_RETRIES;
        const delayMs =
          OUTBOX_PUBLISH_BASE_DELAY_MS * Math.pow(2, nextRetry - 1);

        this.logger.error(
          `Failed to publish outbox event #${event.id.toString()} (${event.eventType}) via ${this.broker.name}: ${error instanceof Error ? error.message : 'unknown error'}`,
        );

        await this.prisma.outboxEvent.update({
          where: { id: event.id },
          data: {
            status: exhausted
              ? OutboxEventStatus.FAILED
              : OutboxEventStatus.PENDING,
            retryCount: exhausted ? MAX_OUTBOX_PUBLISH_RETRIES : nextRetry,
            nextAttemptAt: exhausted ? null : new Date(now.getTime() + delayMs),
          },
        });
      }
    }

    return publishedCount;
  }

  async consumeBrokerEvents(
    maxMessages = 100,
    now: Date = new Date(),
  ): Promise<number> {
    return this.broker.consume(
      async (message) => {
        const matchingObservers = this.observers.filter((observer) =>
          observer.supports(message.eventType),
        );
        for (const observer of matchingObservers) {
          await observer.handle(message, now);
        }
      },
      { maxMessages },
    );
  }

  async runWorkerCycle(
    now: Date = new Date(),
  ): Promise<OutboxWorkerCycleResult> {
    const publishedOutboxEvents = await this.publishPendingOutboxEvents(
      100,
      now,
    );
    const consumedBrokerMessages = await this.consumeBrokerEvents(100, now);
    const processedRetries =
      await this.notificationsService.processPendingRetries(now, {
        materializePendingOutbox: false,
      });

    return {
      publishedOutboxEvents,
      consumedBrokerMessages,
      processedRetries,
    };
  }
}
