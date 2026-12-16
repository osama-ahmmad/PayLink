import type { INestApplication } from '@nestjs/common';
import {
  DocumentBuilder,
  SwaggerModule,
  type OpenAPIObject,
} from '@nestjs/swagger';
import { OPENAPI_EXTRA_RESPONSE_MODELS } from './response-models.dto.js';

export const SWAGGER_UI_PATH = 'api/docs';
export const SWAGGER_JSON_PATH = 'api/docs-json';
export const BEARER_AUTH_NAME = 'bearer';

const API_DESCRIPTION = [
  'PayLink Bill Payment & Digital Wallet Platform REST API.',
  '',
  '### Global Conventions',
  '- **Prefix:** Business endpoints mount under `/api/v1`. Infrastructure probes (`GET /`, `GET /health/db`) are excluded from `/api/v1`.',
  '- **Success Envelope:** All `/api/v1/...` routes return `{ "success": true, "data": ..., "meta"?: { page, limit, totalItems, totalPages } }`.',
  '- **Error Envelope:** All errors return `{ "success": false, "error": { "code", "message", "details"? }, "timestamp", "path" }` with zero leaked stack traces.',
  '- **Exact Types:** `BigInt` identifiers serialize as base-10 strings, monetary amounts (`DECIMAL(18, 2)` in EGP) and percentage points (`DECIMAL(5, 2)`) serialize as exact fixed-point decimal strings, and timestamps serialize as UTC ISO-8601 strings.',
  '- **Authentication & RBAC:** Protected routes require `Authorization: Bearer <token>` JWT tokens carrying `CUSTOMER`, `AGENT`, `SUPPORT`, or `ADMIN` roles.',
  '- **Cross-Cutting Non-HTTP Modules:** Fraud checks (`FraudModule`: single-payment limits, rolling 24h tier limits, 5-in-60s velocity freeze) execute synchronously inside `POST /api/v1/payments`; multi-channel customer notifications (`NotificationsModule`: SMS, Push, Email via transactional outbox + Redis Streams worker) execute asynchronously and are intentionally not exposed as HTTP endpoints.',
].join('\n');

export function buildSwaggerDocumentConfig(): Omit<OpenAPIObject, 'paths'> {
  return new DocumentBuilder()
    .setTitle('PayLink API')
    .setDescription(API_DESCRIPTION)
    .setVersion('1.0.0')
    .addBearerAuth(
      {
        type: 'http',
        scheme: 'bearer',
        bearerFormat: 'JWT',
        name: 'Authorization',
        in: 'header',
        description:
          'HS256 JWT access token obtained from `POST /api/v1/auth/login`.',
      },
      BEARER_AUTH_NAME,
    )
    .addTag('Infrastructure', 'Service liveness and PostgreSQL readiness probes (outside /api/v1)')
    .addTag('Authentication', 'JWT login and authenticated session introspection')
    .addTag('Users', 'Customer self-registration, profile management, and Admin/Support account operations')
    .addTag('KYC', 'Customer identity verification document submissions and Admin review workflow')
    .addTag('Limits', 'Admin configuration of BASIC and VERIFIED tier daily and single-payment limits')
    .addTag('Billers', 'Utility biller catalog, administrative lifecycle management, and service input schemas')
    .addTag('Bill Inquiries', 'Live bill balance and fee inquiries across external biller adapters')
    .addTag('Wallets', 'Derived wallet balances, ledger history, simulated card top-ups, and agent cash/commission operations')
    .addTag('Ledger', 'Read-only administrative daily operational rollups and double-entry integrity checks')
    .addTag('Fees', 'Dynamic fee configuration (fixed, percentage, tiered) and fee/commission previews')
    .addTag('Promotions', 'Administrative zero-fee or discounted promotional windows per biller')
    .addTag('Payments', 'Idempotent payment orchestration, fraud/velocity enforcement, OTP approvals, async callbacks, and UNKNOWN retries')
    .addTag('Refunds', 'Completed-payment bill-amount refunds retaining service fees and agent commissions')
    .addTag('Disputes', 'Customer dispute ticket submission and Support/Admin approval or rejection workflow')
    .addTag('Audit Logs', 'Read-only immutable financial and administrative audit trail queries')
    .addTag('Reconciliation', 'Daily biller settlement file ingestion, discrepancy reports, and review status tracking')
    .build();
}

export function createSwaggerDocument(app: INestApplication): OpenAPIObject {
  return SwaggerModule.createDocument(app, buildSwaggerDocumentConfig(), {
    extraModels: [...OPENAPI_EXTRA_RESPONSE_MODELS],
  });
}

export function setupSwagger(app: INestApplication): OpenAPIObject {
  const document = createSwaggerDocument(app);

  SwaggerModule.setup(SWAGGER_UI_PATH, app, document, {
    jsonDocumentUrl: SWAGGER_JSON_PATH,
    useGlobalPrefix: false,
    customSiteTitle: 'PayLink API Docs',
    swaggerOptions: {
      persistAuthorization: true,
    },
  });

  return document;
}
