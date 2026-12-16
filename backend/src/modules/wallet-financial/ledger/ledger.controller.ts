import { BadRequestException, Controller, Get, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Roles } from '../../../common/decorators/roles.decorator.js';
import { UserRole } from '../../../common/enums/domain.enums.js';
import {
  ApiStandardErrorResponses,
  ApiSuccessResponse,
} from '../../../common/swagger/api-envelope.dto.js';
import { DailyOperationalTotalsResponseModel } from '../../../common/swagger/response-models.dto.js';
import { BEARER_AUTH_NAME } from '../../../common/swagger/swagger.config.js';
import { DailyTotalsQueryDto } from './dto/ledger-query.dto.js';
import type { DailyOperationalTotals } from './interfaces/ledger-posting.interface.js';
import { LedgerService } from './ledger.service.js';

function parseCalendarDateOrToday(rawDate?: string): Date {
  if (!rawDate) {
    return new Date();
  }
  const parsed = new Date(`${rawDate}T00:00:00.000Z`);
  if (
    Number.isNaN(parsed.getTime()) ||
    parsed.toISOString().slice(0, 10) !== rawDate
  ) {
    throw new BadRequestException(
      `Invalid calendar date "${rawDate}". Expected a real UTC date in YYYY-MM-DD format`,
    );
  }
  return parsed;
}

/**
 * Ledger HTTP controller (FR-28, US-32).
 *
 * Mounted under `/api/v1/ledger`.
 * Security invariant: Never exposes any endpoint allowing arbitrary ledger
 * entry creation, modification, or deletion. Only Admin read-only daily
 * operational rollups are exposed over HTTP.
 */
@ApiTags('Ledger')
@ApiBearerAuth(BEARER_AUTH_NAME)
@Roles(UserRole.ADMIN)
@Controller('ledger')
export class LedgerController {
  constructor(private readonly ledgerService: LedgerService) {}

  @Get('daily-totals')
  @ApiOperation({
    summary: 'Get daily operational financial totals (Admin)',
    description:
      'Returns read-only daily financial rollups aggregated from immutable ledger entries and payment records grouped by biller, plus double-entry debit/credit balance proof (`FR-28`, `US-32`, `BR-FIN-02`). Restricted to `ADMIN`.',
  })
  @ApiSuccessResponse(DailyOperationalTotalsResponseModel, {
    status: 200,
    description: 'Daily operational totals returned',
  })
  @ApiStandardErrorResponses([400, 401, 403])
  getDailyOperationalTotals(
    @Query() query: DailyTotalsQueryDto,
  ): Promise<DailyOperationalTotals> {
    const targetDate = parseCalendarDateOrToday(query.date);
    return this.ledgerService.getDailyOperationalTotals(targetDate);
  }
}
