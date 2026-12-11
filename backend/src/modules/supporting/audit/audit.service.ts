import { HttpStatus, Injectable } from '@nestjs/common';
import {
  DomainErrorCode,
  DomainException,
} from '../../../common/exceptions/domain.exception.js';
import {
  buildPaginatedResult,
  type PaginatedResult,
} from '../../../common/types/shared-contracts.interface.js';
import { Prisma } from '../../../generated/prisma/client.js';
import { PrismaService } from '../../../prisma/prisma.service.js';
import type { PrismaTransactionClient } from '../../../prisma/prisma.types.js';
import type { ListAuditLogsQueryDto } from './dto/list-audit-logs-query.dto.js';
import type {
  AuditLogResponseDto,
  RecordAuditLogInput,
} from './interfaces/audit-record.interface.js';
import {
  MAX_AUDIT_CORRELATION_ID_LENGTH,
  MAX_AUDIT_IP_LENGTH,
  MAX_AUDIT_RATIONALE_LENGTH,
  parseAuditDateRange,
  sanitizeAuditStatePayload,
  sanitizeOptionalAuditText,
  validateAuditAction,
  validateAuditActorType,
  validateAuditActorUserId,
  validateAuditEntityType,
  validatePositiveAuditBigInt,
} from './utils/audit-sanitizer.util.js';

const AUDIT_LOG_SELECT = {
  id: true,
  actorUserId: true,
  ledgerEntryId: true,
  actorType: true,
  action: true,
  entityType: true,
  entityId: true,
  beforeState: true,
  afterState: true,
  rationale: true,
  ipAddress: true,
  correlationId: true,
  createdAt: true,
} as const;

/**
 * Audit domain service (FR-25, NFR-AUD-01, APR-11, DEC-06).
 *
 * Primary model: `audit_logs` (append-only immutable table).
 * Accepts optional `tx` so financial & administrative actions commit their
 * audit evidence atomically inside the same PostgreSQL transaction.
 */
@Injectable()
export class AuditService {
  constructor(private readonly prisma: PrismaService) {}

  async record(
    input: RecordAuditLogInput,
    tx?: PrismaTransactionClient,
  ): Promise<void> {
    if (!input || typeof input !== 'object') {
      throw new DomainException(
        DomainErrorCode.VALIDATION_ERROR,
        'Audit record input is required',
        HttpStatus.BAD_REQUEST,
      );
    }

    const actorType = validateAuditActorType(input.actorType);
    const actorUserId = validateAuditActorUserId(actorType, input.actorUserId);
    const ledgerEntryId =
      input.ledgerEntryId === undefined || input.ledgerEntryId === null
        ? null
        : validatePositiveAuditBigInt(input.ledgerEntryId, 'ledgerEntryId');
    const action = validateAuditAction(input.action);
    const entityType = validateAuditEntityType(input.entityType);
    const entityId = validatePositiveAuditBigInt(input.entityId, 'entityId');

    const beforeState = sanitizeAuditStatePayload(
      input.beforeState,
      'beforeState',
    );
    const afterState = sanitizeAuditStatePayload(
      input.afterState,
      'afterState',
    );
    const rationale = sanitizeOptionalAuditText(
      input.rationale,
      'rationale',
      MAX_AUDIT_RATIONALE_LENGTH,
    );
    const ipAddress = sanitizeOptionalAuditText(
      input.ipAddress,
      'ipAddress',
      MAX_AUDIT_IP_LENGTH,
    );
    const correlationId = sanitizeOptionalAuditText(
      input.correlationId,
      'correlationId',
      MAX_AUDIT_CORRELATION_ID_LENGTH,
    );

    const client = tx ?? this.prisma;

    await client.auditLog.create({
      data: {
        actorUserId,
        ledgerEntryId,
        actorType,
        action,
        entityType,
        entityId,
        beforeState: beforeState ?? Prisma.DbNull,
        afterState: afterState ?? Prisma.DbNull,
        rationale,
        ipAddress,
        correlationId,
      },
    });
  }

  async findByEntity(
    entityType: string,
    entityId: bigint,
    tx?: PrismaTransactionClient,
  ): Promise<AuditLogResponseDto[]> {
    const validatedEntityType = validateAuditEntityType(entityType);
    const validatedEntityId = validatePositiveAuditBigInt(entityId, 'entityId');
    const client = tx ?? this.prisma;

    const rows = await client.auditLog.findMany({
      where: {
        entityType: validatedEntityType,
        entityId: validatedEntityId,
      },
      select: AUDIT_LOG_SELECT,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    });

    return rows as AuditLogResponseDto[];
  }

  async findById(id: bigint): Promise<AuditLogResponseDto> {
    const validatedId = validatePositiveAuditBigInt(id, 'id');
    const row = await this.prisma.auditLog.findUnique({
      where: { id: validatedId },
      select: AUDIT_LOG_SELECT,
    });

    if (!row) {
      throw new DomainException(
        DomainErrorCode.RESOURCE_NOT_FOUND,
        'Audit log record not found',
        HttpStatus.NOT_FOUND,
      );
    }

    return row as AuditLogResponseDto;
  }

  async queryAuditLogs(
    query: ListAuditLogsQueryDto,
  ): Promise<PaginatedResult<AuditLogResponseDto>> {
    const page = query.page ?? 1;
    const limit = query.limit ?? 20;
    const { fromDate, toDate } = parseAuditDateRange(query.from, query.to);

    const where: Prisma.AuditLogWhereInput = {
      ...(query.entityType
        ? { entityType: validateAuditEntityType(query.entityType) }
        : {}),
      ...(query.entityId
        ? {
            entityId: validatePositiveAuditBigInt(
              BigInt(query.entityId),
              'entityId',
            ),
          }
        : {}),
      ...(query.actorUserId
        ? {
            actorUserId: validatePositiveAuditBigInt(
              BigInt(query.actorUserId),
              'actorUserId',
            ),
          }
        : {}),
      ...(query.actorType
        ? { actorType: validateAuditActorType(query.actorType) }
        : {}),
      ...(query.action?.trim() ? { action: query.action.trim() } : {}),
      ...(query.correlationId?.trim()
        ? { correlationId: query.correlationId.trim() }
        : {}),
      ...(query.ledgerEntryId
        ? {
            ledgerEntryId: validatePositiveAuditBigInt(
              BigInt(query.ledgerEntryId),
              'ledgerEntryId',
            ),
          }
        : {}),
      ...(fromDate || toDate
        ? {
            createdAt: {
              ...(fromDate ? { gte: fromDate } : {}),
              ...(toDate ? { lte: toDate } : {}),
            },
          }
        : {}),
    };

    const skip = (page - 1) * limit;

    const [items, totalItems] = await Promise.all([
      this.prisma.auditLog.findMany({
        where,
        select: AUDIT_LOG_SELECT,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip,
        take: limit,
      }),
      this.prisma.auditLog.count({ where }),
    ]);

    return buildPaginatedResult(
      items as AuditLogResponseDto[],
      totalItems,
      page,
      limit,
    );
  }
}
