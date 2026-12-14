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

test.describe('Database E2E — 03 CHECK Constraints / Identity & Audit Suite', () => {
  let ctx: DatabaseTestContext;
  let seed: SeededDatabaseEntities;

  test.beforeAll(async () => {
    ctx = await createDatabaseTestContext();
    seed = await seedCoreDatabaseEntities(
      ctx.prisma,
      ctx.ledgerService,
      'chk-id',
    );
  });

  test.afterAll(async () => {
    await ctx?.close();
  });

  test('[TC-DB-E2E-05] Rejects self-reviewed KYC submissions (kyc_submissions_reviewer_rule_chk)', async () => {
    const data = CHECK_CONSTRAINT_TEST_DATA.kycSelfReview;

    await test.step(
      'Step 1: Attempt INSERT into kyc_submissions with user_id = reviewed_by_user_id',
      async () => {
        await expect(
          ctx.prisma.$executeRaw(Prisma.sql`
            INSERT INTO "kyc_submissions" (
              "user_id", "reviewed_by_user_id", "document_type",
              "document_reference", "status", "reviewed_at", "updated_at"
            )
            VALUES (
              ${seed.userAId}, ${seed.userAId}, ${data.documentType},
              ${data.documentReference}, ${data.status}::"KycSubmissionStatus", NOW(), NOW()
            )
          `),
        ).rejects.toThrow(data.expectedConstraint);
      },
    );
  });

  test('[TC-DB-E2E-06] Rejects inverted limit bounds where max < min (limit_configurations_bounds_chk)', async () => {
    const data = CHECK_CONSTRAINT_TEST_DATA.limitBoundsInverted;

    await test.step(
      'Step 1: Attempt UPSERT into limit_configurations with min_single_payment (100) > max_single_payment (50)',
      async () => {
        await expect(
          ctx.prisma.$executeRaw(Prisma.sql`
            INSERT INTO "limit_configurations" (
              "verification_tier", "daily_payment_limit",
              "min_single_payment", "max_single_payment", "updated_at"
            )
            VALUES (
              ${data.verificationTier}::"VerificationTier",
              ${data.dailyLimit}::numeric,
              ${data.minSinglePayment}::numeric,
              ${data.maxSinglePayment}::numeric,
              NOW()
            )
            ON CONFLICT ("verification_tier")
            DO UPDATE SET
              "min_single_payment" = ${data.minSinglePayment}::numeric,
              "max_single_payment" = ${data.maxSinglePayment}::numeric
          `),
        ).rejects.toThrow(data.expectedConstraint);
      },
    );
  });

  test('[TC-DB-E2E-07] Rejects human actor audit rows missing actor_user_id (audit_logs_actor_user_chk)', async () => {
    const data = CHECK_CONSTRAINT_TEST_DATA.auditMissingHumanActor;

    await test.step(
      'Step 1: Attempt INSERT into audit_logs with actor_type=ADMIN and actor_user_id=NULL',
      async () => {
        await expect(
          ctx.prisma.$executeRaw(Prisma.sql`
            INSERT INTO "audit_logs" (
              "actor_user_id", "actor_type", "action", "entity_type", "entity_id"
            )
            VALUES (
              NULL, ${data.actorType}::"ActorType", ${data.action},
              ${data.entityType}, ${seed.walletAId}
            )
          `),
        ).rejects.toThrow(data.expectedConstraint);
      },
    );
  });
});
