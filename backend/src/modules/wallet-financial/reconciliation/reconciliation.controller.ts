import {
  Body,
  Controller,
  Get,
  HttpStatus,
  Param,
  Patch,
  Post,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import type { Response } from 'express';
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
  IngestSettlementFileDto,
  ListDiscrepanciesQueryDto,
  ListReconciliationEntriesQueryDto,
  ListReconciliationReportsQueryDto,
  UpdateReconciliationReportStatusDto,
  type IngestSettlementFileResultDto,
  type ReconciliationEntryResponseDto,
  type ReconciliationReportDetailResponseDto,
  type ReconciliationReportResponseDto,
} from './dto/reconciliation.dto.js';
import { ReconciliationService } from './reconciliation.service.js';

/**
 * Settlement Reconciliation HTTP Controller (FR-26, US-27, UC-07, Hard Case #7).
 *
 * Mounted under `/api/v1/reconciliation`. Protected by global `BearerAuthGuard`
 * and `RolesGuard` — strictly restricted to `SUPPORT` and `ADMIN` roles.
 */
@Roles(UserRole.SUPPORT, UserRole.ADMIN)
@Controller('reconciliation')
export class ReconciliationController {
  constructor(private readonly reconciliationService: ReconciliationService) {}

  @Post('settlement-files')
  async ingestSettlementFile(
    @Body() dto: IngestSettlementFileDto,
    @CurrentUser() actor: AuthenticatedUser,
    @Req() request: RequestWithUser,
    @Res({ passthrough: true }) response: Response,
  ): Promise<IngestSettlementFileResultDto> {
    const result = await this.reconciliationService.ingestAndReconcile(
      dto,
      actor,
      request.ip ?? null,
    );
    response.status(
      result.idempotentReplay ? HttpStatus.OK : HttpStatus.CREATED,
    );
    return result;
  }

  @Get('reports')
  listReports(
    @Query() query: ListReconciliationReportsQueryDto,
  ): Promise<PaginatedResult<ReconciliationReportResponseDto>> {
    return this.reconciliationService.listReports(query);
  }

  @Get('discrepancies')
  listDiscrepancies(
    @Query() query: ListDiscrepanciesQueryDto,
  ): Promise<PaginatedResult<ReconciliationEntryResponseDto>> {
    return this.reconciliationService.listDiscrepancies(query);
  }

  @Get('reports/:id')
  getReportById(
    @Param('id', ParseBigIntPipe) id: bigint,
  ): Promise<ReconciliationReportDetailResponseDto> {
    return this.reconciliationService.getReportById(id);
  }

  @Get('reports/:id/entries')
  listReportEntries(
    @Param('id', ParseBigIntPipe) id: bigint,
    @Query() query: ListReconciliationEntriesQueryDto,
  ): Promise<PaginatedResult<ReconciliationEntryResponseDto>> {
    return this.reconciliationService.listReportEntries(id, query);
  }

  @Patch('reports/:id/status')
  updateReportStatus(
    @Param('id', ParseBigIntPipe) id: bigint,
    @Body() dto: UpdateReconciliationReportStatusDto,
    @CurrentUser() actor: AuthenticatedUser,
    @Req() request: RequestWithUser,
  ): Promise<ReconciliationReportResponseDto> {
    return this.reconciliationService.updateReportStatus(
      id,
      dto,
      actor,
      request.ip ?? null,
    );
  }
}
