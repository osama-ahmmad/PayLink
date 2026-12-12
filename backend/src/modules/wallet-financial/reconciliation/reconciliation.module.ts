import { Module } from '@nestjs/common';
import { PrismaModule } from '../../../prisma/prisma.module.js';
import { BillersModule } from '../../biller-management/billers/billers.module.js';
import { PaymentsModule } from '../../payment-processing/payments/payments.module.js';
import { AuditModule } from '../../supporting/audit/audit.module.js';
import { NotificationsModule } from '../../supporting/notifications/notifications.module.js';
import { OutboxOnlyReconciliationEventPublisher } from './events/outbox-reconciliation-event.publisher.js';
import { ReconciliationEventConsumer } from './events/reconciliation-event.consumer.js';
import { SETTLEMENT_FILE_STORAGE } from './interfaces/reconciliation-contracts.interface.js';
import { RECONCILIATION_EVENT_PUBLISHER } from './interfaces/reconciliation-events.interface.js';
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
      provide: RECONCILIATION_EVENT_PUBLISHER,
      useClass: OutboxOnlyReconciliationEventPublisher,
    },
    ReconciliationService,
    ReconciliationEventConsumer,
  ],
  exports: [
    ReconciliationService,
    ReconciliationEventConsumer,
    SettlementParserRegistry,
    SETTLEMENT_FILE_STORAGE,
    RECONCILIATION_EVENT_PUBLISHER,
  ],
})
export class ReconciliationModule {}
