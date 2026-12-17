import { HttpStatus, Injectable, Logger } from '@nestjs/common';
import {
  DomainErrorCode,
  DomainException,
} from '../../../../common/exceptions/domain.exception.js';
import { POSITIVE_BIGINT_STRING_PATTERN } from '../../../../common/types/shared-contracts.interface.js';
import type { IngestSettlementFileResultDto } from '../dto/reconciliation.dto.js';
import {
  RECONCILIATION_EVENT_TYPES,
  type ReconciliationBrokerMessage,
  type ReconciliationConsumeResult,
  type ReconciliationDiscrepancyDetectedEvent,
  type ReconciliationReportGeneratedEvent,
  type SettlementFileReceivedEvent,
} from '../interfaces/reconciliation-events.interface.js';
import { ReconciliationService } from '../reconciliation.service.js';

const MAX_PROCESSED_EVENT_CACHE_SIZE = 10_000;

/**
 * Event-driven consumer boundary for asynchronous reconciliation processing
 * (Brief §3.4 Architecture Evolution, `RISK-06`, ADR-002).
 *
 * Connected to `ReconciliationEventBroker` (Redis Streams) via
 * `ReconciliationOutboxRelayService` and `reconciliation-worker`.
 *
 * Duplicate protection under at-least-once broker delivery:
 * 1. Inbound `reconciliation.settlement_file.received`: deduplicated by
 *    `eventId` in-process AND durably in PostgreSQL via unique
 *    `settlement_files.file_checksum` (`idempotentReplay: true`).
 * 2. Outbound `reconciliation.report.generated` and
 *    `reconciliation.discrepancy.detected`: deduplicated by `outboxEventId`
 *    (or `eventId`) so duplicate broker delivery never repeats side effects.
 */
@Injectable()
export class ReconciliationEventConsumer {
  private readonly logger = new Logger(ReconciliationEventConsumer.name);
  private readonly processedEventKeys = new Set<string>();

  constructor(private readonly reconciliationService: ReconciliationService) {}

  async handleBrokerMessage(
    message: ReconciliationBrokerMessage,
  ): Promise<ReconciliationConsumeResult> {
    if (!message || typeof message !== 'object') {
      throw new DomainException(
        DomainErrorCode.VALIDATION_ERROR,
        'Reconciliation broker message is required',
        HttpStatus.BAD_REQUEST,
      );
    }

    switch (message.eventType) {
      case RECONCILIATION_EVENT_TYPES.SETTLEMENT_FILE_RECEIVED: {
        const payload = message.payload as SettlementFileReceivedEvent;
        const dedupeKey = this.buildDedupeKey(
          RECONCILIATION_EVENT_TYPES.SETTLEMENT_FILE_RECEIVED,
          payload?.eventId ?? message.eventId,
        );
        if (dedupeKey && this.processedEventKeys.has(dedupeKey)) {
          this.logger.log(
            `Ignoring duplicate reconciliation event ${message.eventType} (${message.eventId})`,
          );
          return {
            eventType: RECONCILIATION_EVENT_TYPES.SETTLEMENT_FILE_RECEIVED,
            eventId: message.eventId,
            status: 'DUPLICATE_IGNORED',
            idempotentReplay: true,
          };
        }

        const result = await this.handleSettlementFileReceived(payload);
        if (dedupeKey) {
          this.rememberProcessedKey(dedupeKey);
        }

        if (result.idempotentReplay) {
          this.logger.log(
            `Reconciliation event ${message.eventType} (${message.eventId}) replayed idempotently for report#${result.report.id.toString()}`,
          );
          return {
            eventType: RECONCILIATION_EVENT_TYPES.SETTLEMENT_FILE_RECEIVED,
            eventId: message.eventId,
            status: 'DUPLICATE_IGNORED',
            reportId: result.report.id.toString(),
            idempotentReplay: true,
          };
        }

        return {
          eventType: RECONCILIATION_EVENT_TYPES.SETTLEMENT_FILE_RECEIVED,
          eventId: message.eventId,
          status: 'PROCESSED',
          reportId: result.report.id.toString(),
          idempotentReplay: false,
        };
      }

      case RECONCILIATION_EVENT_TYPES.REPORT_GENERATED: {
        return this.handleReportGenerated(
          message.payload as ReconciliationReportGeneratedEvent,
          message.outboxEventId ?? message.eventId,
        );
      }

      case RECONCILIATION_EVENT_TYPES.DISCREPANCY_DETECTED: {
        return this.handleDiscrepancyDetected(
          message.payload as ReconciliationDiscrepancyDetectedEvent,
          message.outboxEventId ?? message.eventId,
        );
      }

      default:
        throw new DomainException(
          DomainErrorCode.VALIDATION_ERROR,
          `Unsupported reconciliation eventType "${String((message as { eventType?: unknown }).eventType)}"`,
          HttpStatus.BAD_REQUEST,
        );
    }
  }

  async handleSettlementFileReceived(
    event: SettlementFileReceivedEvent,
  ): Promise<IngestSettlementFileResultDto> {
    if (!event || typeof event !== 'object') {
      throw new DomainException(
        DomainErrorCode.VALIDATION_ERROR,
        'Settlement file event payload is required',
        HttpStatus.BAD_REQUEST,
      );
    }

    if (
      event.eventType !== RECONCILIATION_EVENT_TYPES.SETTLEMENT_FILE_RECEIVED
    ) {
      throw new DomainException(
        DomainErrorCode.VALIDATION_ERROR,
        `Unsupported reconciliation eventType "${String(event.eventType)}"`,
        HttpStatus.BAD_REQUEST,
      );
    }

    if (
      typeof event.eventId !== 'string' ||
      event.eventId.trim().length === 0 ||
      typeof event.billerId !== 'string' ||
      !POSITIVE_BIGINT_STRING_PATTERN.test(event.billerId)
    ) {
      throw new DomainException(
        DomainErrorCode.VALIDATION_ERROR,
        'Settlement event requires valid eventId and positive integer billerId',
        HttpStatus.BAD_REQUEST,
      );
    }

    this.logger.log(
      `Processing event ${event.eventType} (${event.eventId}) for biller#${event.billerId} file="${event.fileName}"`,
    );

    return this.reconciliationService.ingestAndReconcile({
      billerId: event.billerId,
      fileName: event.fileName,
      fileChecksum: event.fileChecksum,
      businessDate: event.businessDate,
      storageKey: event.storageKey,
      csvContent: event.csvContent,
    });
  }

  async handleReportGenerated(
    event: ReconciliationReportGeneratedEvent,
    eventId?: string,
  ): Promise<ReconciliationConsumeResult> {
    if (
      !event ||
      typeof event !== 'object' ||
      event.eventType !== RECONCILIATION_EVENT_TYPES.REPORT_GENERATED ||
      typeof event.reportId !== 'string' ||
      event.reportId.trim().length === 0
    ) {
      throw new DomainException(
        DomainErrorCode.VALIDATION_ERROR,
        'Invalid reconciliation.report.generated event payload',
        HttpStatus.BAD_REQUEST,
      );
    }

    const effectiveEventId = eventId ?? `report-generated:${event.reportId}`;
    const dedupeKey = this.buildDedupeKey(
      RECONCILIATION_EVENT_TYPES.REPORT_GENERATED,
      effectiveEventId,
    );

    if (dedupeKey && this.processedEventKeys.has(dedupeKey)) {
      this.logger.log(
        `Ignoring duplicate ${event.eventType} event (${effectiveEventId}) for report#${event.reportId}`,
      );
      return {
        eventType: RECONCILIATION_EVENT_TYPES.REPORT_GENERATED,
        eventId: effectiveEventId,
        status: 'DUPLICATE_IGNORED',
        reportId: event.reportId,
      };
    }

    this.logger.log(
      `Consumed ${event.eventType} (${effectiveEventId}): report#${event.reportId} biller=${event.billerCode} date=${event.reportDate} total=${event.totalRecords} matched=${event.matchedRecords} discrepancies=${event.discrepancyRecords}`,
    );

    if (dedupeKey) {
      this.rememberProcessedKey(dedupeKey);
    }

    return {
      eventType: RECONCILIATION_EVENT_TYPES.REPORT_GENERATED,
      eventId: effectiveEventId,
      status: 'PROCESSED',
      reportId: event.reportId,
    };
  }

  async handleDiscrepancyDetected(
    event: ReconciliationDiscrepancyDetectedEvent,
    eventId?: string,
  ): Promise<ReconciliationConsumeResult> {
    if (
      !event ||
      typeof event !== 'object' ||
      event.eventType !== RECONCILIATION_EVENT_TYPES.DISCREPANCY_DETECTED ||
      typeof event.reportId !== 'string' ||
      event.reportId.trim().length === 0
    ) {
      throw new DomainException(
        DomainErrorCode.VALIDATION_ERROR,
        'Invalid reconciliation.discrepancy.detected event payload',
        HttpStatus.BAD_REQUEST,
      );
    }

    const effectiveEventId = eventId ?? `discrepancy:${event.reportId}`;
    const dedupeKey = this.buildDedupeKey(
      RECONCILIATION_EVENT_TYPES.DISCREPANCY_DETECTED,
      effectiveEventId,
    );

    if (dedupeKey && this.processedEventKeys.has(dedupeKey)) {
      this.logger.log(
        `Ignoring duplicate ${event.eventType} event (${effectiveEventId}) for report#${event.reportId}`,
      );
      return {
        eventType: RECONCILIATION_EVENT_TYPES.DISCREPANCY_DETECTED,
        eventId: effectiveEventId,
        status: 'DUPLICATE_IGNORED',
        reportId: event.reportId,
      };
    }

    this.logger.warn(
      `Consumed ${event.eventType} (${effectiveEventId}): report#${event.reportId} biller=${event.billerCode} date=${event.reportDate} discrepancies=${event.discrepancyRecords} (critical=${event.criticalDiscrepancyCount}, amountMismatch=${event.amountMismatchCount}, missingInBiller=${event.missingInBillerCount}) — Support review required`,
    );

    if (dedupeKey) {
      this.rememberProcessedKey(dedupeKey);
    }

    return {
      eventType: RECONCILIATION_EVENT_TYPES.DISCREPANCY_DETECTED,
      eventId: effectiveEventId,
      status: 'PROCESSED',
      reportId: event.reportId,
    };
  }

  private buildDedupeKey(eventType: string, id?: string): string | null {
    if (typeof id !== 'string' || id.trim().length === 0) {
      return null;
    }
    return `${eventType}::${id.trim()}`;
  }

  private rememberProcessedKey(key: string): void {
    if (this.processedEventKeys.size >= MAX_PROCESSED_EVENT_CACHE_SIZE) {
      const oldest = this.processedEventKeys.values().next().value;
      if (oldest !== undefined) {
        this.processedEventKeys.delete(oldest);
      }
    }
    this.processedEventKeys.add(key);
  }
}
