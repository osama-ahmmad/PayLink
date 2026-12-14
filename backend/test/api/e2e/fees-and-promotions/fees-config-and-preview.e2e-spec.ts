import {
  BillerProtocol,
  BillerStatus,
  FeeType,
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
import { WALLET_FINANCIAL_TEST_DATA } from '../../resources/test-data/api-payloads.data.js';
import { API_ROUTES } from '../../resources/test-data/api-routes.data.js';

test.describe('API E2E — 10 Fees / Configuration, Strategy Preview & RBAC Suite', () => {
  let ctx: ApiTestContext;
  let personas: ApiPersonaBundle;
  let billerId: string;

  test.beforeAll(async () => {
    ctx = await createApiTestContext();
    personas = await seedApiPersonas(ctx, 'api-fee');

    const biller = await ctx.prisma.biller.create({
      data: {
        code: personas.ids.billerCode('FE'),
        name: 'API Fees Test Biller',
        category: 'ELECTRICITY',
        protocol: BillerProtocol.REST_SYNC,
        status: BillerStatus.ACTIVE,
        endpointConfig: { mode: 'MOCK' },
      },
    });
    billerId = biller.id.toString();
  });

  test.afterAll(async () => {
    await ctx?.close();
  });

  test('[TC-API-E2E-18] Configures FIXED and PERCENTAGE fees as Admin and previews exact fee + 40% agent commission', async () => {
    const fixed = WALLET_FINANCIAL_TEST_DATA.fixedFeeConfig;
    const pct = WALLET_FINANCIAL_TEST_DATA.percentageFeeConfig;

    await test.step('Step 1: Block Customer from upserting fee configuration via PUT /api/v1/fees (403)', async () => {
      const res = await personas.client.put(API_ROUTES.fees.upsert, {
        token: personas.customerA.token,
        body: {
          billerId,
          feeType: FeeType.FIXED,
          fixedAmount: fixed.fixedAmount,
        },
      });
      expect(res.status).toBe(403);
      assertErrorEnvelope(res.body);
    });

    await test.step('Step 2: Admin configures FIXED 2.50 EGP fee and previews agent-assisted breakdown', async () => {
      const put = await personas.client.put(API_ROUTES.fees.upsert, {
        token: personas.admin.token,
        body: {
          billerId,
          feeType: FeeType.FIXED,
          fixedAmount: fixed.fixedAmount,
        },
      });
      expect(put.status).toBe(200);

      const preview = await personas.client.post(API_ROUTES.fees.preview, {
        token: personas.agent.token,
        body: {
          billerId,
          billAmount: fixed.billAmount,
          isAgentAssisted: true,
        },
      });
      expect(preview.status).toBe(200);
      const env = assertSuccessEnvelope<{
        serviceFee: string;
        agentCommission: string;
        totalAmount: string;
      }>(preview.body);
      expect(env.data.serviceFee).toBe(fixed.expectedServiceFee);
      expect(env.data.agentCommission).toBe(fixed.expectedAgentCommission);
      expect(env.data.totalAmount).toBe(fixed.expectedTotalAmount);
    });

    await test.step('Step 3: Admin switches biller to PERCENTAGE (2.00%, min 1.50) and verifies updated preview', async () => {
      const putPct = await personas.client.put(API_ROUTES.fees.upsert, {
        token: personas.admin.token,
        body: {
          billerId,
          feeType: FeeType.PERCENTAGE,
          percentageRate: pct.percentageRate,
          minFee: pct.minFee,
        },
      });
      expect(putPct.status).toBe(200);

      const preview = await personas.client.post(API_ROUTES.fees.preview, {
        token: personas.agent.token,
        body: {
          billerId,
          billAmount: pct.billAmount,
          isAgentAssisted: true,
        },
      });
      expect(preview.status).toBe(200);
      expect(preview.body.data.serviceFee).toBe(pct.expectedServiceFee);
      expect(preview.body.data.agentCommission).toBe(pct.expectedAgentCommission);
    });
  });
});
