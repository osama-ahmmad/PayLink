import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Param,
  Put,
  Req,
} from '@nestjs/common';
import { CurrentUser } from '../../../common/decorators/current-user.decorator.js';
import { Roles } from '../../../common/decorators/roles.decorator.js';
import {
  UserRole,
  VerificationTier,
} from '../../../common/enums/domain.enums.js';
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
@Roles(UserRole.ADMIN)
@Controller('limits')
export class LimitsController {
  constructor(private readonly limitsService: LimitsService) {}

  @Get()
  listAllTierLimits(): Promise<TierLimitPolicy[]> {
    return this.limitsService.listAllTierLimits();
  }

  @Get(':tier')
  getTierLimit(@Param('tier') tier: string): Promise<TierLimitPolicy> {
    return this.limitsService.getTierLimit(parseVerificationTier(tier));
  }

  @Put()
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
