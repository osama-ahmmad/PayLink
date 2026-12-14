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

test.describe('API E2E — 09 Wallets & Funding / Card Top-Up, Idempotency & Agent Cash Suite', () => {
  let ctx: ApiTestContext;
  let personas: ApiPersonaBundle;

  test.beforeAll(async () => {
    ctx = await createApiTestContext();
    personas = await seedApiPersonas(ctx, 'api-top');
  });

  test.afterAll(async () => {
    await ctx?.close();
  });

  test('[TC-API-E2E-16] Credits card top-up atomically, supports Idempotency-Key replay, and rejects boundary violations', async () => {
    const idemKey = personas.ids.idempotencyKey('card-topup');

    await test.step(
      'Step 1: Reject card top-up missing Idempotency-Key header (400)',
      async () => {
        const res = await personas.client.post(API_ROUTES.wallets.cardTopUp, {
          token: personas.customerA.token,
          body: WALLET_FINANCIAL_TEST_DATA.validCardTopUp,
        });
        expect(res.status).toBe(400);
        assertErrorEnvelope(res.body);
      },
    );

    await test.step(
      'Step 2: Execute valid 500.00 EGP card top-up with Idempotency-Key and verify balance',
      async () => {
        const res = await personas.client.post(API_ROUTES.wallets.cardTopUp, {
          token: personas.customerA.token,
          headers: { 'Idempotency-Key': idemKey },
          body: WALLET_FINANCIAL_TEST_DATA.validCardTopUp,
        });
        expect(res.status).toBe(200);
        const env = assertSuccessEnvelope<{
          idempotentReplay: boolean;
          walletBalance: { availableBalance: string };
        }>(res.body);
        expect(env.data.idempotentReplay).toBe(false);
        expect(env.data.walletBalance.availableBalance).toBe('500.00');
      },
    );

    await test.step(
      'Step 3: Replay same Idempotency-Key and verify zero double credit (idempotentReplay=true)',
      async () => {
        const replay = await personas.client.post(
          API_ROUTES.wallets.cardTopUp,
          {
            token: personas.customerA.token,
            headers: { 'Idempotency-Key': idemKey },
            body: WALLET_FINANCIAL_TEST_DATA.validCardTopUp,
          },
        );
        expect(replay.status).toBe(200);
        expect(replay.body.data.idempotentReplay).toBe(true);
        expect(replay.body.data.walletBalance.availableBalance).toBe('500.00');
      },
    );

    await test.step(
      'Step 4: Reject out-of-bounds top-up amounts (< 5.00 EGP and > 10,000.00 EGP)',
      async () => {
        const tooLow = await personas.client.post(
          API_ROUTES.wallets.cardTopUp,
          {
            token: personas.customerA.token,
            headers: {
              'Idempotency-Key': personas.ids.idempotencyKey('low-topup'),
            },
            body: {
              ...WALLET_FINANCIAL_TEST_DATA.validCardTopUp,
              amount: WALLET_FINANCIAL_TEST_DATA.belowMinTopUpAmount,
            },
          },
        );
        expect([400, 422]).toContain(tooLow.status);
        assertErrorEnvelope(tooLow.body);

        const tooHigh = await personas.client.post(
          API_ROUTES.wallets.cardTopUp,
          {
            token: personas.customerA.token,
            headers: {
              'Idempotency-Key': personas.ids.idempotencyKey('high-topup'),
            },
            body: {
              ...WALLET_FINANCIAL_TEST_DATA.validCardTopUp,
              amount: WALLET_FINANCIAL_TEST_DATA.aboveMaxTopUpAmount,
            },
          },
        );
        expect([400, 422]).toContain(tooHigh.status);
        assertErrorEnvelope(tooHigh.body);
      },
    );
  });

  test('[TC-API-E2E-17] Runs Agent cash top-up to Customer B, updates Agent summary, and blocks Customer role', async () => {
    await test.step(
      'Step 1: Fund Agent wallet with 1500.00 EGP via simulated card top-up',
      async () => {
        const res = await personas.client.post(API_ROUTES.wallets.cardTopUp, {
          token: personas.agent.token,
          headers: {
            'Idempotency-Key': personas.ids.idempotencyKey('agent-seed'),
          },
          body: WALLET_FINANCIAL_TEST_DATA.agentSeedCardTopUp,
        });
        expect(res.status).toBe(200);
        expect(res.body.data.walletBalance.availableBalance).toBe('1500.00');
      },
    );

    await test.step(
      'Step 2: Block Customer A from calling Agent-only cash top-up endpoint (403)',
      async () => {
        const res = await personas.client.post(
          API_ROUTES.wallets.agentCashTopUp,
          {
            token: personas.customerA.token,
            headers: {
              'Idempotency-Key': personas.ids.idempotencyKey('forbid-cash'),
            },
            body: {
              customerPhoneNumber: personas.customerB.phoneNumber,
              amount: WALLET_FINANCIAL_TEST_DATA.agentCashTransferAmount,
            },
          },
        );
        expect(res.status).toBe(403);
        assertErrorEnvelope(res.body);
      },
    );

    await test.step(
      'Step 3: Agent transfers 250.00 EGP cash top-up to Customer B and verifies Agent summary/commissions',
      async () => {
        const cash = await personas.client.post(
          API_ROUTES.wallets.agentCashTopUp,
          {
            token: personas.agent.token,
            headers: {
              'Idempotency-Key': personas.ids.idempotencyKey('agent-cash-ok'),
            },
            body: {
              customerPhoneNumber: personas.customerB.phoneNumber,
              amount: WALLET_FINANCIAL_TEST_DATA.agentCashTransferAmount,
            },
          },
        );
        expect(cash.status).toBe(200);

        const summary = await personas.client.get(
          API_ROUTES.wallets.agentSummary,
          { token: personas.agent.token },
        );
        expect(summary.status).toBe(200);
        expect(summary.body.data.availableBalance).toBe('1250.00');
        expect(summary.body.data.cashTopUpsFundedCount).toBe(1);
        expect(summary.body.data.cashTopUpsFundedTotal).toBe('250.00');

        const commissions = await personas.client.get(
          API_ROUTES.wallets.agentCommissions,
          { token: personas.agent.token },
        );
        expect(commissions.status).toBe(200);
      },
    );
  });
});
