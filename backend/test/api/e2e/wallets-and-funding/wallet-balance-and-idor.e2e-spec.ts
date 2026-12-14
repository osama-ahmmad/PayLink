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

test.describe('API E2E — 08 Wallets / Balance, History & BOLA/IDOR Suite', () => {
  let ctx: ApiTestContext;
  let personas: ApiPersonaBundle;

  test.beforeAll(async () => {
    ctx = await createApiTestContext();
    personas = await seedApiPersonas(ctx, 'api-wal');
  });

  test.afterAll(async () => {
    await ctx?.close();
  });

  test('[TC-API-E2E-14] Returns exact 0.00 initial wallet balance, transactions, and fundings for owner', async () => {
    await test.step('Step 1: Call GET /api/v1/wallets/me as Customer A and verify 0.00 EGP balances', async () => {
      const res = await personas.client.get(API_ROUTES.wallets.me, {
        token: personas.customerA.token,
      });
      expect(res.status).toBe(200);
      const env = assertSuccessEnvelope<{
        id: string;
        currency: string;
        availableBalance: string;
        heldBalance: string;
      }>(res.body);
      expect(env.data.currency).toBe('EGP');
      expect(env.data.availableBalance).toBe('0.00');
      expect(env.data.heldBalance).toBe('0.00');
    });

    await test.step('Step 2: Call GET /api/v1/wallets/me/transactions and /me/fundings with pagination', async () => {
      const txRes = await personas.client.get(
        API_ROUTES.wallets.meTransactions,
        { token: personas.customerA.token, query: { page: 1, limit: 10 } },
      );
      expect(txRes.status).toBe(200);
      expect(Array.isArray(txRes.body.data)).toBe(true);

      const fndRes = await personas.client.get(API_ROUTES.wallets.meFundings, {
        token: personas.customerA.token,
        query: { page: 1, limit: 10 },
      });
      expect(fndRes.status).toBe(200);
      expect(Array.isArray(fndRes.body.data)).toBe(true);
    });
  });

  test('[TC-API-E2E-15] Blocks cross-user wallet inspection (BOLA/IDOR) while permitting Support/Admin', async () => {
    const customerBWalletId = personas.customerB.walletId!;

    await test.step(
      'Step 1: Block Customer A from reading Customer B wallet & transactions (403)',
      async () => {
        const resWallet = await personas.client.get(
          API_ROUTES.wallets.byId(customerBWalletId),
          { token: personas.customerA.token },
        );
        expect(resWallet.status).toBe(403);
        assertErrorEnvelope(resWallet.body);

        const resTx = await personas.client.get(
          API_ROUTES.wallets.byIdTransactions(customerBWalletId),
          { token: personas.customerA.token },
        );
        expect(resTx.status).toBe(403);
        assertErrorEnvelope(resTx.body);
      },
    );

    await test.step(
      'Step 2: Allow Support and Admin to inspect Customer B wallet by ID (200)',
      async () => {
        const supportRes = await personas.client.get(
          API_ROUTES.wallets.byId(customerBWalletId),
          { token: personas.support.token },
        );
        expect(supportRes.status).toBe(200);
        expect(supportRes.body.data.id).toBe(customerBWalletId);

        const adminRes = await personas.client.get(
          API_ROUTES.wallets.byId(customerBWalletId),
          { token: personas.admin.token },
        );
        expect(adminRes.status).toBe(200);
      },
    );
  });
});
