import { Prisma } from '../../../../src/generated/prisma/client.js';
import {
  createDatabaseTestContext,
  type DatabaseTestContext,
} from '../../fixtures/db-app.fixture.js';
import {
  seedCoreDatabaseEntities,
  type SeededDatabaseEntities,
} from '../../fixtures/db-seed.fixture.js';
import { test } from '../../fixtures/test-step.fixture.js';
import { CHECK_CONSTRAINT_TEST_DATA } from '../../resources/test-data/check-constraints.data.js';

test.describe('Database E2E — 05 CHECK Constraints / Payments & Promotions Suite', () => {
  let ctx: DatabaseTestContext;
  let seed: SeededDatabaseEntities;

  test.beforeAll(async () => {
    ctx = await createDatabaseTestContext();
    seed = await seedCoreDatabaseEntities(
      ctx.prisma,
      ctx.ledgerService,
      'chk-pay',
    );
  });

  test.afterAll(async () => {
    await ctx?.close();
  });

  test('[TC-DB-E2E-12] Rejects bill_inquiries where total_due != outstanding_amount + fee_amount', async () => {
    const data = CHECK_CONSTRAINT_TEST_DATA.billInquiryTotalMismatch;

    await test.step(
      'Step 1: Attempt INSERT into bill_inquiries with 100.00 + 2.50 != 105.00',
      async () => {
        await expect(
          ctx.prisma.$executeRaw(Prisma.sql`
            INSERT INTO "bill_inquiries" (
              "biller_id", "requested_by_user_id", "inquiry_reference",
              "bill_reference", "inquiry_data", "outstanding_amount",
              "fee_amount", "total_due", "expires_at", "updated_at"
            )
            VALUES (
              ${seed.billerId}, ${seed.userAId}, ${seed.ids.reference('BAD_INQ')},
              ${data.billReference}, '{}'::jsonb,
              ${data.outstandingAmount}::numeric, ${data.feeAmount}::numeric,
              ${data.invalidTotalDue}::numeric, NOW() + INTERVAL '5 minutes', NOW()
            )
          `),
        ).rejects.toThrow(data.expectedConstraint);
      },
    );
  });

  test('[TC-DB-E2E-13] Rejects payments where total_amount != bill_amount + service_fee', async () => {
    const data = CHECK_CONSTRAINT_TEST_DATA.paymentTotalMismatch;

    await test.step(
      'Step 1: Attempt INSERT into payments with 100.00 + 2.50 != 999.00',
      async () => {
        await expect(
          ctx.prisma.$executeRaw(Prisma.sql`
            INSERT INTO "payments" (
              "biller_id", "initiated_by_user_id", "payer_wallet_id",
              "idempotency_key", "payment_reference", "bill_reference",
              "bill_amount", "service_fee", "agent_commission", "total_amount", "updated_at"
            )
            VALUES (
              ${seed.billerId}, ${seed.userAId}, ${seed.walletAId},
              ${seed.ids.idempotencyKey('bad-pay')}, ${seed.ids.reference('BAD_PAY')},
              ${data.billReference}, ${data.billAmount}::numeric,
              ${data.serviceFee}::numeric, ${data.agentCommission}::numeric,
              ${data.invalidTotalAmount}::numeric, NOW()
            )
          `),
        ).rejects.toThrow(data.expectedConstraint);
      },
    );
  });

  test('[TC-DB-E2E-14] Rejects zero refund_amount on refund_transactions', async () => {
    const data = CHECK_CONSTRAINT_TEST_DATA.refundNonPositive;

    await test.step(
      'Step 1: Attempt INSERT into refund_transactions with refund_amount = 0.00',
      async () => {
        await expect(
          ctx.prisma.$executeRaw(Prisma.sql`
            INSERT INTO "refund_transactions" (
              "payment_id", "refund_amount", "reason", "updated_at"
            )
            VALUES (
              ${seed.paymentId}, ${data.invalidAmount}::numeric, ${data.reason}, NOW()
            )
          `),
        ).rejects.toThrow(data.expectedConstraint);
      },
    );
  });

  test('[TC-DB-E2E-15] Rejects promotions where promo_ends_at <= promo_starts_at', async () => {
    const data = CHECK_CONSTRAINT_TEST_DATA.promotionInvertedWindow;

    await test.step(
      'Step 1: Attempt INSERT into promotions with promo_ends_at before promo_starts_at',
      async () => {
        await expect(
          ctx.prisma.$executeRaw(Prisma.sql`
            INSERT INTO "promotions" (
              "biller_id", "is_promo_active", "promo_fee_override",
              "promo_starts_at", "promo_ends_at", "updated_at"
            )
            VALUES (
              ${seed.billerId}, true, ${data.promoFeeOverride}::numeric,
              NOW(), NOW() - INTERVAL '1 hour', NOW()
            )
          `),
        ).rejects.toThrow(data.expectedConstraint);
      },
    );
  });
});
