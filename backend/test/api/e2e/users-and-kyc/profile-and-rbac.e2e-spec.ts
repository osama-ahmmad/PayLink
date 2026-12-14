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
import { AUTH_USERS_TEST_DATA } from '../../resources/test-data/api-payloads.data.js';
import { API_ROUTES } from '../../resources/test-data/api-routes.data.js';

test.describe('API E2E — 04 Users / Profile, Mass Assignment, BOLA & Admin RBAC Suite', () => {
  let ctx: ApiTestContext;
  let personas: ApiPersonaBundle;

  test.beforeAll(async () => {
    ctx = await createApiTestContext();
    personas = await seedApiPersonas(ctx, 'api-usr');
  });

  test.afterAll(async () => {
    await ctx?.close();
  });

  test('[TC-API-E2E-07] Updates own profile cleanly and rejects mass-assignment of privileged fields', async () => {
    await test.step('Step 1: Update own fullName via PATCH /api/v1/users/me', async () => {
      const res = await personas.client.patch(API_ROUTES.users.me, {
        token: personas.customerA.token,
        body: { fullName: AUTH_USERS_TEST_DATA.updatedFullName },
      });
      expect(res.status).toBe(200);
      const env = assertSuccessEnvelope<{ fullName: string; role: string }>(
        res.body,
      );
      assertNoSensitiveFields(res.body);
      expect(env.data.fullName).toBe(AUTH_USERS_TEST_DATA.updatedFullName);
      expect(env.data.role).toBe('CUSTOMER');
    });

    await test.step(
      'Step 2: Reject mass-assignment attempt injecting role=ADMIN and verificationTier=VERIFIED',
      async () => {
        const res = await personas.client.patch(API_ROUTES.users.me, {
          token: personas.customerA.token,
          body: {
            fullName: 'Escalation Attempt',
            role: 'ADMIN',
            verificationTier: 'VERIFIED',
          },
        });
        expect(res.status).toBe(400);
        assertErrorEnvelope(res.body);
      },
    );
  });

  test('[TC-API-E2E-08] Blocks cross-user profile read (BOLA/IDOR) and enforces Admin/Support RBAC', async () => {
    await test.step(
      'Step 1: Block Customer A from reading Customer B profile via GET /api/v1/users/:id (403)',
      async () => {
        const res = await personas.client.get(
          API_ROUTES.users.byId(personas.customerB.id),
          { token: personas.customerA.token },
        );
        expect(res.status).toBe(403);
        assertErrorEnvelope(res.body);
      },
    );

    await test.step(
      'Step 2: Block Customer A from listing all users via GET /api/v1/users (403)',
      async () => {
        const res = await personas.client.get(API_ROUTES.users.list, {
          token: personas.customerA.token,
        });
        expect(res.status).toBe(403);
        assertErrorEnvelope(res.body);
      },
    );

    await test.step(
      'Step 3: Allow Admin to list paginated users and block/unblock Customer B',
      async () => {
        const list = await personas.client.get(API_ROUTES.users.list, {
          token: personas.admin.token,
          query: { page: 1, limit: 10 },
        });
        expect(list.status).toBe(200);
        const listEnv = assertSuccessEnvelope<unknown[]>(list.body);
        expect(Array.isArray(listEnv.data)).toBe(true);
        assertNoSensitiveFields(list.body);

        const block = await personas.client.patch(
          API_ROUTES.users.block(personas.customerB.id),
          {
            token: personas.support.token,
            body: {
              blocked: true,
              rationale: 'Suspicious activity review in API E2E',
            },
          },
        );
        expect(block.status).toBe(200);
        expect(block.body.data.status).toBe('MANUALLY_BLOCKED');

        const unblock = await personas.client.patch(
          API_ROUTES.users.block(personas.customerB.id),
          {
            token: personas.admin.token,
            body: {
              blocked: false,
              rationale: 'Cleared after review in API E2E',
            },
          },
        );
        expect(unblock.status).toBe(200);
        expect(unblock.body.data.status).toBe('ACTIVE');
      },
    );
  });
});
