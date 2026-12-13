import type { NotificationChannel } from '../../../../common/enums/domain.enums.js';
import type { NotificationTemplateKey } from './notification-events.interface.js';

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
  readonly subject?: string;
  readonly eventType?: string;
  readonly templateKey?: NotificationTemplateKey;
  readonly templateVariables?: Record<string, string>;
  readonly idempotencyKey?: string;
}

export interface NotificationAdapter {
  readonly providerName?: string;
  supports(channel: NotificationChannel): boolean;
  send(payload: OutboundNotificationPayload): Promise<boolean>;
}
