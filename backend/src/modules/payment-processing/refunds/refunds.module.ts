import { Module } from '@nestjs/common';
import { PrismaModule } from '../../../prisma/prisma.module.js';
import { BillersModule } from '../../biller-management/billers/billers.module.js';
import { UsersModule } from '../../identity-administration/users/users.module.js';
import { AuditModule } from '../../supporting/audit/audit.module.js';
import { NotificationsModule } from '../../supporting/notifications/notifications.module.js';
import { LedgerModule } from '../../wallet-financial/ledger/ledger.module.js';
import { PaymentsModule } from '../payments/payments.module.js';
import { RefundsController } from './refunds.controller.js';
import { RefundsService } from './refunds.service.js';

@Module({
  imports: [
    PrismaModule,
    PaymentsModule,
    UsersModule,
    LedgerModule,
    BillersModule,
    AuditModule,
    NotificationsModule,
  ],
  controllers: [RefundsController],
  providers: [RefundsService],
  exports: [RefundsService],
})
export class RefundsModule {}
