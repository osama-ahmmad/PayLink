import { Injectable, Logger, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NotificationChannel } from '../../../../common/enums/domain.enums.js';
import type {
  NotificationAdapter,
  OutboundNotificationPayload,
} from '../interfaces/notification-adapter.interface.js';

const DEFAULT_PROVIDER_TIMEOUT_MS = 5_000;

@Injectable()
export class PushNotificationAdapter implements NotificationAdapter {
  readonly providerName = 'PushProviderAdapter';
  private readonly logger = new Logger(PushNotificationAdapter.name);
  private readonly providerUrl?: string;
  private readonly apiKey?: string;

  constructor(@Optional() configService?: ConfigService) {
    this.providerUrl = configService?.get<string>('PUSH_PROVIDER_URL');
    this.apiKey = configService?.get<string>('PUSH_PROVIDER_API_KEY');
  }

  supports(channel: NotificationChannel): boolean {
    return channel === NotificationChannel.PUSH;
  }

  async send(payload: OutboundNotificationPayload): Promise<boolean> {
    if (!this.providerUrl) {
      this.logger.debug(
        `[Mock PUSH] Dispatched to target=${payload.destination} for user#${payload.recipientUserId.toString()}`,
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
          target: payload.destination,
          body: payload.messageBody,
          paymentId: payload.paymentId?.toString() ?? null,
        }),
        signal: controller.signal,
      });

      if (!response.ok) {
        throw new Error(
          `Push provider responded with HTTP ${response.status} ${response.statusText}`,
        );
      }
      return true;
    } finally {
      clearTimeout(timer);
    }
  }
}
