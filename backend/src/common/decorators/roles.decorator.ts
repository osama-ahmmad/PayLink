import { SetMetadata } from '@nestjs/common';
import type { UserRole } from '../enums/domain.enums.js';

export const ROLES_KEY = 'paylink:roles';

/**
 * Declares required RBAC roles for a controller or route handler (ASM-07, NFR-SEC-01).
 */
export const Roles = (...roles: UserRole[]) => SetMetadata(ROLES_KEY, roles);
