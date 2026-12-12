import { HttpStatus, Injectable, Logger } from '@nestjs/common';
import {
  DomainErrorCode,
  DomainException,
} from '../../../../common/exceptions/domain.exception.js';
import { POSITIVE_BIGINT_STRING_PATTERN } from '../../../../common/types/shared-contracts.interface.js';
import type { IngestSettlementFileResultDto } from '../dto/reconciliation.dto.js';
import {
  RECONCILIATION_EVENT_TYPES,
  type SettlementFileReceivedEvent,
} from '../interfaces/reconciliation-events.interface.js';
import { ReconciliationService } from '../reconciliation.service.js';

/**
 * Event-driven consumer boundary for asynchronous settlement ingestion
 * (Brief §3.4 Architecture Evolution, `RISK-06`, coordinated with Osama).
 *
 * Idempotent under at-least-once broker delivery because duplicate events with
 * the same `fileChecksum` replay cleanly via `ReconciliationService`.
 */
@Injectable()
export class ReconciliationEventConsumer {
  private readonly logger = new Logger(ReconciliationEventConsumer.name);

  constructor(private readonly reconciliationService: ReconciliationService) {}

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
}
