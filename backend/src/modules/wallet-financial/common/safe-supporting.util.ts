import { Logger, NotImplementedException } from '@nestjs/common';
import type { PrismaTransactionClient } from '../../../prisma/prisma.types.js';
import type { AuditService } from '../../supporting/audit/audit.service.js';
import type { RecordAuditLogInput } from '../../supporting/audit/interfaces/audit-record.interface.js';
import type { OutboundNotificationPayload } from '../../supporting/notifications/interfaces/notification-adapter.interface.js';
import type { NotificationsService } from '../../supporting/notifications/notifications.service.js';

const logger = new Logger('WalletFinancialSupportingBridge');

/**
 * Delegates Wallet & Financial audit records through the approved cross-module
 * `AuditService.record(input, tx)` contract (FR-25, NFR-AUD-01, APR-11).
 *
 * Supporting `AuditModule` is unowned and throws `NotImplementedException` in
 * the foundation scaffold. Until implemented, `NotImplementedException` is
 * caught and logged while any real persistence/validation error is re-thrown
 * to roll back the ACID transaction.
 */
export async function recordFinancialAudit(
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
 * Delegates outbound customer/agent notifications through the approved
 * `NotificationsService.enqueueNotification(payload, tx)` contract (FR-22,
 * BR-NOT-01). Per BR-NOT-01, notification dispatch failures must never fail
 * or roll back a committed financial operation.
 */
export async function enqueueFinancialNotification(
  notificationsService: NotificationsService,
  payload: OutboundNotificationPayload,
  tx?: PrismaTransactionClient,
): Promise<void> {
  try {
    await notificationsService.enqueueNotification(payload, tx);
  } catch (error) {
    if (error instanceof NotImplementedException) {
      logger.warn(
        `NotificationsService.enqueueNotification is not yet implemented; skipped ${payload.channel} notification for user#${payload.recipientUserId.toString()}`,
      );
      return;
    }
    logger.error(
      `Failed to enqueue ${payload.channel} notification for user#${payload.recipientUserId.toString()}: ${error instanceof Error ? error.message : 'unknown error'}`,
    );
  }
}
