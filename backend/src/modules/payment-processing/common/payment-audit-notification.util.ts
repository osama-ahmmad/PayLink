import { Logger, NotImplementedException } from '@nestjs/common';
import type { PrismaTransactionClient } from '../../../prisma/prisma.types.js';
import type { AuditService } from '../../supporting/audit/audit.service.js';
import type { RecordAuditLogInput } from '../../supporting/audit/interfaces/audit-record.interface.js';
import type { OutboundNotificationPayload } from '../../supporting/notifications/interfaces/notification-adapter.interface.js';
import type { NotificationsService } from '../../supporting/notifications/notifications.service.js';

const logger = new Logger('PaymentSupportingBridge');

/**
 * Delegates Payment Processing audit writes through the approved cross-module
 * `AuditService.record(input, tx)` contract (FR-25, NFR-AUD-01, APR-11).
 *
 * Supporting `AuditModule` is pending team assignment and currently throws
 * `NotImplementedException` in the foundation scaffold. Until implemented,
 * `NotImplementedException` is caught and logged so Payment Processing remains
 * operational without bypassing the Audit contract or mutating `audit_logs`
 * directly. Any real persistence error is re-thrown to roll back the transaction.
 */
export async function recordPaymentAudit(
  auditService: AuditService,
  input: RecordAuditLogInput,
  tx?: PrismaTransactionClient,
): Promise<void> {
  try {
    await auditService.record(input, tx);
  } catch (error) {
    if (error instanceof NotImplementedException) {
      logger.warn(
        `AuditService.record is not yet implemented; skipped persisting audit action "${input.action}" for ${input.entityType}#${input.entityId.toString()}`,
      );
      return;
    }
    throw error;
  }
}

/**
 * Delegates outbound customer notifications through the approved cross-module
 * `NotificationsService.enqueueNotification(payload, tx)` contract (FR-22,
 * FR-23, BR-NOT-01).
 *
 * Invariant (`BR-NOT-01`): Outbound notification failures MUST NEVER roll back
 * or fail a financial payment or refund.
 */
export async function enqueuePaymentNotification(
  notificationsService: NotificationsService,
  payload: OutboundNotificationPayload,
  tx?: PrismaTransactionClient,
): Promise<void> {
  try {
    await notificationsService.enqueueNotification(payload, tx);
  } catch (error) {
    if (error instanceof NotImplementedException) {
      logger.warn(
        `NotificationsService.enqueueNotification is not yet implemented; skipped ${payload.channel} notification for User#${payload.recipientUserId.toString()}`,
      );
      return;
    }

    logger.error(
      `Failed to enqueue ${payload.channel} notification for User#${payload.recipientUserId.toString()}: ${error instanceof Error ? error.message : 'unknown error'}`,
    );
  }
}
