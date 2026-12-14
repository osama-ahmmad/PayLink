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
  assertNoSensitiveFields,
} from '../../fixtures/api-client.fixture.js';
import { test } from '../../fixtures/test-step.fixture.js';
import { SECURITY_TEST_DATA } from '../../resources/test-data/api-payloads.data.js';
import { API_ROUTES } from '../../resources/test-data/api-routes.data.js';

test.describe('API E2E — 15 OWASP API Security Top 10 / Injection, DoS & Parameter Hardening Suite', () => {
  let ctx: ApiTestContext;
  let personas: ApiPersonaBundle;

  test.beforeAll(async () => {
    ctx = await createApiTestContext();
    personas = await seedApiPersonas(ctx, 'api-sec');
  });

  test.afterAll(async () => {
    await ctx?.close();
  });

  test('[TC-API-E2E-25] Rejects SQLi/invalid BigInt path IDs and unknown query parameters cleanly', async () => {
    await test.step(
      'Step 1: Send invalid & SQL-injection-shaped BigInt path IDs to GET /api/v1/wallets/:id (400)',
      async () => {
        for (const badId of SECURITY_TEST_DATA.invalidBigIntPathIds) {
          const res = await personas.client.get(
            `/api/v1/wallets/${encodeURIComponent(badId)}`,
            { token: personas.admin.token },
          );
          expect(res.status).toBe(400);
          assertErrorEnvelope(res.body);
          assertNoSensitiveFields(res.body);
        }
      },
    );

    await test.step(
      'Step 2: Send SQL-injection probe strings to login and verify safe 400/401 with intact users table',
      async () => {
        for (const probe of SECURITY_TEST_DATA.sqlInjectionProbeStrings) {
          const res = await personas.client.post(API_ROUTES.auth.login, {
            body: { phoneNumber: probe, password: 'Password!123' },
          });
          expect([400, 401]).toContain(res.status);
          assertErrorEnvelope(res.body);
          assertNoSensitiveFields(res.body);
        }

        const stillAlive = await personas.client.get(API_ROUTES.auth.me, {
          token: personas.admin.token,
        });
        expect(stillAlive.status).toBe(200);
      },
    );
  });

  test('[TC-API-E2E-26] Enforces Unrestricted Resource Consumption limits (pagination cap <= 100 and unknown query rejection)', async () => {
    await test.step(
      'Step 1: Reject excessive pagination limits (> 100) on GET /api/v1/users (400)',
      async () => {
        for (const excessiveLimit of SECURITY_TEST_DATA.excessivePaginationLimits) {
          const res = await personas.client.get(API_ROUTES.users.list, {
            token: personas.admin.token,
            query: { page: 1, limit: excessiveLimit },
          });
          expect(res.status).toBe(400);
          assertErrorEnvelope(res.body);
        }
      },
    );

    await test.step(
      'Step 2: Reject non-positive/non-numeric page numbers and unexpected extra query params (forbidNonWhitelisted)',
      async () => {
        for (const badPage of SECURITY_TEST_DATA.invalidPaginationParams) {
          const res = await personas.client.get(API_ROUTES.users.list, {
            token: personas.admin.token,
            query: { page: badPage, limit: 10 },
          });
          expect(res.status).toBe(400);
          assertErrorEnvelope(res.body);
        }

        const unknownParam = await personas.client.get(API_ROUTES.users.list, {
          token: personas.admin.token,
          query: { page: 1, limit: 10, injectedParam: 'true' },
        });
        expect(unknownParam.status).toBe(400);
        assertErrorEnvelope(unknownParam.body);
      },
    );
  });
});
