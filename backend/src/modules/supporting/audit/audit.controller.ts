import { Controller, Get, Param, Query } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiParam,
  ApiTags,
} from '@nestjs/swagger';
import { Roles } from '../../../common/decorators/roles.decorator.js';
import { UserRole } from '../../../common/enums/domain.enums.js';
import { ParseBigIntPipe } from '../../../common/pipes/parse-bigint.pipe.js';
import {
  ApiPaginatedResponse,
  ApiStandardErrorResponses,
  ApiSuccessResponse,
} from '../../../common/swagger/api-envelope.dto.js';
import { AuditLogResponseModel } from '../../../common/swagger/response-models.dto.js';
import { BEARER_AUTH_NAME } from '../../../common/swagger/swagger.config.js';
import type { PaginatedResult } from '../../../common/types/shared-contracts.interface.js';
import { AuditService } from './audit.service.js';
import { ListAuditLogsQueryDto } from './dto/list-audit-logs-query.dto.js';
import {
  AUDIT_ENTITY_TYPES,
  type AuditLogResponseDto,
} from './interfaces/audit-record.interface.js';

/**
 * Audit Trail Query HTTP controller (FR-25, NFR-AUD-01, UC-12, APR-11).
 *
 * Mounted under `/api/v1/audit-logs`. Protected by global `BearerAuthGuard` and
 * `RolesGuard`. Strictly read-only (immutable audit trail — no POST/PATCH/PUT/DELETE).
 */
@ApiTags('Audit Logs')
@ApiBearerAuth(BEARER_AUTH_NAME)
@Controller('audit-logs')
export class AuditController {
  constructor(private readonly auditService: AuditService) {}

  /**
   * Global paginated Admin audit search across all actors, actions, and entities.
   */
  @Roles(UserRole.ADMIN)
  @Get()
  @ApiOperation({
    summary: 'Search immutable audit logs (Admin)',
    description:
      'Read-only paginated search across all financial and administrative audit log entries with filtering by entity, actor, action, correlation ID, ledger entry, and UTC date range (`FR-25`, `NFR-AUD-01`, `APR-11`, `DEC-06`). Restricted to `ADMIN`.',
  })
  @ApiPaginatedResponse(AuditLogResponseModel, {
    description: 'Paginated immutable audit logs returned',
  })
  @ApiStandardErrorResponses([400, 401, 403])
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
  @ApiOperation({
    summary: 'Inspect audit trail for a specific entity (Admin / Support)',
    description:
      'Returns the chronological immutable audit trail for a domain entity (`FR-25`, `UC-12`, `NFR-AUD-01`). Sensitive credentials and raw KYC references are sanitized. Restricted to `ADMIN` and `SUPPORT`.',
  })
  @ApiParam({
    name: 'entityType',
    description: 'Approved PayLink entity name',
    enum: [...AUDIT_ENTITY_TYPES],
    example: 'Payment',
  })
  @ApiParam({
    name: 'entityId',
    description: 'Entity ID (positive integer string)',
    schema: { type: 'string', pattern: '^[1-9]\\d*$' },
    example: '901',
  })
  @ApiSuccessResponse(AuditLogResponseModel, {
    status: 200,
    isArray: true,
    description: 'Entity audit trail returned',
  })
  @ApiStandardErrorResponses([400, 401, 403])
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
  @ApiOperation({
    summary: 'Get audit log record by ID (Admin)',
    description:
      'Retrieves a single immutable audit record by BigInt ID (`FR-25`, `NFR-AUD-01`, `APR-11`). Restricted to `ADMIN`.',
  })
  @ApiParam({
    name: 'id',
    description: 'Audit log ID (positive integer string)',
    schema: { type: 'string', pattern: '^[1-9]\\d*$' },
    example: '1001',
  })
  @ApiSuccessResponse(AuditLogResponseModel, {
    status: 200,
    description: 'Audit log record returned',
  })
  @ApiStandardErrorResponses([400, 401, 403, 404])
  findById(
    @Param('id', ParseBigIntPipe) id: bigint,
  ): Promise<AuditLogResponseDto> {
    return this.auditService.findById(id);
  }
}
