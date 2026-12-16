import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { RequestMethod } from '@nestjs/common';
import {
  METHOD_METADATA,
  PATH_METADATA,
} from '@nestjs/common/constants.js';
import { ConfigModule } from '@nestjs/config';
import { MetadataScanner, ModulesContainer } from '@nestjs/core';
import { Test, type TestingModule } from '@nestjs/testing';
import { IS_PUBLIC_KEY } from '../decorators/public.decorator.js';
import {
  BEARER_AUTH_NAME,
  SWAGGER_JSON_PATH,
  SWAGGER_UI_PATH,
  buildSwaggerDocumentConfig,
  createSwaggerDocument,
} from './swagger.config.js';
import { configureApp } from '../../app.setup.js';
import { PrismaService } from '../../prisma/prisma.service.js';

const EXPECTED_CONTROLLER_COUNT = 17;
const EXPECTED_ROUTE_COUNT = 78;
const EXCLUDED_GLOBAL_PREFIX_ROUTES = new Set(['GET /', 'GET /health/db']);

const HTTP_METHOD_NAME: Readonly<Record<number, string>> = {
  [RequestMethod.GET]: 'get',
  [RequestMethod.POST]: 'post',
  [RequestMethod.PUT]: 'put',
  [RequestMethod.DELETE]: 'delete',
  [RequestMethod.PATCH]: 'patch',
  [RequestMethod.OPTIONS]: 'options',
  [RequestMethod.HEAD]: 'head',
};

interface DiscoveredRoute {
  readonly method: string;
  readonly openApiPath: string;
  readonly isPublic: boolean;
  readonly controllerName: string;
  readonly handlerName: string;
}

function normalizePathSegments(...segments: string[]): string {
  const joined = segments
    .filter((segment) => segment.length > 0)
    .map((segment) => segment.replace(/^\/+|\/+$/g, ''))
    .filter((segment) => segment.length > 0)
    .join('/');

  const normalized = joined.length > 0 ? `/${joined}` : '/';
  return normalized.replace(/:([A-Za-z0-9_]+)/g, '{$1}');
}

function discoverLiveHttpRoutes(moduleRef: TestingModule): {
  controllerCount: number;
  routes: DiscoveredRoute[];
} {
  const modulesContainer = moduleRef.get(ModulesContainer);
  const metadataScanner = new MetadataScanner();
  const routes: DiscoveredRoute[] = [];
  let controllerCount = 0;

  for (const nestModule of modulesContainer.values()) {
    for (const wrapper of nestModule.controllers.values()) {
      const metatype = wrapper.metatype;
      const instance = wrapper.instance;
      if (!metatype || !instance) {
        continue;
      }

      controllerCount += 1;
      const rawControllerPath = Reflect.getMetadata(PATH_METADATA, metatype) as
        | string
        | string[]
        | undefined;
      const controllerPath = Array.isArray(rawControllerPath)
        ? (rawControllerPath[0] ?? '')
        : (rawControllerPath ?? '');
      const classPublic = Boolean(
        Reflect.getMetadata(IS_PUBLIC_KEY, metatype),
      );

      const prototype = Object.getPrototypeOf(instance) as object;
      const methodNames = metadataScanner.getAllMethodNames(prototype);

      for (const methodName of methodNames) {
        const handler = (instance as Record<string, unknown>)[methodName];
        if (typeof handler !== 'function') {
          continue;
        }

        const requestMethod = Reflect.getMetadata(
          METHOD_METADATA,
          handler,
        ) as RequestMethod | undefined;
        const rawRoutePath = Reflect.getMetadata(PATH_METADATA, handler) as
          | string
          | string[]
          | undefined;

        if (requestMethod === undefined || rawRoutePath === undefined) {
          continue;
        }

        const httpMethod = HTTP_METHOD_NAME[requestMethod];
        if (!httpMethod) {
          continue;
        }

        const routePath = Array.isArray(rawRoutePath)
          ? (rawRoutePath[0] ?? '')
          : rawRoutePath;
        const unprefixedPath = normalizePathSegments(controllerPath, routePath);
        const routeKey = `${httpMethod.toUpperCase()} ${unprefixedPath}`;
        const openApiPath = EXCLUDED_GLOBAL_PREFIX_ROUTES.has(routeKey)
          ? unprefixedPath
          : normalizePathSegments('api/v1', controllerPath, routePath);

        const handlerPublic = Reflect.getMetadata(IS_PUBLIC_KEY, handler) as
          | boolean
          | undefined;

        routes.push({
          method: httpMethod,
          openApiPath,
          isPublic: handlerPublic ?? classPublic,
          controllerName: metatype.name,
          handlerName: methodName,
        });
      }
    }
  }

  return { controllerCount, routes };
}

describe('Swagger / OpenAPI configuration and route parity', () => {
  const testDatabaseUrl =
    'postgresql://openapi_test:openapi_test@localhost:5433/paylink_test?schema=public';

  it('exports expected mount paths and JWT bearer security configuration', () => {
    expect(SWAGGER_UI_PATH).toBe('api/docs');
    expect(SWAGGER_JSON_PATH).toBe('api/docs-json');
    expect(BEARER_AUTH_NAME).toBe('bearer');

    const config = buildSwaggerDocumentConfig();
    expect(config.info.title).toBe('PayLink API');
    expect(config.info.version).toBe('1.0.0');
    expect(config.components?.securitySchemes?.[BEARER_AUTH_NAME]).toMatchObject(
      {
        type: 'http',
        scheme: 'bearer',
        bearerFormat: 'JWT',
      },
    );
  });

  it('documents all 17 controllers and 78 live HTTP endpoints with exact parity, security, and schemas', async () => {
    const previousDatabaseUrl = process.env.DATABASE_URL;
    process.env.DATABASE_URL = testDatabaseUrl;

    let moduleRef: TestingModule | undefined;
    try {
      const { AppModule } = await import('../../app.module.js');

      moduleRef = await Test.createTestingModule({
        imports: [AppModule],
      })
        .overrideModule(ConfigModule)
        .useModule(
          ConfigModule.forRoot({
            isGlobal: true,
            ignoreEnvFile: true,
            load: [
              () => ({
                NODE_ENV: 'test',
                PORT: 3000,
                DATABASE_URL: testDatabaseUrl,
              }),
            ],
          }),
        )
        .overrideProvider(PrismaService)
        .useValue({
          onModuleInit: async () => undefined,
          onModuleDestroy: async () => undefined,
          checkHealth: async () => undefined,
        })
        .compile();

      const app = moduleRef.createNestApplication();
      configureApp(app);

      const document = createSwaggerDocument(app);
      const { controllerCount, routes } = discoverLiveHttpRoutes(moduleRef);

      expect(controllerCount).toBe(EXPECTED_CONTROLLER_COUNT);
      expect(routes).toHaveLength(EXPECTED_ROUTE_COUNT);

      const documentedOperations: string[] = [];
      for (const [pathKey, pathItem] of Object.entries(document.paths ?? {})) {
        for (const method of ['get', 'post', 'put', 'patch', 'delete']) {
          const op = (pathItem as Record<string, unknown>)[method];
          if (op) {
            documentedOperations.push(`${method.toUpperCase()} ${pathKey}`);
          }
        }
      }

      const discoveredOperations = routes.map(
        (route) => `${route.method.toUpperCase()} ${route.openApiPath}`,
      );

      expect([...documentedOperations].sort()).toEqual(
        [...discoveredOperations].sort(),
      );

      for (const route of routes) {
        const pathItem = document.paths?.[route.openApiPath] as
          | Record<string, Record<string, unknown>>
          | undefined;
        const operation = pathItem?.[route.method];

        expect(
          operation,
          `Missing OpenAPI operation for ${route.method.toUpperCase()} ${route.openApiPath}`,
        ).toBeDefined();

        expect(
          Array.isArray(operation?.tags) && operation.tags.length > 0,
          `Missing tags on ${route.method.toUpperCase()} ${route.openApiPath}`,
        ).toBe(true);
        expect(
          typeof operation?.summary === 'string' &&
            operation.summary.trim().length > 0,
          `Missing summary on ${route.method.toUpperCase()} ${route.openApiPath}`,
        ).toBe(true);
        expect(
          typeof operation?.description === 'string' &&
            operation.description.trim().length > 0,
          `Missing description on ${route.method.toUpperCase()} ${route.openApiPath}`,
        ).toBe(true);
        expect(
          operation?.responses &&
            Object.keys(operation.responses as object).length > 0,
          `Missing responses on ${route.method.toUpperCase()} ${route.openApiPath}`,
        ).toBe(true);

        const security = operation?.security as
          | Array<Record<string, unknown>>
          | undefined;
        const requiresBearer =
          Array.isArray(security) &&
          security.some((entry) => BEARER_AUTH_NAME in entry);

        if (route.isPublic) {
          expect(
            requiresBearer,
            `Public route ${route.method.toUpperCase()} ${route.openApiPath} must not require Bearer auth`,
          ).toBe(false);
        } else {
          expect(
            requiresBearer,
            `Protected route ${route.method.toUpperCase()} ${route.openApiPath} must require Bearer auth`,
          ).toBe(true);
        }
      }

      const schemas = document.components?.schemas ?? {};
      for (const expectedSchema of [
        'ApiErrorResponseModel',
        'PaginationMetaResponseModel',
        'LoginCredentialsDto',
        'RegisterCustomerDto',
        'CreateBillerDto',
        'CreateBillInquiryDto',
        'SimulatedCardTopUpDto',
        'AgentCashTopUpDto',
        'UpsertFeeConfigurationDto',
        'InitiatePaymentDto',
        'CreateCompletedPaymentRefundDto',
        'OpenDisputeTicketDto',
        'IngestSettlementFileDto',
        'ConfigurePromotionDto',
        'UserProfileResponseModel',
        'PaymentDetailResponseModel',
        'WalletDetailsResponseModel',
        'AuditLogResponseModel',
        'ReconciliationReportResponseModel',
      ]) {
        expect(
          schemas[expectedSchema],
          `Missing component schema ${expectedSchema}`,
        ).toBeDefined();
      }

      const snapshotPath = resolve(process.cwd(), '..', 'docs', 'openapi.json');
      const snapshot = JSON.parse(readFileSync(snapshotPath, 'utf8')) as {
        openapi: string;
        info: { title: string; version: string };
        paths: Record<string, unknown>;
        components: {
          securitySchemes: Record<string, unknown>;
          schemas: Record<string, unknown>;
        };
      };

      expect(snapshot.openapi).toMatch(/^3\./);
      expect(snapshot.info.title).toBe(document.info.title);
      expect(snapshot.info.version).toBe(document.info.version);
      expect(snapshot.components.securitySchemes).toEqual(
        document.components?.securitySchemes,
      );
      expect(Object.keys(snapshot.paths).sort()).toEqual(
        Object.keys(document.paths).sort(),
      );
      expect(Object.keys(snapshot.components.schemas).sort()).toEqual(
        Object.keys(document.components?.schemas ?? {}).sort(),
      );

      await app.close();
    } finally {
      if (previousDatabaseUrl === undefined) {
        delete process.env.DATABASE_URL;
      } else {
        process.env.DATABASE_URL = previousDatabaseUrl;
      }
    }
  }, 20_000);
});
