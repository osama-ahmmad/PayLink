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
  ApiStandardErrorResponses,
  ApiSuccessResponse,
} from '../../../common/swagger/api-envelope.dto.js';
import {
  FeeBreakdownResponseModel,
  FeeConfigurationResponseModel,
} from '../../../common/swagger/response-models.dto.js';
import { BEARER_AUTH_NAME } from '../../../common/swagger/swagger.config.js';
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
@ApiTags('Fees')
@ApiBearerAuth(BEARER_AUTH_NAME)
@Controller('fees')
export class FeesController {
  constructor(private readonly feesService: FeesService) {}

  @Roles(UserRole.ADMIN, UserRole.SUPPORT)
  @Get()
  @ApiOperation({
    summary: 'List active fee configurations (Admin / Support)',
    description:
      'Returns all currently active per-biller fee rules (`FIXED`, `PERCENTAGE`, `TIERED`) (`FR-16`, `FR-24`, `UC-11`). Restricted to `ADMIN` and `SUPPORT`.',
  })
  @ApiSuccessResponse(FeeConfigurationResponseModel, {
    status: 200,
    isArray: true,
    description: 'Active fee configurations returned',
  })
  @ApiStandardErrorResponses([401, 403])
  listActiveFeeConfigurations(): Promise<FeeConfigurationResponseDto[]> {
    return this.feesService.listActiveFeeConfigurations();
  }

  @Roles(UserRole.CUSTOMER, UserRole.AGENT, UserRole.SUPPORT, UserRole.ADMIN)
  @Get('billers/:billerId')
  @ApiOperation({
    summary: 'Get active fee configuration for a biller',
    description:
      'Returns the active fee strategy configuration for the specified biller (`FR-16`, `US-11`). Accessible to any authenticated role.',
  })
  @ApiParam({
    name: 'billerId',
    description: 'Biller ID (positive integer string)',
    schema: { type: 'string', pattern: '^[1-9]\\d*$' },
    example: '1',
  })
  @ApiSuccessResponse(FeeConfigurationResponseModel, {
    status: 200,
    description: 'Active biller fee configuration returned',
  })
  @ApiStandardErrorResponses([400, 401, 404])
  getActiveFeeConfiguration(
    @Param('billerId', ParseBigIntPipe) billerId: bigint,
  ): Promise<FeeConfigurationResponseDto> {
    return this.feesService.getActiveFeeConfiguration(billerId);
  }

  @Roles(UserRole.ADMIN)
  @Put()
  @ApiOperation({
    summary: 'Create or update biller fee configuration (Admin)',
    description:
      'Dynamically configures `FIXED`, `PERCENTAGE`, or `TIERED` fee rules for a biller without redeploying and writes an immutable audit record (`FR-16`, `FR-24`, `US-30`, `UC-11`, `DEC-01`). Restricted to `ADMIN`.',
  })
  @ApiSuccessResponse(FeeConfigurationResponseModel, {
    status: 200,
    description: 'Fee configuration upserted',
  })
  @ApiStandardErrorResponses([400, 401, 403, 404])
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
  @ApiOperation({
    summary: 'Preview service fee, promotion override, and agent commission',
    description:
      'Computes exact decimal fee breakdown for a biller and bill amount using active Strategy rules, promotional zero-fee override (`BR-FEE-04`), and 40% agent commission split (`BR-FEE-05`) (`FR-16`, `FR-17`).',
  })
  @ApiSuccessResponse(FeeBreakdownResponseModel, {
    status: 200,
    description: 'Exact decimal fee breakdown returned',
  })
  @ApiStandardErrorResponses([400, 401, 404])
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
