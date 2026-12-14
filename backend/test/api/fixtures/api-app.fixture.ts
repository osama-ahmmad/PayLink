import type { INestApplication } from '@nestjs/common';
import type { Server } from 'node:http';
import { Test } from '@nestjs/testing';
import { AppModule } from '../../../src/app.module.js';
import { configureApp } from '../../../src/app.setup.js';
import { LedgerService } from '../../../src/modules/wallet-financial/ledger/ledger.service.js';
import { PrismaService } from '../../../src/prisma/prisma.service.js';

export interface ApiTestContext {
  readonly app: INestApplication;
  readonly httpServer: Server;
  readonly prisma: PrismaService;
  readonly ledgerService: LedgerService;
  readonly close: () => Promise<void>;
}

const DEFAULT_API_TEST_JWT_SECRET =
  'paylink_api_testing_suite_jwt_secret_minimum_32_characters_long';

const DEFAULT_CALLBACK_SECRET =
  'paylink_api_testing_callback_hmac_secret_32_chars';

/**
 * Bootstraps an isolated NestJS application with full production middleware
 * (`configureApp`: `/api/v1` prefix, validation pipe, response envelope
 * interceptor, and safe exception filter).
 */
export async function createApiTestContext(): Promise<ApiTestContext> {
  const previousJwtSecret = process.env.JWT_SECRET;
  const previousCallbackSecret = process.env.BILLER_CALLBACK_SECRET;

  if (!process.env.JWT_SECRET || process.env.JWT_SECRET.length < 32) {
    process.env.JWT_SECRET = DEFAULT_API_TEST_JWT_SECRET;
  }
  if (!process.env.BILLER_CALLBACK_SECRET) {
    process.env.BILLER_CALLBACK_SECRET = DEFAULT_CALLBACK_SECRET;
  }

  const moduleFixture = await Test.createTestingModule({
    imports: [AppModule],
  }).compile();

  const app = moduleFixture.createNestApplication();
  configureApp(app);
  const prisma = app.get(PrismaService);
  const ledgerService = app.get(LedgerService);
  await app.init();

  const httpServer = app.getHttpServer() as Server;

  return {
    app,
    httpServer,
    prisma,
    ledgerService,
    close: async () => {
      await app.close();
      if (previousJwtSecret === undefined) {
        delete process.env.JWT_SECRET;
      } else {
        process.env.JWT_SECRET = previousJwtSecret;
      }
      if (previousCallbackSecret === undefined) {
        delete process.env.BILLER_CALLBACK_SECRET;
      } else {
        process.env.BILLER_CALLBACK_SECRET = previousCallbackSecret;
      }
    },
  };
}
