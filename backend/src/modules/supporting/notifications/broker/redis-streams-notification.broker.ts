import { RedisStreamsClient } from '../../../../common/broker/redis-streams.client.js';
import type {
  NotificationBrokerConsumeOptions,
  NotificationBrokerMessage,
  NotificationEventBroker,
} from '../interfaces/notification-events.interface.js';

export interface RedisStreamsBrokerConfig {
  readonly redisUrl: string;
  readonly streamKey?: string;
  readonly consumerGroup?: string;
  readonly consumerName?: string;
  readonly connectTimeoutMs?: number;
}

const DEFAULT_STREAM_KEY = 'paylink:notifications:events';
const DEFAULT_CONSUMER_GROUP = 'paylink-notification-workers';

/**
 * Redis Streams adapter for `NotificationsModule` backed by the shared
 * domain-agnostic `RedisStreamsClient` (`common/broker/redis-streams.client.ts`).
 *
 * Selected in ADR-002 for PayLink Phase 2 asynchronous event-driven delivery.
 */
export class RedisStreamsNotificationBroker implements NotificationEventBroker {
  readonly name = 'redis-streams';
  private readonly client: RedisStreamsClient;

  constructor(config: RedisStreamsBrokerConfig) {
    this.client = new RedisStreamsClient({
      redisUrl: config.redisUrl,
      streamKey: config.streamKey ?? DEFAULT_STREAM_KEY,
      consumerGroup: config.consumerGroup ?? DEFAULT_CONSUMER_GROUP,
      consumerName: config.consumerName,
      connectTimeoutMs: config.connectTimeoutMs,
    });
  }

  async publish(message: NotificationBrokerMessage): Promise<string> {
    return this.client.publish(message.eventType, message, {
      outboxEventId: message.outboxEventId,
    });
  }

  async consume(
    handler: (message: NotificationBrokerMessage) => Promise<void>,
    options?: NotificationBrokerConsumeOptions,
  ): Promise<number> {
    return this.client.consume<NotificationBrokerMessage>(
      async (streamMessage) => {
        await handler({
          ...streamMessage.payload,
          messageId: streamMessage.messageId,
        });
      },
      options,
    );
  }

  async isReady(): Promise<boolean> {
    return this.client.isReady();
  }

  async close(): Promise<void> {
    await this.client.close();
  }
}
