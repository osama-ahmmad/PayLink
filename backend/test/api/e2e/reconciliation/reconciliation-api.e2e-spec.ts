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

test.describe('API E2E — 14 Reconciliation / Settlement Ingestion, Reports & RBAC Suite', () => {
  let ctx: ApiTestContext;
  let personas: ApiPersonaBundle;
  let billerId: string;

  test.beforeAll(async () => {
    ctx = await createApiTestContext();
    personas = await seedApiPersonas(ctx, 'api-rec');

    const biller = await ctx.prisma.biller.create({
      data: {
        code: personas.ids.billerCode('RC'),
        name: 'API Recon Biller',
        category: 'INTERNET',
        protocol: BillerProtocol.BATCH_CSV,
        status: BillerStatus.ACTIVE,
        endpointConfig: { mode: 'MOCK' },
      },
    });
    billerId = biller.id.toString();
  });

  test.afterAll(async () => {
    await ctx?.close();
  });

  test('[TC-API-E2E-24] Blocks Customer/Agent from Reconciliation endpoints and supports Support CSV ingestion + idempotent replay', async () => {
    await test.step('Step 1: Block Customer and Agent from GET /api/v1/reconciliation/reports (403)', async () => {
      for (const token of [personas.customerA.token, personas.agent.token]) {
        const res = await personas.client.get(
          API_ROUTES.reconciliation.reports,
          { token },
        );
        expect(res.status).toBe(403);
        assertErrorEnvelope(res.body);
      }
    });

    const storageKey = `settlements/${personas.ids.reference('REC')}.csv`;
    const csvContent = [
      'payment_reference,external_transaction_reference,bill_amount,status',
      `${personas.ids.reference('UNEXP')},EXT-UNEXP-1,100.00,PAID`,
    ].join('\n');

    const reportId = await test.step(
      'Step 2: Support ingests settlement CSV via POST /api/v1/reconciliation/settlement-files (201)',
      async () => {
        const res = await personas.client.post(
          API_ROUTES.reconciliation.ingestSettlement,
          {
            token: personas.support.token,
            body: {
              billerId,
              fileName: 'daily-recon.csv',
              businessDate: '2026-12-14',
              storageKey,
              csvContent,
            },
          },
        );
        expect(res.status).toBe(201);
        const env = assertSuccessEnvelope<{ report: { id: string } }>(res.body);
        return env.data.report.id;
      },
    );

    await test.step(
      'Step 3: Replay same settlement file and verify idempotent HTTP 200 without duplicate report',
      async () => {
        const replay = await personas.client.post(
          API_ROUTES.reconciliation.ingestSettlement,
          {
            token: personas.support.token,
            body: {
              billerId,
              fileName: 'daily-recon.csv',
              businessDate: '2026-12-14',
              storageKey,
              csvContent,
            },
          },
        );
        expect(replay.status).toBe(200);
        expect(replay.body.data.report.id).toBe(reportId);
      },
    );

    await test.step(
      'Step 4: Read report detail, entries, and discrepancies via Support endpoints (200)',
      async () => {
        const detail = await personas.client.get(
          API_ROUTES.reconciliation.reportById(reportId),
          { token: personas.support.token },
        );
        expect(detail.status).toBe(200);

        const entries = await personas.client.get(
          API_ROUTES.reconciliation.reportEntries(reportId),
          { token: personas.support.token },
        );
        expect(entries.status).toBe(200);

        const discrepancies = await personas.client.get(
          API_ROUTES.reconciliation.discrepancies,
          { token: personas.support.token },
        );
        expect(discrepancies.status).toBe(200);
      },
    );
  });
});
