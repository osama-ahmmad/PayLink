import type { ConfigService } from '@nestjs/config';
import { PrismaService } from '../../../../src/prisma/prisma.service.js';
import { test } from '../../fixtures/test-step.fixture.js';

function createPrismaServiceStub(): PrismaService {
  const configService = {
    getOrThrow: vi
      .fn()
      .mockReturnValue(
        'postgresql://paylink_user:paylink_pass@127.0.0.1:5432/paylink?schema=public',
      ),
  } as unknown as ConfigService;

  return new PrismaService(configService);
}

test.describe('Database Unit — 06 PrismaService / Transaction & Lifecycle Wrapper Suite', () => {
  test('[TC-DB-UNIT-18] Delegates runInTransaction with default maxWait (5s) and timeout (15s)', async () => {
    const prisma = await test.step(
      'Step 1: Instantiate PrismaService with stub ConfigService',
      () => createPrismaServiceStub(),
    );
    const txSpy = vi
      .spyOn(prisma, '$transaction')
      .mockResolvedValue('committed' as never);
    const op = vi.fn().mockResolvedValue('committed');

    const result = await test.step(
      'Step 2: Invoke runInTransaction with default options',
      () => prisma.runInTransaction(op),
    );

    await test.step('Step 3: Assert maxWait=5000ms and timeout=15000ms were passed', () => {
      expect(result).toBe('committed');
      expect(txSpy).toHaveBeenCalledWith(op, {
        maxWait: 5_000,
        timeout: 15_000,
        isolationLevel: undefined,
      });
    });
  });

  test('[TC-DB-UNIT-19] Forwards custom transaction timeout, maxWait, and isolationLevel options', async () => {
    const prisma = await test.step('Step 1: Instantiate PrismaService stub', () =>
      createPrismaServiceStub(),
    );
    const txSpy = vi
      .spyOn(prisma, '$transaction')
      .mockResolvedValue(123 as never);
    const op = vi.fn().mockResolvedValue(123);

    const result = await test.step(
      'Step 2: Invoke runInTransaction with Serializable isolation and custom timeouts',
      () =>
        prisma.runInTransaction(op, {
          maxWaitMs: 2_000,
          timeoutMs: 30_000,
          isolationLevel: 'Serializable',
        }),
    );

    await test.step('Step 3: Assert custom options were forwarded verbatim to $transaction', () => {
      expect(result).toBe(123);
      expect(txSpy).toHaveBeenCalledWith(op, {
        maxWait: 2_000,
        timeout: 30_000,
        isolationLevel: 'Serializable',
      });
    });
  });

  test('[TC-DB-UNIT-20] Executes SELECT 1 during checkHealth and connects/disconnects on lifecycle hooks', async () => {
    const prisma = await test.step(
      'Step 1: Instantiate PrismaService stub and spy on lifecycle methods',
      () => createPrismaServiceStub(),
    );
    const queryRawSpy = vi
      .spyOn(prisma, '$queryRaw')
      .mockResolvedValue([{ '?column?': 1 }] as never);
    const connectSpy = vi
      .spyOn(prisma, '$connect')
      .mockResolvedValue(undefined);
    const disconnectSpy = vi
      .spyOn(prisma, '$disconnect')
      .mockResolvedValue(undefined);

    await test.step('Step 2: Execute onModuleInit, checkHealth, and onModuleDestroy', async () => {
      await prisma.onModuleInit();
      await prisma.checkHealth();
      await prisma.onModuleDestroy();
    });

    await test.step('Step 3: Verify connect, SELECT 1 query, and disconnect each ran once', () => {
      expect(connectSpy).toHaveBeenCalledTimes(1);
      expect(queryRawSpy).toHaveBeenCalledTimes(1);
      expect(disconnectSpy).toHaveBeenCalledTimes(1);
    });
  });
});
