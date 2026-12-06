import { ServiceUnavailableException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { vi } from 'vitest';
import { PrismaService } from '../prisma/prisma.service.js';
import { HealthController } from './health.controller.js';
import { HealthService } from './health.service.js';

describe('HealthController', () => {
  let healthController: HealthController;
  let prismaService: { checkHealth: ReturnType<typeof vi.fn> };

  beforeEach(async () => {
    prismaService = {
      checkHealth: vi.fn(),
    };

    const moduleRef = await Test.createTestingModule({
      controllers: [HealthController],
      providers: [
        HealthService,
        {
          provide: PrismaService,
          useValue: prismaService,
        },
      ],
    }).compile();

    healthController = moduleRef.get(HealthController);
  });

  it('returns healthy status when database query succeeds', async () => {
    prismaService.checkHealth.mockResolvedValue(undefined);

    await expect(healthController.checkDatabase()).resolves.toEqual({
      status: 'ok',
      database: 'up',
    });
    expect(prismaService.checkHealth).toHaveBeenCalledTimes(1);
  });

  it('throws ServiceUnavailableException without leaking credentials on database failure', async () => {
    prismaService.checkHealth.mockRejectedValue(
      new Error('connect ECONNREFUSED postgresql://user:secret@db:5432/paylink'),
    );

    try {
      await healthController.checkDatabase();
      expect.unreachable('Expected checkDatabase to throw');
    } catch (error) {
      expect(error).toBeInstanceOf(ServiceUnavailableException);
      const response = (error as ServiceUnavailableException).getResponse();
      expect(response).toEqual({
        status: 'error',
        database: 'down',
      });
      expect(JSON.stringify(response)).not.toContain('secret');
      expect(JSON.stringify(response)).not.toContain('postgresql://');
    }
  });
});
