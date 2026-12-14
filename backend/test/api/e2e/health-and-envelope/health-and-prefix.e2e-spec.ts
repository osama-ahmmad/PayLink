import request from 'supertest';
import {
  createApiTestContext,
  type ApiTestContext,
} from '../../fixtures/api-app.fixture.js';
import {
  assertErrorEnvelope,
  assertNoSensitiveFields,
  PayLinkApiClient,
} from '../../fixtures/api-client.fixture.js';
import { test } from '../../fixtures/test-step.fixture.js';
import { API_ROUTES } from '../../resources/test-data/api-routes.data.js';

test.describe('API E2E — 01 Health & Envelope / Infrastructure Routes Suite', () => {
  let ctx: ApiTestContext;
  let client: PayLinkApiClient;

  test.beforeAll(async () => {
    ctx = await createApiTestContext();
    client = new PayLinkApiClient(ctx.httpServer);
  });

  test.afterAll(async () => {
    await ctx?.close();
  });

  test('[TC-API-E2E-01] Preserves GET / and GET /health/db outside /api/v1 without authentication', async () => {
    await test.step('Step 1: Call GET / and verify HTTP 200 Hello World!', async () => {
      const res = await client.get(API_ROUTES.root);
      expect(res.status).toBe(200);
      expect(res.text).toBe('Hello World!');
    });

    await test.step('Step 2: Call GET /health/db and verify HTTP 200 database connectivity status', async () => {
      const res = await client.get(API_ROUTES.healthDb);
      expect(res.status).toBe(200);
      expect(res.body).toEqual({
        status: 'ok',
        database: 'up',
      });
    });
  });

  test('[TC-API-E2E-02] Returns standardized safe error envelopes for unknown routes and malformed JSON', async () => {
    await test.step('Step 1: Call non-existent /api/v1/does-not-exist route and verify 404 safe envelope', async () => {
      const res = await client.get('/api/v1/does-not-exist');
      expect(res.status).toBe(404);
      assertErrorEnvelope(res.body);
      assertNoSensitiveFields(res.body);
    });

    await test.step('Step 2: Send syntactically broken JSON to login endpoint and verify 400 safe envelope', async () => {
      const res = await request(ctx.httpServer)
        .post(API_ROUTES.auth.login)
        .set('Content-Type', 'application/json')
        .send('{"phoneNumber": "01012345678",');
      expect(res.status).toBe(400);
      assertErrorEnvelope(res.body);
      assertNoSensitiveFields(res.body);
    });
  });
});
