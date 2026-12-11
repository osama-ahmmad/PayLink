import { Controller, Get, Param, Query } from '@nestjs/common';
import { Roles } from '../../../common/decorators/roles.decorator.js';
import { UserRole } from '../../../common/enums/domain.enums.js';
import { ParseBigIntPipe } from '../../../common/pipes/parse-bigint.pipe.js';
import type { PaginatedResult } from '../../../common/types/shared-contracts.interface.js';
import { AuditService } from './audit.service.js';
import { ListAuditLogsQueryDto } from './dto/list-audit-logs-query.dto.js';
import type { AuditLogResponseDto } from './interfaces/audit-record.interface.js';

/**
 * Audit Trail Query HTTP controller (FR-25, NFR-AUD-01, UC-12, APR-11).
 *
 * Mounted under `/api/v1/audit-logs`. Protected by global `BearerAuthGuard` and
 * `RolesGuard`. Strictly read-only (immutable audit trail — no POST/PATCH/PUT/DELETE).
 */
@Controller('audit-logs')
export class AuditController {
  constructor(private readonly auditService: AuditService) {}

  /**
   * Global paginated Admin audit search across all actors, actions, and entities.
   */
  @Roles(UserRole.ADMIN)
  @Get()
  queryAuditLogs(
    @Query() query: ListAuditLogsQueryDto,
  ): Promise<PaginatedResult<AuditLogResponseDto>> {
    return this.auditService.queryAuditLogs(query);
  }

  /**
   * Entity-scoped immutable audit trail inspection (UC-12: Support & Admin).
   */
  @Roles(UserRole.ADMIN, UserRole.SUPPORT)
  @Get('entities/:entityType/:entityId')
  findByEntity(
    @Param('entityType') entityType: string,
    @Param('entityId', ParseBigIntPipe) entityId: bigint,
  ): Promise<AuditLogResponseDto[]> {
    return this.auditService.findByEntity(entityType, entityId);
  }

  /**
   * Single immutable audit record lookup by ID (Admin only).
   */
  @Roles(UserRole.ADMIN)
  @Get(':id')
  findById(
    @Param('id', ParseBigIntPipe) id: bigint,
  ): Promise<AuditLogResponseDto> {
    return this.auditService.findById(id);
  }
}
