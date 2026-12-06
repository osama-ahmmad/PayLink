import {
  createParamDecorator,
  UnauthorizedException,
  type ExecutionContext,
} from '@nestjs/common';
import type {
  AuthenticatedUser,
  RequestWithUser,
} from '../types/authenticated-user.interface.js';

/**
 * Extracts the verified AuthenticatedUser principal from the incoming request.
 * Throws 401 Unauthorized if invoked on an unauthenticated request.
 */
export const CurrentUser = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): AuthenticatedUser => {
    const request = ctx.switchToHttp().getRequest<RequestWithUser>();
    if (!request.user) {
      throw new UnauthorizedException('Authentication required');
    }
    return request.user;
  },
);
