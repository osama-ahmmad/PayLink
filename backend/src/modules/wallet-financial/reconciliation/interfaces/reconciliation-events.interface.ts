import type { ReconciliationReportStatus } from '../../../../common/enums/domain.enums.js';

export const RECONCILIATION_EVENT_TYPES = {
  SETTLEMENT_FILE_RECEIVED: 'reconciliation.settlement_file.received',
  REPORT_GENERATED: 'reconciliation.report.generated',
  DISCREPANCY_DETECTED: 'reconciliation.discrepancy.detected',
} as const;

export type ReconciliationEventType =
  (typeof RECONCILIATION_EVENT_TYPES)[keyof typeof RECONCILIATION_EVENT_TYPES];

/**
 * Outbound reconciliation domain events persisted in PostgreSQL `outbox_events`
 * and relayed durably to Redis Streams by `ReconciliationOutboxRelayService`.
 */
export const RECONCILIATION_OUTBOX_EVENT_TYPES: ReadonlySet<string> = new Set([
  RECONCILIATION_EVENT_TYPES.REPORT_GENERATED,
  RECONCILIATION_EVENT_TYPES.DISCREPANCY_DETECTED,
]);

export const ALL_RECONCILIATION_EVENT_TYPES: ReadonlySet<string> = new Set(
  Object.values(RECONCILIATION_EVENT_TYPES),
);

/**
 * Inbound event contract for asynchronous settlement ingestion under Phase 2
 * event-driven evolution (Brief §3.4, ADR-002).
 */
export interface SettlementFileReceivedEvent {
  readonly eventId: string;
  readonly eventType: typeof RECONCILIATION_EVENT_TYPES.SETTLEMENT_FILE_RECEIVED;
  readonly occurredAt: string;
  readonly billerId: string;
  readonly fileName: string;
  readonly fileChecksum?: string;
  readonly businessDate: string;
  readonly storageKey: string;
  readonly csvContent?: string;
  readonly correlationId?: string;
}

export interface ReconciliationReportGeneratedEvent {
  readonly eventType: typeof RECONCILIATION_EVENT_TYPES.REPORT_GENERATED;
  readonly reportId: string;
  readonly settlementFileId: string;
  readonly billerId: string;
  readonly billerCode: string;
  readonly reportDate: string;
  readonly totalRecords: number;
  readonly matchedRecords: number;
  readonly discrepancyRecords: number;
  readonly status: ReconciliationReportStatus;
}

export interface ReconciliationDiscrepancyDetectedEvent {
  readonly eventType: typeof RECONCILIATION_EVENT_TYPES.DISCREPANCY_DETECTED;
  readonly reportId: string;
  readonly billerId: string;
  readonly billerCode: string;
  readonly reportDate: string;
  readonly discrepancyRecords: number;
  readonly criticalDiscrepancyCount: number;
  readonly amountMismatchCount: number;
  readonly missingInBillerCount: number;
}

export type ReconciliationOutboundEvent =
  | ReconciliationReportGeneratedEvent
  | ReconciliationDiscrepancyDetectedEvent;

export type ReconciliationEventPayload =
  | SettlementFileReceivedEvent
  | ReconciliationOutboundEvent;

export interface ReconciliationBrokerMessage {
  readonly messageId?: string;
  readonly eventId: string;
  readonly outboxEventId?: string;
  readonly aggregateType: string;
  readonly aggregateId: string;
  readonly eventType: ReconciliationEventType;
  readonly payload: ReconciliationEventPayload;
  readonly occurredAt: string;
}

export interface ReconciliationBrokerConsumeOptions {
  readonly maxMessages?: number;
  readonly blockMs?: number;
  readonly claimIdleTimeMs?: number;
  readonly continueOnError?: boolean;
  readonly onError?: (
    message: ReconciliationBrokerMessage,
    error: unknown,
  ) => void;
}

export interface ReconciliationEventPublishMetadata {
  readonly eventId?: string;
  readonly outboxEventId?: string;
  readonly aggregateType?: string;
  readonly aggregateId?: string;
  readonly occurredAt?: string;
}

export interface ReconciliationConsumeResult {
  readonly eventType: ReconciliationEventType;
  readonly eventId: string;
  readonly status: 'PROCESSED' | 'DUPLICATE_IGNORED';
  readonly reportId?: string;
  readonly idempotentReplay?: boolean;
}

export const RECONCILIATION_EVENT_BROKER = Symbol(
  'RECONCILIATION_EVENT_BROKER',
);

export const RECONCILIATION_EVENT_PUBLISHER = Symbol(
  'RECONCILIATION_EVENT_PUBLISHER',
);

/**
 * Hexagonal message broker port for Reconciliation Phase 2 event-driven
 * evolution (Redis Streams in Docker Compose / production; InMemory in unit tests).
 */
export interface ReconciliationEventBroker {
  readonly name: string;
  publish(message: ReconciliationBrokerMessage): Promise<string>;
  consume(
    handler: (message: ReconciliationBrokerMessage) => Promise<void>,
    options?: ReconciliationBrokerConsumeOptions,
  ): Promise<number>;
  isReady(): Promise<boolean>;
  close(): Promise<void>;
}

/**
 * Outbound & inbound event publisher port for Reconciliation.
 * Durable persistence happens atomically in PostgreSQL `outbox_events` first;
 * `BrokerReconciliationEventPublisher` publishes to `RECONCILIATION_EVENT_BROKER`.
 */
export interface ReconciliationEventPublisher {
  publish(
    event: ReconciliationOutboundEvent,
    metadata?: ReconciliationEventPublishMetadata,
  ): Promise<void>;
  publishSettlementFileReceived?(
    event: SettlementFileReceivedEvent,
  ): Promise<string>;
}
