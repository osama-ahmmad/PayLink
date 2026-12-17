import * as os from 'node:os';
import { RedisStreamsClient } from '../../../../common/broker/redis-streams.client.js';
import type {
  ReconciliationBrokerConsumeOptions,
  ReconciliationBrokerMessage,
  ReconciliationEventBroker,
} from '../interfaces/reconciliation-events.interface.js';

export interface RedisStreamsReconciliationBrokerConfig {
  readonly redisUrl: string;
  readonly streamKey?: string;
  readonly consumerGroup?: string;
  readonly consumerName?: string;
  readonly connectTimeoutMs?: number;
  readonly claimIdleTimeMs?: number;
}

export const DEFAULT_RECONCILIATION_STREAM_KEY = 'paylink:reconciliation:events';
export const DEFAULT_RECONCILIATION_CONSUMER_GROUP =
  'paylink-reconciliation-workers';

/**
 * Durable Redis Streams broker adapter for `ReconciliationModule` backed by
 * the shared domain-agnostic `RedisStreamsClient`.
 *
 * Uses a dedicated stream (`paylink:reconciliation:events`) and consumer group
 * (`paylink-reconciliation-workers`) completely isolated from Notifications.
 */
export class RedisStreamsReconciliationBroker
  implements ReconciliationEventBroker
{
  readonly name = 'redis-streams';
  private readonly client: RedisStreamsClient;

  constructor(config: RedisStreamsReconciliationBrokerConfig) {
    this.client = new RedisStreamsClient({
      redisUrl: config.redisUrl,
      streamKey: config.streamKey ?? DEFAULT_RECONCILIATION_STREAM_KEY,
      consumerGroup:
        config.consumerGroup ?? DEFAULT_RECONCILIATION_CONSUMER_GROUP,
      consumerName:
        config.consumerName ?? `reconciliation-worker-${os.hostname()}`,
      connectTimeoutMs: config.connectTimeoutMs,
      claimIdleTimeMs: config.claimIdleTimeMs,
    });
  }

  getStreamKey(): string {
    return this.client.getStreamKey();
  }

  getConsumerGroup(): string {
    return this.client.getConsumerGroup();
  }

  getConsumerName(): string {
    return this.client.getConsumerName();
  }

  async publish(message: ReconciliationBrokerMessage): Promise<string> {
    const extraFields: Record<string, string> = {
      eventId: message.eventId,
    };
    if (message.outboxEventId !== undefined) {
      extraFields.outboxEventId = message.outboxEventId;
    }

    return this.client.publish(message.eventType, message, extraFields);
  }

  async consume(
    handler: (message: ReconciliationBrokerMessage) => Promise<void>,
    options?: ReconciliationBrokerConsumeOptions,
  ): Promise<number> {
    return this.client.consume<ReconciliationBrokerMessage>(
      async (streamMessage) => {
        await handler({
          ...streamMessage.payload,
          messageId: streamMessage.messageId,
        });
      },
      options
        ? {
            maxMessages: options.maxMessages,
            blockMs: options.blockMs,
            claimIdleTimeMs: options.claimIdleTimeMs,
            continueOnError: options.continueOnError,
            onError: options.onError
              ? (streamMessage, error) => {
                  const payload =
                    streamMessage.payload as ReconciliationBrokerMessage;
                  options.onError?.(
                    { ...payload, messageId: streamMessage.messageId },
                    error,
                  );
                }
              : undefined,
          }
        : undefined,
    );
  }

  async isReady(): Promise<boolean> {
    return this.client.isReady();
  }

  async close(): Promise<void> {
    await this.client.close();
  }
}
