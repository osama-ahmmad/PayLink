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
  assertSuccessEnvelope,
} from '../../fixtures/api-client.fixture.js';
import { test } from '../../fixtures/test-step.fixture.js';
import { API_ROUTES } from '../../resources/test-data/api-routes.data.js';

test.describe('API E2E — 12 Ledger & Audit / Admin Reporting & RBAC Suite', () => {
  let ctx: ApiTestContext;
  let personas: ApiPersonaBundle;

  test.beforeAll(async () => {
    ctx = await createApiTestContext();
    personas = await seedApiPersonas(ctx, 'api-aud');
  });

  test.afterAll(async () => {
    await ctx?.close();
  });

  test('[TC-API-E2E-20] Enforces Admin-only access on GET /api/v1/ledger/daily-totals and returns balanced totals', async () => {
    await test.step('Step 1: Block Customer, Agent, and Support from GET /api/v1/ledger/daily-totals (403)', async () => {
      for (const token of [
        personas.customerA.token,
        personas.agent.token,
        personas.support.token,
      ]) {
        const res = await personas.client.get(API_ROUTES.ledger.dailyTotals, {
          token,
        });
        expect(res.status).toBe(403);
        assertErrorEnvelope(res.body);
      }
    });

    await test.step('Step 2: Allow Admin to retrieve balanced daily ledger totals (200)', async () => {
      const res = await personas.client.get(API_ROUTES.ledger.dailyTotals, {
        token: personas.admin.token,
      });
      expect(res.status).toBe(200);
      const env = assertSuccessEnvelope<{
        totalDebits: string;
        totalCredits: string;
      }>(res.body);
      expect(env.data.totalDebits).toBe(env.data.totalCredits);
    });
  });

  test('[TC-API-E2E-21] Enforces Admin/Support audit-log permissions and prevents Customer access', async () => {
    await test.step('Step 1: Block Customer and Support from full GET /api/v1/audit-logs (403)', async () => {
      for (const token of [personas.customerA.token, personas.support.token]) {
        const res = await personas.client.get(API_ROUTES.audit.list, { token });
        expect(res.status).toBe(403);
        assertErrorEnvelope(res.body);
      }
    });

    await test.step('Step 2: Allow Admin to list paginated audit logs with zero secret leakage', async () => {
      const res = await personas.client.get(API_ROUTES.audit.list, {
        token: personas.admin.token,
        query: { page: 1, limit: 10 },
      });
      expect(res.status).toBe(200);
      const env = assertSuccessEnvelope<unknown[]>(res.body);
      expect(Array.isArray(env.data)).toBe(true);
      assertNoSensitiveFields(res.body);
    });

    await test.step('Step 3: Allow Support to query entity audit timeline while blocking Customer', async () => {
      const supportOk = await personas.client.get(
        API_ROUTES.audit.byEntity('User', personas.customerA.id),
        { token: personas.support.token },
      );
      expect(supportOk.status).toBe(200);

      const custForbidden = await personas.client.get(
        API_ROUTES.audit.byEntity('User', personas.customerA.id),
        { token: personas.customerA.token },
      );
      expect(custForbidden.status).toBe(403);
    });
  });
});
