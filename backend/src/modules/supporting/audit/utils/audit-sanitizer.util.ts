import { HttpStatus } from '@nestjs/common';
import { ActorType } from '../../../../common/enums/domain.enums.js';
import {
  DomainErrorCode,
  DomainException,
} from '../../../../common/exceptions/domain.exception.js';
import { Prisma } from '../../../../generated/prisma/client.js';
import {
  AUDIT_ENTITY_TYPES,
  type AuditEntityType,
} from '../interfaces/audit-record.interface.js';

export const MAX_POSTGRES_BIGINT = 9223372036854775807n;
export const MAX_AUDIT_STATE_BYTES = 16_384;
export const MAX_AUDIT_NESTING_DEPTH = 6;
export const MAX_AUDIT_ACTION_LENGTH = 128;
export const MAX_AUDIT_RATIONALE_LENGTH = 1000;
export const MAX_AUDIT_IP_LENGTH = 64;
export const MAX_AUDIT_CORRELATION_ID_LENGTH = 128;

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

interface DecimalLike {
  readonly d: number[];
  readonly e: number;
  readonly s: number;
  toString(): string;
}

function normalizeKeyForSensitivityCheck(key: string): string {
  return key.replace(/[^a-zA-Z0-9]/g, '').toLowerCase();
}

export function isSensitiveAuditKey(key: string): boolean {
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

export function redactSensitiveAuditString(value: string): string {
  const trimmed = value.trim();
  if (BEARER_PATTERN.test(trimmed) || DATA_URI_PATTERN.test(trimmed)) {
    return '[REDACTED]';
  }
  return value.replace(JWT_PATTERN, '[REDACTED]');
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
    return redactSensitiveAuditString(value);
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
    return Number.isNaN(value.getTime())
      ? '[Invalid Date]'
      : value.toISOString();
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
    if (depth >= MAX_AUDIT_NESTING_DEPTH) {
      return '[MaxDepthExceeded]';
    }
    ancestors.add(value);
    try {
      if (Array.isArray(value)) {
        const sanitizedItems: Array<Prisma.InputJsonValue | null> = [];
        for (const item of value) {
          const sanitized = sanitizeJsonValue(item, ancestors, depth + 1);
          sanitizedItems.push(
            sanitized === undefined ? '[Unsupported]' : sanitized,
          );
        }
        return sanitizedItems;
      }
      if (!isPlainRecord(value)) {
        return '[UnsupportedObject]';
      }
      const output: Record<string, Prisma.InputJsonValue | null> = {};
      for (const [entryKey, entryVal] of Object.entries(value)) {
        if (isSensitiveAuditKey(entryKey)) {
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

export function validateAuditActorType(actorType: ActorType): ActorType {
  if (typeof actorType !== 'string' || !VALID_ACTOR_TYPES.has(actorType)) {
    throw new DomainException(
      DomainErrorCode.VALIDATION_ERROR,
      `Invalid audit actorType "${String(actorType)}"`,
      HttpStatus.BAD_REQUEST,
    );
  }
  return actorType;
}

export function validateAuditActorUserId(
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
  return validatePositiveAuditBigInt(actorUserId, 'actorUserId');
}

export function validateAuditEntityType(entityType: string): AuditEntityType {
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

export function validatePositiveAuditBigInt(
  value: unknown,
  fieldName: string,
): bigint {
  if (typeof value !== 'bigint' || value < 1n || value > MAX_POSTGRES_BIGINT) {
    throw new DomainException(
      DomainErrorCode.VALIDATION_ERROR,
      `${fieldName} must be a positive 64-bit integer`,
      HttpStatus.BAD_REQUEST,
    );
  }
  return value;
}

export function validateAuditAction(action: string): string {
  const trimmed = typeof action === 'string' ? action.trim() : '';
  if (
    trimmed.length === 0 ||
    trimmed.length > MAX_AUDIT_ACTION_LENGTH ||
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

export function sanitizeOptionalAuditText(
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
  const sanitized = redactSensitiveAuditString(trimmed);
  if (sanitized.length > maxLength) {
    throw new DomainException(
      DomainErrorCode.VALIDATION_ERROR,
      `${fieldName} exceeds maximum allowed length of ${maxLength} characters`,
      HttpStatus.BAD_REQUEST,
    );
  }
  return sanitized;
}

export function sanitizeAuditStatePayload(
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
  if (byteLength > MAX_AUDIT_STATE_BYTES) {
    throw new DomainException(
      DomainErrorCode.VALIDATION_ERROR,
      `${fieldName} exceeds maximum allowed size of ${MAX_AUDIT_STATE_BYTES} bytes`,
      HttpStatus.BAD_REQUEST,
    );
  }

  return sanitized;
}

export function parseAuditDateRange(
  from?: string,
  to?: string,
): { fromDate?: Date; toDate?: Date } {
  let fromDate: Date | undefined;
  let toDate: Date | undefined;

  if (from) {
    fromDate = new Date(from);
    if (Number.isNaN(fromDate.getTime())) {
      throw new DomainException(
        DomainErrorCode.VALIDATION_ERROR,
        'Invalid "from" timestamp',
        HttpStatus.BAD_REQUEST,
      );
    }
  }

  if (to) {
    toDate = new Date(to);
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

  return { fromDate, toDate };
}
