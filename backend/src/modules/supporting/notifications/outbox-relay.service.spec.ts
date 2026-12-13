import { describe, expect, it, vi } from 'vitest';
import {
  NotificationChannel,
  NotificationStatus,
  OutboxEventStatus,
} from '../../../common/enums/domain.enums.js';
import type { PrismaService } from '../../../prisma/prisma.service.js';
import { InMemoryNotificationBroker } from './broker/in-memory-notification.broker.js';
import type { NotificationAdapter } from './interfaces/notification-adapter.interface.js';
import { NOTIFICATION_EVENT_TYPES } from './interfaces/notification-events.interface.js';
import { NotificationsService } from './notifications.service.js';
import { PaymentNotificationObserver } from './observers/payment-notification.observer.js';
import { OutboxRelayService } from './outbox-relay.service.js';

interface MockOutbox {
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

interface MockNotification {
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

function createRelayHarness(smsAdapterImpl?: () => Promise<boolean>) {
  let outboxSeq = 1n;
  let notifSeq = 1n;
  const outboxEvents: MockOutbox[] = [];
  const notifications: MockNotification[] = [];

  const prismaMock = {
    outboxEvent: {
      create: vi.fn(async ({ data }: { data: Partial<MockOutbox> }) => {
        const now = new Date();
        const row: MockOutbox = {
          id: outboxSeq++,
          aggregateType: data.aggregateType ?? 'Payment',
          aggregateId: data.aggregateId ?? 1n,
          eventType:
            data.eventType ??
            NOTIFICATION_EVENT_TYPES.NOTIFICATION_DISPATCH_REQUESTED,
          payload: (data.payload ?? {}) as Record<string, unknown>,
          status: data.status ?? OutboxEventStatus.PENDING,
          retryCount: 0,
          nextAttemptAt: data.nextAttemptAt ?? null,
          publishedAt: null,
          createdAt: now,
          updatedAt: now,
        };
        outboxEvents.push(row);
        return row;
      }),
      findMany: vi.fn(async () =>
        outboxEvents.filter((e) => e.status === OutboxEventStatus.PENDING),
      ),
      update: vi.fn(
        async ({
          where,
          data,
        }: {
          where: { id: bigint };
          data: Partial<MockOutbox>;
        }) => {
          const row = outboxEvents.find((e) => e.id === where.id)!;
          Object.assign(row, data, { updatedAt: new Date() });
          return row;
        },
      ),
    },
    notification: {
      create: vi.fn(async ({ data }: { data: Partial<MockNotification> }) => {
        const now = new Date();
        const row: MockNotification = {
          id: notifSeq++,
          userId: data.userId ?? 1n,
          paymentId: data.paymentId ?? null,
          outboxEventId: data.outboxEventId ?? null,
          channel: data.channel ?? NotificationChannel.SMS,
          destination: data.destination ?? '',
          messageBody: data.messageBody ?? '',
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
      }),
      findFirst: vi.fn(
        async ({
          where,
        }: {
          where: { outboxEventId?: bigint; channel?: NotificationChannel };
        }) =>
          notifications.find(
            (n) =>
              n.outboxEventId === where.outboxEventId &&
              n.channel === where.channel,
          ) ?? null,
      ),
      findMany: vi.fn(
        async ({
          where,
        }: {
          where?: {
            status?: { in?: NotificationStatus[] };
            OR?: Array<{ nextRetryAt?: null | { lte?: Date } }>;
          };
        } = {}) =>
          notifications.filter((n) => {
            if (where?.status?.in && !where.status.in.includes(n.status)) {
              return false;
            }
            if (where?.OR) {
              return where.OR.some((cond) => {
                if (cond.nextRetryAt === null) {
                  return n.nextRetryAt === null;
                }
                const lte = cond.nextRetryAt?.lte;
                return (
                  n.nextRetryAt !== null &&
                  lte !== undefined &&
                  n.nextRetryAt.getTime() <= lte.getTime()
                );
              });
            }
            return true;
          }),
      ),
      update: vi.fn(
        async ({
          where,
          data,
        }: {
          where: { id: bigint };
          data: Partial<MockNotification>;
        }) => {
          const row = notifications.find((n) => n.id === where.id)!;
          Object.assign(row, data, { updatedAt: new Date() });
          return row;
        },
      ),
    },
  };

  const smsAdapter: NotificationAdapter = {
    supports: (ch) => ch === NotificationChannel.SMS,
    send: vi.fn(smsAdapterImpl ?? (async () => true)),
  };

  const broker = new InMemoryNotificationBroker();
  const notificationsService = new NotificationsService(
    prismaMock as unknown as PrismaService,
    [smsAdapter],
  );
  const observer = new PaymentNotificationObserver(notificationsService);
  const relay = new OutboxRelayService(
    prismaMock as unknown as PrismaService,
    notificationsService,
    broker,
    [observer],
  );

  return {
    prismaMock,
    outboxEvents,
    notifications,
    smsAdapter,
    broker,
    notificationsService,
    observer,
    relay,
  };
}

describe('OutboxRelayService + PaymentNotificationObserver + Broker', () => {
  it('publishes pending outbox events to broker, consumes via Observer, and marks notification SENT', async () => {
    const h = createRelayHarness();

    await h.notificationsService.enqueueNotification({
      recipientUserId: 10n,
      paymentId: 500n,
      channel: NotificationChannel.SMS,
      destination: '+201001234567',
      messageBody: '',
      eventType: NOTIFICATION_EVENT_TYPES.PAYMENT_COMPLETED,
      templateKey: 'PAYMENT_COMPLETED',
      templateVariables: {
        paymentReference: 'PAY-RELAY-1',
        billerName: 'ElectroCo',
        totalAmount: '352.50',
      },
    });

    const cycle = await h.relay.runWorkerCycle();

    expect(cycle.publishedOutboxEvents).toBe(1);
    expect(cycle.consumedBrokerMessages).toBe(1);
    expect(h.outboxEvents[0]?.status).toBe(OutboxEventStatus.PUBLISHED);
    expect(h.notifications).toHaveLength(1);
    expect(h.notifications[0]?.status).toBe(NotificationStatus.SENT);
    expect(h.notifications[0]?.messageBody).toContain('PAY-RELAY-1');
  });

  it('survives worker restart without losing pending retries and deduplicates duplicate broker delivery', async () => {
    let shouldFail = true;
    const h = createRelayHarness(async () => {
      if (shouldFail) {
        throw { code: 'ECONNRESET', raw: 'socket hang up' };
      }
      return true;
    });

    await h.notificationsService.enqueueNotification({
      recipientUserId: 10n,
      paymentId: 501n,
      channel: NotificationChannel.SMS,
      destination: '+201001234567',
      messageBody: 'Restart durability test',
      eventType: NOTIFICATION_EVENT_TYPES.PAYMENT_COMPLETED,
    });

    // Worker 1 runs initial attempt -> fails -> schedules retry #1
    await h.relay.runWorkerCycle(new Date('2026-12-13T10:00:00.000Z'));
    expect(h.notifications).toHaveLength(1);
    expect(h.notifications[0]?.status).toBe(NotificationStatus.FAILED);
    expect(h.notifications[0]?.retryCount).toBe(1);
    expect(h.notifications[0]?.lastError).toContain('ECONNRESET');

    // Simulate worker restart: brand new OutboxRelayService + NotificationsService against same durable DB
    shouldFail = false;
    const restartedService = new NotificationsService(
      h.prismaMock as unknown as PrismaService,
      [h.smsAdapter],
    );
    const restartedObserver = new PaymentNotificationObserver(restartedService);
    const restartedRelay = new OutboxRelayService(
      h.prismaMock as unknown as PrismaService,
      restartedService,
      h.broker,
      [restartedObserver],
    );

    // Advance clock past exponential backoff (1000ms) -> succeeds on retry #1
    await restartedRelay.runWorkerCycle(new Date('2026-12-13T10:00:05.000Z'));
    expect(h.notifications[0]?.status).toBe(NotificationStatus.SENT);

    // Duplicate delivery of the exact same broker message does NOT create a duplicate row or re-send
    const sendCountBeforeDuplicate = vi.mocked(h.smsAdapter.send).mock.calls
      .length;
    await restartedObserver.handle({
      outboxEventId: h.outboxEvents[0]!.id.toString(),
      aggregateType: 'Payment',
      aggregateId: '501',
      eventType: NOTIFICATION_EVENT_TYPES.PAYMENT_COMPLETED,
      payload: h.outboxEvents[0]!.payload as never,
      occurredAt: new Date().toISOString(),
    });
    expect(h.notifications).toHaveLength(1);
    expect(vi.mocked(h.smsAdapter.send).mock.calls.length).toBe(
      sendCountBeforeDuplicate,
    );
  });

  it('schedules outbox publish retry when broker is temporarily unavailable', async () => {
    const h = createRelayHarness();
    vi.spyOn(h.broker, 'publish').mockRejectedValueOnce(
      new Error('Redis connection refused'),
    );

    await h.notificationsService.enqueueNotification({
      recipientUserId: 10n,
      paymentId: 502n,
      channel: NotificationChannel.SMS,
      destination: '+201001234567',
      messageBody: 'Broker outage test',
    });

    const published = await h.relay.publishPendingOutboxEvents(
      10,
      new Date('2026-12-13T10:00:00.000Z'),
    );
    expect(published).toBe(0);
    expect(h.outboxEvents[0]?.status).toBe(OutboxEventStatus.PENDING);
    expect(h.outboxEvents[0]?.retryCount).toBe(1);
    expect(h.outboxEvents[0]?.nextAttemptAt).toBeInstanceOf(Date);
  });

  it('regression: runWorkerCycle does not bypass broker on publish failure and duplicate broker delivery does not trigger extra retry attempts on FAILED notifications', async () => {
    const h = createRelayHarness(async () => {
      throw new Error('SMS provider 503');
    });

    // 1. Broker failure during runWorkerCycle must NOT bypass broker via processPendingRetries
    vi.spyOn(h.broker, 'publish').mockRejectedValueOnce(
      new Error('Redis temporarily unreachable'),
    );
    await h.notificationsService.enqueueNotification({
      recipientUserId: 10n,
      paymentId: 601n,
      channel: NotificationChannel.SMS,
      destination: '+201001234567',
      messageBody: 'No broker bypass',
      eventType: NOTIFICATION_EVENT_TYPES.PAYMENT_COMPLETED,
    });

    const failedCycle = await h.relay.runWorkerCycle(
      new Date('2026-12-13T10:00:00.000Z'),
    );
    expect(failedCycle.publishedOutboxEvents).toBe(0);
    expect(h.outboxEvents[0]?.status).toBe(OutboxEventStatus.PENDING);
    expect(h.notifications).toHaveLength(0);

    // 2. After broker recovers, initial delivery runs once -> FAILED (retryCount=1)
    await h.relay.runWorkerCycle(new Date('2026-12-13T10:00:05.000Z'));
    expect(h.notifications).toHaveLength(1);
    expect(h.notifications[0]?.status).toBe(NotificationStatus.FAILED);
    expect(h.notifications[0]?.retryCount).toBe(1);
    const sendCallsAfterInitial = vi.mocked(h.smsAdapter.send).mock.calls.length;
    expect(sendCallsAfterInitial).toBe(1);

    // 3. Duplicate broker redelivery even AFTER nextRetryAt elapsed must NOT trigger extra delivery
    await h.observer.handle(
      {
        outboxEventId: h.outboxEvents[0]!.id.toString(),
        aggregateType: 'Payment',
        aggregateId: '601',
        eventType: NOTIFICATION_EVENT_TYPES.PAYMENT_COMPLETED,
        payload: h.outboxEvents[0]!.payload as never,
        occurredAt: '2026-12-13T10:00:00.000Z',
      },
      new Date('2026-12-13T10:05:00.000Z'),
    );
    expect(vi.mocked(h.smsAdapter.send).mock.calls.length).toBe(
      sendCallsAfterInitial,
    );
    expect(h.notifications).toHaveLength(1);
  });
});
