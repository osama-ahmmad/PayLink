import { Inject, Module, type OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaModule } from '../../../prisma/prisma.module.js';
import { EmailNotificationAdapter } from './adapters/email-notification.adapter.js';
import { NotificationAdapterRegistry } from './adapters/notification-adapter.registry.js';
import { PushNotificationAdapter } from './adapters/push-notification.adapter.js';
import { SmsNotificationAdapter } from './adapters/sms-notification.adapter.js';
import { InMemoryNotificationBroker } from './broker/in-memory-notification.broker.js';
import { RedisStreamsNotificationBroker } from './broker/redis-streams-notification.broker.js';
import {
  NOTIFICATION_ADAPTERS,
  type NotificationAdapter,
} from './interfaces/notification-adapter.interface.js';
import {
  NOTIFICATION_EVENT_BROKER,
  NOTIFICATION_EVENT_OBSERVERS,
  type NotificationEventBroker,
  type NotificationEventObserver,
} from './interfaces/notification-events.interface.js';
import { NotificationsService } from './notifications.service.js';
import { PaymentNotificationObserver } from './observers/payment-notification.observer.js';
import { OutboxRelayService } from './outbox-relay.service.js';
import { NotificationTemplateEngine } from './templates/notification-template.engine.js';

@Module({
  imports: [PrismaModule],
  providers: [
    NotificationTemplateEngine,
    SmsNotificationAdapter,
    PushNotificationAdapter,
    EmailNotificationAdapter,
    {
      provide: NOTIFICATION_ADAPTERS,
      useFactory: (
        sms: SmsNotificationAdapter,
        push: PushNotificationAdapter,
        email: EmailNotificationAdapter,
      ): NotificationAdapter[] => [sms, push, email],
      inject: [
        SmsNotificationAdapter,
        PushNotificationAdapter,
        EmailNotificationAdapter,
      ],
    },
    NotificationAdapterRegistry,
    {
      provide: NOTIFICATION_EVENT_BROKER,
      useFactory: (configService: ConfigService): NotificationEventBroker => {
        const redisUrl = configService.get<string>('REDIS_URL');
        if (redisUrl) {
          return new RedisStreamsNotificationBroker({
            redisUrl,
            streamKey: configService.get<string>('NOTIFICATION_STREAM_KEY'),
            consumerGroup: configService.get<string>(
              'NOTIFICATION_CONSUMER_GROUP',
            ),
          });
        }
        return new InMemoryNotificationBroker();
      },
      inject: [ConfigService],
    },
    NotificationsService,
    PaymentNotificationObserver,
    {
      provide: NOTIFICATION_EVENT_OBSERVERS,
      useFactory: (
        paymentObserver: PaymentNotificationObserver,
      ): NotificationEventObserver[] => [paymentObserver],
      inject: [PaymentNotificationObserver],
    },
    OutboxRelayService,
  ],
  exports: [
    NotificationsService,
    OutboxRelayService,
    NotificationTemplateEngine,
    NotificationAdapterRegistry,
    NOTIFICATION_ADAPTERS,
    NOTIFICATION_EVENT_BROKER,
    NOTIFICATION_EVENT_OBSERVERS,
  ],
})
export class NotificationsModule implements OnModuleDestroy {
  constructor(
    @Inject(NOTIFICATION_EVENT_BROKER)
    private readonly broker: NotificationEventBroker,
  ) {}

  async onModuleDestroy(): Promise<void> {
    await this.broker.close();
  }
}
