import { Module } from '@nestjs/common';
import { PrismaModule } from '../../../prisma/prisma.module.js';
import { UsersModule } from '../../identity-administration/users/users.module.js';
import { AuditModule } from '../../supporting/audit/audit.module.js';
import { NotificationsModule } from '../../supporting/notifications/notifications.module.js';
import { PaymentsModule } from '../payments/payments.module.js';
import { RefundsModule } from '../refunds/refunds.module.js';
import { DisputesController } from './disputes.controller.js';
import { DisputesService } from './disputes.service.js';

@Module({
  imports: [
    PrismaModule,
    PaymentsModule,
    RefundsModule,
    UsersModule,
    AuditModule,
    NotificationsModule,
  ],
  controllers: [DisputesController],
  providers: [DisputesService],
  exports: [DisputesService],
})
export class DisputesModule {}
