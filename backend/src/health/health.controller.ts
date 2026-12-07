import { Controller, Get } from '@nestjs/common';
import { Public } from '../common/decorators/public.decorator.js';
import {
  HealthService,
  type DatabaseHealthResponse,
} from './health.service.js';

@Controller('health')
export class HealthController {
  constructor(private readonly healthService: HealthService) {}

  @Public()
  @Get('db')
  checkDatabase(): Promise<DatabaseHealthResponse> {
    return this.healthService.checkDatabase();
  }
}
