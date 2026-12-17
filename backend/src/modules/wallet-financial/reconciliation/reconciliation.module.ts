import { Inject, Module, type OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaModule } from '../../../prisma/prisma.module.js';
import { BillersModule } from '../../biller-management/billers/billers.module.js';
import { PaymentsModule } from '../../payment-processing/payments/payments.module.js';
import { AuditModule } from '../../supporting/audit/audit.module.js';
import { NotificationsModule } from '../../supporting/notifications/notifications.module.js';
import { InMemoryReconciliationBroker } from './broker/in-memory-reconciliation.broker.js';
import { RedisStreamsReconciliationBroker } from './broker/redis-streams-reconciliation.broker.js';
import { BrokerReconciliationEventPublisher } from './events/broker-reconciliation-event.publisher.js';
import { ReconciliationEventConsumer } from './events/reconciliation-event.consumer.js';
import { ReconciliationOutboxRelayService } from './events/reconciliation-outbox-relay.service.js';
import { SETTLEMENT_FILE_STORAGE } from './interfaces/reconciliation-contracts.interface.js';
import {
  RECONCILIATION_EVENT_BROKER,
  RECONCILIATION_EVENT_PUBLISHER,
  type ReconciliationEventBroker,
} from './interfaces/reconciliation-events.interface.js';
import {
  NetCoSettlementParser,
  SettlementParserRegistry,
  StandardBillerSettlementCsvParser,
} from './parsers/settlement-csv.parser.js';
import { ReconciliationController } from './reconciliation.controller.js';
import { ReconciliationService } from './reconciliation.service.js';
import { LocalSettlementFileStorage } from './storage/local-settlement-file.storage.js';

@Module({
  imports: [
    PrismaModule,
    BillersModule,
    PaymentsModule,
    AuditModule,
    NotificationsModule,
  ],
  controllers: [ReconciliationController],
  providers: [
    NetCoSettlementParser,
    StandardBillerSettlementCsvParser,
    SettlementParserRegistry,
    {
      provide: SETTLEMENT_FILE_STORAGE,
      useClass: LocalSettlementFileStorage,
    },
    {
      provide: RECONCILIATION_EVENT_BROKER,
      useFactory: (configService: ConfigService): ReconciliationEventBroker => {
        const redisUrl = configService.get<string>('REDIS_URL');
        if (redisUrl) {
          return new RedisStreamsReconciliationBroker({
            redisUrl,
            streamKey: configService.get<string>('RECONCILIATION_STREAM_KEY'),
            consumerGroup: configService.get<string>(
              'RECONCILIATION_CONSUMER_GROUP',
            ),
            consumerName: configService.get<string>(
              'RECONCILIATION_CONSUMER_NAME',
            ),
            claimIdleTimeMs: configService.get<number>(
              'RECONCILIATION_CLAIM_IDLE_MS',
            ),
          });
        }
        return new InMemoryReconciliationBroker();
      },
      inject: [ConfigService],
    },
    {
      provide: RECONCILIATION_EVENT_PUBLISHER,
      useClass: BrokerReconciliationEventPublisher,
    },
    ReconciliationService,
    ReconciliationEventConsumer,
    ReconciliationOutboxRelayService,
  ],
  exports: [
    ReconciliationService,
    ReconciliationEventConsumer,
    ReconciliationOutboxRelayService,
    SettlementParserRegistry,
    SETTLEMENT_FILE_STORAGE,
    RECONCILIATION_EVENT_BROKER,
    RECONCILIATION_EVENT_PUBLISHER,
  ],
})
export class ReconciliationModule implements OnModuleDestroy {
  constructor(
    @Inject(RECONCILIATION_EVENT_BROKER)
    private readonly broker: ReconciliationEventBroker,
  ) {}

  async onModuleDestroy(): Promise<void> {
    await this.broker.close();
  }
}
