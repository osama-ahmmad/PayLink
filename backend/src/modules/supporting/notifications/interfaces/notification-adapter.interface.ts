import type { NotificationChannel } from '../../../../common/enums/domain.enums.js';

export const NOTIFICATION_ADAPTERS = Symbol('NOTIFICATION_ADAPTERS');

/**
 * Hexagonal port for outbound notification channel adapters (FR-22, FR-23, BR-NOT-01).
 */
export interface OutboundNotificationPayload {
  readonly recipientUserId: bigint;
  readonly paymentId?: bigint | null;
  readonly channel: NotificationChannel;
  readonly destination: string;
  readonly messageBody: string;
  readonly eventType?: string;
  readonly idempotencyKey?: string;
}

export interface NotificationAdapter {
  supports(channel: NotificationChannel): boolean;
  send(payload: OutboundNotificationPayload): Promise<boolean>;
}
