import { UnauthorizedException, type ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { vi } from 'vitest';
import { UserRole } from '../enums/domain.enums.js';
import type { TokenVerifier } from '../interfaces/token-verifier.interface.js';
import type { RequestWithUser } from '../types/authenticated-user.interface.js';
import { BearerAuthGuard } from './bearer-auth.guard.js';

function createContext(request: RequestWithUser): ExecutionContext {
  return {
    getHandler: () => ({}),
    getClass: () => ({}),
    switchToHttp: () => ({
      getRequest: () => request,
    }),
  } as unknown as ExecutionContext;
}

describe('BearerAuthGuard', () => {
  const verifiedUser = {
    userId: 15n,
    role: UserRole.CUSTOMER,
    phoneNumber: '01012345678',
  };

  it('allows routes decorated with @Public() without checking Authorization header', async () => {
    const reflector = {
      getAllAndOverride: vi.fn().mockReturnValue(true),
    } as unknown as Reflector;
    const verifier: TokenVerifier = {
      verifyAccessToken: vi.fn(),
    };
    const guard = new BearerAuthGuard(reflector, verifier);

    await expect(
      guard.canActivate(createContext({ headers: {} })),
    ).resolves.toBe(true);
    expect(verifier.verifyAccessToken).not.toHaveBeenCalled();
  });

  it('rejects missing or malformed Authorization headers with 401 Unauthorized', async () => {
    const reflector = {
      getAllAndOverride: vi.fn().mockReturnValue(false),
    } as unknown as Reflector;
    const verifier: TokenVerifier = {
      verifyAccessToken: vi.fn(),
    };
    const guard = new BearerAuthGuard(reflector, verifier);

    await expect(
      guard.canActivate(createContext({ headers: {} })),
    ).rejects.toThrow(UnauthorizedException);

    await expect(
      guard.canActivate(
        createContext({ headers: { authorization: 'Basic abc123' } }),
      ),
    ).rejects.toThrow(UnauthorizedException);
  });

  it('verifies Bearer token and attaches AuthenticatedUser to request.user', async () => {
    const reflector = {
      getAllAndOverride: vi.fn().mockReturnValue(false),
    } as unknown as Reflector;
    const verifier: TokenVerifier = {
      verifyAccessToken: vi.fn().mockResolvedValue(verifiedUser),
    };
    const guard = new BearerAuthGuard(reflector, verifier);
    const request: RequestWithUser = {
      headers: { authorization: 'Bearer valid.jwt.token' },
    };

    await expect(guard.canActivate(createContext(request))).resolves.toBe(true);
    expect(verifier.verifyAccessToken).toHaveBeenCalledWith('valid.jwt.token');
    expect(request.user).toEqual(verifiedUser);
  });

  it('rejects invalid or expired tokens with 401 Unauthorized', async () => {
    const reflector = {
      getAllAndOverride: vi.fn().mockReturnValue(false),
    } as unknown as Reflector;
    const verifier: TokenVerifier = {
      verifyAccessToken: vi.fn().mockRejectedValue(new Error('jwt expired')),
    };
    const guard = new BearerAuthGuard(reflector, verifier);

    await expect(
      guard.canActivate(
        createContext({ headers: { authorization: 'Bearer expired.token' } }),
      ),
    ).rejects.toThrow(UnauthorizedException);
  });
});
