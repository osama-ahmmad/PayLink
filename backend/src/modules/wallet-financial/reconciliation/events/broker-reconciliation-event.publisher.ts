import { Inject, Injectable, Logger } from '@nestjs/common';
import {
  RECONCILIATION_EVENT_BROKER,
  RECONCILIATION_EVENT_TYPES,
  type ReconciliationBrokerMessage,
  type ReconciliationEventBroker,
  type ReconciliationEventPublisher,
  type ReconciliationEventPublishMetadata,
  type ReconciliationOutboundEvent,
  type SettlementFileReceivedEvent,
} from '../interfaces/reconciliation-events.interface.js';

/**
 * Broker-backed `ReconciliationEventPublisher` bound to `RECONCILIATION_EVENT_BROKER`
 * (Redis Streams in Docker Compose / production; InMemory in unit tests).
 *
 * Publishes committed reconciliation domain events (`reconciliation.report.generated`,
 * `reconciliation.discrepancy.detected`) and inbound settlement ingestion triggers
 * (`reconciliation.settlement_file.received`) onto the durable reconciliation stream.
 */
@Injectable()
export class BrokerReconciliationEventPublisher
  implements ReconciliationEventPublisher
{
  private readonly logger = new Logger(BrokerReconciliationEventPublisher.name);

  constructor(
    @Inject(RECONCILIATION_EVENT_BROKER)
    private readonly broker: ReconciliationEventBroker,
  ) {}

  async publish(
    event: ReconciliationOutboundEvent,
    metadata?: ReconciliationEventPublishMetadata,
  ): Promise<void> {
    const eventId =
      metadata?.eventId ??
      (metadata?.outboxEventId
        ? `outbox-${metadata.outboxEventId}`
        : `${event.eventType}:${event.reportId}`);

    const message: ReconciliationBrokerMessage = {
      eventId,
      ...(metadata?.outboxEventId !== undefined
        ? { outboxEventId: metadata.outboxEventId }
        : {}),
      aggregateType: metadata?.aggregateType ?? 'ReconciliationReport',
      aggregateId: metadata?.aggregateId ?? event.reportId,
      eventType: event.eventType,
      payload: event,
      occurredAt: metadata?.occurredAt ?? new Date().toISOString(),
    };

    const messageId = await this.broker.publish(message);
    this.logger.log(
      `Published reconciliation event "${event.eventType}" (eventId=${eventId}, report#${event.reportId}) via ${this.broker.name} (messageId=${messageId})`,
    );
  }

  async publishSettlementFileReceived(
    event: SettlementFileReceivedEvent,
  ): Promise<string> {
    const message: ReconciliationBrokerMessage = {
      eventId: event.eventId,
      aggregateType: 'SettlementFile',
      aggregateId: event.billerId,
      eventType: RECONCILIATION_EVENT_TYPES.SETTLEMENT_FILE_RECEIVED,
      payload: event,
      occurredAt: event.occurredAt,
    };

    const messageId = await this.broker.publish(message);
    this.logger.log(
      `Published inbound settlement event "${event.eventType}" (eventId=${event.eventId}, biller#${event.billerId}, file="${event.fileName}") via ${this.broker.name} (messageId=${messageId})`,
    );
    return messageId;
  }
}
