import { UserRole } from '../../src/common/enums/domain.enums.js';
import { DomainErrorCode } from '../../src/common/exceptions/domain.exception.js';
import {
  createApiTestContext,
  type ApiTestContext,
} from '../api/fixtures/api-app.fixture.js';
import {
  seedApiPersonas,
  type ApiPersonaBundle,
} from '../api/fixtures/api-auth.fixture.js';
import { assertNoSensitiveFields } from '../api/fixtures/api-client.fixture.js';
import { test } from '../api/fixtures/test-step.fixture.js';
import { API_ROUTES } from '../api/resources/test-data/api-routes.data.js';
import {
  assertDiagnosticResponse,
  DiagnosticApiClient,
} from '../qa-framework/diagnostic-client.js';

type HttpVerb = 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';

interface RbacRouteRule {
  readonly testId: string;
  readonly method: HttpVerb;
  readonly path: string;
  readonly allowedRoles: readonly UserRole[];
  readonly body?: Record<string, unknown>;
  readonly query?: Record<string, string | number | boolean>;
  readonly headers?: Record<string, string>;
}

const ALL_ROLES: readonly UserRole[] = [
  UserRole.CUSTOMER,
  UserRole.AGENT,
  UserRole.SUPPORT,
  UserRole.ADMIN,
];

/**
 * Exhaustive RBAC Role Permission Matrix extracted directly from NestJS
 * controllers (`@Roles(...)`) and global guards (`BearerAuthGuard`, `RolesGuard`).
 *
 * Every protected endpoint is verified against:
 *   1. Unauthenticated caller -> strictly HTTP 401 UNAUTHORIZED
 *   2. Every forbidden role   -> strictly HTTP 403 FORBIDDEN (never 2xx, never 5xx)
 *   3. Every allowed role     -> never HTTP 401 and never HTTP 403 (authorization passes)
 */
test.describe('Security Suite — 02 Complete 4-Role RBAC Permission Matrix', () => {
  let ctx: ApiTestContext;
  let personas: ApiPersonaBundle;
  let client: DiagnosticApiClient;

  beforeAll(async () => {
    ctx = await createApiTestContext();
    personas = await seedApiPersonas(ctx, 'rbacmat');
    client = new DiagnosticApiClient(ctx.httpServer, 'rbacmat');
  }, 30_000);

  afterAll(async () => {
    if (ctx) {
      await ctx.close();
    }
  });

  function tokenFor(role: UserRole): string {
    switch (role) {
      case UserRole.CUSTOMER:
        return personas.customerA.token;
      case UserRole.AGENT:
        return personas.agent.token;
      case UserRole.SUPPORT:
        return personas.support.token;
      case UserRole.ADMIN:
        return personas.admin.token;
    }
  }

  async function verifyMatrixGroup(rules: readonly RbacRouteRule[]): Promise<void> {
    for (const rule of rules) {
      // 1. Unauthenticated must ALWAYS fail with 401 UNAUTHORIZED
      const unauth = await client.send(rule.method, rule.path, {
        body: rule.body,
        query: rule.query,
        headers: rule.headers,
      });
      assertDiagnosticResponse(
        unauth.response,
        {
          testId: rule.testId,
          role: 'UNAUTHENTICATED',
          method: rule.method,
          endpoint: rule.path,
          expectedStatus: 401,
          expectedErrorCode: DomainErrorCode.UNAUTHORIZED,
        },
        unauth.correlationId,
      );
      assertNoSensitiveFields(unauth.response.body);

      // 2. Every role tested against actual @Roles(...) policy
      for (const role of ALL_ROLES) {
        const res = await client.send(rule.method, rule.path, {
          token: tokenFor(role),
          body: rule.body,
          query: rule.query,
          headers: rule.headers,
        });
        assertNoSensitiveFields(res.response.body);

        if (rule.allowedRoles.includes(role)) {
          if (res.response.status === 401 || res.response.status === 403) {
            assertDiagnosticResponse(
              res.response,
              {
                testId: rule.testId,
                role,
                method: rule.method,
                endpoint: rule.path,
                expectedStatus: [200, 201, 202, 400, 404, 409, 422],
              },
              res.correlationId,
            );
          }
          expect(res.response.status).toBeLessThan(500);
        } else {
          assertDiagnosticResponse(
            res.response,
            {
              testId: rule.testId,
              role,
              method: rule.method,
              endpoint: rule.path,
              expectedStatus: 403,
              expectedErrorCode: DomainErrorCode.FORBIDDEN,
            },
            res.correlationId,
          );
        }
      }
    }
  }

  test('[TC-SEC-RBAC-01] Identity & Administration routes enforce exact role boundaries', async () => {
    const missingId = '999999991';
    await verifyMatrixGroup([
      {
        testId: 'TC-SEC-RBAC-01A',
        method: 'GET',
        path: API_ROUTES.auth.me,
        allowedRoles: ALL_ROLES,
      },
      {
        testId: 'TC-SEC-RBAC-01B',
        method: 'GET',
        path: API_ROUTES.users.me,
        allowedRoles: ALL_ROLES,
      },
      {
        testId: 'TC-SEC-RBAC-01C',
        method: 'PATCH',
        path: API_ROUTES.users.updateMe,
        allowedRoles: ALL_ROLES,
        body: {},
      },
      {
        testId: 'TC-SEC-RBAC-01D',
        method: 'GET',
        path: API_ROUTES.users.list,
        allowedRoles: [UserRole.ADMIN, UserRole.SUPPORT],
      },
      {
        testId: 'TC-SEC-RBAC-01E',
        method: 'POST',
        path: API_ROUTES.users.create,
        allowedRoles: [UserRole.ADMIN],
        body: {},
      },
      {
        testId: 'TC-SEC-RBAC-01F',
        method: 'PATCH',
        path: API_ROUTES.users.role(missingId),
        allowedRoles: [UserRole.ADMIN],
        body: { role: UserRole.SUPPORT, rationale: 'RBAC guard verification' },
      },
      {
        testId: 'TC-SEC-RBAC-01G',
        method: 'PATCH',
        path: API_ROUTES.users.block(missingId),
        allowedRoles: [UserRole.SUPPORT, UserRole.ADMIN],
        body: { blocked: true, rationale: 'RBAC guard verification' },
      },
      {
        testId: 'TC-SEC-RBAC-01H',
        method: 'DELETE',
        path: API_ROUTES.users.deactivate(missingId),
        allowedRoles: [UserRole.ADMIN],
        body: { rationale: 'RBAC guard verification' },
      },
      {
        testId: 'TC-SEC-RBAC-01I',
        method: 'POST',
        path: API_ROUTES.kyc.submit,
        allowedRoles: [UserRole.CUSTOMER],
        body: {},
      },
      {
        testId: 'TC-SEC-RBAC-01J',
        method: 'GET',
        path: API_ROUTES.kyc.me,
        allowedRoles: [UserRole.CUSTOMER],
      },
      {
        testId: 'TC-SEC-RBAC-01K',
        method: 'GET',
        path: API_ROUTES.kyc.list,
        allowedRoles: [UserRole.ADMIN],
      },
      {
        testId: 'TC-SEC-RBAC-01L',
        method: 'PATCH',
        path: API_ROUTES.kyc.review(missingId),
        allowedRoles: [UserRole.ADMIN],
        body: { decision: 'APPROVED', reviewNote: 'RBAC guard check' },
      },
      {
        testId: 'TC-SEC-RBAC-01M',
        method: 'GET',
        path: API_ROUTES.limits.list,
        allowedRoles: [UserRole.ADMIN],
      },
      {
        testId: 'TC-SEC-RBAC-01N',
        method: 'GET',
        path: API_ROUTES.limits.byTier('BASIC'),
        allowedRoles: [UserRole.ADMIN],
      },
      {
        testId: 'TC-SEC-RBAC-01O',
        method: 'PUT',
        path: API_ROUTES.limits.upsert,
        allowedRoles: [UserRole.ADMIN],
        body: {},
      },
    ]);
  });

  test('[TC-SEC-RBAC-02] Biller Management & Inquiries enforce exact role boundaries', async () => {
    const missingId = '999999992';
    await verifyMatrixGroup([
      {
        testId: 'TC-SEC-RBAC-02A',
        method: 'GET',
        path: API_ROUTES.billers.list,
        allowedRoles: ALL_ROLES,
      },
      {
        testId: 'TC-SEC-RBAC-02B',
        method: 'GET',
        path: API_ROUTES.billers.list,
        query: { status: 'DISABLED' },
        allowedRoles: [UserRole.ADMIN],
      },
      {
        testId: 'TC-SEC-RBAC-02C',
        method: 'POST',
        path: API_ROUTES.billers.create,
        allowedRoles: [UserRole.ADMIN],
        body: {},
      },
      {
        testId: 'TC-SEC-RBAC-02D',
        method: 'PATCH',
        path: API_ROUTES.billers.byId(missingId),
        allowedRoles: [UserRole.ADMIN],
        body: {},
      },
      {
        testId: 'TC-SEC-RBAC-02E',
        method: 'PATCH',
        path: API_ROUTES.billers.status(missingId),
        allowedRoles: [UserRole.ADMIN],
        body: {},
      },
      {
        testId: 'TC-SEC-RBAC-02F',
        method: 'PUT',
        path: API_ROUTES.billers.schemas(missingId),
        allowedRoles: [UserRole.ADMIN],
        body: {},
      },
      {
        testId: 'TC-SEC-RBAC-02G',
        method: 'POST',
        path: API_ROUTES.billInquiries.create,
        allowedRoles: [UserRole.CUSTOMER, UserRole.AGENT],
        body: {},
      },
      {
        testId: 'TC-SEC-RBAC-02H',
        method: 'GET',
        path: API_ROUTES.billInquiries.me,
        allowedRoles: [UserRole.CUSTOMER, UserRole.AGENT],
      },
    ]);
  });

  test('[TC-SEC-RBAC-03] Wallets, Fees, Ledger & Promotions enforce exact role boundaries', async () => {
    const missingId = '999999993';
    await verifyMatrixGroup([
      {
        testId: 'TC-SEC-RBAC-03A',
        method: 'GET',
        path: API_ROUTES.wallets.me,
        allowedRoles: [UserRole.CUSTOMER, UserRole.AGENT],
      },
      {
        testId: 'TC-SEC-RBAC-03B',
        method: 'GET',
        path: API_ROUTES.wallets.meTransactions,
        allowedRoles: [UserRole.CUSTOMER, UserRole.AGENT],
      },
      {
        testId: 'TC-SEC-RBAC-03C',
        method: 'GET',
        path: API_ROUTES.wallets.meFundings,
        allowedRoles: [UserRole.CUSTOMER, UserRole.AGENT],
      },
      {
        testId: 'TC-SEC-RBAC-03D',
        method: 'POST',
        path: API_ROUTES.wallets.cardTopUp,
        allowedRoles: [UserRole.CUSTOMER, UserRole.AGENT],
        body: {},
      },
      {
        testId: 'TC-SEC-RBAC-03E',
        method: 'POST',
        path: API_ROUTES.wallets.agentCashTopUp,
        allowedRoles: [UserRole.AGENT],
        body: {},
      },
      {
        testId: 'TC-SEC-RBAC-03F',
        method: 'GET',
        path: API_ROUTES.wallets.agentSummary,
        allowedRoles: [UserRole.AGENT],
      },
      {
        testId: 'TC-SEC-RBAC-03G',
        method: 'GET',
        path: API_ROUTES.wallets.agentCommissions,
        allowedRoles: [UserRole.AGENT],
      },
      {
        testId: 'TC-SEC-RBAC-03H',
        method: 'GET',
        path: API_ROUTES.fees.list,
        allowedRoles: [UserRole.ADMIN, UserRole.SUPPORT],
      },
      {
        testId: 'TC-SEC-RBAC-03I',
        method: 'GET',
        path: API_ROUTES.fees.byBiller(missingId),
        allowedRoles: ALL_ROLES,
      },
      {
        testId: 'TC-SEC-RBAC-03J',
        method: 'PUT',
        path: API_ROUTES.fees.upsert,
        allowedRoles: [UserRole.ADMIN],
        body: {},
      },
      {
        testId: 'TC-SEC-RBAC-03K',
        method: 'POST',
        path: API_ROUTES.fees.preview,
        allowedRoles: ALL_ROLES,
        body: {},
      },
      {
        testId: 'TC-SEC-RBAC-03L',
        method: 'GET',
        path: API_ROUTES.ledger.dailyTotals,
        allowedRoles: [UserRole.ADMIN],
      },
      {
        testId: 'TC-SEC-RBAC-03M',
        method: 'POST',
        path: API_ROUTES.promotions.configure,
        allowedRoles: [UserRole.ADMIN],
        body: {},
      },
      {
        testId: 'TC-SEC-RBAC-03N',
        method: 'GET',
        path: API_ROUTES.promotions.list,
        allowedRoles: [UserRole.ADMIN],
      },
      {
        testId: 'TC-SEC-RBAC-03O',
        method: 'GET',
        path: API_ROUTES.promotions.byBiller(missingId),
        allowedRoles: [UserRole.ADMIN],
      },
    ]);
  });

  test('[TC-SEC-RBAC-04] Payments, Disputes, Refunds, Audit & Reconciliation enforce exact role boundaries', async () => {
    const missingId = '999999994';
    await verifyMatrixGroup([
      {
        testId: 'TC-SEC-RBAC-04A',
        method: 'POST',
        path: API_ROUTES.payments.create,
        allowedRoles: [UserRole.CUSTOMER, UserRole.AGENT],
        body: {},
      },
      {
        testId: 'TC-SEC-RBAC-04B',
        method: 'GET',
        path: API_ROUTES.payments.list,
        allowedRoles: ALL_ROLES,
      },
      {
        testId: 'TC-SEC-RBAC-04C',
        method: 'POST',
        path: API_ROUTES.payments.approveOtp(missingId),
        allowedRoles: [UserRole.AGENT],
        body: { otp: '123456' },
      },
      {
        testId: 'TC-SEC-RBAC-04D',
        method: 'POST',
        path: API_ROUTES.payments.refundCheck(missingId),
        allowedRoles: [UserRole.SUPPORT, UserRole.ADMIN],
      },
      {
        testId: 'TC-SEC-RBAC-04E',
        method: 'POST',
        path: API_ROUTES.payments.releaseHold(missingId),
        allowedRoles: [UserRole.SUPPORT, UserRole.ADMIN],
      },
      {
        testId: 'TC-SEC-RBAC-04F',
        method: 'POST',
        path: API_ROUTES.payments.processRetries,
        allowedRoles: [UserRole.SUPPORT, UserRole.ADMIN],
      },
      {
        testId: 'TC-SEC-RBAC-04G',
        method: 'POST',
        path: API_ROUTES.disputes.create,
        allowedRoles: [UserRole.CUSTOMER],
        body: {},
      },
      {
        testId: 'TC-SEC-RBAC-04H',
        method: 'GET',
        path: API_ROUTES.disputes.me,
        allowedRoles: [UserRole.CUSTOMER],
      },
      {
        testId: 'TC-SEC-RBAC-04I',
        method: 'GET',
        path: API_ROUTES.disputes.list,
        allowedRoles: [UserRole.SUPPORT, UserRole.ADMIN],
      },
      {
        testId: 'TC-SEC-RBAC-04J',
        method: 'PATCH',
        path: API_ROUTES.disputes.approve(missingId),
        allowedRoles: [UserRole.SUPPORT, UserRole.ADMIN],
        body: { notes: 'RBAC guard check' },
      },
      {
        testId: 'TC-SEC-RBAC-04K',
        method: 'PATCH',
        path: API_ROUTES.disputes.reject(missingId),
        allowedRoles: [UserRole.SUPPORT, UserRole.ADMIN],
        body: { notes: 'RBAC guard check' },
      },
      {
        testId: 'TC-SEC-RBAC-04L',
        method: 'POST',
        path: API_ROUTES.refunds.create,
        allowedRoles: [UserRole.SUPPORT, UserRole.ADMIN],
        body: {},
      },
      {
        testId: 'TC-SEC-RBAC-04M',
        method: 'GET',
        path: API_ROUTES.refunds.list,
        allowedRoles: ALL_ROLES,
      },
      {
        testId: 'TC-SEC-RBAC-04N',
        method: 'GET',
        path: API_ROUTES.audit.list,
        allowedRoles: [UserRole.ADMIN],
      },
      {
        testId: 'TC-SEC-RBAC-04O',
        method: 'GET',
        path: API_ROUTES.audit.byEntity('User', personas.customerA.id),
        allowedRoles: [UserRole.ADMIN, UserRole.SUPPORT],
      },
      {
        testId: 'TC-SEC-RBAC-04P',
        method: 'GET',
        path: API_ROUTES.audit.byId(missingId),
        allowedRoles: [UserRole.ADMIN],
      },
      {
        testId: 'TC-SEC-RBAC-04Q',
        method: 'POST',
        path: API_ROUTES.reconciliation.ingestSettlement,
        allowedRoles: [UserRole.SUPPORT, UserRole.ADMIN],
        body: {},
      },
      {
        testId: 'TC-SEC-RBAC-04R',
        method: 'GET',
        path: API_ROUTES.reconciliation.reports,
        allowedRoles: [UserRole.SUPPORT, UserRole.ADMIN],
      },
      {
        testId: 'TC-SEC-RBAC-04S',
        method: 'GET',
        path: API_ROUTES.reconciliation.discrepancies,
        allowedRoles: [UserRole.SUPPORT, UserRole.ADMIN],
      },
      {
        testId: 'TC-SEC-RBAC-04T',
        method: 'GET',
        path: API_ROUTES.reconciliation.reportById(missingId),
        allowedRoles: [UserRole.SUPPORT, UserRole.ADMIN],
      },
      {
        testId: 'TC-SEC-RBAC-04U',
        method: 'GET',
        path: API_ROUTES.reconciliation.reportEntries(missingId),
        allowedRoles: [UserRole.SUPPORT, UserRole.ADMIN],
      },
      {
        testId: 'TC-SEC-RBAC-04V',
        method: 'PATCH',
        path: API_ROUTES.reconciliation.reportStatus(missingId),
        allowedRoles: [UserRole.SUPPORT, UserRole.ADMIN],
        body: { status: 'IN_REVIEW' },
      },
    ]);
  });
});
