import { SetMetadata } from '@nestjs/common';

export const IS_PUBLIC_KEY = 'paylink:isPublic';

/**
 * Marks a controller or route handler as publicly accessible without Bearer
 * token authentication (e.g., registration, login, health probes, signed webhooks).
 */
export const Public = () => SetMetadata(IS_PUBLIC_KEY, true);
