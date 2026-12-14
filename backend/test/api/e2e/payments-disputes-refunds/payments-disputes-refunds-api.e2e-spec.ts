import {
  BillerProtocol,
  BillerStatus,
  PaymentStatus,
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
import { API_ROUTES } from '../../resources/test-data/api-routes.data.js';

test.describe('API E2E — 13 Payments, Disputes & Refunds / Validation, Callbacks & RBAC Suite', () => {
  let ctx: ApiTestContext;
  let personas: ApiPersonaBundle;
  let asyncBillerCode: string;
  let seededExternalTxRef: string;
  let seededPaymentId: bigint;

  test.beforeAll(async () => {
    ctx = await createApiTestContext();
    personas = await seedApiPersonas(ctx, 'api-pdr');
    asyncBillerCode = personas.ids.billerCode('CB');
    seededExternalTxRef = personas.ids.reference('EXT-TX');

    const biller = await ctx.prisma.biller.create({
      data: {
        code: asyncBillerCode,
        name: 'API Callback Async Biller',
        category: 'TELECOM',
        protocol: BillerProtocol.REST_ASYNC,
        status: BillerStatus.ACTIVE,
        endpointConfig: { mode: 'MOCK' },
      },
    });

    const payment = await ctx.prisma.payment.create({
      data: {
        billerId: biller.id,
        initiatedByUserId: personas.customerA.userId,
        payerWalletId: BigInt(personas.customerA.walletId!),
        idempotencyKey: personas.ids.idempotencyKey('cb-pay'),
        paymentReference: personas.ids.reference('PAY-CB'),
        externalTransactionReference: seededExternalTxRef,
        billReference: 'MTR-CB-100',
        billAmount: new Prisma.Decimal('100.00'),
        serviceFee: new Prisma.Decimal('2.50'),
        agentCommission: new Prisma.Decimal('0.00'),
        totalAmount: new Prisma.Decimal('102.50'),
        status: PaymentStatus.SENT_TO_BILLER,
      },
    });
    seededPaymentId = payment.id;
  });

  test.afterAll(async () => {
    await ctx?.close();
  });

  test('[TC-API-E2E-22] Enforces payment list pagination, Idempotency-Key requirement, and rejects unsigned biller callbacks', async () => {
    await test.step('Step 1: List Customer A payments via GET /api/v1/payments (200)', async () => {
      const res = await personas.client.get(API_ROUTES.payments.list, {
        token: personas.customerA.token,
        query: { page: 1, limit: 10 },
      });
      expect(res.status).toBe(200);
      const env = assertSuccessEnvelope<unknown[]>(res.body);
      expect(Array.isArray(env.data)).toBe(true);
    });

    await test.step('Step 2: Reject POST /api/v1/payments without Idempotency-Key header (400)', async () => {
      const res = await personas.client.post(API_ROUTES.payments.create, {
        token: personas.customerA.token,
        body: {
          billerId: '1',
          billReference: 'MTR-001',
          billAmount: '50.00',
        },
      });
      expect(res.status).toBe(400);
      assertErrorEnvelope(res.body);
    });

    await test.step('Step 3: Reject forged biller webhook callback with invalid HMAC signature (401) and preserve payment state', async () => {
      const res = await personas.client.post(
        API_ROUTES.payments.callback(asyncBillerCode),
        {
          headers: { 'x-biller-signature': 'invalid-forged-signature' },
          body: {
            externalEventId: personas.ids.reference('EVT-FORGED'),
            externalTransactionReference: seededExternalTxRef,
            eventType: 'PAYMENT_COMPLETED',
            payload: {},
          },
        },
      );
      expect(res.status).toBe(401);
      assertErrorEnvelope(res.body);

      const unchanged = await ctx.prisma.payment.findUniqueOrThrow({
        where: { id: seededPaymentId },
      });
      expect(unchanged.status).toBe(PaymentStatus.SENT_TO_BILLER);
    });
  });

  test('[TC-API-E2E-23] Enforces strict RBAC on Disputes, Refunds, and Payment retry processing endpoints', async () => {
    await test.step('Step 1: Block Customer from Support/Admin-only endpoints (GET /disputes, POST /refunds, POST /payments/retries/process-due)', async () => {
      const disputesAll = await personas.client.get(API_ROUTES.disputes.list, {
        token: personas.customerA.token,
      });
      expect(disputesAll.status).toBe(403);
      assertErrorEnvelope(disputesAll.body);

      const refundPost = await personas.client.post(API_ROUTES.refunds.create, {
        token: personas.customerA.token,
        body: { paymentId: '1', reason: 'Unauthorized customer refund' },
      });
      expect(refundPost.status).toBe(403);
      assertErrorEnvelope(refundPost.body);

      const retriesPost = await personas.client.post(
        API_ROUTES.payments.processRetries,
        { token: personas.customerA.token },
      );
      expect(retriesPost.status).toBe(403);
      assertErrorEnvelope(retriesPost.body);
    });

    await test.step('Step 2: Allow Customer to list own /disputes/me and Support to list /disputes and /refunds', async () => {
      const myDisputes = await personas.client.get(API_ROUTES.disputes.me, {
        token: personas.customerA.token,
      });
      expect(myDisputes.status).toBe(200);

      const allDisputes = await personas.client.get(API_ROUTES.disputes.list, {
        token: personas.support.token,
      });
      expect(allDisputes.status).toBe(200);

      const allRefunds = await personas.client.get(API_ROUTES.refunds.list, {
        token: personas.support.token,
      });
      expect(allRefunds.status).toBe(200);
    });
  });
});
