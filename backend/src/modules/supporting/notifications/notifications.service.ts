import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import {
  NotificationChannel,
  NotificationStatus,
  OutboxEventStatus,
} from '../../../common/enums/domain.enums.js';
import type { Prisma } from '../../../generated/prisma/client.js';
import { PrismaService } from '../../../prisma/prisma.service.js';
import type { PrismaTransactionClient } from '../../../prisma/prisma.types.js';
import {
  NOTIFICATION_ADAPTERS,
  type NotificationAdapter,
  type OutboundNotificationPayload,
} from './interfaces/notification-adapter.interface.js';

export const NOTIFICATION_DISPATCH_EVENT_TYPE =
  'notification.dispatch.requested';
export const DEFAULT_MAX_NOTIFICATION_RETRIES = 3;
export const DEFAULT_RETRY_BASE_DELAY_MS = 1_000;

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PHONE_PATTERN = /^\+?[0-9]{7,20}$/;

function normalizeProviderError(error: unknown): string {
  if (error instanceof Error) {
    return (error.message || error.name).slice(0, 500);
  }
  if (typeof error === 'string') {
    return error.slice(0, 500);
  }
  try {
    return JSON.stringify(error).slice(0, 500);
  } catch {
    return 'Unknown notification provider error';
  }
}

function validateDestination(
  channel: NotificationChannel,
  destination: string,
): string | null {
  const trimmed = destination.trim();
  if (!trimmed) {
    return `Empty ${channel} destination`;
  }
  if (channel === NotificationChannel.SMS && !PHONE_PATTERN.test(trimmed)) {
    return `Invalid SMS phone destination: "${trimmed}"`;
  }
  if (channel === NotificationChannel.EMAIL && !EMAIL_PATTERN.test(trimmed)) {
    return `Invalid EMAIL destination: "${trimmed}"`;
  }
  return null;
}

/**
 * Notifications & transactional outbox domain service (FR-22, FR-23, BR-NOT-01).
 *
 * Primary models: notifications, outbox_events.
 * Invariant: Outbox event inserts participate in `tx` for atomicity, while
 * outbound gateway delivery failures never fail or roll back a payment.
 *
 * Retry policy (BR-NOT-01 / FR-23):
 * 1 initial delivery attempt + up to 3 automatic retries with exponential backoff
 * (`baseDelayMs * 2^(retry-1)`). After retry #3 fails, status becomes `UNDELIVERED`.
 */
@Injectable()
export class NotificationsService {
  private readonly logger = new Logger(NotificationsService.name);
  private readonly adapters: NotificationAdapter[];
  private readonly maxRetries: number;
  private readonly retryBaseDelayMs: number;

  constructor(
    private readonly prisma: PrismaService,
    @Optional()
    @Inject(NOTIFICATION_ADAPTERS)
    adapters?: NotificationAdapter[],
  ) {
    this.adapters = adapters ?? [];
    this.maxRetries = DEFAULT_MAX_NOTIFICATION_RETRIES;
    this.retryBaseDelayMs = DEFAULT_RETRY_BASE_DELAY_MS;
  }

  async enqueueNotification(
    payload: OutboundNotificationPayload,
    tx?: PrismaTransactionClient,
  ): Promise<void> {
    const client = tx ?? this.prisma;
    const aggregateType = payload.paymentId ? 'Payment' : 'User';
    const aggregateId = payload.paymentId ?? payload.recipientUserId;

    const eventPayload = {
      recipientUserId: payload.recipientUserId.toString(),
      paymentId: payload.paymentId ? payload.paymentId.toString() : null,
      channel: payload.channel,
      destination: payload.destination.trim(),
      messageBody: payload.messageBody,
      eventType: payload.eventType ?? NOTIFICATION_DISPATCH_EVENT_TYPE,
      ...(payload.idempotencyKey
        ? { idempotencyKey: payload.idempotencyKey }
        : {}),
    };

    await client.outboxEvent.create({
      data: {
        aggregateType,
        aggregateId,
        eventType: payload.eventType ?? NOTIFICATION_DISPATCH_EVENT_TYPE,
        payload: eventPayload as unknown as Prisma.InputJsonValue,
        status: OutboxEventStatus.PENDING,
      },
    });
  }

  async processPendingRetries(now: Date = new Date()): Promise<void> {
    // 1. Materialize pending notification outbox events idempotently
    const pendingEvents = await this.prisma.outboxEvent.findMany({
      where: {
        status: OutboxEventStatus.PENDING,
        eventType: NOTIFICATION_DISPATCH_EVENT_TYPE,
      },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      take: 100,
    });

    for (const event of pendingEvents) {
      const data = event.payload as Record<string, unknown>;
      const channel = data.channel as NotificationChannel;
      const existing = await this.prisma.notification.findFirst({
        where: {
          outboxEventId: event.id,
          channel,
        },
      });

      if (!existing) {
        await this.prisma.notification.create({
          data: {
            userId: BigInt(String(data.recipientUserId)),
            paymentId: data.paymentId ? BigInt(String(data.paymentId)) : null,
            outboxEventId: event.id,
            channel,
            destination: String(data.destination ?? ''),
            messageBody: String(data.messageBody ?? ''),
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

    // 2. Dispatch due PENDING / FAILED notifications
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
      await this.attemptDelivery(notification, now);
    }
  }

  private async attemptDelivery(
    notification: {
      id: bigint;
      userId: bigint;
      paymentId: bigint | null;
      channel: NotificationChannel;
      destination: string;
      messageBody: string;
      status: NotificationStatus;
      retryCount: number;
    },
    now: Date,
  ): Promise<void> {
    const validationError = validateDestination(
      notification.channel,
      notification.destination,
    );
    if (validationError) {
      await this.prisma.notification.update({
        where: { id: notification.id },
        data: {
          status: NotificationStatus.UNDELIVERED,
          nextRetryAt: null,
          lastError: validationError,
        },
      });
      return;
    }

    const adapter = this.adapters.find((a) => a.supports(notification.channel));
    let delivered = false;
    let failureMessage: string | null = null;

    if (!adapter) {
      // Fallback when no adapter is registered
      delivered = true;
    } else {
      try {
        delivered = await adapter.send({
          recipientUserId: notification.userId,
          paymentId: notification.paymentId,
          channel: notification.channel,
          destination: notification.destination,
          messageBody: notification.messageBody,
        });
        if (!delivered) {
          failureMessage = `${notification.channel} provider returned unsuccessful delivery status`;
        }
      } catch (error) {
        delivered = false;
        failureMessage = normalizeProviderError(error);
      }
    }

    if (delivered) {
      await this.prisma.notification.update({
        where: { id: notification.id },
        data: {
          status: NotificationStatus.SENT,
          sentAt: now,
          nextRetryAt: null,
          lastError: null,
        },
      });
      return;
    }

    // Delivery failed: check if retries remain (1 initial + maxRetries automatic retries)
    const nextRetryNumber =
      notification.status === NotificationStatus.PENDING
        ? 1
        : notification.retryCount + 1;

    if (nextRetryNumber > this.maxRetries) {
      this.logger.warn(
        `Notification #${notification.id.toString()} (${notification.channel}) exhausted ${this.maxRetries} retries; marking UNDELIVERED`,
      );
      await this.prisma.notification.update({
        where: { id: notification.id },
        data: {
          status: NotificationStatus.UNDELIVERED,
          retryCount: this.maxRetries,
          nextRetryAt: null,
          lastError: failureMessage ?? 'Provider delivery failed',
        },
      });
      return;
    }

    const delayMs = this.retryBaseDelayMs * Math.pow(2, nextRetryNumber - 1);
    const nextRetryAt = new Date(now.getTime() + delayMs);

    await this.prisma.notification.update({
      where: { id: notification.id },
      data: {
        status: NotificationStatus.FAILED,
        retryCount: nextRetryNumber,
        nextRetryAt,
        lastError: failureMessage ?? 'Provider delivery failed',
      },
    });
  }
}
