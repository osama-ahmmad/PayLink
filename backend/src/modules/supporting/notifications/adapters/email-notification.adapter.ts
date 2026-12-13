import { Injectable, Logger, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NotificationChannel } from '../../../../common/enums/domain.enums.js';
import type {
  NotificationAdapter,
  OutboundNotificationPayload,
} from '../interfaces/notification-adapter.interface.js';

const DEFAULT_PROVIDER_TIMEOUT_MS = 5_000;

@Injectable()
export class EmailNotificationAdapter implements NotificationAdapter {
  readonly providerName = 'EmailProviderAdapter';
  private readonly logger = new Logger(EmailNotificationAdapter.name);
  private readonly providerUrl?: string;
  private readonly apiKey?: string;

  constructor(@Optional() configService?: ConfigService) {
    this.providerUrl = configService?.get<string>('EMAIL_PROVIDER_URL');
    this.apiKey = configService?.get<string>('EMAIL_PROVIDER_API_KEY');
  }

  supports(channel: NotificationChannel): boolean {
    return channel === NotificationChannel.EMAIL;
  }

  async send(payload: OutboundNotificationPayload): Promise<boolean> {
    if (!this.providerUrl) {
      this.logger.debug(
        `[Mock EMAIL] Dispatched to ${payload.destination} for user#${payload.recipientUserId.toString()}`,
      );
      return true;
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), DEFAULT_PROVIDER_TIMEOUT_MS);
    try {
      const response = await fetch(this.providerUrl, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          ...(this.apiKey ? { authorization: `Bearer ${this.apiKey}` } : {}),
        },
        body: JSON.stringify({
          to: payload.destination,
          subject: payload.subject ?? 'PayLink Notification',
          text: payload.messageBody,
          paymentId: payload.paymentId?.toString() ?? null,
        }),
        signal: controller.signal,
      });

      if (!response.ok) {
        throw new Error(
          `Email provider responded with HTTP ${response.status} ${response.statusText}`,
        );
      }
      return true;
    } finally {
      clearTimeout(timer);
    }
  }
}
