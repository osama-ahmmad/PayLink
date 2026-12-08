import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Put,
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
import {
  CalculateFeePreviewDto,
  type FeeConfigurationResponseDto,
  UpsertFeeConfigurationDto,
} from './dto/fee-configuration.dto.js';
import { FeesService } from './fees.service.js';
import type { FeeBreakdown } from './interfaces/fee-strategy.interface.js';

/**
 * Fees & Commissions HTTP controller (FR-16, FR-17, FR-24, US-30, US-31, UC-11).
 *
 * Mounted under `/api/v1/fees`.
 */
@Controller('fees')
export class FeesController {
  constructor(private readonly feesService: FeesService) {}

  @Roles(UserRole.ADMIN, UserRole.SUPPORT)
  @Get()
  listActiveFeeConfigurations(): Promise<FeeConfigurationResponseDto[]> {
    return this.feesService.listActiveFeeConfigurations();
  }

  @Roles(UserRole.CUSTOMER, UserRole.AGENT, UserRole.SUPPORT, UserRole.ADMIN)
  @Get('billers/:billerId')
  getActiveFeeConfiguration(
    @Param('billerId', ParseBigIntPipe) billerId: bigint,
  ): Promise<FeeConfigurationResponseDto> {
    return this.feesService.getActiveFeeConfiguration(billerId);
  }

  @Roles(UserRole.ADMIN)
  @Put()
  upsertFeeConfiguration(
    @CurrentUser() actor: AuthenticatedUser,
    @Body() dto: UpsertFeeConfigurationDto,
    @Req() request: RequestWithUser,
  ): Promise<FeeConfigurationResponseDto> {
    return this.feesService.upsertFeeConfiguration(
      dto,
      actor.userId,
      request.ip ?? null,
    );
  }

  @Roles(UserRole.CUSTOMER, UserRole.AGENT, UserRole.SUPPORT, UserRole.ADMIN)
  @Post('preview')
  @HttpCode(HttpStatus.OK)
  calculateFeePreview(
    @CurrentUser() actor: AuthenticatedUser,
    @Body() dto: CalculateFeePreviewDto,
  ): Promise<FeeBreakdown> {
    const isAgentAssisted =
      dto.isAgentAssisted ?? actor.role === UserRole.AGENT;
    return this.feesService.calculateFeeBreakdown(
      BigInt(dto.billerId),
      dto.billAmount,
      isAgentAssisted,
    );
  }
}
