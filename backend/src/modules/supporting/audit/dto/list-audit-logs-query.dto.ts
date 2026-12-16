import { ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsEnum,
  IsIn,
  IsISO8601,
  IsOptional,
  IsString,
  Length,
  Matches,
} from 'class-validator';
import { PaginationQueryDto } from '../../../../common/dto/pagination-query.dto.js';
import { ActorType } from '../../../../common/enums/domain.enums.js';
import { POSITIVE_BIGINT_STRING_PATTERN } from '../../../../common/types/shared-contracts.interface.js';
import { AUDIT_ENTITY_TYPES } from '../interfaces/audit-record.interface.js';

/**
 * Validated query DTO for Admin audit log search (`GET /api/v1/audit-logs`).
 * Inherits `page` (default 1, min 1) and `limit` (default 20, min 1, max 100)
 * from `PaginationQueryDto`.
 */
export class ListAuditLogsQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional({
    description: 'Filter by audited domain entity type',
    enum: AUDIT_ENTITY_TYPES,
    enumName: 'AuditEntityType',
    example: 'Payment',
  })
  @IsOptional()
  @IsIn(AUDIT_ENTITY_TYPES)
  entityType?: string;

  @ApiPropertyOptional({
    description: 'Filter by audited entity ID (positive integer string)',
    pattern: '^[1-9]\\d*$',
    example: '901',
  })
  @IsOptional()
  @Matches(POSITIVE_BIGINT_STRING_PATTERN, {
    message: 'entityId must be a positive integer string',
  })
  entityId?: string;

  @ApiPropertyOptional({
    description: 'Filter by acting user ID (positive integer string)',
    pattern: '^[1-9]\\d*$',
    example: '101',
  })
  @IsOptional()
  @Matches(POSITIVE_BIGINT_STRING_PATTERN, {
    message: 'actorUserId must be a positive integer string',
  })
  actorUserId?: string;

  @ApiPropertyOptional({
    description: 'Filter by actor category',
    enum: ActorType,
    enumName: 'ActorType',
  })
  @IsOptional()
  @IsEnum(ActorType)
  actorType?: ActorType;

  @ApiPropertyOptional({
    description: 'Filter by audit action code',
    minLength: 1,
    maxLength: 128,
    example: 'BILLER_STATUS_UPDATED',
  })
  @IsOptional()
  @IsString()
  @Length(1, 128)
  action?: string;

  @ApiPropertyOptional({
    description: 'Filter by request/workflow correlation ID',
    minLength: 1,
    maxLength: 128,
    example: 'corr-2026-0001',
  })
  @IsOptional()
  @IsString()
  @Length(1, 128)
  correlationId?: string;

  @ApiPropertyOptional({
    description: 'Filter by linked immutable ledger entry ID (positive integer string)',
    pattern: '^[1-9]\\d*$',
    example: '701',
  })
  @IsOptional()
  @Matches(POSITIVE_BIGINT_STRING_PATTERN, {
    message: 'ledgerEntryId must be a positive integer string',
  })
  ledgerEntryId?: string;

  @ApiPropertyOptional({
    description: 'Inclusive lower bound UTC timestamp (ISO-8601)',
    format: 'date-time',
    example: '2026-12-01T00:00:00.000Z',
  })
  @IsOptional()
  @IsISO8601()
  from?: string;

  @ApiPropertyOptional({
    description: 'Inclusive upper bound UTC timestamp (ISO-8601)',
    format: 'date-time',
    example: '2026-12-31T23:59:59.999Z',
  })
  @IsOptional()
  @IsISO8601()
  to?: string;
}
