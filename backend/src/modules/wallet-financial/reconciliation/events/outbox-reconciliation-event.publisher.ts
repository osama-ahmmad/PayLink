import { Injectable, Logger } from '@nestjs/common';
import type {
  ReconciliationEventPublisher,
  ReconciliationOutboundEvent,
} from '../interfaces/reconciliation-events.interface.js';

/**
 * Legacy no-op/outbox-only publisher kept for backward compatibility in isolated
 * unit tests. Production and Docker Compose wire `BrokerReconciliationEventPublisher`
 * backed by `RedisStreamsReconciliationBroker` via `RECONCILIATION_EVENT_PUBLISHER`.
 */
@Injectable()
export class OutboxOnlyReconciliationEventPublisher
  implements ReconciliationEventPublisher
{
  private readonly logger = new Logger(
    OutboxOnlyReconciliationEventPublisher.name,
  );

  async publish(event: ReconciliationOutboundEvent): Promise<void> {
    this.logger.debug(
      `Recorded reconciliation event "${event.eventType}" for report#${event.reportId} in transactional outbox`,
    );
  }
}
