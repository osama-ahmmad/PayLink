import { Logger, NotImplementedException } from '@nestjs/common';
import { NotificationChannel } from '../../../common/enums/domain.enums.js';
import type { PrismaTransactionClient } from '../../../prisma/prisma.types.js';
import type { UsersService } from '../../identity-administration/users/users.service.js';
import type { AuditService } from '../../supporting/audit/audit.service.js';
import type { RecordAuditLogInput } from '../../supporting/audit/interfaces/audit-record.interface.js';
import { validateNotificationDestination } from '../../supporting/notifications/adapters/notification-error.util.js';
import type { OutboundNotificationPayload } from '../../supporting/notifications/interfaces/notification-adapter.interface.js';
import type { NotificationTemplateKey } from '../../supporting/notifications/interfaces/notification-events.interface.js';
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

export interface UserSmsNotificationInput {
  readonly recipientUserId: bigint;
  readonly paymentId?: bigint | null;
  readonly messageBody: string;
  readonly eventType?: string;
  readonly templateKey?: NotificationTemplateKey;
  readonly templateVariables?: Record<string, string>;
  readonly idempotencyKey?: string;
}

/**
 * Resolves the recipient's registered phone number through `UsersService.findById`,
 * validates it with the Notifications module's SMS destination validator, and
 * enqueues the SMS notification safely without ever falling back to `userId` or
 * logging sensitive phone numbers (DEF-13, FR-22, FR-23, BR-NOT-01).
 */
export async function enqueueUserSmsNotification(
  usersService: Pick<UsersService, 'findById'>,
  notificationsService: NotificationsService,
  input: UserSmsNotificationInput,
  tx?: PrismaTransactionClient,
): Promise<void> {
  let rawPhoneNumber: string | undefined;
  try {
    const recipient = await usersService.findById(input.recipientUserId, tx);
    rawPhoneNumber = recipient?.phoneNumber;
  } catch (error) {
    logger.error(
      `Failed to resolve SMS phone number for User#${input.recipientUserId.toString()}: ${error instanceof Error ? error.message : 'unknown error'}`,
    );
    return;
  }

  const destination =
    typeof rawPhoneNumber === 'string' ? rawPhoneNumber.trim() : '';

  if (!destination) {
    logger.warn(
      `Skipped SMS notification for User#${input.recipientUserId.toString()}: recipient phone number is missing`,
    );
    return;
  }

  const validationError = validateNotificationDestination(
    NotificationChannel.SMS,
    destination,
  );
  if (validationError) {
    logger.warn(
      `Skipped SMS notification for User#${input.recipientUserId.toString()}: recipient phone number failed SMS destination validation`,
    );
    return;
  }

  await enqueuePaymentNotification(
    notificationsService,
    {
      recipientUserId: input.recipientUserId,
      paymentId: input.paymentId ?? null,
      channel: NotificationChannel.SMS,
      destination,
      messageBody: input.messageBody,
      ...(input.eventType ? { eventType: input.eventType } : {}),
      ...(input.templateKey ? { templateKey: input.templateKey } : {}),
      ...(input.templateVariables
        ? { templateVariables: input.templateVariables }
        : {}),
      ...(input.idempotencyKey ? { idempotencyKey: input.idempotencyKey } : {}),
    },
    tx,
  );
}
