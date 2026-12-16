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
import {
  ApiBearerAuth,
  ApiOperation,
  ApiParam,
  ApiTags,
} from '@nestjs/swagger';
import type { Response } from 'express';
import { CurrentUser } from '../../../common/decorators/current-user.decorator.js';
import { Roles } from '../../../common/decorators/roles.decorator.js';
import { UserRole } from '../../../common/enums/domain.enums.js';
import { ParseBigIntPipe } from '../../../common/pipes/parse-bigint.pipe.js';
import {
  ApiPaginatedResponse,
  ApiStandardErrorResponses,
  ApiSuccessResponse,
} from '../../../common/swagger/api-envelope.dto.js';
import {
  IngestSettlementFileResultResponseModel,
  ReconciliationEntryResponseModel,
  ReconciliationReportDetailResponseModel,
  ReconciliationReportResponseModel,
} from '../../../common/swagger/response-models.dto.js';
import { BEARER_AUTH_NAME } from '../../../common/swagger/swagger.config.js';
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
@ApiTags('Reconciliation')
@ApiBearerAuth(BEARER_AUTH_NAME)
@Roles(UserRole.SUPPORT, UserRole.ADMIN)
@Controller('reconciliation')
export class ReconciliationController {
  constructor(private readonly reconciliationService: ReconciliationService) {}

  @Post('settlement-files')
  @ApiOperation({
    summary: 'Ingest and reconcile a biller daily settlement file (Support / Admin)',
    description:
      'Parses a daily biller CSV settlement file, matches rows against PayLink payments, resolves eligible `UNKNOWN` / `SENT_TO_BILLER` records, flags Hard Case #7 `CRITICAL_DISCREPANCY` rows, and persists report, audit, and outbox records atomically (`FR-26`, `US-27`, `UC-07`). Returns `201 Created` on first ingestion or `200 OK` (`idempotentReplay: true`) for duplicate checksums.',
  })
  @ApiSuccessResponse(IngestSettlementFileResultResponseModel, {
    status: 201,
    description: 'Settlement file ingested and reconciliation report generated',
  })
  @ApiSuccessResponse(IngestSettlementFileResultResponseModel, {
    status: 200,
    description: 'Duplicate settlement file checksum replayed idempotently (`idempotentReplay: true`)',
  })
  @ApiStandardErrorResponses([400, 401, 403, 404, 409])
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
  @ApiOperation({
    summary: 'List reconciliation reports (Support / Admin)',
    description:
      'Returns paginated daily settlement reconciliation reports with optional date, biller, status, and discrepancy filters (`FR-26`, `US-27`, `UC-07`). Restricted to `SUPPORT` and `ADMIN`.',
  })
  @ApiPaginatedResponse(ReconciliationReportResponseModel, {
    description: 'Paginated reconciliation reports returned',
  })
  @ApiStandardErrorResponses([400, 401, 403])
  listReports(
    @Query() query: ListReconciliationReportsQueryDto,
  ): Promise<PaginatedResult<ReconciliationReportResponseDto>> {
    return this.reconciliationService.listReports(query);
  }

  @Get('discrepancies')
  @ApiOperation({
    summary: 'List cross-report reconciliation discrepancies (Support / Admin)',
    description:
      'Returns paginated discrepancy entries across reconciliation reports (including Hard Case #7 `CRITICAL_DISCREPANCY` and amount mismatches) for Support/Finance review (`FR-26`, `US-27`). Restricted to `SUPPORT` and `ADMIN`.',
  })
  @ApiPaginatedResponse(ReconciliationEntryResponseModel, {
    description: 'Paginated discrepancy entries returned',
  })
  @ApiStandardErrorResponses([400, 401, 403])
  listDiscrepancies(
    @Query() query: ListDiscrepanciesQueryDto,
  ): Promise<PaginatedResult<ReconciliationEntryResponseDto>> {
    return this.reconciliationService.listDiscrepancies(query);
  }

  @Get('reports/:id')
  @ApiOperation({
    summary: 'Get reconciliation report details by ID (Support / Admin)',
    description:
      'Returns a reconciliation report together with its settlement file metadata and entries (`FR-26`, `US-27`, `UC-07`). Restricted to `SUPPORT` and `ADMIN`.',
  })
  @ApiParam({
    name: 'id',
    description: 'Reconciliation report ID (positive integer string)',
    schema: { type: 'string', pattern: '^[1-9]\\d*$' },
    example: '1',
  })
  @ApiSuccessResponse(ReconciliationReportDetailResponseModel, {
    status: 200,
    description: 'Reconciliation report details returned',
  })
  @ApiStandardErrorResponses([400, 401, 403, 404])
  getReportById(
    @Param('id', ParseBigIntPipe) id: bigint,
  ): Promise<ReconciliationReportDetailResponseDto> {
    return this.reconciliationService.getReportById(id);
  }

  @Get('reports/:id/entries')
  @ApiOperation({
    summary: 'List entries for a reconciliation report (Support / Admin)',
    description:
      'Returns paginated line-by-line match results for a specific reconciliation report (`FR-26`, `US-27`, `UC-07`). Restricted to `SUPPORT` and `ADMIN`.',
  })
  @ApiParam({
    name: 'id',
    description: 'Reconciliation report ID (positive integer string)',
    schema: { type: 'string', pattern: '^[1-9]\\d*$' },
    example: '1',
  })
  @ApiPaginatedResponse(ReconciliationEntryResponseModel, {
    description: 'Paginated reconciliation report entries returned',
  })
  @ApiStandardErrorResponses([400, 401, 403, 404])
  listReportEntries(
    @Param('id', ParseBigIntPipe) id: bigint,
    @Query() query: ListReconciliationEntriesQueryDto,
  ): Promise<PaginatedResult<ReconciliationEntryResponseDto>> {
    return this.reconciliationService.listReportEntries(id, query);
  }

  @Patch('reports/:id/status')
  @ApiOperation({
    summary: 'Update reconciliation report review status (Support / Admin)',
    description:
      'Transitions a reconciliation report through `GENERATED -> IN_REVIEW -> RESOLVED` with immutable audit logging (`FR-26`, `US-27`, `FR-25`). Restricted to `SUPPORT` and `ADMIN`.',
  })
  @ApiParam({
    name: 'id',
    description: 'Reconciliation report ID (positive integer string)',
    schema: { type: 'string', pattern: '^[1-9]\\d*$' },
    example: '1',
  })
  @ApiSuccessResponse(ReconciliationReportResponseModel, {
    status: 200,
    description: 'Reconciliation report status updated',
  })
  @ApiStandardErrorResponses([400, 401, 403, 404, 409])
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
