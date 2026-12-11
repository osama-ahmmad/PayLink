import { HttpStatus, Injectable } from '@nestjs/common';
import { ActorType } from '../../../common/enums/domain.enums.js';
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
import {
  AUDIT_ENTITY_TYPES,
  type AuditEntityType,
  type AuditLogResponseDto,
  type RecordAuditLogInput,
} from './interfaces/audit-record.interface.js';

const MAX_POSTGRES_BIGINT = 9223372036854775807n;
const MAX_STATE_BYTES = 16_384;
const MAX_NESTING_DEPTH = 6;
const MAX_ACTION_LENGTH = 128;
const MAX_RATIONALE_LENGTH = 1000;
const MAX_IP_LENGTH = 64;
const MAX_CORRELATION_ID_LENGTH = 128;

const ALLOWED_ENTITY_TYPE_SET = new Set<string>(AUDIT_ENTITY_TYPES);
const VALID_ACTOR_TYPES = new Set<string>(Object.values(ActorType));
const AUTOMATED_ACTOR_TYPES = new Set<ActorType>([
  ActorType.SYSTEM,
  ActorType.BILLER_CALLBACK,
]);
const ACTION_PATTERN = /^[A-Z0-9][A-Z0-9_.:-]{0,127}$/;

const JWT_PATTERN =
  /\beyJ[A-Za-z0-9_-]{4,}\.[A-Za-z0-9_-]{4,}\.[A-Za-z0-9_-]{4,}\b/g;
const BEARER_PATTERN = /^Bearer\s+\S+/i;
const DATA_URI_PATTERN = /^data:[^;]+;base64,/i;

const SENSITIVE_KEY_EXACT = new Set([
  'password',
  'passwordhash',
  'passwd',
  'pwd',
  'newpassword',
  'currentpassword',
  'token',
  'accesstoken',
  'refreshtoken',
  'idtoken',
  'jwt',
  'authorization',
  'authheader',
  'bearer',
  'cookie',
  'setcookie',
  'sessiontoken',
  'otp',
  'otpcode',
  'otphash',
  'pin',
  'cvv',
  'cvc',
  'cardnumber',
  'pan',
  'cardpan',
  'cardexpiry',
  'secret',
  'apikey',
  'apisecret',
  'clientsecret',
  'webhooksecret',
  'callbacksecret',
  'signingsecret',
  'privatekey',
  'sharedsecret',
  'encryptionkey',
  'signingkey',
  'credentials',
  'documentreference',
  'documentcontent',
  'documentdata',
  'documenturl',
  'documentimage',
  'rawdocument',
  'nationalid',
  'nationalidnumber',
  'ssn',
  'passportnumber',
  'kycdocument',
  'idcardimage',
  'selfieimage',
  'biometric',
]);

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

function normalizeKeyForSensitivityCheck(key: string): string {
  return key.replace(/[^a-zA-Z0-9]/g, '').toLowerCase();
}

function isSensitiveKey(key: string): boolean {
  const normalized = normalizeKeyForSensitivityCheck(key);
  if (normalized === 'cardlast4' || normalized === 'documenttype') {
    return false;
  }
  if (SENSITIVE_KEY_EXACT.has(normalized)) {
    return true;
  }
  return (
    normalized.includes('password') ||
    normalized.includes('secret') ||
    normalized.includes('privatekey') ||
    normalized.includes('apikey') ||
    normalized.includes('accesstoken') ||
    normalized.includes('refreshtoken') ||
    normalized.includes('documentreference') ||
    normalized.includes('rawdocument')
  );
}

function redactSensitiveString(value: string): string {
  if (BEARER_PATTERN.test(value.trim()) || DATA_URI_PATTERN.test(value.trim())) {
    return '[REDACTED]';
  }
  return value.replace(JWT_PATTERN, '[REDACTED]');
}

interface DecimalLike {
  readonly d: number[];
  readonly e: number;
  readonly s: number;
  toString(): string;
}

function isDecimalLike(value: unknown): value is DecimalLike {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  if (Prisma.Decimal.isDecimal(value)) {
    return true;
  }
  const candidate = value as Partial<DecimalLike>;
  return (
    Array.isArray(candidate.d) &&
    typeof candidate.e === 'number' &&
    typeof candidate.s === 'number' &&
    typeof candidate.toString === 'function'
  );
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false;
  }
  const proto = Object.getPrototypeOf(value) as unknown;
  return proto === Object.prototype || proto === null;
}

function sanitizeJsonValue(
  value: unknown,
  ancestors: WeakSet<object>,
  depth: number,
): Prisma.InputJsonValue | null | undefined {
  if (value === null) {
    return null;
  }
  if (
    value === undefined ||
    typeof value === 'function' ||
    typeof value === 'symbol'
  ) {
    return undefined;
  }
  if (typeof value === 'string') {
    return redactSensitiveString(value);
  }
  if (typeof value === 'boolean') {
    return value;
  }
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : null;
  }
  if (typeof value === 'bigint') {
    return value.toString();
  }
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? '[Invalid Date]' : value.toISOString();
  }
  if (Buffer.isBuffer(value) || value instanceof Uint8Array) {
    return '[BinaryDataRedacted]';
  }
  if (isDecimalLike(value)) {
    return value.toString();
  }
  if (typeof value === 'object') {
    if (ancestors.has(value)) {
      return '[Circular]';
    }
    if (depth >= MAX_NESTING_DEPTH) {
      return '[MaxDepthExceeded]';
    }
    ancestors.add(value);
    try {
      if (Array.isArray(value)) {
        const sanitizedItems: Array<Prisma.InputJsonValue | null> = [];
        for (const item of value) {
          const sanitized = sanitizeJsonValue(item, ancestors, depth + 1);
          sanitizedItems.push(sanitized === undefined ? '[Unsupported]' : sanitized);
        }
        return sanitizedItems;
      }
      if (!isPlainRecord(value)) {
        return '[UnsupportedObject]';
      }
      const output: Record<string, Prisma.InputJsonValue | null> = {};
      for (const [entryKey, entryVal] of Object.entries(value)) {
        if (isSensitiveKey(entryKey)) {
          output[entryKey] = '[REDACTED]';
          continue;
        }
        const sanitized = sanitizeJsonValue(entryVal, ancestors, depth + 1);
        if (sanitized !== undefined) {
          output[entryKey] = sanitized;
        }
      }
      return output;
    } finally {
      ancestors.delete(value);
    }
  }
  return undefined;
}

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

    const actorType = this.validateActorType(input.actorType);
    const actorUserId = this.validateActorUserId(actorType, input.actorUserId);
    const ledgerEntryId =
      input.ledgerEntryId === undefined || input.ledgerEntryId === null
        ? null
        : this.validatePositiveBigInt(input.ledgerEntryId, 'ledgerEntryId');
    const action = this.validateAction(input.action);
    const entityType = this.validateEntityType(input.entityType);
    const entityId = this.validatePositiveBigInt(input.entityId, 'entityId');

    const beforeState = this.sanitizeStatePayload(input.beforeState, 'beforeState');
    const afterState = this.sanitizeStatePayload(input.afterState, 'afterState');
    const rationale = this.sanitizeOptionalText(
      input.rationale,
      'rationale',
      MAX_RATIONALE_LENGTH,
    );
    const ipAddress = this.sanitizeOptionalText(
      input.ipAddress,
      'ipAddress',
      MAX_IP_LENGTH,
    );
    const correlationId = this.sanitizeOptionalText(
      input.correlationId,
      'correlationId',
      MAX_CORRELATION_ID_LENGTH,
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
    const validatedEntityType = this.validateEntityType(entityType);
    const validatedEntityId = this.validatePositiveBigInt(entityId, 'entityId');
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
    const validatedId = this.validatePositiveBigInt(id, 'id');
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

    let fromDate: Date | undefined;
    let toDate: Date | undefined;

    if (query.from) {
      fromDate = new Date(query.from);
      if (Number.isNaN(fromDate.getTime())) {
        throw new DomainException(
          DomainErrorCode.VALIDATION_ERROR,
          'Invalid "from" timestamp',
          HttpStatus.BAD_REQUEST,
        );
      }
    }

    if (query.to) {
      toDate = new Date(query.to);
      if (Number.isNaN(toDate.getTime())) {
        throw new DomainException(
          DomainErrorCode.VALIDATION_ERROR,
          'Invalid "to" timestamp',
          HttpStatus.BAD_REQUEST,
        );
      }
    }

    if (fromDate && toDate && fromDate.getTime() > toDate.getTime()) {
      throw new DomainException(
        DomainErrorCode.VALIDATION_ERROR,
        '"from" timestamp must be earlier than or equal to "to" timestamp',
        HttpStatus.BAD_REQUEST,
      );
    }

    const where: Prisma.AuditLogWhereInput = {
      ...(query.entityType
        ? { entityType: this.validateEntityType(query.entityType) }
        : {}),
      ...(query.entityId
        ? {
            entityId: this.validatePositiveBigInt(
              BigInt(query.entityId),
              'entityId',
            ),
          }
        : {}),
      ...(query.actorUserId
        ? {
            actorUserId: this.validatePositiveBigInt(
              BigInt(query.actorUserId),
              'actorUserId',
            ),
          }
        : {}),
      ...(query.actorType
        ? { actorType: this.validateActorType(query.actorType) }
        : {}),
      ...(query.action?.trim() ? { action: query.action.trim() } : {}),
      ...(query.correlationId?.trim()
        ? { correlationId: query.correlationId.trim() }
        : {}),
      ...(query.ledgerEntryId
        ? {
            ledgerEntryId: this.validatePositiveBigInt(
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

  private validateActorType(actorType: ActorType): ActorType {
    if (typeof actorType !== 'string' || !VALID_ACTOR_TYPES.has(actorType)) {
      throw new DomainException(
        DomainErrorCode.VALIDATION_ERROR,
        `Invalid audit actorType "${String(actorType)}"`,
        HttpStatus.BAD_REQUEST,
      );
    }
    return actorType;
  }

  private validateActorUserId(
    actorType: ActorType,
    actorUserId?: bigint | null,
  ): bigint | null {
    if (actorUserId === undefined || actorUserId === null) {
      if (!AUTOMATED_ACTOR_TYPES.has(actorType)) {
        throw new DomainException(
          DomainErrorCode.VALIDATION_ERROR,
          `actorUserId is required for human actorType "${actorType}"`,
          HttpStatus.BAD_REQUEST,
        );
      }
      return null;
    }
    return this.validatePositiveBigInt(actorUserId, 'actorUserId');
  }

  private validateEntityType(entityType: string): AuditEntityType {
    const trimmed = typeof entityType === 'string' ? entityType.trim() : '';
    if (!ALLOWED_ENTITY_TYPE_SET.has(trimmed)) {
      throw new DomainException(
        DomainErrorCode.VALIDATION_ERROR,
        `Unknown or unsupported audit entityType "${trimmed}"`,
        HttpStatus.BAD_REQUEST,
      );
    }
    return trimmed as AuditEntityType;
  }

  private validatePositiveBigInt(value: unknown, fieldName: string): bigint {
    if (typeof value !== 'bigint' || value < 1n || value > MAX_POSTGRES_BIGINT) {
      throw new DomainException(
        DomainErrorCode.VALIDATION_ERROR,
        `${fieldName} must be a positive 64-bit integer`,
        HttpStatus.BAD_REQUEST,
      );
    }
    return value;
  }

  private validateAction(action: string): string {
    const trimmed = typeof action === 'string' ? action.trim() : '';
    if (
      trimmed.length === 0 ||
      trimmed.length > MAX_ACTION_LENGTH ||
      !ACTION_PATTERN.test(trimmed)
    ) {
      throw new DomainException(
        DomainErrorCode.VALIDATION_ERROR,
        'Audit action must be a non-empty uppercase identifier (1-128 chars)',
        HttpStatus.BAD_REQUEST,
      );
    }
    return trimmed;
  }

  private sanitizeOptionalText(
    value: string | null | undefined,
    fieldName: string,
    maxLength: number,
  ): string | null {
    if (value === undefined || value === null) {
      return null;
    }
    if (typeof value !== 'string') {
      throw new DomainException(
        DomainErrorCode.VALIDATION_ERROR,
        `${fieldName} must be a string`,
        HttpStatus.BAD_REQUEST,
      );
    }
    const trimmed = value.trim();
    if (trimmed.length === 0) {
      return null;
    }
    const sanitized = redactSensitiveString(trimmed);
    if (sanitized.length > maxLength) {
      throw new DomainException(
        DomainErrorCode.VALIDATION_ERROR,
        `${fieldName} exceeds maximum allowed length of ${maxLength} characters`,
        HttpStatus.BAD_REQUEST,
      );
    }
    return sanitized;
  }

  private sanitizeStatePayload(
    state: Record<string, unknown> | null | undefined,
    fieldName: 'beforeState' | 'afterState',
  ): Prisma.InputJsonObject | null {
    if (state === undefined || state === null) {
      return null;
    }
    if (!isPlainRecord(state)) {
      throw new DomainException(
        DomainErrorCode.VALIDATION_ERROR,
        `${fieldName} must be a plain object`,
        HttpStatus.BAD_REQUEST,
      );
    }

    const sanitized = sanitizeJsonValue(
      state,
      new WeakSet<object>(),
      0,
    ) as Prisma.InputJsonObject;

    const byteLength = Buffer.byteLength(JSON.stringify(sanitized), 'utf8');
    if (byteLength > MAX_STATE_BYTES) {
      throw new DomainException(
        DomainErrorCode.VALIDATION_ERROR,
        `${fieldName} exceeds maximum allowed size of ${MAX_STATE_BYTES} bytes`,
        HttpStatus.BAD_REQUEST,
      );
    }

    return sanitized;
  }
}
