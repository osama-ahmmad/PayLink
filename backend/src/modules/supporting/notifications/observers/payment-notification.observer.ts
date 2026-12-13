import { Injectable } from '@nestjs/common';
import {
  ALL_NOTIFICATION_EVENT_TYPES,
  type NotificationBrokerMessage,
  type NotificationEventObserver,
} from '../interfaces/notification-events.interface.js';
import { NotificationsService } from '../notifications.service.js';

/**
 * Observer Pattern implementation (Brief §3.4 — Design Pattern #6).
 *
 * Subscribes to consumed payment & notification outbox events from the broker
 * and delegates idempotent notification persistence & channel dispatch to
 * `NotificationsService`.
 */
@Injectable()
export class PaymentNotificationObserver implements NotificationEventObserver {
  readonly name = 'PaymentNotificationObserver';

  constructor(private readonly notificationsService: NotificationsService) {}

  supports(eventType: string): boolean {
    return ALL_NOTIFICATION_EVENT_TYPES.has(eventType);
  }

  async handle(
    message: NotificationBrokerMessage,
    now?: Date,
  ): Promise<void> {
    await this.notificationsService.handleConsumedOutboxEvent(message, now);
  }
}
