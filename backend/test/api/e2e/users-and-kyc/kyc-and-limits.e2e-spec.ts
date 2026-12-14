import { VerificationTier } from '../../../../src/common/enums/domain.enums.js';
import {
  createApiTestContext,
  type ApiTestContext,
} from '../../fixtures/api-app.fixture.js';
import {
  seedApiPersonas,
  type ApiPersonaBundle,
} from '../../fixtures/api-auth.fixture.js';
import {
  assertErrorEnvelope,
  assertSuccessEnvelope,
} from '../../fixtures/api-client.fixture.js';
import { test } from '../../fixtures/test-step.fixture.js';
import { AUTH_USERS_TEST_DATA } from '../../resources/test-data/api-payloads.data.js';
import { API_ROUTES } from '../../resources/test-data/api-routes.data.js';

test.describe('API E2E — 05 Users & KYC / KYC Upgrade & Dynamic Limits Suite', () => {
  let ctx: ApiTestContext;
  let personas: ApiPersonaBundle;

  test.beforeAll(async () => {
    ctx = await createApiTestContext();
    personas = await seedApiPersonas(ctx, 'api-kyc');
  });

  test.afterAll(async () => {
    await ctx?.close();
  });

  test('[TC-API-E2E-09] Runs full Customer KYC submission -> Admin approval -> VERIFIED tier upgrade', async () => {
    const submissionId = await test.step(
      'Step 1: Customer A submits KYC document via POST /api/v1/kyc-submissions',
      async () => {
        const res = await personas.client.post(API_ROUTES.kyc.submit, {
          token: personas.customerA.token,
          body: AUTH_USERS_TEST_DATA.kycValid,
        });
        expect(res.status).toBe(201);
        const env = assertSuccessEnvelope<{ id: string; status: string }>(
          res.body,
        );
        expect(env.data.status).toBe('PENDING');
        return env.data.id;
      },
    );

    await test.step(
      'Step 2: Block Customer B from reading Customer A KYC submission (403)',
      async () => {
        const res = await personas.client.get(
          API_ROUTES.kyc.byId(submissionId),
          { token: personas.customerB.token },
        );
        expect(res.status).toBe(403);
        assertErrorEnvelope(res.body);
      },
    );

    await test.step(
      'Step 3: Block non-Admin (Support) from reviewing KYC submission (403)',
      async () => {
        const res = await personas.client.patch(
          API_ROUTES.kyc.review(submissionId),
          {
            token: personas.support.token,
            body: AUTH_USERS_TEST_DATA.kycApproveDecision,
          },
        );
        expect(res.status).toBe(403);
        assertErrorEnvelope(res.body);
      },
    );

    await test.step(
      'Step 4: Admin approves KYC and Customer A upgrades to VERIFIED tier',
      async () => {
        const approve = await personas.client.patch(
          API_ROUTES.kyc.review(submissionId),
          {
            token: personas.admin.token,
            body: AUTH_USERS_TEST_DATA.kycApproveDecision,
          },
        );
        expect(approve.status).toBe(200);
        expect(approve.body.data.status).toBe('APPROVED');

        const profile = await personas.client.get(API_ROUTES.users.me, {
          token: personas.customerA.token,
        });
        expect(profile.status).toBe(200);
        expect(profile.body.data.verificationTier).toBe('VERIFIED');
        expect(profile.body.data.kycStatus).toBe('VERIFIED');
      },
    );
  });

  test('[TC-API-E2E-10] Allows Admin to read/upsert tier limits and forbids non-Admin access', async () => {
    await test.step('Step 1: Block Customer from reading GET /api/v1/limits (403)', async () => {
      const res = await personas.client.get(API_ROUTES.limits.list, {
        token: personas.customerA.token,
      });
      expect(res.status).toBe(403);
      assertErrorEnvelope(res.body);
    });

    await test.step('Step 2: Admin upserts BASIC tier limits via PUT /api/v1/limits and reads GET /api/v1/limits/BASIC', async () => {
      const put = await personas.client.put(API_ROUTES.limits.upsert, {
        token: personas.admin.token,
        body: {
          verificationTier: VerificationTier.BASIC,
          dailyPaymentLimit: AUTH_USERS_TEST_DATA.adminLimitsUpdate.basicDaily,
          minSinglePayment: AUTH_USERS_TEST_DATA.adminLimitsUpdate.minSingle,
          maxSinglePayment: AUTH_USERS_TEST_DATA.adminLimitsUpdate.maxSingle,
        },
      });
      expect(put.status).toBe(200);

      const get = await personas.client.get(
        API_ROUTES.limits.byTier(VerificationTier.BASIC),
        { token: personas.admin.token },
      );
      expect(get.status).toBe(200);
      const env = assertSuccessEnvelope<{ dailyPaymentLimit: string }>(get.body);
      expect(Number(env.data.dailyPaymentLimit)).toBe(5000);
    });
  });
});
