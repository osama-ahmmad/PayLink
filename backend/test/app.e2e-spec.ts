import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { vi } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { PrismaService } from '../src/prisma/prisma.service.js';

describe('AppController & Database Connectivity (e2e)', () => {
  let app: INestApplication;
  let prismaService: PrismaService;

  beforeEach(async () => {
    const moduleFixture = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleFixture.createNestApplication();
    prismaService = app.get(PrismaService);
    await app.init();
  });

  afterEach(async () => {
    if (app) {
      await app.close();
    }
  });

  it('/ (GET)', () => {
    return request(app.getHttpServer())
      .get('/')
      .expect(200)
      .expect('Hello World!');
  });

  it('/health/db (GET) verifies live PostgreSQL connectivity', async () => {
    await request(app.getHttpServer())
      .get('/health/db')
      .expect(200)
      .expect({ status: 'ok', database: 'up' });
  });

  it('executes a lightweight query through PrismaService and disconnects cleanly on close', async () => {
    const rows = await prismaService.$queryRaw<Array<{ result: number }>>`
      SELECT 1 AS result
    `;

    expect(rows).toEqual([{ result: 1 }]);

    const disconnectSpy = vi.spyOn(prismaService, '$disconnect');
    await app.close();
    expect(disconnectSpy).toHaveBeenCalledTimes(1);
    app = undefined as unknown as INestApplication;
  });
});
