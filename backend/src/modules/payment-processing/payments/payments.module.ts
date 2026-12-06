import { Module } from '@nestjs/common';
import { PrismaModule } from '../../../prisma/prisma.module.js';
import { BillInquiriesModule } from '../../biller-management/bill-inquiries/bill-inquiries.module.js';
import { BillersModule } from '../../biller-management/billers/billers.module.js';
import { UsersModule } from '../../identity-administration/users/users.module.js';
import { AuditModule } from '../../supporting/audit/audit.module.js';
import { FraudModule } from '../../supporting/fraud/fraud.module.js';
import { NotificationsModule } from '../../supporting/notifications/notifications.module.js';
import { FeesModule } from '../../wallet-financial/fees/fees.module.js';
import { LedgerModule } from '../../wallet-financial/ledger/ledger.module.js';
import { WalletsModule } from '../../wallet-financial/wallets/wallets.module.js';
import { PaymentsService } from './payments.service.js';
import { PaymentStateMachine } from './state/payment-state-machine.js';

@Module({
  imports: [
    PrismaModule,
    UsersModule,
    WalletsModule,
    LedgerModule,
    BillersModule,
    BillInquiriesModule,
    FeesModule,
    FraudModule,
    AuditModule,
    NotificationsModule,
  ],
  providers: [PaymentStateMachine, PaymentsService],
  exports: [PaymentStateMachine, PaymentsService],
})
export class PaymentsModule {}
