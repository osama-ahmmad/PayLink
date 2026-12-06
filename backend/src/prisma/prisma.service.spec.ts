import { ConfigModule } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { vi } from 'vitest';
import { PrismaModule } from './prisma.module.js';
import { PrismaService } from './prisma.service.js';

describe('PrismaModule and PrismaService', () => {
  const testDatabaseUrl =
    'postgresql://test_user:test_password@localhost:5433/paylink_test?schema=public';

  it('registers PrismaService as a singleton via PrismaModule', async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({
          isGlobal: true,
          ignoreEnvFile: true,
          load: [() => ({ DATABASE_URL: testDatabaseUrl })],
        }),
        PrismaModule,
      ],
    }).compile();

    const first = moduleRef.get(PrismaService);
    const second = moduleRef.get(PrismaService);

    expect(first).toBeDefined();
    expect(Object.is(first, second)).toBe(true);
    expect(typeof first.onModuleInit).toBe('function');
    expect(typeof first.onModuleDestroy).toBe('function');
    expect(typeof first.checkHealth).toBe('function');
    expect(typeof first.$connect).toBe('function');
    expect(typeof first.$disconnect).toBe('function');
  });

  it('connects on module init, runs SELECT 1 on health check, and disconnects on destroy', async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({
          isGlobal: true,
          ignoreEnvFile: true,
          load: [() => ({ DATABASE_URL: testDatabaseUrl })],
        }),
        PrismaModule,
      ],
    }).compile();

    const prismaService = moduleRef.get(PrismaService);
    const connectSpy = vi
      .spyOn(prismaService, '$connect')
      .mockResolvedValue(undefined);
    const disconnectSpy = vi
      .spyOn(prismaService, '$disconnect')
      .mockResolvedValue(undefined);
    const queryRawSpy = vi
      .spyOn(prismaService, '$queryRaw')
      .mockResolvedValue([{ '?column?': 1 }] as never);

    await prismaService.onModuleInit();
    await prismaService.checkHealth();
    await prismaService.onModuleDestroy();

    expect(connectSpy).toHaveBeenCalledTimes(1);
    expect(queryRawSpy).toHaveBeenCalledTimes(1);
    expect(disconnectSpy).toHaveBeenCalledTimes(1);
  });

  it('delegates atomic operations through runInTransaction to Prisma $transaction', async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({
          isGlobal: true,
          ignoreEnvFile: true,
          load: [() => ({ DATABASE_URL: testDatabaseUrl })],
        }),
        PrismaModule,
      ],
    }).compile();

    const prismaService = moduleRef.get(PrismaService);
    const txSpy = vi
      .spyOn(prismaService, '$transaction')
      .mockImplementation(async (fn: unknown) => {
        if (typeof fn === 'function') {
          return (fn as (tx: unknown) => Promise<unknown>)({});
        }
        return undefined;
      });

    const result = await prismaService.runInTransaction(async () => 'committed');

    expect(result).toBe('committed');
    expect(txSpy).toHaveBeenCalledTimes(1);
  });

  it('fails to initialize when DATABASE_URL is missing', async () => {
    await expect(
      Test.createTestingModule({
        imports: [
          ConfigModule.forRoot({
            isGlobal: true,
            ignoreEnvFile: true,
            ignoreEnvVars: true,
            load: [() => ({})],
          }),
          PrismaModule,
        ],
      }).compile(),
    ).rejects.toThrow('DATABASE_URL');
  });
});
