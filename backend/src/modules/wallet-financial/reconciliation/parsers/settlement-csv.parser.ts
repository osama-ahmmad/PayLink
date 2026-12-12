import { createHash } from 'node:crypto';
import { HttpStatus, Injectable, Optional } from '@nestjs/common';
import { BillerProtocol } from '../../../../common/enums/domain.enums.js';
import {
  DomainErrorCode,
  DomainException,
} from '../../../../common/exceptions/domain.exception.js';
import { DECIMAL_AMOUNT_PATTERN } from '../../../../common/types/shared-contracts.interface.js';
import { toMoneyString } from '../../../../common/utils/serialization.util.js';
import { Prisma } from '../../../../generated/prisma/client.js';
import { BillerAdapterFactory } from '../../../biller-management/billers/adapters/biller-adapter.factory.js';
import {
  NetCoAdapter,
  type NetCoBatchResultRow,
} from '../../../biller-management/billers/adapters/netco.adapter.js';
import { BillerIntegrationException } from '../../../biller-management/common/biller-integration.exception.js';
import type {
  NormalizedSettlementRecord,
  NormalizedSettlementStatus,
  SettlementFileParser,
  SettlementParserTarget,
} from '../interfaces/reconciliation-contracts.interface.js';

export const MAX_SETTLEMENT_BYTES = 5 * 1024 * 1024;
export const MAX_SETTLEMENT_ROWS = 50_000;

const SHA256_HEX_PATTERN = /^[a-f0-9]{64}$/i;
const ALLOWED_FILE_NAME_PATTERN = /^[A-Za-z0-9._-]{1,255}$/;
const ALLOWED_FILE_EXT_PATTERN = /\.(csv|txt)$/i;
const UTC_CALENDAR_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

const PAID_PROVIDER_STATUSES = new Set([
  'PAID',
  'SUCCESS',
  'COMPLETED',
  'CONFIRMED_PAID',
  'SETTLED',
  'PAYMENT_SUCCESS',
  'PAYMENT_COMPLETED',
]);

const FAILED_PROVIDER_STATUSES = new Set([
  'FAILED',
  'FAILURE',
  'REJECTED',
  'REFUSED',
  'NOT_FOUND',
  'VOIDED',
  'PAYMENT_FAILED',
  'PAYMENT_REJECTED',
]);

const REVERSED_PROVIDER_STATUSES = new Set([
  'REVERSED',
  'CANCELLED',
  'CANCELED',
  'CHARGEBACK',
]);

export function mapProviderSettlementStatus(
  rawStatus: string,
): NormalizedSettlementStatus {
  const upper = rawStatus.trim().toUpperCase();
  if (PAID_PROVIDER_STATUSES.has(upper)) {
    return 'PAID';
  }
  if (FAILED_PROVIDER_STATUSES.has(upper)) {
    return 'FAILED';
  }
  if (REVERSED_PROVIDER_STATUSES.has(upper)) {
    return 'REVERSED';
  }
  return 'UNKNOWN_STATUS';
}

/**
 * Validates and parses a strict UTC calendar date (`YYYY-MM-DD`, `ASM-08`).
 * Rejects impossible calendar dates such as `2026-02-30`.
 */
export function parseStrictUtcCalendarDate(
  rawDate: string,
  fieldName: string,
): Date {
  const trimmed = rawDate.trim();
  const datePart = trimmed.slice(0, 10);
  if (!UTC_CALENDAR_DATE_PATTERN.test(datePart)) {
    throw new DomainException(
      DomainErrorCode.VALIDATION_ERROR,
      `${fieldName} must be a valid UTC calendar date in YYYY-MM-DD format`,
      HttpStatus.BAD_REQUEST,
    );
  }
  const parsed = new Date(`${datePart}T00:00:00.000Z`);
  if (
    Number.isNaN(parsed.getTime()) ||
    parsed.toISOString().slice(0, 10) !== datePart
  ) {
    throw new DomainException(
      DomainErrorCode.VALIDATION_ERROR,
      `${fieldName} "${rawDate}" is not a valid calendar date`,
      HttpStatus.BAD_REQUEST,
    );
  }
  return parsed;
}

/**
 * Validates safe file metadata and rejects path traversal, null bytes,
 * control characters, and unsupported file extensions.
 */
export function validateSafeSettlementMetadata(
  fileName: string,
  storageKey: string,
): { fileName: string; storageKey: string } {
  const trimmedName = fileName.trim();
  if (
    !trimmedName ||
    trimmedName.includes('..') ||
    trimmedName.includes('/') ||
    trimmedName.includes('\\') ||
    !ALLOWED_FILE_NAME_PATTERN.test(trimmedName) ||
    !ALLOWED_FILE_EXT_PATTERN.test(trimmedName)
  ) {
    throw new DomainException(
      DomainErrorCode.VALIDATION_ERROR,
      'fileName must be a safe .csv or .txt filename without path separators or traversal sequences',
      HttpStatus.BAD_REQUEST,
    );
  }

  const trimmedKey = storageKey.trim();
  if (
    !trimmedKey ||
    trimmedKey.includes('..') ||
    trimmedKey.includes('\0') ||
    trimmedKey.startsWith('/') ||
    trimmedKey.startsWith('\\') ||
    /^[A-Za-z]:/.test(trimmedKey) ||
    /[\r\n\t]/.test(trimmedKey)
  ) {
    throw new DomainException(
      DomainErrorCode.VALIDATION_ERROR,
      'storageKey contains unsafe path traversal or invalid characters',
      HttpStatus.BAD_REQUEST,
    );
  }

  return { fileName: trimmedName, storageKey: trimmedKey };
}

/**
 * Computes SHA-256 digest of file content and verifies caller-supplied 64-char
 * SHA-256 checksums against tampering.
 */
export function resolveAndVerifyFileChecksum(
  content: string,
  providedChecksum?: string,
): string {
  const computedDigest = createHash('sha256')
    .update(content, 'utf8')
    .digest('hex');
  const trimmedProvided = providedChecksum?.trim();

  if (!trimmedProvided) {
    return computedDigest;
  }

  if (
    SHA256_HEX_PATTERN.test(trimmedProvided) &&
    trimmedProvided.toLowerCase() !== computedDigest
  ) {
    throw new DomainException(
      DomainErrorCode.VALIDATION_ERROR,
      'fileChecksum does not match SHA-256 digest of settlement file content',
      HttpStatus.BAD_REQUEST,
    );
  }

  return trimmedProvided;
}

/**
 * RFC-4180 compliant single-line CSV tokenizer supporting quoted cells and
 * escaped double quotes (`""`).
 */
export function parseCsvLine(line: string, lineNumber: number): string[] {
  const cells: string[] = [];
  let current = '';
  let inQuotes = false;

  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"') {
        if (i + 1 < line.length && line[i + 1] === '"') {
          current += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        current += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      cells.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }

  if (inQuotes) {
    throw new DomainException(
      DomainErrorCode.VALIDATION_ERROR,
      `Malformed CSV row at line ${lineNumber}: unterminated quoted field`,
      HttpStatus.BAD_REQUEST,
    );
  }

  cells.push(current.trim());
  return cells;
}

function assertPayloadLimits(content: string): string[] {
  const byteSize = Buffer.byteLength(content, 'utf8');
  if (byteSize === 0 || byteSize > MAX_SETTLEMENT_BYTES) {
    throw new DomainException(
      DomainErrorCode.VALIDATION_ERROR,
      `Settlement file content must be between 1 byte and ${MAX_SETTLEMENT_BYTES} bytes`,
      HttpStatus.BAD_REQUEST,
    );
  }

  const normalizedContent = content.replace(/^\uFEFF/, '');
  const lines = normalizedContent
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);

  if (lines.length < 2) {
    throw new DomainException(
      DomainErrorCode.VALIDATION_ERROR,
      'Settlement CSV must include a header row and at least one data row',
      HttpStatus.BAD_REQUEST,
    );
  }

  if (lines.length - 1 > MAX_SETTLEMENT_ROWS) {
    throw new DomainException(
      DomainErrorCode.VALIDATION_ERROR,
      `Settlement CSV exceeds maximum allowed row count (${MAX_SETTLEMENT_ROWS})`,
      HttpStatus.BAD_REQUEST,
    );
  }

  return lines;
}

/**
 * Provider-boundary settlement parser for NetCo (`BATCH_CSV`).
 * Reuses Ahmed's existing `NetCoAdapter.parseBatchResultCsv` contract when the
 * NetCo morning result schema (`payment_reference,bill_reference,amount,status[,external_ref]`)
 * is provided, preserving zero duplicate CSV logic.
 */
@Injectable()
export class NetCoSettlementParser implements SettlementFileParser {
  readonly parserName = 'NetCoBatchResultCsvParser';

  private readonly netCoAdapter: {
    supports(billerCode: string): boolean;
    parseBatchResultCsv(csvContent: string): NetCoBatchResultRow[];
  };

  constructor(@Optional() billerAdapterFactory?: BillerAdapterFactory) {
    let resolved: unknown;
    try {
      resolved = billerAdapterFactory?.resolveAdapter({
        code: 'NETCO',
        protocol: BillerProtocol.BATCH_CSV,
      });
    } catch {
      resolved = undefined;
    }
    if (resolved instanceof NetCoAdapter) {
      this.netCoAdapter = resolved;
    } else {
      this.netCoAdapter = new NetCoAdapter();
    }
  }

  supports(target: SettlementParserTarget): boolean {
    return (
      this.netCoAdapter.supports(target.billerCode) ||
      target.protocol === BillerProtocol.BATCH_CSV
    );
  }

  parse(content: string): NormalizedSettlementRecord[] {
    assertPayloadLimits(content);
    const cleaned = content.replace(/^\uFEFF/, '');

    let batchRows;
    try {
      batchRows = this.netCoAdapter.parseBatchResultCsv(cleaned);
    } catch (error) {
      if (error instanceof BillerIntegrationException) {
        throw new DomainException(
          DomainErrorCode.VALIDATION_ERROR,
          error.message,
          HttpStatus.BAD_REQUEST,
        );
      }
      throw error;
    }

    return batchRows.map((row, index) => {
      const amountDecimal = new Prisma.Decimal(row.amount);
      if (amountDecimal.lte(0)) {
        throw new DomainException(
          DomainErrorCode.VALIDATION_ERROR,
          `NetCo settlement amount must be greater than 0.00 EGP at line ${index + 2}`,
          HttpStatus.BAD_REQUEST,
        );
      }

      const billerTransactionRef =
        row.externalTransactionReference?.trim() || row.paymentReference.trim();

      return {
        rowNumber: index + 2,
        settlementRecordId: `${row.paymentReference.trim()}:${billerTransactionRef}`,
        paymentReference: row.paymentReference.trim(),
        billerTransactionRef,
        billReference: row.billReference.trim() || null,
        amount: toMoneyString(amountDecimal),
        currency: 'EGP',
        rawBillerStatus: row.status,
        normalizedStatus: mapProviderSettlementStatus(row.status),
        settledAt: null,
      };
    });
  }
}

/**
 * Header-driven canonical CSV settlement parser aligned with PayLink's
 * `ReconciliationEntry` & `Payment` domain columns (used for ElectroCo,
 * AquaCo, TopUpNet, and admin-onboarded billers until vendor-specific CSV
 * schemas are frozen under `OQ-01` / `DEC-16`).
 */
@Injectable()
export class StandardBillerSettlementCsvParser implements SettlementFileParser {
  readonly parserName = 'StandardBillerSettlementCsvParser';

  supports(_target: SettlementParserTarget): boolean {
    return true;
  }

  parse(content: string): NormalizedSettlementRecord[] {
    const lines = assertPayloadLimits(content);
    const headers = parseCsvLine(lines[0], 1).map((h) => h.toLowerCase());
    const headerIndex = new Map<string, number>();

    headers.forEach((header, idx) => {
      if (header.length > 0 && !headerIndex.has(header)) {
        headerIndex.set(header, idx);
      }
    });

    const findCol = (...candidates: string[]): number => {
      for (const candidate of candidates) {
        const idx = headerIndex.get(candidate);
        if (idx !== undefined) {
          return idx;
        }
      }
      return -1;
    };

    const recordIdIdx = findCol('settlement_record_id', 'record_id');
    const paymentRefIdx = findCol('payment_reference', 'payment_ref');
    const externalRefIdx = findCol(
      'external_transaction_reference',
      'external_ref',
      'biller_transaction_ref',
    );
    const billRefIdx = findCol('bill_reference', 'bill_ref');
    const amountIdx = findCol('amount', 'bill_amount');
    const statusIdx = findCol('status', 'biller_status');
    const currencyIdx = findCol('currency');
    const settledAtIdx = findCol('settled_at', 'settlement_date');

    if (
      (paymentRefIdx === -1 && externalRefIdx === -1) ||
      amountIdx === -1 ||
      statusIdx === -1
    ) {
      throw new DomainException(
        DomainErrorCode.VALIDATION_ERROR,
        'Settlement CSV header must contain a reference column (payment_reference or external_transaction_reference), amount (or bill_amount), and status (or biller_status)',
        HttpStatus.BAD_REQUEST,
      );
    }

    const records: NormalizedSettlementRecord[] = [];
    for (let lineIdx = 1; lineIdx < lines.length; lineIdx++) {
      const lineNumber = lineIdx + 1;
      const cells = parseCsvLine(lines[lineIdx], lineNumber);
      if (cells.length !== headers.length) {
        throw new DomainException(
          DomainErrorCode.VALIDATION_ERROR,
          `Malformed CSV row at line ${lineNumber}: expected ${headers.length} columns but received ${cells.length}`,
          HttpStatus.BAD_REQUEST,
        );
      }

      const recordIdRaw = recordIdIdx >= 0 ? cells[recordIdIdx] : '';
      const paymentRefRaw = paymentRefIdx >= 0 ? cells[paymentRefIdx] : '';
      const externalRefRaw = externalRefIdx >= 0 ? cells[externalRefIdx] : '';
      const billRefRaw = billRefIdx >= 0 ? cells[billRefIdx] : '';
      const amountRaw = cells[amountIdx] ?? '';
      const statusRaw = cells[statusIdx] ?? '';
      const currencyRaw = currencyIdx >= 0 ? cells[currencyIdx] : 'EGP';
      const settledAtRaw = settledAtIdx >= 0 ? cells[settledAtIdx] : '';

      if (!paymentRefRaw && !externalRefRaw) {
        throw new DomainException(
          DomainErrorCode.VALIDATION_ERROR,
          `Missing payment/biller transaction reference at line ${lineNumber}`,
          HttpStatus.BAD_REQUEST,
        );
      }

      if (!DECIMAL_AMOUNT_PATTERN.test(amountRaw)) {
        throw new DomainException(
          DomainErrorCode.VALIDATION_ERROR,
          `Invalid decimal amount "${amountRaw}" at line ${lineNumber}`,
          HttpStatus.BAD_REQUEST,
        );
      }

      const decimalAmount = new Prisma.Decimal(amountRaw);
      if (decimalAmount.lte(0)) {
        throw new DomainException(
          DomainErrorCode.VALIDATION_ERROR,
          `Settlement amount must be greater than 0.00 EGP at line ${lineNumber}`,
          HttpStatus.BAD_REQUEST,
        );
      }

      if (currencyRaw && currencyRaw.toUpperCase() !== 'EGP') {
        throw new DomainException(
          DomainErrorCode.VALIDATION_ERROR,
          `Unsupported settlement currency "${currencyRaw}" at line ${lineNumber}; PayLink operates strictly in EGP`,
          HttpStatus.BAD_REQUEST,
        );
      }

      if (!statusRaw) {
        throw new DomainException(
          DomainErrorCode.VALIDATION_ERROR,
          `Missing biller status at line ${lineNumber}`,
          HttpStatus.BAD_REQUEST,
        );
      }

      if (settledAtRaw && Number.isNaN(Date.parse(settledAtRaw))) {
        throw new DomainException(
          DomainErrorCode.VALIDATION_ERROR,
          `Invalid settled_at timestamp "${settledAtRaw}" at line ${lineNumber}`,
          HttpStatus.BAD_REQUEST,
        );
      }

      const upperStatus = statusRaw.toUpperCase();
      const billerTransactionRef = externalRefRaw || paymentRefRaw;
      const settlementRecordId =
        recordIdRaw || `${paymentRefRaw || externalRefRaw}`;

      records.push({
        rowNumber: lineNumber,
        settlementRecordId,
        paymentReference: paymentRefRaw || null,
        billerTransactionRef,
        billReference: billRefRaw || null,
        amount: toMoneyString(decimalAmount),
        currency: 'EGP',
        rawBillerStatus: upperStatus,
        normalizedStatus: mapProviderSettlementStatus(upperStatus),
        settledAt: settledAtRaw || null,
      });
    }

    return records;
  }
}

/**
 * Resolves the appropriate provider-boundary `SettlementFileParser` for a
 * biller without coupling core reconciliation logic to any single CSV format.
 */
@Injectable()
export class SettlementParserRegistry {
  private readonly parsers: readonly SettlementFileParser[];

  constructor(
    netCoParser: NetCoSettlementParser,
    standardParser: StandardBillerSettlementCsvParser,
  ) {
    this.parsers = [netCoParser, standardParser];
  }

  resolveParser(target: SettlementParserTarget): SettlementFileParser {
    const parser = this.parsers.find((candidate) => candidate.supports(target));
    if (!parser) {
      throw new DomainException(
        DomainErrorCode.VALIDATION_ERROR,
        `No settlement file parser registered for biller "${target.billerCode}" (${target.protocol})`,
        HttpStatus.BAD_REQUEST,
      );
    }
    return parser;
  }
}
