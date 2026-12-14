import type { ExecutionContext } from '@nestjs/common';
import { ForbiddenException, UnauthorizedException } from '@nestjs/common';
import type { Reflector } from '@nestjs/core';
import { UserRole } from '../../../../src/common/enums/domain.enums.js';
import { BearerAuthGuard } from '../../../../src/common/guards/bearer-auth.guard.js';
import { RolesGuard } from '../../../../src/common/guards/roles.guard.js';
import type { TokenVerifier } from '../../../../src/common/interfaces/token-verifier.interface.js';
import { test } from '../../fixtures/test-step.fixture.js';
import { SECURITY_TEST_DATA } from '../../resources/test-data/api-payloads.data.js';

function createMockContext(requestObj: Record<string, unknown>): ExecutionContext {
  return {
    getHandler: () => (() => undefined),
    getClass: () => class MockController {},
    switchToHttp: () => ({
      getRequest: () => requestObj,
    }),
  } as unknown as ExecutionContext;
}

test.describe('API Unit — 06 Security / Bearer Auth & RBAC Guards Suite', () => {
  test('[TC-API-UNIT-13] Rejects missing or malformed Authorization headers on protected routes', async () => {
    const reflector = {
      getAllAndOverride: vi.fn().mockReturnValue(false),
    } as unknown as Reflector;
    const verifier: TokenVerifier = {
      verifyAccessToken: vi.fn().mockRejectedValue(new UnauthorizedException()),
    };
    const guard = new BearerAuthGuard(reflector, verifier);

    await test.step('Step 1: Reject request with missing Authorization header', async () => {
      await expect(
        guard.canActivate(createMockContext({ headers: {} })),
      ).rejects.toThrow(UnauthorizedException);
    });

    await test.step('Step 2: Reject every malformed Authorization header format', async () => {
      for (const headerValue of SECURITY_TEST_DATA.malformedBearerHeaders) {
        await expect(
          guard.canActivate(
            createMockContext({ headers: { authorization: headerValue } }),
          ),
        ).rejects.toThrow(UnauthorizedException);
      }
    });
  });

  test('[TC-API-UNIT-14] Enforces strict RBAC role checks and blocks horizontal/vertical privilege escalation', async () => {
    const reflector = {
      getAllAndOverride: vi.fn().mockReturnValue([UserRole.ADMIN]),
    } as unknown as Reflector;
    const guard = new RolesGuard(reflector);

    await test.step('Step 1: Block CUSTOMER, AGENT, and SUPPORT from ADMIN-only route with 403', () => {
      for (const role of [UserRole.CUSTOMER, UserRole.AGENT, UserRole.SUPPORT]) {
        expect(() =>
          guard.canActivate(createMockContext({ user: { userId: 1n, role } })),
        ).toThrow(ForbiddenException);
      }
    });

    await test.step('Step 2: Allow ADMIN user through ADMIN-only route', () => {
      expect(
        guard.canActivate(
          createMockContext({ user: { userId: 1n, role: UserRole.ADMIN } }),
        ),
      ).toBe(true);
    });
  });
});
