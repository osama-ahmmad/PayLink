import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { AppModule } from '../../../src/app.module.js';
import { configureApp } from '../../../src/app.setup.js';
import { LedgerService } from '../../../src/modules/wallet-financial/ledger/ledger.service.js';
import { PrismaService } from '../../../src/prisma/prisma.service.js';

export interface DatabaseTestContext {
  readonly app: INestApplication;
  readonly prisma: PrismaService;
  readonly ledgerService: LedgerService;
  readonly close: () => Promise<void>;
}

const DEFAULT_DB_TEST_JWT_SECRET =
  'paylink_db_testing_suite_jwt_secret_minimum_32_characters_long';

/**
 * Bootstraps an isolated NestJS application context wired to the configured
 * PostgreSQL test database and returns a clean teardown handle.
 */
export async function createDatabaseTestContext(): Promise<DatabaseTestContext> {
  const previousJwtSecret = process.env.JWT_SECRET;
  if (!process.env.JWT_SECRET || process.env.JWT_SECRET.length < 32) {
    process.env.JWT_SECRET = DEFAULT_DB_TEST_JWT_SECRET;
  }

  const moduleFixture = await Test.createTestingModule({
    imports: [AppModule],
  }).compile();

  const app = moduleFixture.createNestApplication();
  configureApp(app);
  const prisma = app.get(PrismaService);
  const ledgerService = app.get(LedgerService);
  await app.init();

  return {
    app,
    prisma,
    ledgerService,
    close: async () => {
      await app.close();
      if (previousJwtSecret === undefined) {
        delete process.env.JWT_SECRET;
      } else {
        process.env.JWT_SECRET = previousJwtSecret;
      }
    },
  };
}
