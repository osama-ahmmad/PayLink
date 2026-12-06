import { Injectable, NotImplementedException } from '@nestjs/common';
import { PrismaService } from '../../../prisma/prisma.service.js';
import type { PrismaTransactionClient } from '../../../prisma/prisma.types.js';
import type { OutboundNotificationPayload } from './interfaces/notification-adapter.interface.js';

/**
 * Notifications & transactional outbox domain service (FR-22, FR-23, BR-NOT-01).
 *
 * Primary models: notifications, outbox_events.
 * Invariant: Outbox event inserts can participate in `tx` for atomicity, while
 * outbound gateway delivery failures must never fail or roll back a payment.
 */
@Injectable()
export class NotificationsService {
  constructor(private readonly prisma: PrismaService) {}

  async enqueueNotification(
    _payload: OutboundNotificationPayload,
    _tx?: PrismaTransactionClient,
  ): Promise<void> {
    throw new NotImplementedException(
      'NotificationsService.enqueueNotification is ready for sprint implementation',
    );
  }

  async processPendingRetries(): Promise<void> {
    throw new NotImplementedException(
      'NotificationsService.processPendingRetries is ready for sprint implementation',
    );
  }
}
