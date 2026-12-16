import { ConfigModule } from '@nestjs/config';
import { Test, type TestingModule } from '@nestjs/testing';
import { TOKEN_VERIFIER } from './common/interfaces/token-verifier.interface.js';
import { HealthService } from './health/health.service.js';
import { BillInquiriesService } from './modules/biller-management/bill-inquiries/bill-inquiries.service.js';
import { BillersService } from './modules/biller-management/billers/billers.service.js';
import { AuthService } from './modules/identity-administration/auth/auth.service.js';
import { KycService } from './modules/identity-administration/kyc/kyc.service.js';
import { LimitsService } from './modules/identity-administration/limits/limits.service.js';
import { UsersService } from './modules/identity-administration/users/users.service.js';
import { DisputesService } from './modules/payment-processing/disputes/disputes.service.js';
import { PaymentsService } from './modules/payment-processing/payments/payments.service.js';
import { PaymentStateMachine } from './modules/payment-processing/payments/state/payment-state-machine.js';
import { RefundsService } from './modules/payment-processing/refunds/refunds.service.js';
import { AuditService } from './modules/supporting/audit/audit.service.js';
import { FraudService } from './modules/supporting/fraud/fraud.service.js';
import { NotificationsService } from './modules/supporting/notifications/notifications.service.js';
import { PromotionsService } from './modules/supporting/promotions/promotions.service.js';
import { FeesService } from './modules/wallet-financial/fees/fees.service.js';
import { LedgerService } from './modules/wallet-financial/ledger/ledger.service.js';
import { ReconciliationEventConsumer } from './modules/wallet-financial/reconciliation/events/reconciliation-event.consumer.js';
import { ReconciliationOutboxRelayService } from './modules/wallet-financial/reconciliation/events/reconciliation-outbox-relay.service.js';
import {
  RECONCILIATION_EVENT_BROKER,
  RECONCILIATION_EVENT_PUBLISHER,
} from './modules/wallet-financial/reconciliation/interfaces/reconciliation-events.interface.js';
import { ReconciliationService } from './modules/wallet-financial/reconciliation/reconciliation.service.js';
import { WalletsService } from './modules/wallet-financial/wallets/wallets.service.js';
import { PrismaService } from './prisma/prisma.service.js';

describe('AppModule dependency graph', () => {
  const testDatabaseUrl =
    'postgresql://test_user:test_password@localhost:5433/paylink_test?schema=public';

  it('compiles and resolves all registered domain and infrastructure providers without circular dependencies', async () => {
    const previousDatabaseUrl = process.env.DATABASE_URL;
    let moduleRef: TestingModule | undefined;

    process.env.DATABASE_URL = testDatabaseUrl;

    try {
      const { AppModule } = await import('./app.module.js');

      moduleRef = await Test.createTestingModule({
        imports: [AppModule],
      })
        .overrideModule(ConfigModule)
        .useModule(
          ConfigModule.forRoot({
            isGlobal: true,
            ignoreEnvFile: true,
            load: [
              () => ({
                NODE_ENV: 'test',
                PORT: 3000,
                DATABASE_URL: testDatabaseUrl,
              }),
            ],
          }),
        )
        .compile();

      const services = [
        PrismaService,
        HealthService,
        AuditService,
        UsersService,
        AuthService,
        KycService,
        LimitsService,
        LedgerService,
        WalletsService,
        BillersService,
        PromotionsService,
        FeesService,
        FraudService,
        BillInquiriesService,
        NotificationsService,
        PaymentStateMachine,
        PaymentsService,
        RefundsService,
        DisputesService,
        ReconciliationService,
        ReconciliationEventConsumer,
        ReconciliationOutboxRelayService,
      ];

      for (const serviceToken of services) {
        expect(moduleRef.get(serviceToken)).toBeDefined();
      }
      expect(moduleRef.get(TOKEN_VERIFIER)).toBe(moduleRef.get(AuthService));
      expect(moduleRef.get(RECONCILIATION_EVENT_BROKER)).toBeDefined();
      expect(moduleRef.get(RECONCILIATION_EVENT_PUBLISHER)).toBeDefined();
    } finally {
      await moduleRef?.close();

      if (previousDatabaseUrl === undefined) {
        delete process.env.DATABASE_URL;
      } else {
        process.env.DATABASE_URL = previousDatabaseUrl;
      }
    }
  }, 15_000);
});
