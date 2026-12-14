import {
  NotificationChannel,
  OutboxEventStatus,
} from '../../../../src/common/enums/domain.enums.js';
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

test.describe('Database E2E — 07 Referential & Uniqueness / Foreign Key Delete Policies Suite', () => {
  let ctx: DatabaseTestContext;
  let seed: SeededDatabaseEntities;

  test.beforeAll(async () => {
    ctx = await createDatabaseTestContext();
    seed = await seedCoreDatabaseEntities(
      ctx.prisma,
      ctx.ledgerService,
      'ref-fk',
    );
  });

  test.afterAll(async () => {
    await ctx?.close();
  });

  test('[TC-DB-E2E-17] Blocks physical deletion of financial parents via ON DELETE RESTRICT', async () => {
    await test.step(
      'Step 1: Verify deleting User with linked Wallet/Payment is blocked',
      async () => {
        await expect(
          ctx.prisma.user.delete({ where: { id: seed.userAId } }),
        ).rejects.toThrow(IMMUTABILITY_ERROR_PATTERNS.foreignKeyRestrict);
      },
    );

    await test.step(
      'Step 2: Verify deleting Biller with linked FeeConfiguration/Payment is blocked',
      async () => {
        await expect(
          ctx.prisma.biller.delete({ where: { id: seed.billerId } }),
        ).rejects.toThrow(IMMUTABILITY_ERROR_PATTERNS.foreignKeyRestrict);
      },
    );
  });

  test('[TC-DB-E2E-18] Preserves Notification with outboxEventId = NULL when OutboxEvent is deleted (SET NULL)', async () => {
    const outbox = await test.step(
      'Step 1: Create PUBLISHED OutboxEvent row',
      () =>
        ctx.prisma.outboxEvent.create({
          data: {
            aggregateType: 'Payment',
            aggregateId: seed.paymentId,
            eventType: 'payment.completed',
            payload: { paymentId: seed.paymentId.toString() },
            status: OutboxEventStatus.PUBLISHED,
          },
        }),
    );

    const notification = await test.step(
      'Step 2: Create Notification linked to that OutboxEvent',
      () =>
        ctx.prisma.notification.create({
          data: {
            userId: seed.userAId,
            paymentId: seed.paymentId,
            outboxEventId: outbox.id,
            channel: NotificationChannel.SMS,
            destination: '01000000001',
            messageBody: 'Payment confirmed',
          },
        }),
    );

    await test.step('Step 3: Delete parent OutboxEvent row', async () => {
      await ctx.prisma.outboxEvent.delete({ where: { id: outbox.id } });
    });

    await test.step(
      'Step 4: Verify Notification still exists with outboxEventId set to NULL',
      async () => {
        const preserved = await ctx.prisma.notification.findUniqueOrThrow({
          where: { id: notification.id },
        });
        expect(preserved.outboxEventId).toBeNull();
      },
    );
  });
});
