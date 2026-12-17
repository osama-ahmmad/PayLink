import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../../../src/app.module.js';
import { configureApp } from '../../../src/app.setup.js';
import {
  BEARER_AUTH_NAME,
  SWAGGER_JSON_PATH,
  SWAGGER_UI_PATH,
} from '../../../src/common/swagger/swagger.config.js';

describe('OpenAPI / Swagger Documentation (e2e)', () => {
  let app: INestApplication;

  beforeAll(async () => {
    const moduleFixture = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleFixture.createNestApplication();
    configureApp(app);
    await app.init();
  }, 20_000);

  afterAll(async () => {
    if (app) {
      await app.close();
    }
  });

  it('serves interactive Swagger UI at /api/docs without authentication', async () => {
    const res = await request(app.getHttpServer())
      .get(`/${SWAGGER_UI_PATH}`)
      .redirects(1)
      .expect(200);

    expect(res.headers['content-type']).toMatch(/text\/html/i);
    expect(res.text).toContain('swagger-ui');
    expect(res.text).toContain('PayLink API Docs');
  });

  it('serves valid OpenAPI JSON at /api/docs-json matching all 78 routes and docs/openapi.json', async () => {
    const res = await request(app.getHttpServer())
      .get(`/${SWAGGER_JSON_PATH}`)
      .expect(200);

    expect(res.headers['content-type']).toMatch(/application\/json/i);

    const spec = res.body as {
      openapi: string;
      info: { title: string; version: string };
      paths: Record<string, Record<string, Record<string, unknown>>>;
      components: {
        securitySchemes: Record<string, Record<string, unknown>>;
        schemas: Record<string, Record<string, unknown>>;
      };
    };

    expect(spec.openapi).toMatch(/^3\.0\./);
    expect(spec.info.title).toBe('PayLink API');
    expect(spec.info.version).toBe('1.0.0');

    expect(spec.components.securitySchemes[BEARER_AUTH_NAME]).toMatchObject({
      type: 'http',
      scheme: 'bearer',
      bearerFormat: 'JWT',
    });

    const httpMethods = ['get', 'post', 'put', 'patch', 'delete'];
    let totalOperations = 0;
    for (const pathItem of Object.values(spec.paths)) {
      for (const method of httpMethods) {
        if (pathItem[method]) {
          totalOperations += 1;
        }
      }
    }

    expect(totalOperations).toBe(78);

    // Spot-check every functional domain and infrastructure probe
    expect(spec.paths['/']?.get).toBeDefined();
    expect(spec.paths['/health/db']?.get).toBeDefined();
    expect(spec.paths['/api/v1/auth/login']?.post).toBeDefined();
    expect(spec.paths['/api/v1/users/register']?.post).toBeDefined();
    expect(spec.paths['/api/v1/kyc-submissions']?.post).toBeDefined();
    expect(spec.paths['/api/v1/limits']?.put).toBeDefined();
    expect(spec.paths['/api/v1/billers']?.post).toBeDefined();
    expect(spec.paths['/api/v1/bill-inquiries']?.post).toBeDefined();
    expect(spec.paths['/api/v1/wallets/me']?.get).toBeDefined();
    expect(spec.paths['/api/v1/ledger/daily-totals']?.get).toBeDefined();
    expect(spec.paths['/api/v1/fees/preview']?.post).toBeDefined();
    expect(spec.paths['/api/v1/promotions']?.post).toBeDefined();
    expect(spec.paths['/api/v1/payments']?.post).toBeDefined();
    expect(spec.paths['/api/v1/payments/callbacks/{billerCode}']?.post).toBeDefined();
    expect(spec.paths['/api/v1/refunds']?.post).toBeDefined();
    expect(spec.paths['/api/v1/disputes']?.post).toBeDefined();
    expect(spec.paths['/api/v1/audit-logs']?.get).toBeDefined();
    expect(spec.paths['/api/v1/reconciliation/settlement-files']?.post).toBeDefined();

    // Ensure internal non-HTTP worker/service modules are not fabricated as HTTP paths
    const allPaths = Object.keys(spec.paths);
    expect(allPaths.some((p) => p.includes('/notifications'))).toBe(false);
    expect(allPaths.some((p) => p.includes('/fraud'))).toBe(false);

    // Verify request & response schemas are exposed
    expect(spec.components.schemas.InitiatePaymentDto).toBeDefined();
    expect(spec.components.schemas.PaymentDetailResponseModel).toBeDefined();
    expect(spec.components.schemas.ApiErrorResponseModel).toBeDefined();

    // Verify static snapshot matches live generated spec exactly
    const snapshotPath = resolve(process.cwd(), '..', 'docs', 'openapi.json');
    const snapshot = JSON.parse(readFileSync(snapshotPath, 'utf8'));
    expect(snapshot).toEqual(spec);
  });

  it('preserves existing infrastructure probes and authentication enforcement', async () => {
    await request(app.getHttpServer())
      .get('/')
      .expect(200)
      .expect('Hello World!');

    await request(app.getHttpServer())
      .get('/health/db')
      .expect(200)
      .expect({ status: 'ok', database: 'up' });

    const unauth = await request(app.getHttpServer())
      .get('/api/v1/auth/me')
      .expect(401);

    expect(unauth.body.success).toBe(false);
    expect(unauth.body.error.code).toBe('UNAUTHORIZED');
  });
});
