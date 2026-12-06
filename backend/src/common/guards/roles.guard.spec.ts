import {
  ForbiddenException,
  UnauthorizedException,
  type ExecutionContext,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { vi } from 'vitest';
import { UserRole } from '../enums/domain.enums.js';
import type { RequestWithUser } from '../types/authenticated-user.interface.js';
import { RolesGuard } from './roles.guard.js';

function createExecutionContext(request: RequestWithUser): ExecutionContext {
  return {
    getHandler: () => ({}),
    getClass: () => ({}),
    switchToHttp: () => ({
      getRequest: () => request,
    }),
  } as unknown as ExecutionContext;
}

describe('RolesGuard', () => {
  it('allows access when no roles metadata is declared', () => {
    const reflector = {
      getAllAndOverride: vi.fn().mockReturnValue(undefined),
    } as unknown as Reflector;
    const guard = new RolesGuard(reflector);

    expect(guard.canActivate(createExecutionContext({ headers: {} }))).toBe(
      true,
    );
  });

  it('throws UnauthorizedException when route requires roles and user is missing', () => {
    const reflector = {
      getAllAndOverride: vi.fn().mockReturnValue([UserRole.ADMIN]),
    } as unknown as Reflector;
    const guard = new RolesGuard(reflector);

    expect(() =>
      guard.canActivate(createExecutionContext({ headers: {} })),
    ).toThrow(UnauthorizedException);
  });

  it('throws ForbiddenException when authenticated user lacks required role', () => {
    const reflector = {
      getAllAndOverride: vi.fn().mockReturnValue([UserRole.ADMIN]),
    } as unknown as Reflector;
    const guard = new RolesGuard(reflector);

    expect(() =>
      guard.canActivate(
        createExecutionContext({
          headers: {},
          user: {
            userId: 5n,
            role: UserRole.CUSTOMER,
            phoneNumber: '01000000000',
          },
        }),
      ),
    ).toThrow(ForbiddenException);
  });

  it('allows access when authenticated user has a permitted role', () => {
    const reflector = {
      getAllAndOverride: vi
        .fn()
        .mockReturnValue([UserRole.SUPPORT, UserRole.ADMIN]),
    } as unknown as Reflector;
    const guard = new RolesGuard(reflector);

    expect(
      guard.canActivate(
        createExecutionContext({
          headers: {},
          user: {
            userId: 1n,
            role: UserRole.ADMIN,
            phoneNumber: '01000000001',
          },
        }),
      ),
    ).toBe(true);
  });
});
