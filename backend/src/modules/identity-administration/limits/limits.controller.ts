import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Param,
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
import {
  UserRole,
  VerificationTier,
} from '../../../common/enums/domain.enums.js';
import {
  ApiStandardErrorResponses,
  ApiSuccessResponse,
} from '../../../common/swagger/api-envelope.dto.js';
import { TierLimitPolicyResponseModel } from '../../../common/swagger/response-models.dto.js';
import { BEARER_AUTH_NAME } from '../../../common/swagger/swagger.config.js';
import type {
  AuthenticatedUser,
  RequestWithUser,
} from '../../../common/types/authenticated-user.interface.js';
import { UpdateLimitConfigurationDto } from './dto/limit-configuration.dto.js';
import { LimitsService, type TierLimitPolicy } from './limits.service.js';

const VALID_TIERS = new Set<string>(Object.values(VerificationTier));

function parseVerificationTier(rawTier: string): VerificationTier {
  const normalized = rawTier.trim().toUpperCase();
  if (!VALID_TIERS.has(normalized)) {
    throw new BadRequestException(
      `Invalid verification tier "${rawTier}". Expected one of: ${Array.from(VALID_TIERS).join(', ')}`,
    );
  }
  return normalized as VerificationTier;
}

/**
 * Administrative Limits & Configurations HTTP controller
 * (FR-18, FR-24, US-30, UC-11, DEC-03).
 *
 * Mounted under `/api/v1/limits`. Restricted strictly to `ADMIN`.
 */
@ApiTags('Limits')
@ApiBearerAuth(BEARER_AUTH_NAME)
@Roles(UserRole.ADMIN)
@Controller('limits')
export class LimitsController {
  constructor(private readonly limitsService: LimitsService) {}

  @Get()
  @ApiOperation({
    summary: 'List all tier limit configurations (Admin)',
    description:
      'Returns the active daily and single-payment limit policies for `BASIC` and `VERIFIED` tiers (`FR-18`, `FR-24`, `DEC-03`). Restricted to `ADMIN`.',
  })
  @ApiSuccessResponse(TierLimitPolicyResponseModel, {
    status: 200,
    isArray: true,
    description: 'Tier limit policies returned',
  })
  @ApiStandardErrorResponses([401, 403])
  listAllTierLimits(): Promise<TierLimitPolicy[]> {
    return this.limitsService.listAllTierLimits();
  }

  @Get(':tier')
  @ApiOperation({
    summary: 'Get limit policy by verification tier (Admin)',
    description:
      'Returns the active limit configuration for the specified verification tier (`BASIC` or `VERIFIED`) (`FR-18`, `FR-24`, `DEC-03`). Restricted to `ADMIN`.',
  })
  @ApiParam({
    name: 'tier',
    description: 'Verification tier identifier (`BASIC` or `VERIFIED`)',
    enum: VerificationTier,
    example: VerificationTier.BASIC,
  })
  @ApiSuccessResponse(TierLimitPolicyResponseModel, {
    status: 200,
    description: 'Tier limit policy returned',
  })
  @ApiStandardErrorResponses([400, 401, 403])
  getTierLimit(@Param('tier') tier: string): Promise<TierLimitPolicy> {
    return this.limitsService.getTierLimit(parseVerificationTier(tier));
  }

  @Put()
  @ApiOperation({
    summary: 'Update tier daily and single-payment limits (Admin)',
    description:
      'Dynamically updates daily rolling limit and single-payment bounds for a tier without redeploying (`FR-18`, `FR-24`, `US-30`, `UC-11`, `DEC-03`). Writes an immutable audit log entry. Restricted to `ADMIN`.',
  })
  @ApiSuccessResponse(TierLimitPolicyResponseModel, {
    status: 200,
    description: 'Tier limit configuration updated',
  })
  @ApiStandardErrorResponses([400, 401, 403])
  updateTierLimit(
    @CurrentUser() actor: AuthenticatedUser,
    @Body() dto: UpdateLimitConfigurationDto,
    @Req() request: RequestWithUser,
  ): Promise<TierLimitPolicy> {
    return this.limitsService.updateTierLimit(
      dto,
      actor.userId,
      undefined,
      request.ip ?? null,
    );
  }
}
