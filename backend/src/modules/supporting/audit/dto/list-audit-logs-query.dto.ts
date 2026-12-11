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
  @IsOptional()
  @IsIn(AUDIT_ENTITY_TYPES)
  entityType?: string;

  @IsOptional()
  @Matches(POSITIVE_BIGINT_STRING_PATTERN, {
    message: 'entityId must be a positive integer string',
  })
  entityId?: string;

  @IsOptional()
  @Matches(POSITIVE_BIGINT_STRING_PATTERN, {
    message: 'actorUserId must be a positive integer string',
  })
  actorUserId?: string;

  @IsOptional()
  @IsEnum(ActorType)
  actorType?: ActorType;

  @IsOptional()
  @IsString()
  @Length(1, 128)
  action?: string;

  @IsOptional()
  @IsString()
  @Length(1, 128)
  correlationId?: string;

  @IsOptional()
  @Matches(POSITIVE_BIGINT_STRING_PATTERN, {
    message: 'ledgerEntryId must be a positive integer string',
  })
  ledgerEntryId?: string;

  @IsOptional()
  @IsISO8601()
  from?: string;

  @IsOptional()
  @IsISO8601()
  to?: string;
}
