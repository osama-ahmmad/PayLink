import { Controller, Get } from '@nestjs/common';
import { ApiOperation, ApiProduces, ApiResponse, ApiTags } from '@nestjs/swagger';
import { AppService } from './app.service.js';
import { Public } from './common/decorators/public.decorator.js';

@ApiTags('Infrastructure')
@Controller()
export class AppController {
  constructor(private readonly appService: AppService) {}

  @Public()
  @Get()
  @ApiOperation({
    summary: 'Service liveness probe',
    description:
      'Public infrastructure health probe excluded from `/api/v1` and response envelope wrapping; used by Docker Compose container healthchecks.',
  })
  @ApiProduces('text/plain')
  @ApiResponse({
    status: 200,
    description: 'Service is running',
    content: {
      'text/plain': {
        schema: { type: 'string', example: 'Hello World!' },
      },
    },
  })
  getHello(): string {
    return this.appService.getHello();
  }
}
