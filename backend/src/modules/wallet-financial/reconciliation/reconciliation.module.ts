import { Module } from '@nestjs/common';
import { PrismaModule } from '../../../prisma/prisma.module.js';
import { BillersModule } from '../../biller-management/billers/billers.module.js';
import { PaymentsModule } from '../../payment-processing/payments/payments.module.js';
import { AuditModule } from '../../supporting/audit/audit.module.js';
import { NotificationsModule } from '../../supporting/notifications/notifications.module.js';
import { ReconciliationController } from './reconciliation.controller.js';
import { ReconciliationService } from './reconciliation.service.js';

@Module({
  imports: [
    PrismaModule,
    BillersModule,
    PaymentsModule,
    AuditModule,
    NotificationsModule,
  ],
  controllers: [ReconciliationController],
  providers: [ReconciliationService],
  exports: [ReconciliationService],
})
export class ReconciliationModule {}
