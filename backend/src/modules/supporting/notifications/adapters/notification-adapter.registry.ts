import { Inject, Injectable, Optional } from '@nestjs/common';
import type { NotificationChannel } from '../../../../common/enums/domain.enums.js';
import {
  NOTIFICATION_ADAPTERS,
  type NotificationAdapter,
} from '../interfaces/notification-adapter.interface.js';

@Injectable()
export class NotificationAdapterRegistry {
  private readonly adapters: NotificationAdapter[];

  constructor(
    @Optional()
    @Inject(NOTIFICATION_ADAPTERS)
    adapters?: NotificationAdapter[],
  ) {
    this.adapters = adapters ?? [];
  }

  resolve(channel: NotificationChannel): NotificationAdapter | null {
    return this.adapters.find((adapter) => adapter.supports(channel)) ?? null;
  }

  listRegisteredChannels(): NotificationChannel[] {
    return Array.from(
      new Set(
        (['SMS', 'PUSH', 'EMAIL'] as NotificationChannel[]).filter((ch) =>
          this.adapters.some((a) => a.supports(ch)),
        ),
      ),
    );
  }
}
