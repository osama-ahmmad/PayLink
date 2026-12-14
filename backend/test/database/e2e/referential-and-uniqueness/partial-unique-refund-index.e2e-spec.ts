import { RefundStatus } from '../../../../src/common/enums/domain.enums.js';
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
import { IMMUTABILITY_ERROR_PATTERNS } from '../../resources/test-data/check-constraints.data.js';

test.describe('Database E2E — 06 Referential & Uniqueness / Active Refund Partial Unique Index Suite', () => {
  let ctx: DatabaseTestContext;
  let seed: SeededDatabaseEntities;

  test.beforeAll(async () => {
    ctx = await createDatabaseTestContext();
    seed = await seedCoreDatabaseEntities(
      ctx.prisma,
      ctx.ledgerService,
      'ref-uniq',
    );
  });

  test.afterAll(async () => {
    await ctx?.close();
  });

  test('[TC-DB-E2E-16] Allows retry after FAILED refund but blocks duplicate INITIATED/COMPLETED refunds', async () => {
    await test.step(
      'Step 1: Insert a FAILED refund row (must NOT occupy active unique slot)',
      async () => {
        await ctx.prisma.refundTransaction.create({
          data: {
            paymentId: seed.paymentId,
            refundAmount: new Prisma.Decimal('100.00'),
            status: RefundStatus.FAILED,
            reason: 'Initial attempt failed',
          },
        });
      },
    );

    await test.step(
      'Step 2: Insert first active (INITIATED) refund row on same payment',
      async () => {
        await ctx.prisma.refundTransaction.create({
          data: {
            paymentId: seed.paymentId,
            refundAmount: new Prisma.Decimal('100.00'),
            status: RefundStatus.INITIATED,
            reason: 'Retry active refund',
          },
        });
      },
    );

    await test.step(
      'Step 3: Assert second active (COMPLETED) refund on same payment is blocked by partial unique index',
      async () => {
        await expect(
          ctx.prisma.refundTransaction.create({
            data: {
              paymentId: seed.paymentId,
              refundAmount: new Prisma.Decimal('100.00'),
              status: RefundStatus.COMPLETED,
              reason: 'Duplicate active refund',
            },
          }),
        ).rejects.toThrow(IMMUTABILITY_ERROR_PATTERNS.activeRefundUnique);
      },
    );
  });
});
