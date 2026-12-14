import { createE2eTestIds } from '../../../helpers/e2e-test-ids.js';
import {
  createApiTestContext,
  type ApiTestContext,
} from '../../fixtures/api-app.fixture.js';
import {
  assertErrorEnvelope,
  assertNoSensitiveFields,
  assertSuccessEnvelope,
  PayLinkApiClient,
} from '../../fixtures/api-client.fixture.js';
import { test } from '../../fixtures/test-step.fixture.js';
import { AUTH_USERS_TEST_DATA } from '../../resources/test-data/api-payloads.data.js';
import { API_ROUTES } from '../../resources/test-data/api-routes.data.js';

test.describe('API E2E — 02 Auth / Registration & Login Suite', () => {
  let ctx: ApiTestContext;
  let client: PayLinkApiClient;
  const ids = createE2eTestIds('api-auth');

  test.beforeAll(async () => {
    ctx = await createApiTestContext();
    client = new PayLinkApiClient(ctx.httpServer);
  });

  test.afterAll(async () => {
    await ctx?.close();
  });

  test('[TC-API-E2E-03] Registers a new customer, rejects duplicate phone with 409, logs in, and returns /auth/me', async () => {
    const phone = ids.phoneNumber();
    const email = ids.email('reg');

    const registered = await test.step(
      'Step 1: Register new customer via POST /api/v1/users/register',
      async () => {
        const res = await client.post(API_ROUTES.users.register, {
          body: {
            phoneNumber: phone,
            fullName: 'API Registered Customer',
            password: AUTH_USERS_TEST_DATA.validPassword,
            email,
          },
        });
        expect(res.status).toBe(201);
        const env = assertSuccessEnvelope<{
          id: string;
          role: string;
          verificationTier: string;
          walletId: string;
        }>(res.body);
        assertNoSensitiveFields(res.body);
        expect(env.data.role).toBe('CUSTOMER');
        expect(env.data.verificationTier).toBe('BASIC');
        expect(env.data.walletId).toBeTruthy();
        return env.data;
      },
    );

    await test.step(
      'Step 2: Reject duplicate registration with same phone number (409 CONFLICT)',
      async () => {
        const dup = await client.post(API_ROUTES.users.register, {
          body: {
            phoneNumber: phone,
            fullName: 'Duplicate Customer',
            password: AUTH_USERS_TEST_DATA.validPassword,
          },
        });
        expect(dup.status).toBe(409);
        assertErrorEnvelope(dup.body);
      },
    );

    const token = await test.step(
      'Step 3: Login via POST /api/v1/auth/login and verify Bearer JWT issued',
      async () => {
        const login = await client.post(API_ROUTES.auth.login, {
          body: {
            phoneNumber: phone,
            password: AUTH_USERS_TEST_DATA.validPassword,
          },
        });
        expect(login.status).toBe(200);
        const env = assertSuccessEnvelope<{
          accessToken: string;
          tokenType: string;
        }>(login.body);
        assertNoSensitiveFields(login.body);
        expect(env.data.tokenType).toBe('Bearer');
        expect(env.data.accessToken.split('.')).toHaveLength(3);
        return env.data.accessToken;
      },
    );

    await test.step(
      'Step 4: Call GET /api/v1/auth/me with Bearer token and verify authenticated profile',
      async () => {
        const me = await client.get(API_ROUTES.auth.me, { token });
        expect(me.status).toBe(200);
        const env = assertSuccessEnvelope<{ id: string; phoneNumber: string }>(
          me.body,
        );
        assertNoSensitiveFields(me.body);
        expect(env.data.id).toBe(registered.id);
        expect(env.data.phoneNumber).toBe(phone);
      },
    );
  });

  test('[TC-API-E2E-04] Rejects invalid credentials and invalid registration inputs cleanly', async () => {
    await test.step('Step 1: Reject wrong password on POST /api/v1/auth/login with 401', async () => {
      const res = await client.post(API_ROUTES.auth.login, {
        body: {
          phoneNumber: ids.phoneNumber(),
          password: AUTH_USERS_TEST_DATA.wrongPassword,
        },
      });
      expect(res.status).toBe(401);
      assertErrorEnvelope(res.body);
    });

    await test.step('Step 2: Reject short phone/password & bad email on POST /api/v1/users/register with 400', async () => {
      const res = await client.post(API_ROUTES.users.register, {
        body: {
          phoneNumber: AUTH_USERS_TEST_DATA.invalidPhoneTooShort,
          fullName: 'X',
          password: AUTH_USERS_TEST_DATA.shortPassword,
          email: AUTH_USERS_TEST_DATA.invalidEmail,
        },
      });
      expect(res.status).toBe(400);
      assertErrorEnvelope(res.body);
    });
  });
});
