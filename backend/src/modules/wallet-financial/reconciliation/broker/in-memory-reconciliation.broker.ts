import { Injectable } from '@nestjs/common';
import type {
  ReconciliationBrokerConsumeOptions,
  ReconciliationBrokerMessage,
  ReconciliationEventBroker,
} from '../interfaces/reconciliation-events.interface.js';

/**
 * Deterministic in-memory broker implementation used in unit tests and local
 * environments where `REDIS_URL` is not configured.
 *
 * Preserves at-least-once semantics: if the consumer handler throws, the
 * message remains unacknowledged in the pending queue and is redelivered on
 * the next `consume` call.
 */
@Injectable()
export class InMemoryReconciliationBroker implements ReconciliationEventBroker {
  readonly name = 'in-memory';
  private readonly queue: ReconciliationBrokerMessage[] = [];
  private sequence = 0;

  async publish(message: ReconciliationBrokerMessage): Promise<string> {
    const id = `${Date.now()}-${++this.sequence}`;
    this.queue.push({ ...message, messageId: id });
    return id;
  }

  async consume(
    handler: (message: ReconciliationBrokerMessage) => Promise<void>,
    options?: ReconciliationBrokerConsumeOptions,
  ): Promise<number> {
    const limit = Math.max(1, options?.maxMessages ?? 50);
    const snapshot = this.queue.slice(0, limit);
    let processed = 0;

    for (const message of snapshot) {
      try {
        await handler(message);
        const idx = this.queue.indexOf(message);
        if (idx >= 0) {
          this.queue.splice(idx, 1);
        }
        processed += 1;
      } catch (error) {
        if (options?.continueOnError) {
          options.onError?.(message, error);
          continue;
        }
        throw error;
      }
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
