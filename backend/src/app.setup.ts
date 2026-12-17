import { RequestMethod, type INestApplication } from '@nestjs/common';
import { createCorrelationIdMiddleware } from './common/diagnostics/request-context.js';
import { SafeHttpExceptionFilter } from './common/filters/http-exception.filter.js';
import { ApiResponseInterceptor } from './common/interceptors/api-response.interceptor.js';
import { createAppValidationPipe } from './common/pipes/app-validation.pipe.js';
import { setupSwagger } from './common/swagger/swagger.config.js';

/**
 * Shared application bootstrap configuration used by both production startup
 * (`main.ts`) and E2E test suites so routing, validation, serialization,
 * Swagger/OpenAPI docs, correlation IDs, and error envelopes behave identically everywhere.
 *
 * - Every request receives/propagates an `X-Correlation-Id` header.
 * - Business routes mount automatically under `/api/v1`.
 * - Infrastructure endpoints (`GET /`, `GET /health/db`) are excluded to
 *   preserve existing contracts and Docker healthchecks.
 * - Swagger UI mounts at `/api/docs` and live OpenAPI JSON at `/api/docs-json`.
 */
export function configureApp(app: INestApplication): void {
  app.enableShutdownHooks();
  app.use(createCorrelationIdMiddleware());
  app.setGlobalPrefix('api/v1', {
    exclude: [
      { path: '', method: RequestMethod.GET },
      { path: 'health/db', method: RequestMethod.GET },
    ],
  });
  app.useGlobalPipes(createAppValidationPipe());
  app.useGlobalInterceptors(new ApiResponseInterceptor());
  app.useGlobalFilters(new SafeHttpExceptionFilter());
  setupSwagger(app);
}
