import type { NotificationChannel } from '../../../../common/enums/domain.enums.js';

/**
 * Hexagonal port for outbound notification channel adapters (FR-22, FR-23, BR-NOT-01).
 */
export interface OutboundNotificationPayload {
  readonly recipientUserId: bigint;
  readonly paymentId?: bigint | null;
  readonly channel: NotificationChannel;
  readonly destination: string;
  readonly messageBody: string;
}

export interface NotificationAdapter {
  supports(channel: NotificationChannel): boolean;
  send(payload: OutboundNotificationPayload): Promise<boolean>;
}
