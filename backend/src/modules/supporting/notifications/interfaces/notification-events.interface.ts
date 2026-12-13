import type { NotificationChannel } from '../../../../common/enums/domain.enums.js';

export const NOTIFICATION_EVENT_TYPES = {
  NOTIFICATION_DISPATCH_REQUESTED: 'notification.dispatch.requested',
  PAYMENT_COMPLETED: 'payment.completed',
  PAYMENT_FAILED: 'payment.failed',
  PAYMENT_REFUNDED: 'payment.refunded',
  PAYMENT_UNKNOWN: 'payment.unknown',
  PAYMENT_OTP_REQUESTED: 'payment.otp.requested',
  REFUND_COMPLETED: 'refund.completed',
  DISPUTE_REJECTED: 'dispute.rejected',
} as const;

export type NotificationEventType =
  (typeof NOTIFICATION_EVENT_TYPES)[keyof typeof NOTIFICATION_EVENT_TYPES];

export const ALL_NOTIFICATION_EVENT_TYPES: ReadonlySet<string> = new Set(
  Object.values(NOTIFICATION_EVENT_TYPES),
);

export type NotificationTemplateKey =
  | 'PAYMENT_COMPLETED'
  | 'PAYMENT_FAILED'
  | 'PAYMENT_REFUNDED'
  | 'PAYMENT_UNKNOWN'
  | 'PAYMENT_OTP_REQUESTED'
  | 'REFUND_COMPLETED'
  | 'DISPUTE_REJECTED';

export interface NotificationOutboxPayload {
  readonly recipientUserId: string;
  readonly paymentId: string | null;
  readonly channel: NotificationChannel;
  readonly destination: string;
  readonly messageBody: string;
  readonly subject?: string;
  readonly eventType: string;
  readonly templateKey?: NotificationTemplateKey;
  readonly templateVariables?: Record<string, string>;
  readonly idempotencyKey?: string;
}

export interface NotificationBrokerMessage {
  readonly messageId?: string;
  readonly outboxEventId: string;
  readonly aggregateType: string;
  readonly aggregateId: string;
  readonly eventType: string;
  readonly payload: NotificationOutboxPayload;
  readonly occurredAt: string;
}

export interface NotificationBrokerConsumeOptions {
  readonly maxMessages?: number;
  readonly blockMs?: number;
}

export const NOTIFICATION_EVENT_BROKER = Symbol('NOTIFICATION_EVENT_BROKER');
export const NOTIFICATION_EVENT_OBSERVERS = Symbol(
  'NOTIFICATION_EVENT_OBSERVERS',
);

/**
 * Hexagonal port for the Phase 2 asynchronous message broker
 * (Redis Streams in Docker Compose / production; InMemory in unit tests).
 */
export interface NotificationEventBroker {
  readonly name: string;
  publish(message: NotificationBrokerMessage): Promise<string>;
  consume(
    handler: (message: NotificationBrokerMessage) => Promise<void>,
    options?: NotificationBrokerConsumeOptions,
  ): Promise<number>;
  isReady(): Promise<boolean>;
  close(): Promise<void>;
}

/**
 * Observer Pattern contract (Brief §3.4 — Design Pattern #6).
 * Observers subscribe to domain notification events consumed from the broker.
 */
export interface NotificationEventObserver {
  readonly name: string;
  supports(eventType: string): boolean;
  handle(message: NotificationBrokerMessage, now?: Date): Promise<void>;
}
