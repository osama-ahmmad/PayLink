import { Module } from '@nestjs/common';
import { PrismaModule } from '../../../prisma/prisma.module.js';
import { BillInquiriesModule } from '../../biller-management/bill-inquiries/bill-inquiries.module.js';
import { BillersModule } from '../../biller-management/billers/billers.module.js';
import { LimitsModule } from '../../identity-administration/limits/limits.module.js';
import { UsersModule } from '../../identity-administration/users/users.module.js';
import { AuditModule } from '../../supporting/audit/audit.module.js';
import { FraudModule } from '../../supporting/fraud/fraud.module.js';
import { NotificationsModule } from '../../supporting/notifications/notifications.module.js';
import { FeesModule } from '../../wallet-financial/fees/fees.module.js';
import { LedgerModule } from '../../wallet-financial/ledger/ledger.module.js';
import { WalletsModule } from '../../wallet-financial/wallets/wallets.module.js';
import {
  DefaultPaymentBillerGateway,
  PAYMENT_BILLER_ADAPTERS,
  PAYMENT_BILLER_GATEWAY,
} from '../common/payment-biller.gateway.js';
import {
  DefaultPaymentCallbackSignatureVerifier,
  PAYMENT_CALLBACK_SIGNATURE_VERIFIER,
} from '../common/payment-callback-signature.verifier.js';
import {
  DefaultPaymentFinancialGateway,
  PAYMENT_FINANCIAL_GATEWAY,
} from '../common/payment-financial.gateway.js';
import { PaymentsController } from './payments.controller.js';
import { PaymentsService } from './payments.service.js';
import {
  DEFAULT_BILLER_TIMEOUT_MS,
  PAYMENT_BILLER_TIMEOUT_MS,
} from './policies/payment-retry.policy.js';
import { PaymentStateMachine } from './state/payment-state-machine.js';

@Module({
  imports: [
    PrismaModule,
    UsersModule,
    LimitsModule,
    WalletsModule,
    LedgerModule,
    BillersModule,
    BillInquiriesModule,
    FeesModule,
    FraudModule,
    AuditModule,
    NotificationsModule,
  ],
  controllers: [PaymentsController],
  providers: [
    PaymentStateMachine,
    {
      provide: PAYMENT_FINANCIAL_GATEWAY,
      useClass: DefaultPaymentFinancialGateway,
    },
    {
      provide: PAYMENT_BILLER_ADAPTERS,
      useValue: [],
    },
    {
      provide: PAYMENT_BILLER_GATEWAY,
      useClass: DefaultPaymentBillerGateway,
    },
    {
      provide: PAYMENT_CALLBACK_SIGNATURE_VERIFIER,
      useClass: DefaultPaymentCallbackSignatureVerifier,
    },
    {
      provide: PAYMENT_BILLER_TIMEOUT_MS,
      useValue: DEFAULT_BILLER_TIMEOUT_MS,
    },
    PaymentsService,
  ],
  exports: [
    PaymentStateMachine,
    PaymentsService,
    PAYMENT_FINANCIAL_GATEWAY,
    PAYMENT_BILLER_GATEWAY,
  ],
})
export class PaymentsModule {}
