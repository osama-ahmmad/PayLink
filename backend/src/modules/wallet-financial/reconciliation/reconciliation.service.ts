import { createHash } from 'node:crypto';
import { HttpStatus, Injectable, Logger } from '@nestjs/common';
import {
  ActorType,
  BillerProtocol,
  NotificationChannel,
  OutboxEventStatus,
  PaymentStatus,
  ReconciliationMatchResult,
  ReconciliationReportStatus,
  SettlementFileStatus,
  UserRole,
} from '../../../common/enums/domain.enums.js';
import {
  DomainErrorCode,
  DomainException,
} from '../../../common/exceptions/domain.exception.js';
import type { AuthenticatedUser } from '../../../common/types/authenticated-user.interface.js';
import {
  buildPaginatedResult,
  DECIMAL_AMOUNT_PATTERN,
  type DecimalAmountString,
  type PaginatedResult,
} from '../../../common/types/shared-contracts.interface.js';
import {
  sumMoneyAmounts,
  toMoneyString,
} from '../../../common/utils/serialization.util.js';
import { Prisma } from '../../../generated/prisma/client.js';
import { PrismaService } from '../../../prisma/prisma.service.js';
import { BillersService } from '../../biller-management/billers/billers.service.js';
import {
  PaymentsService,
  type ReconciliationPaymentSnapshot,
} from '../../payment-processing/payments/payments.service.js';
import { AuditService } from '../../supporting/audit/audit.service.js';
import { NotificationsService } from '../../supporting/notifications/notifications.service.js';
import {
  enqueueFinancialNotification,
  recordFinancialAudit,
} from '../common/safe-supporting.util.js';
import type {
  IngestSettlementFileDto,
  IngestSettlementFileResultDto,
  ListDiscrepanciesQueryDto,
  ListReconciliationEntriesQueryDto,
  ListReconciliationReportsQueryDto,
  ReconciliationEntryResponseDto,
  ReconciliationReportDetailResponseDto,
  ReconciliationReportResponseDto,
  ReconciliationReportSummaryJson,
  SettlementFileResponseDto,
  UpdateReconciliationReportStatusDto,
} from './dto/reconciliation.dto.js';

const MAX_SETTLEMENT_BYTES = 5 * 1024 * 1024;
const MAX_SETTLEMENT_ROWS = 50_000;
const SHA256_HEX_PATTERN = /^[a-f0-9]{64}$/i;
const ALLOWED_FILE_NAME_PATTERN = /^[A-Za-z0-9._-]{1,255}$/;
const ALLOWED_FILE_EXT_PATTERN = /\.(csv|txt)$/i;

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

const DISCREPANCY_MATCH_RESULTS: readonly ReconciliationMatchResult[] = [
  ReconciliationMatchResult.CRITICAL_DISCREPANCY,
  ReconciliationMatchResult.AMOUNT_MISMATCH,
  ReconciliationMatchResult.MISSING_IN_BILLER,
];

const MATCHED_RESULTS = new Set<ReconciliationMatchResult>([
  ReconciliationMatchResult.RECONCILED,
  ReconciliationMatchResult.RECONCILED_LATE,
  ReconciliationMatchResult.RECONCILED_REFUNDED,
]);

interface ParsedSettlementRow {
  readonly rowNumber: number;
  readonly paymentReference: string | null;
  readonly billerTransactionRef: string;
  readonly billReference: string | null;
  readonly amount: DecimalAmountString;
  readonly rawBillerStatus: string;
  readonly normalizedStatus: 'PAID' | 'FAILED' | 'REVERSED' | 'UNKNOWN_STATUS';
}

interface PendingEntryRecord {
  readonly paymentId: bigint | null;
  readonly billerTransactionRef: string;
  readonly billerStatus: string;
  readonly internalStatus: PaymentStatus | null;
  readonly billerAmount: DecimalAmountString;
  readonly internalAmount: DecimalAmountString | null;
  readonly matchResult: ReconciliationMatchResult;
  readonly resolutionAction: string | null;
  readonly category:
    | 'reconciled'
    | 'reconciledLate'
    | 'reconciledRefunded'
    | 'criticalDiscrepancies'
    | 'amountMismatches'
    | 'missingInBiller'
    | 'duplicateRows'
    | 'unexpectedRecords'
    | 'unknownStatusRows';
}

function isUniqueConstraintError(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    (error as { code?: unknown }).code === 'P2002'
  );
}

function parseUtcDateOrThrow(rawDate: string, fieldName: string): Date {
  const datePart = rawDate.trim().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(datePart)) {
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

function validateSafeMetadata(fileName: string, storageKey: string): void {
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
}

function parseCsvLine(line: string): string[] {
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
      'Malformed CSV line: unterminated quoted field',
      HttpStatus.BAD_REQUEST,
    );
  }

  cells.push(current.trim());
  return cells;
}

function parseSettlementCsv(csvContent: string): ParsedSettlementRow[] {
  const byteSize = Buffer.byteLength(csvContent, 'utf8');
  if (byteSize === 0 || byteSize > MAX_SETTLEMENT_BYTES) {
    throw new DomainException(
      DomainErrorCode.VALIDATION_ERROR,
      `Settlement file content must be between 1 byte and ${MAX_SETTLEMENT_BYTES} bytes`,
      HttpStatus.BAD_REQUEST,
    );
  }

  const normalizedContent = csvContent.replace(/^\uFEFF/, '');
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

  const headers = parseCsvLine(lines[0]).map((h) => h.toLowerCase());
  const headerIndex = new Map<string, number>();
  headers.forEach((header, idx) => {
    if (!headerIndex.has(header)) {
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

  const rows: ParsedSettlementRow[] = [];
  for (let lineIdx = 1; lineIdx < lines.length; lineIdx++) {
    const cells = parseCsvLine(lines[lineIdx]);
    if (cells.length < headers.length) {
      throw new DomainException(
        DomainErrorCode.VALIDATION_ERROR,
        `Malformed CSV row at line ${lineIdx + 1}: expected ${headers.length} columns but received ${cells.length}`,
        HttpStatus.BAD_REQUEST,
      );
    }

    const paymentRefRaw = paymentRefIdx >= 0 ? cells[paymentRefIdx] : '';
    const externalRefRaw = externalRefIdx >= 0 ? cells[externalRefIdx] : '';
    const billRefRaw = billRefIdx >= 0 ? cells[billRefIdx] : '';
    const amountRaw = cells[amountIdx] ?? '';
    const statusRaw = cells[statusIdx] ?? '';
    const currencyRaw = currencyIdx >= 0 ? cells[currencyIdx] : 'EGP';

    if (!paymentRefRaw && !externalRefRaw) {
      throw new DomainException(
        DomainErrorCode.VALIDATION_ERROR,
        `Missing payment/biller transaction reference at line ${lineIdx + 1}`,
        HttpStatus.BAD_REQUEST,
      );
    }

    if (!DECIMAL_AMOUNT_PATTERN.test(amountRaw)) {
      throw new DomainException(
        DomainErrorCode.VALIDATION_ERROR,
        `Invalid decimal amount "${amountRaw}" at line ${lineIdx + 1}`,
        HttpStatus.BAD_REQUEST,
      );
    }

    const decimalAmount = new Prisma.Decimal(amountRaw);
    if (decimalAmount.lte(0)) {
      throw new DomainException(
        DomainErrorCode.VALIDATION_ERROR,
        `Settlement amount must be greater than 0.00 EGP at line ${lineIdx + 1}`,
        HttpStatus.BAD_REQUEST,
      );
    }

    if (currencyRaw && currencyRaw.toUpperCase() !== 'EGP') {
      throw new DomainException(
        DomainErrorCode.VALIDATION_ERROR,
        `Unsupported settlement currency "${currencyRaw}" at line ${lineIdx + 1}; PayLink operates strictly in EGP`,
        HttpStatus.BAD_REQUEST,
      );
    }

    if (!statusRaw) {
      throw new DomainException(
        DomainErrorCode.VALIDATION_ERROR,
        `Missing biller status at line ${lineIdx + 1}`,
        HttpStatus.BAD_REQUEST,
      );
    }

    const upperStatus = statusRaw.toUpperCase();
    let normalizedStatus: ParsedSettlementRow['normalizedStatus'] =
      'UNKNOWN_STATUS';
    if (PAID_PROVIDER_STATUSES.has(upperStatus)) {
      normalizedStatus = 'PAID';
    } else if (FAILED_PROVIDER_STATUSES.has(upperStatus)) {
      normalizedStatus = 'FAILED';
    } else if (REVERSED_PROVIDER_STATUSES.has(upperStatus)) {
      normalizedStatus = 'REVERSED';
    }

    rows.push({
      rowNumber: lineIdx + 1,
      paymentReference: paymentRefRaw || null,
      billerTransactionRef: externalRefRaw || paymentRefRaw,
      billReference: billRefRaw || null,
      amount: toMoneyString(decimalAmount),
      rawBillerStatus: upperStatus,
      normalizedStatus,
    });
  }

  return rows;
}

function mapSettlementFileToDto(row: {
  id: bigint;
  billerId: bigint;
  fileName: string;
  fileChecksum: string;
  businessDate: Date;
  storageKey: string;
  status: SettlementFileStatus;
  recordCount: number;
  receivedAt: Date;
  processedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}): SettlementFileResponseDto {
  return {
    id: row.id,
    billerId: row.billerId,
    fileName: row.fileName,
    fileChecksum: row.fileChecksum,
    businessDate: row.businessDate,
    storageKey: row.storageKey,
    status: row.status,
    recordCount: row.recordCount,
    receivedAt: row.receivedAt,
    processedAt: row.processedAt,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function mapEntryToDto(row: {
  id: bigint;
  reconciliationReportId: bigint;
  paymentId: bigint | null;
  billerTransactionRef: string;
  billerStatus: string;
  internalStatus: PaymentStatus | null;
  billerAmount: Prisma.Decimal;
  internalAmount: Prisma.Decimal | null;
  matchResult: ReconciliationMatchResult;
  resolutionAction: string | null;
  createdAt: Date;
  updatedAt: Date;
}): ReconciliationEntryResponseDto {
  return {
    id: row.id,
    reconciliationReportId: row.reconciliationReportId,
    paymentId: row.paymentId,
    billerTransactionRef: row.billerTransactionRef,
    billerStatus: row.billerStatus,
    internalStatus: row.internalStatus,
    billerAmount: toMoneyString(row.billerAmount),
    internalAmount:
      row.internalAmount !== null ? toMoneyString(row.internalAmount) : null,
    matchResult: row.matchResult,
    resolutionAction: row.resolutionAction,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function mapReportToDto(row: {
  id: bigint;
  settlementFileId: bigint;
  reportDate: Date;
  totalRecords: number;
  matchedRecords: number;
  discrepancyRecords: number;
  status: ReconciliationReportStatus;
  summaryJson: unknown;
  createdAt: Date;
  updatedAt: Date;
  settlementFile?: Parameters<typeof mapSettlementFileToDto>[0] | null;
}): ReconciliationReportResponseDto {
  return {
    id: row.id,
    settlementFileId: row.settlementFileId,
    reportDate: row.reportDate,
    totalRecords: row.totalRecords,
    matchedRecords: row.matchedRecords,
    discrepancyRecords: row.discrepancyRecords,
    status: row.status,
    summaryJson: row.summaryJson,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    ...(row.settlementFile
      ? { settlementFile: mapSettlementFileToDto(row.settlementFile) }
      : {}),
  };
}

function mapActor(actor?: AuthenticatedUser): {
  actorType: ActorType;
  actorUserId: bigint | null;
} {
  if (!actor) {
    return { actorType: ActorType.SYSTEM, actorUserId: null };
  }
  return {
    actorType:
      actor.role === UserRole.ADMIN ? ActorType.ADMIN : ActorType.SUPPORT,
    actorUserId: actor.userId,
  };
}

/**
 * Settlement & daily reconciliation domain service (FR-26, US-27, UC-07, Hard Case #7).
 *
 * Owns: `settlement_files`, `reconciliation_reports`, `reconciliation_entries`.
 * Never directly reads/updates `payments` or bypasses `PaymentStateMachine`;
 * all payment lookups and eligible state resolutions flow through `PaymentsService`.
 */
@Injectable()
export class ReconciliationService {
  private readonly logger = new Logger(ReconciliationService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly billersService: BillersService,
    private readonly paymentsService: PaymentsService,
    private readonly auditService: AuditService,
    private readonly notificationsService: NotificationsService,
  ) {}

  async ingestAndReconcile(
    dto: IngestSettlementFileDto,
    actor?: AuthenticatedUser,
    ipAddress?: string | null,
  ): Promise<IngestSettlementFileResultDto> {
    const billerId = BigInt(dto.billerId);
    const businessDate = parseUtcDateOrThrow(dto.businessDate, 'businessDate');
    validateSafeMetadata(dto.fileName, dto.storageKey);

    if (typeof dto.csvContent !== 'string' || dto.csvContent.trim().length === 0) {
      throw new DomainException(
        DomainErrorCode.VALIDATION_ERROR,
        'csvContent is required to ingest a settlement file',
        HttpStatus.BAD_REQUEST,
      );
    }

    const computedDigest = createHash('sha256')
      .update(dto.csvContent, 'utf8')
      .digest('hex');
    const fileChecksum = dto.fileChecksum?.trim() || computedDigest;

    if (
      SHA256_HEX_PATTERN.test(fileChecksum) &&
      fileChecksum.toLowerCase() !== computedDigest
    ) {
      throw new DomainException(
        DomainErrorCode.VALIDATION_ERROR,
        'fileChecksum does not match SHA-256 digest of settlement file content',
        HttpStatus.BAD_REQUEST,
      );
    }

    // 1. Validate & parse entire settlement CSV BEFORE touching database or payment state
    const parsedRows = parseSettlementCsv(dto.csvContent);

    // 2. Verify biller exists via BillersService public contract
    const biller = await this.billersService.findById(billerId);
    if (!biller) {
      throw new DomainException(
        DomainErrorCode.RESOURCE_NOT_FOUND,
        `Biller ${billerId.toString()} was not found`,
        HttpStatus.NOT_FOUND,
      );
    }

    // 3. Duplicate-file protection using unique file_checksum
    const existing = await this.findExistingByChecksum(fileChecksum);
    if (existing) {
      return this.handleExistingSettlementFile(existing, billerId);
    }

    let settlementFileId: bigint;
    try {
      const claimed = await this.prisma.settlementFile.create({
        data: {
          billerId,
          fileName: dto.fileName.trim(),
          fileChecksum,
          businessDate,
          storageKey: dto.storageKey.trim(),
          status: SettlementFileStatus.PROCESSING,
          recordCount: parsedRows.length,
        },
      });
      settlementFileId = claimed.id;
    } catch (error) {
      if (isUniqueConstraintError(error)) {
        const concurrent = await this.findExistingByChecksum(fileChecksum);
        if (concurrent) {
          return this.handleExistingSettlementFile(concurrent, billerId);
        }
      }
      throw error;
    }

    try {
      // 4. Load biller's payments through PaymentsService public contract
      const candidatePayments =
        await this.paymentsService.findPaymentsForReconciliation({
          billerId,
          businessDate,
          paymentReferences: parsedRows
            .map((r) => r.paymentReference)
            .filter((ref): ref is string => ref !== null),
          externalTransactionReferences: parsedRows.map(
            (r) => r.billerTransactionRef,
          ),
        });

      const byPaymentRef = new Map<string, ReconciliationPaymentSnapshot>();
      const byExternalRef = new Map<string, ReconciliationPaymentSnapshot[]>();
      for (const payment of candidatePayments) {
        byPaymentRef.set(payment.paymentReference.trim(), payment);
        if (payment.externalTransactionReference) {
          const key = payment.externalTransactionReference.trim();
          const list = byExternalRef.get(key) ?? [];
          list.push(payment);
          byExternalRef.set(key, list);
        }
      }

      const pendingEntries: PendingEntryRecord[] = [];
      const seenRowKeys = new Set<string>();
      const matchedPaymentIds = new Set<bigint>();

      for (const row of parsedRows) {
        const dedupeKey = (
          row.paymentReference ?? row.billerTransactionRef
        ).trim();

        let matchedPayment: ReconciliationPaymentSnapshot | undefined;
        let ambiguousExternalRef = false;
        if (row.paymentReference) {
          matchedPayment = byPaymentRef.get(row.paymentReference.trim());
        }
        if (!matchedPayment) {
          const extMatches =
            byExternalRef.get(row.billerTransactionRef.trim()) ?? [];
          if (extMatches.length === 1) {
            matchedPayment = extMatches[0];
          } else if (extMatches.length > 1) {
            ambiguousExternalRef = true;
          }
        }

        if (seenRowKeys.has(dedupeKey)) {
          pendingEntries.push({
            paymentId: matchedPayment?.id ?? null,
            billerTransactionRef: row.billerTransactionRef,
            billerStatus: row.rawBillerStatus,
            internalStatus: matchedPayment?.status ?? null,
            billerAmount: row.amount,
            internalAmount: matchedPayment?.billAmount ?? null,
            matchResult: ReconciliationMatchResult.CRITICAL_DISCREPANCY,
            resolutionAction: 'SUPPORT_REVIEW_DUPLICATE_SETTLEMENT_ROW',
            category: 'duplicateRows',
          });
          continue;
        }
        seenRowKeys.add(dedupeKey);

        if (ambiguousExternalRef) {
          pendingEntries.push({
            paymentId: null,
            billerTransactionRef: row.billerTransactionRef,
            billerStatus: row.rawBillerStatus,
            internalStatus: null,
            billerAmount: row.amount,
            internalAmount: null,
            matchResult: ReconciliationMatchResult.CRITICAL_DISCREPANCY,
            resolutionAction: 'SUPPORT_REVIEW_AMBIGUOUS_EXTERNAL_REFERENCE',
            category: 'criticalDiscrepancies',
          });
          continue;
        }

        if (!matchedPayment) {
          pendingEntries.push({
            paymentId: null,
            billerTransactionRef: row.billerTransactionRef,
            billerStatus: row.rawBillerStatus,
            internalStatus: null,
            billerAmount: row.amount,
            internalAmount: null,
            matchResult: ReconciliationMatchResult.CRITICAL_DISCREPANCY,
            resolutionAction: 'SUPPORT_REVIEW_UNEXPECTED_SETTLEMENT_RECORD',
            category: 'unexpectedRecords',
          });
          continue;
        }

        matchedPaymentIds.add(matchedPayment.id);

        if (row.normalizedStatus === 'UNKNOWN_STATUS') {
          pendingEntries.push({
            paymentId: matchedPayment.id,
            billerTransactionRef: row.billerTransactionRef,
            billerStatus: row.rawBillerStatus,
            internalStatus: matchedPayment.status,
            billerAmount: row.amount,
            internalAmount: matchedPayment.billAmount,
            matchResult: ReconciliationMatchResult.CRITICAL_DISCREPANCY,
            resolutionAction: 'SUPPORT_REVIEW_UNKNOWN_BILLER_STATUS',
            category: 'unknownStatusRows',
          });
          continue;
        }

        const amountsEqual = new Prisma.Decimal(row.amount).eq(
          matchedPayment.billAmount,
        );

        const classified = await this.classifyAndResolveMatchedRow({
          row,
          payment: matchedPayment,
          amountsEqual,
          billerProtocol: biller.protocol,
          actor,
          ipAddress,
        });
        pendingEntries.push(classified);
      }

      // 5. Detect internal COMPLETED / UNKNOWN / BATCH SENT_TO_BILLER payments missing in settlement file
      // SAFETY INVARIANT: Never automatically refund UNKNOWN merely because no settlement record arrived.
      for (const payment of candidatePayments) {
        if (matchedPaymentIds.has(payment.id)) {
          continue;
        }
        const isExpectedInSettlement =
          payment.status === PaymentStatus.COMPLETED ||
          payment.status === PaymentStatus.UNKNOWN ||
          (payment.status === PaymentStatus.SENT_TO_BILLER &&
            biller.protocol === BillerProtocol.BATCH_CSV);

        if (!isExpectedInSettlement) {
          continue;
        }

        pendingEntries.push({
          paymentId: payment.id,
          billerTransactionRef:
            payment.externalTransactionReference ?? payment.paymentReference,
          billerStatus: 'MISSING_IN_SETTLEMENT_FILE',
          internalStatus: payment.status,
          billerAmount: '0.00',
          internalAmount: payment.billAmount,
          matchResult: ReconciliationMatchResult.MISSING_IN_BILLER,
          resolutionAction:
            payment.status === PaymentStatus.UNKNOWN
              ? 'AWAITING_BILLER_CONFIRMATION_NO_AUTO_REFUND'
              : 'SUPPORT_REVIEW_MISSING_IN_SETTLEMENT',
          category: 'missingInBiller',
        });
      }

      // 6. Compute exact Decimal totals and breakdown counts
      const matchedRecords = pendingEntries.filter((entry) =>
        MATCHED_RESULTS.has(entry.matchResult),
      ).length;
      const discrepancyRecords = pendingEntries.length - matchedRecords;

      const breakdown = {
        reconciled: 0,
        reconciledLate: 0,
        reconciledRefunded: 0,
        criticalDiscrepancies: 0,
        amountMismatches: 0,
        missingInBiller: 0,
        duplicateRows: 0,
        unexpectedRecords: 0,
        unknownStatusRows: 0,
      };
      for (const entry of pendingEntries) {
        breakdown[entry.category] += 1;
      }

      const totalBillerAmount =
        pendingEntries.length > 0
          ? sumMoneyAmounts(...pendingEntries.map((e) => e.billerAmount))
          : '0.00';
      const matchedEntries = pendingEntries.filter((e) =>
        MATCHED_RESULTS.has(e.matchResult),
      );
      const discrepancyEntries = pendingEntries.filter(
        (e) => !MATCHED_RESULTS.has(e.matchResult),
      );
      const totalMatchedAmount =
        matchedEntries.length > 0
          ? sumMoneyAmounts(...matchedEntries.map((e) => e.billerAmount))
          : '0.00';
      const totalDiscrepancyBillerAmount =
        discrepancyEntries.length > 0
          ? sumMoneyAmounts(...discrepancyEntries.map((e) => e.billerAmount))
          : '0.00';

      const summaryJson: ReconciliationReportSummaryJson = {
        currency: 'EGP',
        billerId: biller.id.toString(),
        billerCode: biller.code,
        businessDate: businessDate.toISOString().slice(0, 10),
        fileName: dto.fileName.trim(),
        fileChecksum,
        totalBillerAmount,
        totalMatchedAmount,
        totalDiscrepancyBillerAmount,
        breakdown,
      };

      const { actorType, actorUserId } = mapActor(actor);

      // 7. Persist SettlementFile (PROCESSED), ReconciliationReport, all ReconciliationEntries,
      //    immutable AuditLogs, and transactional OutboxEvents in ONE atomic transaction
      const persisted = await this.prisma.runInTransaction(async (tx) => {
        const processedAt = new Date();
        const updatedFile = await tx.settlementFile.update({
          where: { id: settlementFileId },
          data: {
            status: SettlementFileStatus.PROCESSED,
            recordCount: parsedRows.length,
            processedAt,
          },
        });

        const report = await tx.reconciliationReport.create({
          data: {
            settlementFileId: updatedFile.id,
            reportDate: businessDate,
            totalRecords: pendingEntries.length,
            matchedRecords,
            discrepancyRecords,
            status: ReconciliationReportStatus.GENERATED,
            summaryJson: summaryJson as unknown as Prisma.InputJsonValue,
          },
        });

        const createdEntries =
          pendingEntries.length > 0
            ? await tx.reconciliationEntry.createManyAndReturn({
                data: pendingEntries.map((entry) => ({
                  reconciliationReportId: report.id,
                  paymentId: entry.paymentId,
                  billerTransactionRef: entry.billerTransactionRef,
                  billerStatus: entry.billerStatus,
                  internalStatus: entry.internalStatus,
                  billerAmount: new Prisma.Decimal(entry.billerAmount),
                  internalAmount:
                    entry.internalAmount !== null
                      ? new Prisma.Decimal(entry.internalAmount)
                      : null,
                  matchResult: entry.matchResult,
                  resolutionAction: entry.resolutionAction,
                })),
              })
            : [];

        await recordFinancialAudit(
          this.auditService,
          {
            actorUserId,
            actorType,
            action: 'SETTLEMENT_FILE_INGESTED',
            entityType: 'SettlementFile',
            entityId: updatedFile.id,
            beforeState: null,
            afterState: {
              billerId: biller.id.toString(),
              billerCode: biller.code,
              fileName: updatedFile.fileName,
              fileChecksum: updatedFile.fileChecksum,
              businessDate: summaryJson.businessDate,
              recordCount: updatedFile.recordCount,
              status: updatedFile.status,
            },
            rationale: `Ingested daily settlement file "${updatedFile.fileName}" for biller ${biller.code}`,
            ipAddress: ipAddress ?? null,
          },
          tx,
        );

        await recordFinancialAudit(
          this.auditService,
          {
            actorUserId,
            actorType,
            action: 'RECONCILIATION_REPORT_GENERATED',
            entityType: 'ReconciliationReport',
            entityId: report.id,
            beforeState: null,
            afterState: {
              settlementFileId: updatedFile.id.toString(),
              reportDate: summaryJson.businessDate,
              totalRecords: report.totalRecords,
              matchedRecords: report.matchedRecords,
              discrepancyRecords: report.discrepancyRecords,
              status: report.status,
            },
            rationale: `Generated reconciliation report for ${biller.code} (${matchedRecords} matched, ${discrepancyRecords} discrepancies)`,
            ipAddress: ipAddress ?? null,
          },
          tx,
        );

        await tx.outboxEvent.create({
          data: {
            aggregateType: 'ReconciliationReport',
            aggregateId: report.id,
            eventType: 'reconciliation.report.generated',
            payload: {
              reportId: report.id.toString(),
              settlementFileId: updatedFile.id.toString(),
              billerId: biller.id.toString(),
              billerCode: biller.code,
              reportDate: summaryJson.businessDate,
              totalRecords: report.totalRecords,
              matchedRecords: report.matchedRecords,
              discrepancyRecords: report.discrepancyRecords,
              status: report.status,
            } as Prisma.InputJsonValue,
            status: OutboxEventStatus.PENDING,
          },
        });

        if (discrepancyRecords > 0) {
          await tx.outboxEvent.create({
            data: {
              aggregateType: 'ReconciliationReport',
              aggregateId: report.id,
              eventType: 'reconciliation.discrepancy.detected',
              payload: {
                reportId: report.id.toString(),
                billerId: biller.id.toString(),
                billerCode: biller.code,
                reportDate: summaryJson.businessDate,
                discrepancyRecords,
                criticalDiscrepancyCount:
                  breakdown.criticalDiscrepancies +
                  breakdown.duplicateRows +
                  breakdown.unexpectedRecords +
                  breakdown.unknownStatusRows,
                amountMismatchCount: breakdown.amountMismatches,
                missingInBillerCount: breakdown.missingInBiller,
              } as Prisma.InputJsonValue,
              status: OutboxEventStatus.PENDING,
            },
          });
        }

        return { updatedFile, report, createdEntries };
      });

      if (discrepancyRecords > 0 && actor) {
        await enqueueFinancialNotification(this.notificationsService, {
          recipientUserId: actor.userId,
          channel: NotificationChannel.SMS,
          destination: actor.phoneNumber,
          messageBody: `Reconciliation report #${persisted.report.id.toString()} for ${biller.code} (${summaryJson.businessDate}) detected ${discrepancyRecords} discrepancy record(s) requiring Support review.`,
        });
      }

      return {
        idempotentReplay: false,
        settlementFile: mapSettlementFileToDto(persisted.updatedFile),
        report: mapReportToDto({
          ...persisted.report,
          settlementFile: persisted.updatedFile,
        }),
        entries: persisted.createdEntries.map((e) => mapEntryToDto(e)),
      };
    } catch (error) {
      try {
        await this.prisma.settlementFile.update({
          where: { id: settlementFileId },
          data: { status: SettlementFileStatus.FAILED },
        });
      } catch (markFailedErr) {
        this.logger.error(
          `Failed marking settlement_files#${settlementFileId.toString()} as FAILED: ${markFailedErr instanceof Error ? markFailedErr.message : 'unknown error'}`,
        );
      }
      throw error;
    }
  }

  private async classifyAndResolveMatchedRow(params: {
    row: ParsedSettlementRow;
    payment: ReconciliationPaymentSnapshot;
    amountsEqual: boolean;
    billerProtocol: BillerProtocol;
    actor?: AuthenticatedUser;
    ipAddress?: string | null;
  }): Promise<PendingEntryRecord> {
    const { row, payment, amountsEqual, billerProtocol, actor, ipAddress } =
      params;

    if (row.normalizedStatus === 'PAID') {
      if (payment.status === PaymentStatus.COMPLETED) {
        if (!amountsEqual) {
          return {
            paymentId: payment.id,
            billerTransactionRef: row.billerTransactionRef,
            billerStatus: row.rawBillerStatus,
            internalStatus: payment.status,
            billerAmount: row.amount,
            internalAmount: payment.billAmount,
            matchResult: ReconciliationMatchResult.AMOUNT_MISMATCH,
            resolutionAction: 'SUPPORT_REVIEW_AMOUNT_MISMATCH',
            category: 'amountMismatches',
          };
        }
        return {
          paymentId: payment.id,
          billerTransactionRef: row.billerTransactionRef,
          billerStatus: row.rawBillerStatus,
          internalStatus: payment.status,
          billerAmount: row.amount,
          internalAmount: payment.billAmount,
          matchResult: ReconciliationMatchResult.RECONCILED,
          resolutionAction: null,
          category: 'reconciled',
        };
      }

      // Hard Case #7: Settlement says PAID while PayLink says FAILED / REFUNDED / REJECTED
      if (
        payment.status === PaymentStatus.FAILED ||
        payment.status === PaymentStatus.REFUNDED ||
        payment.status === PaymentStatus.REJECTED
      ) {
        return {
          paymentId: payment.id,
          billerTransactionRef: row.billerTransactionRef,
          billerStatus: row.rawBillerStatus,
          internalStatus: payment.status,
          billerAmount: row.amount,
          internalAmount: payment.billAmount,
          matchResult: ReconciliationMatchResult.CRITICAL_DISCREPANCY,
          resolutionAction: amountsEqual
            ? 'SUPPORT_REVIEW_PAID_VS_FAILED_MISMATCH'
            : 'SUPPORT_REVIEW_PAID_VS_FAILED_AND_AMOUNT_MISMATCH',
          category: 'criticalDiscrepancies',
        };
      }

      // Eligible late settlement resolution: UNKNOWN (or BATCH_CSV SENT_TO_BILLER) -> COMPLETED
      const canResolveToPaid =
        payment.status === PaymentStatus.UNKNOWN ||
        (payment.status === PaymentStatus.SENT_TO_BILLER &&
          billerProtocol === BillerProtocol.BATCH_CSV);

      if (canResolveToPaid) {
        if (!amountsEqual) {
          return {
            paymentId: payment.id,
            billerTransactionRef: row.billerTransactionRef,
            billerStatus: row.rawBillerStatus,
            internalStatus: payment.status,
            billerAmount: row.amount,
            internalAmount: payment.billAmount,
            matchResult: ReconciliationMatchResult.AMOUNT_MISMATCH,
            resolutionAction: 'SUPPORT_REVIEW_AMOUNT_MISMATCH_ON_PENDING_PAYMENT',
            category: 'amountMismatches',
          };
        }

        try {
          await this.paymentsService.resolvePaymentFromReconciliation({
            paymentId: payment.id,
            outcome: 'PAID',
            externalTransactionReference: row.billerTransactionRef,
            reason: `Authoritative settlement file confirmed PAID (ref: ${row.billerTransactionRef})`,
            actor,
            ipAddress,
          });
          return {
            paymentId: payment.id,
            billerTransactionRef: row.billerTransactionRef,
            billerStatus: row.rawBillerStatus,
            internalStatus: payment.status,
            billerAmount: row.amount,
            internalAmount: payment.billAmount,
            matchResult: ReconciliationMatchResult.RECONCILED_LATE,
            resolutionAction: 'PAYMENT_SETTLED_VIA_RECONCILIATION',
            category: 'reconciledLate',
          };
        } catch (error) {
          this.logger.error(
            `Failed resolving Payment#${payment.id.toString()} to COMPLETED during reconciliation: ${error instanceof Error ? error.message : 'unknown error'}`,
          );
          return {
            paymentId: payment.id,
            billerTransactionRef: row.billerTransactionRef,
            billerStatus: row.rawBillerStatus,
            internalStatus: payment.status,
            billerAmount: row.amount,
            internalAmount: payment.billAmount,
            matchResult: ReconciliationMatchResult.CRITICAL_DISCREPANCY,
            resolutionAction: 'SUPPORT_REVIEW_LATE_SETTLEMENT_RESOLUTION_FAILED',
            category: 'criticalDiscrepancies',
          };
        }
      }

      return {
        paymentId: payment.id,
        billerTransactionRef: row.billerTransactionRef,
        billerStatus: row.rawBillerStatus,
        internalStatus: payment.status,
        billerAmount: row.amount,
        internalAmount: payment.billAmount,
        matchResult: ReconciliationMatchResult.CRITICAL_DISCREPANCY,
        resolutionAction: 'SUPPORT_REVIEW_UNEXPECTED_INTERNAL_STATUS',
        category: 'criticalDiscrepancies',
      };
    }

    if (row.normalizedStatus === 'FAILED') {
      if (
        payment.status === PaymentStatus.FAILED ||
        payment.status === PaymentStatus.REFUNDED ||
        payment.status === PaymentStatus.REJECTED
      ) {
        if (!amountsEqual) {
          return {
            paymentId: payment.id,
            billerTransactionRef: row.billerTransactionRef,
            billerStatus: row.rawBillerStatus,
            internalStatus: payment.status,
            billerAmount: row.amount,
            internalAmount: payment.billAmount,
            matchResult: ReconciliationMatchResult.AMOUNT_MISMATCH,
            resolutionAction: 'SUPPORT_REVIEW_AMOUNT_MISMATCH',
            category: 'amountMismatches',
          };
        }
        return {
          paymentId: payment.id,
          billerTransactionRef: row.billerTransactionRef,
          billerStatus: row.rawBillerStatus,
          internalStatus: payment.status,
          billerAmount: row.amount,
          internalAmount: payment.billAmount,
          matchResult: ReconciliationMatchResult.RECONCILED,
          resolutionAction: 'CONFIRMED_FAILED_MATCH',
          category: 'reconciled',
        };
      }

      if (payment.status === PaymentStatus.COMPLETED) {
        return {
          paymentId: payment.id,
          billerTransactionRef: row.billerTransactionRef,
          billerStatus: row.rawBillerStatus,
          internalStatus: payment.status,
          billerAmount: row.amount,
          internalAmount: payment.billAmount,
          matchResult: ReconciliationMatchResult.CRITICAL_DISCREPANCY,
          resolutionAction: 'SUPPORT_REVIEW_FAILED_VS_COMPLETED_MISMATCH',
          category: 'criticalDiscrepancies',
        };
      }

      const canResolveToFailed =
        payment.status === PaymentStatus.UNKNOWN ||
        (payment.status === PaymentStatus.SENT_TO_BILLER &&
          billerProtocol === BillerProtocol.BATCH_CSV);

      if (canResolveToFailed) {
        if (!amountsEqual) {
          return {
            paymentId: payment.id,
            billerTransactionRef: row.billerTransactionRef,
            billerStatus: row.rawBillerStatus,
            internalStatus: payment.status,
            billerAmount: row.amount,
            internalAmount: payment.billAmount,
            matchResult: ReconciliationMatchResult.AMOUNT_MISMATCH,
            resolutionAction: 'SUPPORT_REVIEW_AMOUNT_MISMATCH_ON_PENDING_PAYMENT',
            category: 'amountMismatches',
          };
        }

        try {
          await this.paymentsService.resolvePaymentFromReconciliation({
            paymentId: payment.id,
            outcome: 'REJECTED',
            externalTransactionReference: row.billerTransactionRef,
            reason: `Authoritative settlement file confirmed ${row.rawBillerStatus} (ref: ${row.billerTransactionRef})`,
            actor,
            ipAddress,
          });
          return {
            paymentId: payment.id,
            billerTransactionRef: row.billerTransactionRef,
            billerStatus: row.rawBillerStatus,
            internalStatus: payment.status,
            billerAmount: row.amount,
            internalAmount: payment.billAmount,
            matchResult: ReconciliationMatchResult.RECONCILED_REFUNDED,
            resolutionAction: 'PAYMENT_REFUNDED_VIA_RECONCILIATION',
            category: 'reconciledRefunded',
          };
        } catch (error) {
          this.logger.error(
            `Failed resolving Payment#${payment.id.toString()} to FAILED/REFUNDED during reconciliation: ${error instanceof Error ? error.message : 'unknown error'}`,
          );
          return {
            paymentId: payment.id,
            billerTransactionRef: row.billerTransactionRef,
            billerStatus: row.rawBillerStatus,
            internalStatus: payment.status,
            billerAmount: row.amount,
            internalAmount: payment.billAmount,
            matchResult: ReconciliationMatchResult.CRITICAL_DISCREPANCY,
            resolutionAction: 'SUPPORT_REVIEW_REFUND_RESOLUTION_FAILED',
            category: 'criticalDiscrepancies',
          };
        }
      }
    }

    // REVERSED status from biller
    if (
      (payment.status === PaymentStatus.REFUNDED ||
        payment.status === PaymentStatus.FAILED) &&
      amountsEqual
    ) {
      return {
        paymentId: payment.id,
        billerTransactionRef: row.billerTransactionRef,
        billerStatus: row.rawBillerStatus,
        internalStatus: payment.status,
        billerAmount: row.amount,
        internalAmount: payment.billAmount,
        matchResult: ReconciliationMatchResult.RECONCILED,
        resolutionAction: 'CONFIRMED_REVERSAL_MATCH',
        category: 'reconciled',
      };
    }

    return {
      paymentId: payment.id,
      billerTransactionRef: row.billerTransactionRef,
      billerStatus: row.rawBillerStatus,
      internalStatus: payment.status,
      billerAmount: row.amount,
      internalAmount: payment.billAmount,
      matchResult: ReconciliationMatchResult.CRITICAL_DISCREPANCY,
      resolutionAction: 'SUPPORT_REVIEW_BILLER_REVERSAL',
      category: 'criticalDiscrepancies',
    };
  }

  private async findExistingByChecksum(fileChecksum: string) {
    return this.prisma.settlementFile.findUnique({
      where: { fileChecksum },
      include: {
        reconciliationReport: {
          include: {
            entries: {
              orderBy: { id: 'asc' },
            },
          },
        },
      },
    });
  }

  private handleExistingSettlementFile(
    existing: NonNullable<
      Awaited<ReturnType<ReconciliationService['findExistingByChecksum']>>
    >,
    expectedBillerId: bigint,
  ): IngestSettlementFileResultDto {
    if (existing.billerId !== expectedBillerId) {
      throw new DomainException(
        DomainErrorCode.CONFLICT,
        'Settlement file checksum is already registered under a different biller',
        HttpStatus.CONFLICT,
      );
    }

    if (
      existing.status === SettlementFileStatus.PROCESSED &&
      existing.reconciliationReport
    ) {
      return {
        idempotentReplay: true,
        settlementFile: mapSettlementFileToDto(existing),
        report: mapReportToDto({
          ...existing.reconciliationReport,
          settlementFile: existing,
        }),
        entries: existing.reconciliationReport.entries.map((e) =>
          mapEntryToDto(e),
        ),
      };
    }

    throw new DomainException(
      DomainErrorCode.CONFLICT,
      `Settlement file with checksum "${existing.fileChecksum}" is already in status ${existing.status}`,
      HttpStatus.CONFLICT,
    );
  }

  async getReportByDate(
    reportDate: Date,
  ): Promise<ReconciliationReportDetailResponseDto[]> {
    const normalizedDate = new Date(
      Date.UTC(
        reportDate.getUTCFullYear(),
        reportDate.getUTCMonth(),
        reportDate.getUTCDate(),
      ),
    );

    const rows = await this.prisma.reconciliationReport.findMany({
      where: { reportDate: normalizedDate },
      include: {
        settlementFile: true,
        entries: {
          orderBy: { id: 'asc' },
        },
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    });

    return rows.map((row) => ({
      ...mapReportToDto(row),
      entries: row.entries.map((entry) => mapEntryToDto(entry)),
    }));
  }

  async listReports(
    query: ListReconciliationReportsQueryDto,
  ): Promise<PaginatedResult<ReconciliationReportResponseDto>> {
    const page = query.page ?? 1;
    const limit = query.limit ?? 20;

    const where: Prisma.ReconciliationReportWhereInput = {
      ...(query.reportDate
        ? { reportDate: parseUtcDateOrThrow(query.reportDate, 'reportDate') }
        : {}),
      ...(query.status ? { status: query.status } : {}),
      ...(query.billerId
        ? { settlementFile: { billerId: BigInt(query.billerId) } }
        : {}),
      ...(query.hasDiscrepancies === true
        ? { discrepancyRecords: { gt: 0 } }
        : query.hasDiscrepancies === false
          ? { discrepancyRecords: 0 }
          : {}),
    };

    const skip = (page - 1) * limit;
    const [rows, totalItems] = await Promise.all([
      this.prisma.reconciliationReport.findMany({
        where,
        include: { settlementFile: true },
        orderBy: [{ reportDate: 'desc' }, { id: 'desc' }],
        skip,
        take: limit,
      }),
      this.prisma.reconciliationReport.count({ where }),
    ]);

    return buildPaginatedResult(
      rows.map((row) => mapReportToDto(row)),
      totalItems,
      page,
      limit,
    );
  }

  async getReportById(
    reportId: bigint,
  ): Promise<ReconciliationReportDetailResponseDto> {
    const row = await this.prisma.reconciliationReport.findUnique({
      where: { id: reportId },
      include: {
        settlementFile: true,
        entries: {
          orderBy: { id: 'asc' },
        },
      },
    });

    if (!row) {
      throw new DomainException(
        DomainErrorCode.RESOURCE_NOT_FOUND,
        `Reconciliation report ${reportId.toString()} was not found`,
        HttpStatus.NOT_FOUND,
      );
    }

    return {
      ...mapReportToDto(row),
      entries: row.entries.map((entry) => mapEntryToDto(entry)),
    };
  }

  async listReportEntries(
    reportId: bigint,
    query: ListReconciliationEntriesQueryDto,
  ): Promise<PaginatedResult<ReconciliationEntryResponseDto>> {
    const exists = await this.prisma.reconciliationReport.findUnique({
      where: { id: reportId },
      select: { id: true },
    });
    if (!exists) {
      throw new DomainException(
        DomainErrorCode.RESOURCE_NOT_FOUND,
        `Reconciliation report ${reportId.toString()} was not found`,
        HttpStatus.NOT_FOUND,
      );
    }

    const page = query.page ?? 1;
    const limit = query.limit ?? 20;

    const where: Prisma.ReconciliationEntryWhereInput = {
      reconciliationReportId: reportId,
      ...(query.matchResult
        ? { matchResult: query.matchResult }
        : query.onlyDiscrepancies
          ? { matchResult: { in: [...DISCREPANCY_MATCH_RESULTS] } }
          : {}),
      ...(query.paymentId ? { paymentId: BigInt(query.paymentId) } : {}),
      ...(query.billerTransactionRef?.trim()
        ? { billerTransactionRef: query.billerTransactionRef.trim() }
        : {}),
    };

    const skip = (page - 1) * limit;
    const [rows, totalItems] = await Promise.all([
      this.prisma.reconciliationEntry.findMany({
        where,
        orderBy: { id: 'asc' },
        skip,
        take: limit,
      }),
      this.prisma.reconciliationEntry.count({ where }),
    ]);

    return buildPaginatedResult(
      rows.map((row) => mapEntryToDto(row)),
      totalItems,
      page,
      limit,
    );
  }

  async listDiscrepancies(
    query: ListDiscrepanciesQueryDto,
  ): Promise<PaginatedResult<ReconciliationEntryResponseDto>> {
    const page = query.page ?? 1;
    const limit = query.limit ?? 20;

    if (
      query.matchResult &&
      !DISCREPANCY_MATCH_RESULTS.includes(query.matchResult)
    ) {
      throw new DomainException(
        DomainErrorCode.VALIDATION_ERROR,
        `matchResult "${query.matchResult}" is not a discrepancy classification`,
        HttpStatus.BAD_REQUEST,
      );
    }

    const reportFilter: Prisma.ReconciliationReportWhereInput = {
      ...(query.reportDate
        ? { reportDate: parseUtcDateOrThrow(query.reportDate, 'reportDate') }
        : {}),
      ...(query.reportStatus ? { status: query.reportStatus } : {}),
      ...(query.billerId
        ? { settlementFile: { billerId: BigInt(query.billerId) } }
        : {}),
    };

    const where: Prisma.ReconciliationEntryWhereInput = {
      matchResult: query.matchResult
        ? query.matchResult
        : { in: [...DISCREPANCY_MATCH_RESULTS] },
      ...(Object.keys(reportFilter).length > 0
        ? { reconciliationReport: reportFilter }
        : {}),
    };

    const skip = (page - 1) * limit;
    const [rows, totalItems] = await Promise.all([
      this.prisma.reconciliationEntry.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip,
        take: limit,
      }),
      this.prisma.reconciliationEntry.count({ where }),
    ]);

    return buildPaginatedResult(
      rows.map((row) => mapEntryToDto(row)),
      totalItems,
      page,
      limit,
    );
  }

  async updateReportStatus(
    reportId: bigint,
    dto: UpdateReconciliationReportStatusDto,
    actor: AuthenticatedUser,
    ipAddress?: string | null,
  ): Promise<ReconciliationReportResponseDto> {
    const allowedNext: Record<
      ReconciliationReportStatus,
      readonly ReconciliationReportStatus[]
    > = {
      [ReconciliationReportStatus.GENERATED]: [
        ReconciliationReportStatus.IN_REVIEW,
        ReconciliationReportStatus.RESOLVED,
      ],
      [ReconciliationReportStatus.IN_REVIEW]: [
        ReconciliationReportStatus.RESOLVED,
      ],
      [ReconciliationReportStatus.RESOLVED]: [],
    };

    return this.prisma.runInTransaction(async (tx) => {
      const existing = await tx.reconciliationReport.findUnique({
        where: { id: reportId },
        include: { settlementFile: true },
      });

      if (!existing) {
        throw new DomainException(
          DomainErrorCode.RESOURCE_NOT_FOUND,
          `Reconciliation report ${reportId.toString()} was not found`,
          HttpStatus.NOT_FOUND,
        );
      }

      if (!allowedNext[existing.status].includes(dto.status)) {
        throw new DomainException(
          DomainErrorCode.INVALID_STATE_TRANSITION,
          `Cannot transition reconciliation report from ${existing.status} to ${dto.status}`,
          HttpStatus.CONFLICT,
        );
      }

      const updated = await tx.reconciliationReport.update({
        where: { id: reportId },
        data: { status: dto.status },
        include: { settlementFile: true },
      });

      const { actorType, actorUserId } = mapActor(actor);
      await recordFinancialAudit(
        this.auditService,
        {
          actorUserId,
          actorType,
          action: 'RECONCILIATION_REPORT_STATUS_UPDATED',
          entityType: 'ReconciliationReport',
          entityId: reportId,
          beforeState: { status: existing.status },
          afterState: { status: updated.status },
          rationale:
            dto.rationale?.trim() ??
            `Reconciliation report transitioned from ${existing.status} to ${updated.status}`,
          ipAddress: ipAddress ?? null,
        },
        tx,
      );

      return mapReportToDto(updated);
    });
  }
}
