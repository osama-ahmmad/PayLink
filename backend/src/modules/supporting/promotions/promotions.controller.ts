import {
  Body,
  Controller,
  Get,
  Param,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiParam,
  ApiTags,
} from '@nestjs/swagger';
import { CurrentUser } from '../../../common/decorators/current-user.decorator.js';
import { Roles } from '../../../common/decorators/roles.decorator.js';
import { UserRole } from '../../../common/enums/domain.enums.js';
import { ParseBigIntPipe } from '../../../common/pipes/parse-bigint.pipe.js';
import {
  ApiPaginatedResponse,
  ApiStandardErrorResponses,
  ApiSuccessResponse,
} from '../../../common/swagger/api-envelope.dto.js';
import { PromotionResponseModel } from '../../../common/swagger/response-models.dto.js';
import { BEARER_AUTH_NAME } from '../../../common/swagger/swagger.config.js';
import type {
  AuthenticatedUser,
  RequestWithUser,
} from '../../../common/types/authenticated-user.interface.js';
import type { PaginatedResult } from '../../../common/types/shared-contracts.interface.js';
import {
  ConfigurePromotionDto,
  ListPromotionsQueryDto,
  type PromotionResponseDto,
} from './dto/promotion.dto.js';
import { PromotionsService } from './promotions.service.js';

/**
 * Promotions HTTP controller (FR-16, FR-24, US-31, BR-FEE-04, APR-08).
 *
 * Mounted under `/api/v1/promotions`. Restricted strictly to `ADMIN`.
 */
@ApiTags('Promotions')
@ApiBearerAuth(BEARER_AUTH_NAME)
@Roles(UserRole.ADMIN)
@Controller('promotions')
export class PromotionsController {
  constructor(private readonly promotionsService: PromotionsService) {}

  @Post()
  @ApiOperation({
    summary: 'Configure a biller promotional fee window (Admin)',
    description:
      'Creates a promotional fee override campaign (e.g., `0.00 EGP` zero-fee period) for a biller with explicit UTC start and end timestamps and immutable audit logging (`FR-16`, `FR-24`, `US-31`, `BR-FEE-04`, `APR-08`). Restricted to `ADMIN`.',
  })
  @ApiSuccessResponse(PromotionResponseModel, {
    status: 201,
    description: 'Biller promotion configured',
  })
  @ApiStandardErrorResponses([400, 401, 403, 404, 409])
  configurePromotion(
    @CurrentUser() actor: AuthenticatedUser,
    @Body() dto: ConfigurePromotionDto,
    @Req() request: RequestWithUser,
  ): Promise<PromotionResponseDto> {
    return this.promotionsService.configurePromotion(
      dto,
      actor.userId,
      request.ip ?? null,
    );
  }

  @Get()
  @ApiOperation({
    summary: 'List configured promotions (Admin)',
    description:
      'Returns paginated biller promotions with optional biller and active-status filters (`FR-16`, `FR-24`, `US-31`, `APR-08`). Restricted to `ADMIN`.',
  })
  @ApiPaginatedResponse(PromotionResponseModel, {
    description: 'Paginated promotions list returned',
  })
  @ApiStandardErrorResponses([400, 401, 403])
  listPromotions(
    @Query() query: ListPromotionsQueryDto,
  ): Promise<PaginatedResult<PromotionResponseDto>> {
    return this.promotionsService.listPromotions(query);
  }

  @Get('billers/:billerId')
  @ApiOperation({
    summary: 'List promotions configured for a specific biller (Admin)',
    description:
      'Returns all promotions configured for the specified biller ID (`FR-16`, `US-31`, `APR-08`). Restricted to `ADMIN`.',
  })
  @ApiParam({
    name: 'billerId',
    description: 'Biller ID (positive integer string)',
    schema: { type: 'string', pattern: '^[1-9]\\d*$' },
    example: '1',
  })
  @ApiSuccessResponse(PromotionResponseModel, {
    status: 200,
    isArray: true,
    description: 'Biller promotions returned',
  })
  @ApiStandardErrorResponses([400, 401, 403, 404])
  listPromotionsForBiller(
    @Param('billerId', ParseBigIntPipe) billerId: bigint,
  ): Promise<PromotionResponseDto[]> {
    return this.promotionsService.listPromotionsForBiller(billerId);
  }
}
