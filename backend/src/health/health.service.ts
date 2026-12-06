import {
  Injectable,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';

export interface DatabaseHealthResponse {
  status: 'ok';
  database: 'up';
}

@Injectable()
export class HealthService {
  private readonly logger = new Logger(HealthService.name);

  constructor(private readonly prisma: PrismaService) {}

  async checkDatabase(): Promise<DatabaseHealthResponse> {
    try {
      await this.prisma.checkHealth();
      return { status: 'ok', database: 'up' };
    } catch {
      this.logger.error('Database health check failed');
      throw new ServiceUnavailableException({
        status: 'error',
        database: 'down',
      });
    }
  }
}
