import {
  Body,
  Controller,
  Get,
  Param,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import { CurrentUser } from '../../../common/decorators/current-user.decorator.js';
import { Roles } from '../../../common/decorators/roles.decorator.js';
import { UserRole } from '../../../common/enums/domain.enums.js';
import { ParseBigIntPipe } from '../../../common/pipes/parse-bigint.pipe.js';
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
@Roles(UserRole.ADMIN)
@Controller('promotions')
export class PromotionsController {
  constructor(private readonly promotionsService: PromotionsService) {}

  @Post()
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
  listPromotions(
    @Query() query: ListPromotionsQueryDto,
  ): Promise<PaginatedResult<PromotionResponseDto>> {
    return this.promotionsService.listPromotions(query);
  }

  @Get('billers/:billerId')
  listPromotionsForBiller(
    @Param('billerId', ParseBigIntPipe) billerId: bigint,
  ): Promise<PromotionResponseDto[]> {
    return this.promotionsService.listPromotionsForBiller(billerId);
  }
}
