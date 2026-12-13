import { Injectable } from '@nestjs/common';
import type {
  NotificationBrokerConsumeOptions,
  NotificationBrokerMessage,
  NotificationEventBroker,
} from '../interfaces/notification-events.interface.js';

/**
 * Deterministic in-memory broker implementation used in unit tests and local
 * environments where REDIS_URL is not configured.
 *
 * Preserves at-least-once semantics: if the consumer handler throws, the
 * message remains unacknowledged and is redelivered on the next consume call.
 */
@Injectable()
export class InMemoryNotificationBroker implements NotificationEventBroker {
  readonly name = 'in-memory';
  private readonly queue: NotificationBrokerMessage[] = [];
  private sequence = 0;

  async publish(message: NotificationBrokerMessage): Promise<string> {
    const id = `${Date.now()}-${++this.sequence}`;
    this.queue.push({ ...message, messageId: id });
    return id;
  }

  async consume(
    handler: (message: NotificationBrokerMessage) => Promise<void>,
    options?: NotificationBrokerConsumeOptions,
  ): Promise<number> {
    const limit = Math.max(1, options?.maxMessages ?? 50);
    let processed = 0;

    while (processed < limit && this.queue.length > 0) {
      const next = this.queue[0];
      if (!next) {
        break;
      }
      await handler(next);
      this.queue.shift();
      processed += 1;
    }

    return processed;
  }

  async isReady(): Promise<boolean> {
    return true;
  }

  async close(): Promise<void> {
    // No external socket to close
  }

  getPendingCount(): number {
    return this.queue.length;
  }
}
