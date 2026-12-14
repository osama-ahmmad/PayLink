import {
  BillerProtocol,
  BillerStatus,
  FeeType,
} from '../../../../src/common/enums/domain.enums.js';
import { Prisma } from '../../../../src/generated/prisma/client.js';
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

test.describe('API E2E — 11 Promotions / Zero-Fee Window Override & RBAC Suite', () => {
  let ctx: ApiTestContext;
  let personas: ApiPersonaBundle;
  let billerId: string;

  test.beforeAll(async () => {
    ctx = await createApiTestContext();
    personas = await seedApiPersonas(ctx, 'api-prm');

    const biller = await ctx.prisma.biller.create({
      data: {
        code: personas.ids.billerCode('PR'),
        name: 'API Promo Biller',
        category: 'TELECOM',
        protocol: BillerProtocol.REST_SYNC,
        status: BillerStatus.ACTIVE,
        endpointConfig: { mode: 'MOCK' },
      },
    });
    billerId = biller.id.toString();

    await ctx.prisma.feeConfiguration.create({
      data: {
        billerId: biller.id,
        feeType: FeeType.FIXED,
        fixedAmount: new Prisma.Decimal('5.00'),
      },
    });
  });

  test.afterAll(async () => {
    await ctx?.close();
  });

  test('[TC-API-E2E-19] Configures active zero-fee promotion as Admin and overrides POST /fees/preview to 0.00', async () => {
    const now = Date.now();
    const startsAt = new Date(now - 60_000).toISOString();
    const endsAt = new Date(now + 3_600_000).toISOString();

    await test.step('Step 1: Block non-Admin (Customer & Support) from POST /api/v1/promotions (403)', async () => {
      for (const token of [personas.customerA.token, personas.support.token]) {
        const res = await personas.client.post(API_ROUTES.promotions.configure, {
          token,
          body: {
            billerId,
            isPromoActive: true,
            promoFeeOverride: WALLET_FINANCIAL_TEST_DATA.promoZeroFeeOverride,
            promoStartsAt: startsAt,
            promoEndsAt: endsAt,
          },
        });
        expect(res.status).toBe(403);
        assertErrorEnvelope(res.body);
      }
    });

    await test.step('Step 2: Reject inverted promotion date window (endsAt <= startsAt) with 400', async () => {
      const res = await personas.client.post(API_ROUTES.promotions.configure, {
        token: personas.admin.token,
        body: {
          billerId,
          isPromoActive: true,
          promoFeeOverride: WALLET_FINANCIAL_TEST_DATA.promoZeroFeeOverride,
          promoStartsAt: endsAt,
          promoEndsAt: startsAt,
        },
      });
      expect(res.status).toBe(400);
      assertErrorEnvelope(res.body);
    });

    await test.step('Step 3: Admin creates active 0.00 promotion and verifies POST /fees/preview applies 0.00 fee & 0.00 commission', async () => {
      const created = await personas.client.post(
        API_ROUTES.promotions.configure,
        {
          token: personas.admin.token,
          body: {
            billerId,
            isPromoActive: true,
            promoFeeOverride: WALLET_FINANCIAL_TEST_DATA.promoZeroFeeOverride,
            promoStartsAt: startsAt,
            promoEndsAt: endsAt,
          },
        },
      );
      expect(created.status).toBe(201);
      assertSuccessEnvelope(created.body);

      const preview = await personas.client.post(API_ROUTES.fees.preview, {
        token: personas.agent.token,
        body: {
          billerId,
          billAmount: '100.00',
          isAgentAssisted: true,
        },
      });
      expect(preview.status).toBe(200);
      expect(preview.body.data.serviceFee).toBe('0.00');
      expect(preview.body.data.agentCommission).toBe('0.00');
      expect(preview.body.data.promoApplied).toBe(true);
    });
  });
});
