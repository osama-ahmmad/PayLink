import { Controller, Get } from '@nestjs/common';
import { ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { Public } from '../common/decorators/public.decorator.js';
import {
  DatabaseHealthErrorResponseModel,
  DatabaseHealthOkResponseModel,
} from '../common/swagger/response-models.dto.js';
import {
  HealthService,
  type DatabaseHealthResponse,
} from './health.service.js';

@ApiTags('Infrastructure')
@Controller('health')
export class HealthController {
  constructor(private readonly healthService: HealthService) {}

  @Public()
  @Get('db')
  @ApiOperation({
    summary: 'PostgreSQL database connectivity probe',
    description:
      'Public readiness probe excluded from `/api/v1` and standard envelope wrapping. Runs a lightweight `SELECT 1` query without leaking connection details.',
  })
  @ApiResponse({
    status: 200,
    description: 'PostgreSQL database is reachable',
    type: DatabaseHealthOkResponseModel,
  })
  @ApiResponse({
    status: 503,
    description: 'PostgreSQL database is unreachable',
    type: DatabaseHealthErrorResponseModel,
  })
  checkDatabase(): Promise<DatabaseHealthResponse> {
    return this.healthService.checkDatabase();
  }
}
