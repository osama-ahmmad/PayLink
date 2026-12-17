import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { vi } from 'vitest';
import { AppModule } from '../../../src/app.module.js';
import { configureApp } from '../../../src/app.setup.js';
import { PrismaService } from '../../../src/prisma/prisma.service.js';

describe('AppController & Database Connectivity (e2e)', () => {
  let app: INestApplication;
  let prismaService: PrismaService;

  beforeEach(async () => {
    const moduleFixture = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleFixture.createNestApplication();
    configureApp(app);
    prismaService = app.get(PrismaService);
    await app.init();
  });

  afterEach(async () => {
    if (app) {
      await app.close();
    }
  });

  it('/ (GET) remains preserved outside /api/v1 prefix', () => {
    return request(app.getHttpServer())
      .get('/')
      .expect(200)
      .expect('Hello World!');
  });

  it('/health/db (GET) verifies live PostgreSQL connectivity outside /api/v1 prefix', async () => {
    await request(app.getHttpServer())
      .get('/health/db')
      .expect(200)
      .expect({ status: 'ok', database: 'up' });
  });

  it('returns standard error envelope for unknown /api/v1 routes', async () => {
    const res = await request(app.getHttpServer())
      .get('/api/v1/nonexistent-route')
      .expect(404);

    expect(res.body.success).toBe(false);
    expect(res.body.error.code).toBe('RESOURCE_NOT_FOUND');
    expect(typeof res.body.error.message).toBe('string');
    expect(res.body.path).toBe('/api/v1/nonexistent-route');
    expect(Date.parse(res.body.timestamp)).not.toBeNaN();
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
