import { UserRole } from '../../src/common/enums/domain.enums.js';
import { DomainErrorCode } from '../../src/common/exceptions/domain.exception.js';
import { signAccessToken } from '../../src/modules/identity-administration/auth/utils/jwt.util.js';
import {
  createApiTestContext,
  type ApiTestContext,
} from '../api/fixtures/api-app.fixture.js';
import {
  seedApiPersonas,
  type ApiPersonaBundle,
} from '../api/fixtures/api-auth.fixture.js';
import {
  assertErrorEnvelope,
  assertNoSensitiveFields,
  assertSuccessEnvelope,
} from '../api/fixtures/api-client.fixture.js';
import { test } from '../api/fixtures/test-step.fixture.js';
import { SECURITY_TEST_DATA } from '../api/resources/test-data/api-payloads.data.js';
import { API_ROUTES } from '../api/resources/test-data/api-routes.data.js';
import {
  assertDiagnosticResponse,
  DiagnosticApiClient,
} from '../qa-framework/diagnostic-client.js';

function encodeBase64Url(input: string): string {
  return Buffer.from(input, 'utf8')
    .toString('base64')
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replace(/=+$/u, '');
}

test.describe('Security Suite — 01 Authentication & Token Lifecycle Regression', () => {
  let ctx: ApiTestContext;
  let personas: ApiPersonaBundle;
  let client: DiagnosticApiClient;

  beforeAll(async () => {
    ctx = await createApiTestContext();
    personas = await seedApiPersonas(ctx, 'secauth');
    client = new DiagnosticApiClient(ctx.httpServer, 'secauth');
  }, 30_000);

  afterAll(async () => {
    if (ctx) {
      await ctx.close();
    }
  });

  test('[TC-SEC-AUTH-01] Rejects missing and malformed Authorization headers with 401 UNAUTHORIZED', async () => {
    const missing = await client.send('GET', API_ROUTES.auth.me);
    assertDiagnosticResponse(missing.response, {
      testId: 'TC-SEC-AUTH-01',
      role: 'UNAUTHENTICATED',
      method: 'GET',
      endpoint: API_ROUTES.auth.me,
      expectedStatus: 401,
      expectedErrorCode: DomainErrorCode.UNAUTHORIZED,
    });
    assertNoSensitiveFields(missing.response.body);

    for (const badHeader of SECURITY_TEST_DATA.malformedBearerHeaders) {
      const res = await client.send('GET', API_ROUTES.users.me, {
        headers: { Authorization: badHeader },
      });
      assertDiagnosticResponse(res.response, {
        testId: 'TC-SEC-AUTH-01',
        role: 'MALFORMED_TOKEN',
        method: 'GET',
        endpoint: API_ROUTES.users.me,
        expectedStatus: 401,
        expectedErrorCode: DomainErrorCode.UNAUTHORIZED,
      });
      assertNoSensitiveFields(res.response.body);
    }
  });

  test('[TC-SEC-AUTH-02] Rejects expired JWT signed with valid server secret', async () => {
    const expiredToken = signAccessToken({
      userId: personas.customerA.userId,
      role: UserRole.CUSTOMER,
      phoneNumber: personas.customerA.phoneNumber,
      secret: process.env.JWT_SECRET!,
      expiresInSeconds: 60,
      nowSeconds: Math.floor(Date.now() / 1000) - 3600,
    });

    const res = await client.send('GET', API_ROUTES.wallets.me, {
      token: expiredToken,
    });
    assertDiagnosticResponse(res.response, {
      testId: 'TC-SEC-AUTH-02',
      role: 'EXPIRED_CUSTOMER_TOKEN',
      method: 'GET',
      endpoint: API_ROUTES.wallets.me,
      expectedStatus: 401,
      expectedErrorCode: DomainErrorCode.UNAUTHORIZED,
    });
    assertNoSensitiveFields(res.response.body);
  });

  test('[TC-SEC-AUTH-03] Rejects JWT signed with wrong secret', async () => {
    const wrongSecretToken = signAccessToken({
      userId: personas.admin.userId,
      role: UserRole.ADMIN,
      phoneNumber: personas.admin.phoneNumber,
      secret: 'attacker_forged_jwt_secret_minimum_32_characters_long',
      expiresInSeconds: 3600,
    });

    const res = await client.send('GET', API_ROUTES.limits.list, {
      token: wrongSecretToken,
    });
    assertDiagnosticResponse(res.response, {
      testId: 'TC-SEC-AUTH-03',
      role: 'FORGED_ADMIN_TOKEN',
      method: 'GET',
      endpoint: API_ROUTES.limits.list,
      expectedStatus: 401,
      expectedErrorCode: DomainErrorCode.UNAUTHORIZED,
    });
  });

  test('[TC-SEC-AUTH-04] Rejects alg:none unsigned JWT and tampered payload JWT', async () => {
    const now = Math.floor(Date.now() / 1000);
    const algNoneToken = `${encodeBase64Url(JSON.stringify({ alg: 'none', typ: 'JWT' }))}.${encodeBase64Url(
      JSON.stringify({
        sub: personas.admin.id,
        role: UserRole.ADMIN,
        phoneNumber: personas.admin.phoneNumber,
        iss: 'paylink',
        iat: now,
        exp: now + 3600,
      }),
    )}.`;

    const resAlgNone = await client.send('GET', API_ROUTES.users.list, {
      token: algNoneToken,
    });
    assertDiagnosticResponse(resAlgNone.response, {
      testId: 'TC-SEC-AUTH-04',
      role: 'ALG_NONE_TOKEN',
      method: 'GET',
      endpoint: API_ROUTES.users.list,
      expectedStatus: 401,
      expectedErrorCode: DomainErrorCode.UNAUTHORIZED,
    });

    // Tamper customer token payload to claim ADMIN while retaining original signature
    const [hdr, , sig] = personas.customerA.token.split('.');
    const tamperedPayload = encodeBase64Url(
      JSON.stringify({
        sub: personas.customerA.id,
        role: UserRole.ADMIN,
        phoneNumber: personas.customerA.phoneNumber,
        iss: 'paylink',
        iat: now,
        exp: now + 3600,
      }),
    );
    const resTampered = await client.send('GET', API_ROUTES.users.list, {
      token: `${hdr}.${tamperedPayload}.${sig}`,
    });
    assertDiagnosticResponse(resTampered.response, {
      testId: 'TC-SEC-AUTH-04',
      role: 'TAMPERED_ROLE_TOKEN',
      method: 'GET',
      endpoint: API_ROUTES.users.list,
      expectedStatus: 401,
      expectedErrorCode: DomainErrorCode.UNAUTHORIZED,
    });
  });

  test('[TC-SEC-AUTH-05] Immediately revokes active JWT access and blocks login after Admin soft-deactivation', async () => {
    const phone = personas.ids.phoneNumber();
    const reg = await client.send('POST', API_ROUTES.users.register, {
      body: {
        phoneNumber: phone,
        fullName: 'Deactivation Token Test User',
        password: personas.password,
        email: personas.ids.email('deact'),
      },
    });
    expect(reg.response.status).toBe(201);
    const userId = assertSuccessEnvelope<{ id: string }>(reg.response.body).data
      .id;

    const login = await client.send('POST', API_ROUTES.auth.login, {
      body: { phoneNumber: phone, password: personas.password },
    });
    expect(login.response.status).toBe(200);
    const issuedToken = assertSuccessEnvelope<{ accessToken: string }>(
      login.response.body,
    ).data.accessToken;

    // Verify token works before deactivation
    const beforeDeact = await client.send('GET', API_ROUTES.wallets.me, {
      token: issuedToken,
    });
    expect(beforeDeact.response.status).toBe(200);

    // Admin deactivates user
    const deact = await client.send(
      'DELETE',
      API_ROUTES.users.deactivate(userId),
      {
        token: personas.admin.token,
        body: { rationale: 'QA token revocation verification' },
      },
    );
    expect(deact.response.status).toBe(200);

    // Existing JWT must immediately fail on protected endpoints
    for (const endpoint of [
      API_ROUTES.auth.me,
      API_ROUTES.users.me,
      API_ROUTES.wallets.me,
    ]) {
      const replay = await client.send('GET', endpoint, { token: issuedToken });
      assertDiagnosticResponse(replay.response, {
        testId: 'TC-SEC-AUTH-05',
        role: 'DEACTIVATED_CUSTOMER',
        method: 'GET',
        endpoint,
        expectedStatus: 401,
        expectedErrorCode: DomainErrorCode.UNAUTHORIZED,
      });
    }

    // Fresh login must fail with 403 ACCOUNT_BLOCKED
    const relogin = await client.send('POST', API_ROUTES.auth.login, {
      body: { phoneNumber: phone, password: personas.password },
    });
    expect(relogin.response.status).toBe(403);
    assertErrorEnvelope(relogin.response.body, DomainErrorCode.ACCOUNT_BLOCKED);
  });
});
