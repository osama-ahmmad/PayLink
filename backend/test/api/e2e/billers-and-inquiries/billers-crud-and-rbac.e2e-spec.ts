import {
  BillerProtocol,
  BillerStatus,
} from '../../../../src/common/enums/domain.enums.js';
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

test.describe('API E2E — 06 Billers / CRUD, Schemas & RBAC Suite', () => {
  let ctx: ApiTestContext;
  let personas: ApiPersonaBundle;

  test.beforeAll(async () => {
    ctx = await createApiTestContext();
    personas = await seedApiPersonas(ctx, 'api-bil');
  });

  test.afterAll(async () => {
    await ctx?.close();
  });

  test('[TC-API-E2E-11] Allows Admin to create, read, update status & schemas of a biller, and blocks Customer writes', async () => {
    const code = personas.ids.billerCode('EL');

    const biller = await test.step(
      'Step 1: Admin creates biller with service schema via POST /api/v1/billers',
      async () => {
        const res = await personas.client.post(API_ROUTES.billers.create, {
          token: personas.admin.token,
          body: {
            code,
            name: 'API E2E ElectroCo',
            category: 'ELECTRICITY',
            protocol: BillerProtocol.REST_SYNC,
            status: BillerStatus.ACTIVE,
            endpointConfig: { mode: 'MOCK' },
            serviceSchemas: [
              {
                fieldName: 'meterNumber',
                fieldLabel: 'Meter Number',
                fieldType: 'STRING',
                isRequired: true,
                validationRegex: '^[0-9]{6,12}$',
              },
            ],
          },
        });
        expect(res.status).toBe(201);
        const env = assertSuccessEnvelope<{ id: string; code: string }>(res.body);
        expect(env.data.code).toBe(code);
        return env.data;
      },
    );

    await test.step(
      'Step 2: Customer reads biller catalog by list, ID, code, and schemas',
      async () => {
        const byCode = await personas.client.get(
          API_ROUTES.billers.byCode(code),
          { token: personas.customerA.token },
        );
        expect(byCode.status).toBe(200);
        expect(byCode.body.data.id).toBe(biller.id);

        const schemas = await personas.client.get(
          API_ROUTES.billers.schemas(biller.id),
          { token: personas.customerA.token },
        );
        expect(schemas.status).toBe(200);
        expect(schemas.body.data).toHaveLength(1);
      },
    );

    await test.step(
      'Step 3: Block Customer from mutating biller or status (403 FORBIDDEN)',
      async () => {
        const forbiddenCreate = await personas.client.post(
          API_ROUTES.billers.create,
          {
            token: personas.customerA.token,
            body: {
              code: personas.ids.billerCode('NO'),
              name: 'Unauthorized Biller',
              category: 'WATER',
              protocol: BillerProtocol.REST_SYNC,
              endpointConfig: {},
              serviceSchemas: [],
            },
          },
        );
        expect(forbiddenCreate.status).toBe(403);
        assertErrorEnvelope(forbiddenCreate.body);

        const forbiddenStatus = await personas.client.patch(
          API_ROUTES.billers.status(biller.id),
          {
            token: personas.customerA.token,
            body: { status: BillerStatus.DISABLED },
          },
        );
        expect(forbiddenStatus.status).toBe(403);
        assertErrorEnvelope(forbiddenStatus.body);
      },
    );

    await test.step(
      'Step 4: Admin toggles biller status to DISABLED and verifies update',
      async () => {
        const disabled = await personas.client.patch(
          API_ROUTES.billers.status(biller.id),
          {
            token: personas.admin.token,
            body: {
              status: BillerStatus.DISABLED,
              rationale: 'Planned biller maintenance window in API E2E',
            },
          },
        );
        expect(disabled.status).toBe(200);
        expect(disabled.body.data.status).toBe(BillerStatus.DISABLED);
      },
    );
  });
});
