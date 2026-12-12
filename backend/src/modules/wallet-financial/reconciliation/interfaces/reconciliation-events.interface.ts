import type { ReconciliationReportStatus } from '../../../../common/enums/domain.enums.js';

export const RECONCILIATION_EVENT_TYPES = {
  SETTLEMENT_FILE_RECEIVED: 'reconciliation.settlement_file.received',
  REPORT_GENERATED: 'reconciliation.report.generated',
  DISCREPANCY_DETECTED: 'reconciliation.discrepancy.detected',
} as const;

export type ReconciliationEventType =
  (typeof RECONCILIATION_EVENT_TYPES)[keyof typeof RECONCILIATION_EVENT_TYPES];

/**
 * Inbound event contract for asynchronous settlement ingestion under Phase 2
 * event-driven evolution (coordinated with Osama's broker/outbox architecture).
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

export const RECONCILIATION_EVENT_PUBLISHER = Symbol(
  'RECONCILIATION_EVENT_PUBLISHER',
);

/**
 * Outbound broker adapter port. Durable persistence always happens first in
 * PostgreSQL `outbox_events`; external broker adapters (e.g., RabbitMQ / Redis
 * Streams coordinated with Osama in Phase 2) plug in via this DI token.
 */
export interface ReconciliationEventPublisher {
  publish(event: ReconciliationOutboundEvent): Promise<void>;
}
