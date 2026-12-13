import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  NotificationChannel,
  NotificationStatus,
  OutboxEventStatus,
} from '../../../common/enums/domain.enums.js';
import type { Prisma } from '../../../generated/prisma/client.js';
import { PrismaService } from '../../../prisma/prisma.service.js';
import type { PrismaTransactionClient } from '../../../prisma/prisma.types.js';
import { NotificationAdapterRegistry } from './adapters/notification-adapter.registry.js';
import {
  normalizeNotificationError,
  validateNotificationDestination,
} from './adapters/notification-error.util.js';
import {
  NOTIFICATION_ADAPTERS,
  type NotificationAdapter,
  type OutboundNotificationPayload,
} from './interfaces/notification-adapter.interface.js';
import {
  ALL_NOTIFICATION_EVENT_TYPES,
  NOTIFICATION_EVENT_TYPES,
  type NotificationBrokerMessage,
  type NotificationOutboxPayload,
} from './interfaces/notification-events.interface.js';
import {
  computeNextNotificationRetryTransition,
  DEFAULT_MAX_NOTIFICATION_RETRIES,
  DEFAULT_NOTIFICATION_RETRY_BASE_DELAY_MS,
} from './policy/notification-retry.policy.js';
import { NotificationTemplateEngine } from './templates/notification-template.engine.js';

export interface NotificationDeliveryRecord {
  readonly id: bigint;
  readonly userId: bigint;
  readonly paymentId: bigint | null;
  readonly outboxEventId: bigint | null;
  readonly channel: NotificationChannel;
  readonly destination: string;
  readonly messageBody: string;
  readonly status: NotificationStatus;
  readonly retryCount: number;
  readonly nextRetryAt: Date | null;
  readonly lastError: string | null;
  readonly sentAt: Date | null;
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

/**
 * Notifications & transactional outbox domain service (FR-22, FR-23, BR-NOT-01).
 *
 * Primary models: notifications, outbox_events.
 * Invariant: Outbox event inserts participate in `tx` for atomicity, while
 * outbound gateway delivery failures never fail or roll back a payment.
 */
@Injectable()
export class NotificationsService {
  private readonly logger = new Logger(NotificationsService.name);
  private readonly adapterRegistry: NotificationAdapterRegistry;
  private readonly templateEngine: NotificationTemplateEngine;
  private readonly maxRetries: number;
  private readonly retryBaseDelayMs: number;

  constructor(
    private readonly prisma: PrismaService,
    @Optional()
    @Inject(NOTIFICATION_ADAPTERS)
    adapters?: NotificationAdapter[],
    @Optional() adapterRegistry?: NotificationAdapterRegistry,
    @Optional() templateEngine?: NotificationTemplateEngine,
    @Optional() configService?: ConfigService,
  ) {
    this.adapterRegistry =
      adapterRegistry ?? new NotificationAdapterRegistry(adapters ?? []);
    this.templateEngine = templateEngine ?? new NotificationTemplateEngine();
    this.maxRetries =
      configService?.get<number>('NOTIFICATION_MAX_RETRIES') ??
      DEFAULT_MAX_NOTIFICATION_RETRIES;
    this.retryBaseDelayMs =
      configService?.get<number>('NOTIFICATION_RETRY_BASE_DELAY_MS') ??
      DEFAULT_NOTIFICATION_RETRY_BASE_DELAY_MS;
  }

  /**
   * Durably enqueues an outbound notification into `outbox_events`.
   * When `tx` is supplied, the outbox row commits/rolls back atomically with
   * the caller's payment or financial transaction. External providers are NEVER
   * invoked here.
   */
  async enqueueNotification(
    payload: OutboundNotificationPayload,
    tx?: PrismaTransactionClient,
  ): Promise<void> {
    const client = tx ?? this.prisma;
    const aggregateType = payload.paymentId ? 'Payment' : 'User';
    const aggregateId = payload.paymentId ?? payload.recipientUserId;

    let messageBody = payload.messageBody;
    let subject = payload.subject;
    if (payload.templateKey) {
      const rendered = this.templateEngine.render(
        payload.templateKey,
        payload.channel,
        payload.templateVariables ?? {},
      );
      if (!messageBody.trim()) {
        messageBody = rendered.body;
      }
      if (!subject && rendered.subject) {
        subject = rendered.subject;
      }
    }

    const eventType =
      payload.eventType ??
      NOTIFICATION_EVENT_TYPES.NOTIFICATION_DISPATCH_REQUESTED;

    const eventPayload: NotificationOutboxPayload = {
      recipientUserId: payload.recipientUserId.toString(),
      paymentId: payload.paymentId ? payload.paymentId.toString() : null,
      channel: payload.channel,
      destination: payload.destination.trim(),
      messageBody,
      ...(subject ? { subject } : {}),
      eventType,
      ...(payload.templateKey ? { templateKey: payload.templateKey } : {}),
      ...(payload.templateVariables
        ? { templateVariables: payload.templateVariables }
        : {}),
      ...(payload.idempotencyKey
        ? { idempotencyKey: payload.idempotencyKey }
        : {}),
    };

    await client.outboxEvent.create({
      data: {
        aggregateType,
        aggregateId,
        eventType,
        payload: eventPayload as unknown as Prisma.InputJsonValue,
        status: OutboxEventStatus.PENDING,
      },
    });
  }

  /**
   * Idempotently handles a consumed broker message (invoked by
   * `PaymentNotificationObserver`). Duplicate event delivery for the same
   * `(outboxEventId, channel)` never creates duplicate notification rows and
   * never re-dispatches already `SENT` or `UNDELIVERED` notifications.
   */
  async handleConsumedOutboxEvent(
    message: NotificationBrokerMessage,
    now: Date = new Date(),
  ): Promise<NotificationDeliveryRecord> {
    const outboxEventId = BigInt(message.outboxEventId);
    const data = message.payload;
    const channel = data.channel;

    const existing = await this.prisma.notification.findFirst({
      where: {
        outboxEventId,
        channel,
      },
    });

    if (existing) {
      // Strictly idempotent: once a notification row exists for (outboxEventId, channel),
      // duplicate broker redelivery must never trigger an out-of-band delivery attempt.
      // Scheduled retries (and crash-recovered PENDING rows) are owned exclusively by
      // processPendingRetries().
      return existing;
    }

    let messageBody = data.messageBody ?? '';
    let subject = data.subject;
    if (data.templateKey && !messageBody.trim()) {
      const rendered = this.templateEngine.render(
        data.templateKey,
        channel,
        data.templateVariables ?? {},
      );
      messageBody = rendered.body;
      subject = subject ?? rendered.subject;
    }

    const created = await this.prisma.notification.create({
      data: {
        userId: BigInt(String(data.recipientUserId)),
        paymentId: data.paymentId ? BigInt(String(data.paymentId)) : null,
        outboxEventId,
        channel,
        destination: String(data.destination ?? '').trim(),
        messageBody,
        status: NotificationStatus.PENDING,
        retryCount: 0,
      },
    });

    return this.attemptDelivery(created, subject, now);
  }

  /**
   * Processes due `PENDING` / `FAILED` notifications and retries failed
   * deliveries with exponential backoff up to `maxRetries` (default 3) before
   * marking them `UNDELIVERED`.
   *
   * Also materializes any directly-pending notification `outbox_events` if a
   * caller invokes `processPendingRetries()` without running `OutboxRelayService`
   * first (preserving backwards compatibility with direct unit/scheduler calls).
   */
  async processPendingRetries(
    now: Date = new Date(),
    options?: { materializePendingOutbox?: boolean },
  ): Promise<number> {
    const shouldMaterializeOutbox = options?.materializePendingOutbox ?? true;

    // 1. Optionally materialize unpublished notification outbox events idempotently
    //    (only when called standalone without OutboxRelayService owning broker publishing)
    if (shouldMaterializeOutbox) {
      const pendingEvents = await this.prisma.outboxEvent.findMany({
        where: {
          status: OutboxEventStatus.PENDING,
          eventType: { in: Array.from(ALL_NOTIFICATION_EVENT_TYPES) },
          OR: [{ nextAttemptAt: null }, { nextAttemptAt: { lte: now } }],
        },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        take: 100,
      });

      for (const event of pendingEvents) {
        const data = event.payload as unknown as NotificationOutboxPayload;
        const existing = await this.prisma.notification.findFirst({
          where: {
            outboxEventId: event.id,
            channel: data.channel,
          },
        });

        if (!existing) {
          let messageBody = data.messageBody ?? '';
          if (data.templateKey && !messageBody.trim()) {
            messageBody = this.templateEngine.render(
              data.templateKey,
              data.channel,
              data.templateVariables ?? {},
            ).body;
          }

          await this.prisma.notification.create({
            data: {
              userId: BigInt(String(data.recipientUserId)),
              paymentId: data.paymentId ? BigInt(String(data.paymentId)) : null,
              outboxEventId: event.id,
              channel: data.channel,
              destination: String(data.destination ?? '').trim(),
              messageBody,
              status: NotificationStatus.PENDING,
              retryCount: 0,
            },
          });
        }

        await this.prisma.outboxEvent.update({
          where: { id: event.id },
          data: {
            status: OutboxEventStatus.PUBLISHED,
            publishedAt: now,
          },
        });
      }
    }

    // 2. Process due PENDING / FAILED notifications
    const dueNotifications = await this.prisma.notification.findMany({
      where: {
        status: {
          in: [NotificationStatus.PENDING, NotificationStatus.FAILED],
        },
        OR: [{ nextRetryAt: null }, { nextRetryAt: { lte: now } }],
      },
      orderBy: [{ nextRetryAt: 'asc' }, { id: 'asc' }],
      take: 100,
    });

    for (const notification of dueNotifications) {
      await this.attemptDelivery(notification, undefined, now);
    }

    return dueNotifications.length;
  }

  async findByPaymentId(
    paymentId: bigint,
  ): Promise<NotificationDeliveryRecord[]> {
    return this.prisma.notification.findMany({
      where: { paymentId },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
  }

  private async attemptDelivery(
    notification: NotificationDeliveryRecord,
    subject: string | undefined,
    now: Date,
  ): Promise<NotificationDeliveryRecord> {
    const validationError = validateNotificationDestination(
      notification.channel,
      notification.destination,
    );
    if (validationError) {
      return this.prisma.notification.update({
        where: { id: notification.id },
        data: {
          status: NotificationStatus.UNDELIVERED,
          nextRetryAt: null,
          lastError: validationError,
        },
      });
    }

    const adapter = this.adapterRegistry.resolve(notification.channel);
    let delivered: boolean;
    let normalizedErrorMessage: string | null = null;
    let retryable = true;

    if (!adapter) {
      delivered = true;
    } else {
      try {
        delivered = await adapter.send({
          recipientUserId: notification.userId,
          paymentId: notification.paymentId,
          channel: notification.channel,
          destination: notification.destination,
          messageBody: notification.messageBody,
          ...(subject ? { subject } : {}),
        });
        if (!delivered) {
          normalizedErrorMessage = `${notification.channel} provider returned unsuccessful delivery status`;
        }
      } catch (error) {
        delivered = false;
        const normalized = normalizeNotificationError(
          error,
          notification.channel,
        );
        normalizedErrorMessage = `${normalized.code}: ${normalized.message}`;
        retryable = normalized.retryable;
      }
    }

    if (delivered) {
      return this.prisma.notification.update({
        where: { id: notification.id },
        data: {
          status: NotificationStatus.SENT,
          sentAt: now,
          nextRetryAt: null,
          lastError: null,
        },
      });
    }

    if (!retryable) {
      return this.prisma.notification.update({
        where: { id: notification.id },
        data: {
          status: NotificationStatus.UNDELIVERED,
          nextRetryAt: null,
          lastError: normalizedErrorMessage ?? 'Permanent provider error',
        },
      });
    }

    const transition = computeNextNotificationRetryTransition({
      currentStatus: notification.status,
      currentRetryCount: notification.retryCount,
      maxRetries: this.maxRetries,
      baseDelayMs: this.retryBaseDelayMs,
      now,
    });

    if (transition.exhausted) {
      this.logger.warn(
        `Notification #${notification.id.toString()} (${notification.channel}) exhausted ${this.maxRetries} retries; marking UNDELIVERED`,
      );
    }

    return this.prisma.notification.update({
      where: { id: notification.id },
      data: {
        status: transition.status,
        retryCount: transition.retryCount,
        nextRetryAt: transition.nextRetryAt,
        lastError: normalizedErrorMessage ?? 'Provider delivery failed',
      },
    });
  }
}
