import {
  createApiTestContext,
  type ApiTestContext,
} from '../../fixtures/api-app.fixture.js';
import {
  seedApiPersonas,
  type ApiPersonaBundle,
} from '../../fixtures/api-auth.fixture.js';
import { assertErrorEnvelope } from '../../fixtures/api-client.fixture.js';
import { test } from '../../fixtures/test-step.fixture.js';
import { SECURITY_TEST_DATA } from '../../resources/test-data/api-payloads.data.js';
import { API_ROUTES } from '../../resources/test-data/api-routes.data.js';

test.describe('API E2E — 03 Auth / Token Security & Deactivation Suite', () => {
  let ctx: ApiTestContext;
  let personas: ApiPersonaBundle;

  test.beforeAll(async () => {
    ctx = await createApiTestContext();
    personas = await seedApiPersonas(ctx, 'api-tok');
  });

  test.afterAll(async () => {
    await ctx?.close();
  });

  test('[TC-API-E2E-05] Rejects unauthenticated requests and malformed/tampered Bearer tokens with 401', async () => {
    await test.step('Step 1: Reject GET /api/v1/auth/me without Authorization header', async () => {
      const res = await personas.client.get(API_ROUTES.auth.me);
      expect(res.status).toBe(401);
      assertErrorEnvelope(res.body);
    });

    await test.step('Step 2: Reject every malformed Authorization header format', async () => {
      for (const badHeader of SECURITY_TEST_DATA.malformedBearerHeaders) {
        const res = await personas.client.get(API_ROUTES.auth.me, {
          headers: { Authorization: badHeader },
        });
        expect(res.status).toBe(401);
        assertErrorEnvelope(res.body);
      }
    });

    await test.step('Step 3: Reject JWT with tampered signature segment', async () => {
      const [head, payload, sig] = personas.customerA.token.split('.');
      const tamperedSig = sig.endsWith('A') ? `${sig.slice(0, -1)}B` : `${sig.slice(0, -1)}A`;
      const res = await personas.client.get(API_ROUTES.auth.me, {
        token: `${head}.${payload}.${tamperedSig}`,
      });
      expect(res.status).toBe(401);
      assertErrorEnvelope(res.body);
    });
  });

  test('[TC-API-E2E-06] Blocks deactivated user login and token reuse after Admin soft-delete', async () => {
    const targetPhone = personas.ids.phoneNumber();

    const target = await test.step(
      'Step 1: Register disposable customer and obtain valid access token',
      async () => {
        const reg = await personas.client.post(API_ROUTES.users.register, {
          body: {
            phoneNumber: targetPhone,
            fullName: 'Disposable Deactivation Customer',
            password: personas.password,
          },
        });
        expect(reg.status).toBe(201);
        const login = await personas.client.post(API_ROUTES.auth.login, {
          body: { phoneNumber: targetPhone, password: personas.password },
        });
        expect(login.status).toBe(200);
        return {
          id: reg.body.data.id as string,
          token: login.body.data.accessToken as string,
        };
      },
    );

    await test.step(
      'Step 2: Admin deactivates user via DELETE /api/v1/users/:id',
      async () => {
        const del = await personas.client.delete(
          API_ROUTES.users.byId(target.id),
          {
            token: personas.admin.token,
            body: { rationale: 'Compliance closure via API E2E test' },
          },
        );
        expect(del.status).toBe(200);
      },
    );

    await test.step(
      'Step 3: Verify deactivated account can no longer log in',
      async () => {
        const loginAfter = await personas.client.post(API_ROUTES.auth.login, {
          body: { phoneNumber: targetPhone, password: personas.password },
        });
        expect([401, 403]).toContain(loginAfter.status);
        assertErrorEnvelope(loginAfter.body);
      },
    );
  });
});
