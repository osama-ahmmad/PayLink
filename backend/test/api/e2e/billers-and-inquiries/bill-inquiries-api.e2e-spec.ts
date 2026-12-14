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
import { API_ROUTES } from '../../resources/test-data/api-routes.data.js';

test.describe('API E2E — 07 Bill Inquiries / Pagination, Validation & RBAC Suite', () => {
  let ctx: ApiTestContext;
  let personas: ApiPersonaBundle;

  test.beforeAll(async () => {
    ctx = await createApiTestContext();
    personas = await seedApiPersonas(ctx, 'api-inq');
  });

  test.afterAll(async () => {
    await ctx?.close();
  });

  test('[TC-API-E2E-12] Returns paginated own inquiries for Customer and blocks Support from /me', async () => {
    await test.step('Step 1: Customer lists own bill inquiries via GET /api/v1/bill-inquiries/me', async () => {
      const res = await personas.client.get(API_ROUTES.billInquiries.me, {
        token: personas.customerA.token,
        query: { page: 1, limit: 10 },
      });
      expect(res.status).toBe(200);
      const env = assertSuccessEnvelope<unknown[]>(res.body);
      expect(Array.isArray(env.data)).toBe(true);
    });

    await test.step('Step 2: Block Support role from GET /api/v1/bill-inquiries/me (403)', async () => {
      const res = await personas.client.get(API_ROUTES.billInquiries.me, {
        token: personas.support.token,
      });
      expect(res.status).toBe(403);
      assertErrorEnvelope(res.body);
    });
  });

  test('[TC-API-E2E-13] Rejects invalid inquiry payloads (400) and non-existent IDs/references (404)', async () => {
    await test.step('Step 1: Reject missing required fields on POST /api/v1/bill-inquiries (400)', async () => {
      const res = await personas.client.post(API_ROUTES.billInquiries.create, {
        token: personas.customerA.token,
        body: { billerId: 'invalid' },
      });
      expect(res.status).toBe(400);
      assertErrorEnvelope(res.body);
    });

    await test.step('Step 2: Return 404 for unknown inquiry ID and unknown inquiry reference', async () => {
      const byId = await personas.client.get(
        API_ROUTES.billInquiries.byId('999999999'),
        { token: personas.customerA.token },
      );
      expect(byId.status).toBe(404);
      assertErrorEnvelope(byId.body);

      const byRef = await personas.client.get(
        API_ROUTES.billInquiries.byReference('INQ-DOES-NOT-EXIST'),
        { token: personas.customerA.token },
      );
      expect(byRef.status).toBe(404);
      assertErrorEnvelope(byRef.body);
    });
  });
});
