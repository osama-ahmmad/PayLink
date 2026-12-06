import {
  Injectable,
  type OnModuleDestroy,
  type OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../generated/prisma/client.js';
import type {
  FinancialTransactionOptions,
  PrismaTransactionClient,
} from './prisma.types.js';

@Injectable()
export class PrismaService
  extends PrismaClient
  implements OnModuleInit, OnModuleDestroy
{
  constructor(configService: ConfigService) {
    const connectionString = configService.getOrThrow<string>('DATABASE_URL');
    const schema =
      new URL(connectionString).searchParams.get('schema') ?? undefined;
    const adapter = new PrismaPg(
      { connectionString },
      schema ? { schema } : undefined,
    );

    super({ adapter });
  }

  async onModuleInit(): Promise<void> {
    await this.$connect();
  }

  async onModuleDestroy(): Promise<void> {
    await this.$disconnect();
  }

  async checkHealth(): Promise<void> {
    await this.$queryRaw`SELECT 1`;
  }

  /**
   * Executes a multi-step financial or domain operation atomically within a
   * single PostgreSQL ACID transaction (BR-FIN-02, BR-FIN-03, NFR-CORR-01).
   */
  runInTransaction<T>(
    operation: (tx: PrismaTransactionClient) => Promise<T>,
    options?: FinancialTransactionOptions,
  ): Promise<T> {
    return this.$transaction(operation, {
      maxWait: options?.maxWaitMs ?? 5_000,
      timeout: options?.timeoutMs ?? 15_000,
      isolationLevel: options?.isolationLevel,
    });
  }
}
