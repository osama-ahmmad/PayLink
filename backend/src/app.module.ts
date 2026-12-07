import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { APP_GUARD } from '@nestjs/core';
import { AppController } from './app.controller.js';
import { AppService } from './app.service.js';
import { BearerAuthGuard } from './common/guards/bearer-auth.guard.js';
import { RolesGuard } from './common/guards/roles.guard.js';
import { validateEnv } from './config/env.validation.js';
import { HealthModule } from './health/health.module.js';
import { BillInquiriesModule } from './modules/biller-management/bill-inquiries/bill-inquiries.module.js';
import { BillersModule } from './modules/biller-management/billers/billers.module.js';
import { AuthModule } from './modules/identity-administration/auth/auth.module.js';
import { KycModule } from './modules/identity-administration/kyc/kyc.module.js';
import { LimitsModule } from './modules/identity-administration/limits/limits.module.js';
import { UsersModule } from './modules/identity-administration/users/users.module.js';
import { DisputesModule } from './modules/payment-processing/disputes/disputes.module.js';
import { PaymentsModule } from './modules/payment-processing/payments/payments.module.js';
import { RefundsModule } from './modules/payment-processing/refunds/refunds.module.js';
import { AuditModule } from './modules/supporting/audit/audit.module.js';
import { FraudModule } from './modules/supporting/fraud/fraud.module.js';
import { NotificationsModule } from './modules/supporting/notifications/notifications.module.js';
import { PromotionsModule } from './modules/supporting/promotions/promotions.module.js';
import { FeesModule } from './modules/wallet-financial/fees/fees.module.js';
import { LedgerModule } from './modules/wallet-financial/ledger/ledger.module.js';
import { ReconciliationModule } from './modules/wallet-financial/reconciliation/reconciliation.module.js';
import { WalletsModule } from './modules/wallet-financial/wallets/wallets.module.js';
import { PrismaModule } from './prisma/prisma.module.js';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      validate: validateEnv,
    }),
    PrismaModule,
    HealthModule,
    AuditModule,
    UsersModule,
    AuthModule,
    KycModule,
    LimitsModule,
    LedgerModule,
    WalletsModule,
    BillersModule,
    PromotionsModule,
    FeesModule,
    FraudModule,
    BillInquiriesModule,
    NotificationsModule,
    PaymentsModule,
    RefundsModule,
    DisputesModule,
    ReconciliationModule,
  ],
  controllers: [AppController],
  providers: [
    AppService,
    {
      provide: APP_GUARD,
      useClass: BearerAuthGuard,
    },
    {
      provide: APP_GUARD,
      useClass: RolesGuard,
    },
  ],
})
export class AppModule {}
