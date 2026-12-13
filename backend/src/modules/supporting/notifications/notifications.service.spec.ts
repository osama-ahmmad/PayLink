import { describe, expect, it, vi } from 'vitest';
import {
  NotificationChannel,
  NotificationStatus,
  OutboxEventStatus,
} from '../../../common/enums/domain.enums.js';
import type { PrismaService } from '../../../prisma/prisma.service.js';
import type { PrismaTransactionClient } from '../../../prisma/prisma.types.js';
import type {
  NotificationAdapter,
  OutboundNotificationPayload,
} from './interfaces/notification-adapter.interface.js';
import { NotificationsService } from './notifications.service.js';

interface StoredOutboxEvent {
  id: bigint;
  aggregateType: string;
  aggregateId: bigint;
  eventType: string;
  payload: Record<string, unknown>;
  status: OutboxEventStatus;
  retryCount: number;
  nextAttemptAt: Date | null;
  publishedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

interface StoredNotification {
  id: bigint;
  userId: bigint;
  paymentId: bigint | null;
  outboxEventId: bigint | null;
  channel: NotificationChannel;
  destination: string;
  messageBody: string;
  status: NotificationStatus;
  retryCount: number;
  nextRetryAt: Date | null;
  lastError: string | null;
  sentAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

function createHarness(options?: {
  smsBehavior?: (payload: OutboundNotificationPayload) => Promise<boolean>;
  pushBehavior?: (payload: OutboundNotificationPayload) => Promise<boolean>;
  emailBehavior?: (payload: OutboundNotificationPayload) => Promise<boolean>;
}) {
  let nextOutboxId = 1n;
  let nextNotificationId = 1n;
  const outboxEvents: StoredOutboxEvent[] = [];
  const notifications: StoredNotification[] = [];

  const outboxDelegate = {
    create: vi.fn(
      async ({
        data,
      }: {
        data: {
          aggregateType: string;
          aggregateId: bigint;
          eventType: string;
          payload: Record<string, unknown>;
          status?: OutboxEventStatus;
          nextAttemptAt?: Date | null;
        };
      }) => {
        const now = new Date();
        const row: StoredOutboxEvent = {
          id: nextOutboxId++,
          aggregateType: data.aggregateType,
          aggregateId: data.aggregateId,
          eventType: data.eventType,
          payload: data.payload,
          status: data.status ?? OutboxEventStatus.PENDING,
          retryCount: 0,
          nextAttemptAt: data.nextAttemptAt ?? null,
          publishedAt: null,
          createdAt: now,
          updatedAt: now,
        };
        outboxEvents.push(row);
        return row;
      },
    ),
    findMany: vi.fn(async () =>
      outboxEvents.filter((e) => e.status === OutboxEventStatus.PENDING),
    ),
    update: vi.fn(
      async ({
        where,
        data,
      }: {
        where: { id: bigint };
        data: Partial<StoredOutboxEvent>;
      }) => {
        const row = outboxEvents.find((e) => e.id === where.id);
        if (!row) {
          throw new Error(`OutboxEvent ${where.id} not found`);
        }
        Object.assign(row, data, { updatedAt: new Date() });
        return row;
      },
    ),
  };

  const notificationDelegate = {
    create: vi.fn(
      async ({
        data,
      }: {
        data: {
          userId: bigint;
          paymentId?: bigint | null;
          outboxEventId?: bigint | null;
          channel: NotificationChannel;
          destination: string;
          messageBody: string;
          status?: NotificationStatus;
          retryCount?: number;
          nextRetryAt?: Date | null;
          lastError?: string | null;
          sentAt?: Date | null;
        };
      }) => {
        const now = new Date();
        const row: StoredNotification = {
          id: nextNotificationId++,
          userId: data.userId,
          paymentId: data.paymentId ?? null,
          outboxEventId: data.outboxEventId ?? null,
          channel: data.channel,
          destination: data.destination,
          messageBody: data.messageBody,
          status: data.status ?? NotificationStatus.PENDING,
          retryCount: data.retryCount ?? 0,
          nextRetryAt: data.nextRetryAt ?? null,
          lastError: data.lastError ?? null,
          sentAt: data.sentAt ?? null,
          createdAt: now,
          updatedAt: now,
        };
        notifications.push(row);
        return row;
      },
    ),
    findFirst: vi.fn(
      async ({
        where,
      }: {
        where: {
          outboxEventId?: bigint | null;
          channel?: NotificationChannel;
        };
      }) => {
        return (
          notifications.find(
            (n) =>
              (where.outboxEventId === undefined ||
                n.outboxEventId === where.outboxEventId) &&
              (where.channel === undefined || n.channel === where.channel),
          ) ?? null
        );
      },
    ),
    findMany: vi.fn(
      async ({
        where,
      }: {
        where?: {
          status?: { in?: NotificationStatus[] } | NotificationStatus;
          OR?: Array<{ nextRetryAt?: null | { lte?: Date } }>;
        };
      } = {}) => {
        return notifications.filter((n) => {
          if (where?.status) {
            if (typeof where.status === 'string' && n.status !== where.status) {
              return false;
            }
            if (
              typeof where.status === 'object' &&
              where.status.in &&
              !where.status.in.includes(n.status)
            ) {
              return false;
            }
          }
          if (where?.OR) {
            const matchesAny = where.OR.some((cond) => {
              if (cond.nextRetryAt === null) {
                return n.nextRetryAt === null;
              }
              if (cond.nextRetryAt && 'lte' in cond.nextRetryAt) {
                const lte = cond.nextRetryAt.lte;
                return (
                  n.nextRetryAt !== null &&
                  lte !== undefined &&
                  n.nextRetryAt.getTime() <= lte.getTime()
                );
              }
              return false;
            });
            if (!matchesAny) {
              return false;
            }
          }
          return true;
        });
      },
    ),
    update: vi.fn(
      async ({
        where,
        data,
      }: {
        where: { id: bigint };
        data: Partial<StoredNotification>;
      }) => {
        const row = notifications.find((n) => n.id === where.id);
        if (!row) {
          throw new Error(`Notification ${where.id} not found`);
        }
        Object.assign(row, data, { updatedAt: new Date() });
        return row;
      },
    ),
  };

  const prismaMock = {
    outboxEvent: outboxDelegate,
    notification: notificationDelegate,
  };

  const smsAdapter: NotificationAdapter = {
    supports: (ch) => ch === NotificationChannel.SMS,
    send: vi.fn(
      options?.smsBehavior ??
        (async () => true),
    ),
  };

  const pushAdapter: NotificationAdapter = {
    supports: (ch) => ch === NotificationChannel.PUSH,
    send: vi.fn(
      options?.pushBehavior ??
        (async () => true),
    ),
  };

  const emailAdapter: NotificationAdapter = {
    supports: (ch) => ch === NotificationChannel.EMAIL,
    send: vi.fn(
      options?.emailBehavior ??
        (async () => true),
    ),
  };

  const service = new NotificationsService(
    prismaMock as unknown as PrismaService,
    [smsAdapter, pushAdapter, emailAdapter],
  );

  return {
    service,
    prismaMock,
    outboxEvents,
    notifications,
    smsAdapter,
    pushAdapter,
    emailAdapter,
  };
}

describe('NotificationsService (TDD - FR-22, FR-23, BR-NOT-01, Hard Case #5)', () => {
  it('Hard Case #5: persists outbox event in payment tx, keeps payment unaffected when SMS provider fails, retries 3 times, and marks UNDELIVERED', async () => {
    const h = createHarness({
      smsBehavior: async () => {
        throw new Error('SMS gateway 503 Service Unavailable');
      },
    });

    // Simulate payment outcome committing inside a DB transaction
    const paymentState = { id: 101n, status: 'COMPLETED' as const };
    await h.service.enqueueNotification(
      {
        recipientUserId: 10n,
        paymentId: paymentState.id,
        channel: NotificationChannel.SMS,
        destination: '+201001234567',
        messageBody:
          'PayLink payment PAY-HC5-001 for ElectroCo (352.50 EGP) completed successfully.',
      },
      h.prismaMock as unknown as PrismaTransactionClient,
    );

    // Payment remains COMPLETED and outbox event is durably persisted without calling provider synchronously
    expect(paymentState.status).toBe('COMPLETED');
    expect(h.outboxEvents).toHaveLength(1);
    expect(h.outboxEvents[0]?.status).toBe(OutboxEventStatus.PENDING);

    // Initial delivery + 3 automatic retries = 4 total delivery attempts -> UNDELIVERED
    for (let attempt = 0; attempt < 4; attempt++) {
      // Advance due timestamps to simulate exponential backoff elapsed
      for (const n of h.notifications) {
        if (n.nextRetryAt) {
          n.nextRetryAt = new Date(Date.now() - 1000);
        }
      }
      await h.service.processPendingRetries();
    }

    expect(paymentState.status).toBe('COMPLETED');
    expect(h.notifications).toHaveLength(1);
    expect(h.notifications[0]?.status).toBe(NotificationStatus.UNDELIVERED);
    expect(h.notifications[0]?.retryCount).toBe(3);
    expect(h.notifications[0]?.nextRetryAt).toBeNull();
    expect(h.notifications[0]?.lastError).toContain('503');
  });

  it('enqueues SMS, Push, and Email notifications durably in outbox_events and marks SENT on provider success', async () => {
    const h = createHarness();

    await h.service.enqueueNotification({
      recipientUserId: 20n,
      paymentId: 201n,
      channel: NotificationChannel.SMS,
      destination: '+201009998877',
      messageBody: 'SMS receipt',
    });
    await h.service.enqueueNotification({
      recipientUserId: 20n,
      paymentId: 201n,
      channel: NotificationChannel.PUSH,
      destination: '20',
      messageBody: 'Push receipt',
    });
    await h.service.enqueueNotification({
      recipientUserId: 20n,
      paymentId: 201n,
      channel: NotificationChannel.EMAIL,
      destination: 'customer@paylink.eg',
      messageBody: 'Email receipt',
    });

    expect(h.outboxEvents).toHaveLength(3);

    await h.service.processPendingRetries();

    expect(h.notifications).toHaveLength(3);
    for (const row of h.notifications) {
      expect(row.status).toBe(NotificationStatus.SENT);
      expect(row.sentAt).toBeInstanceOf(Date);
      expect(row.lastError).toBeNull();
    }
  });

  it('does not crash payment processing on invalid destination and marks notification UNDELIVERED', async () => {
    const h = createHarness();

    await expect(
      h.service.enqueueNotification({
        recipientUserId: 30n,
        paymentId: 301n,
        channel: NotificationChannel.EMAIL,
        destination: 'not-an-email',
        messageBody: 'Email receipt',
      }),
    ).resolves.toBeUndefined();

    await h.service.processPendingRetries();

    expect(h.notifications).toHaveLength(1);
    expect(h.notifications[0]?.status).toBe(NotificationStatus.UNDELIVERED);
    expect(h.notifications[0]?.lastError).toBeTruthy();
  });

  it('handles duplicate outbox processing idempotently without creating duplicate notifications', async () => {
    const h = createHarness();

    await h.service.enqueueNotification({
      recipientUserId: 40n,
      paymentId: 401n,
      channel: NotificationChannel.SMS,
      destination: '+201001112233',
      messageBody: 'Idempotent receipt',
    });

    await h.service.processPendingRetries();
    // Simulate re-processing / duplicate delivery cycle
    await h.service.processPendingRetries();

    expect(h.notifications).toHaveLength(1);
    expect(h.notifications[0]?.status).toBe(NotificationStatus.SENT);
  });
});
