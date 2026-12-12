import { Injectable, Logger } from '@nestjs/common';
import type {
  ReconciliationEventPublisher,
  ReconciliationOutboundEvent,
} from '../interfaces/reconciliation-events.interface.js';

/**
 * Default outbox-backed broker publisher port implementation.
 * Durable domain events are always written atomically to PostgreSQL
 * `outbox_events` inside `ReconciliationService`; once the team wires the
 * Phase 2 message broker (coordinated with Osama), a concrete broker
 * publisher binds to `RECONCILIATION_EVENT_PUBLISHER`.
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
