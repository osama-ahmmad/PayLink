import {
  HttpStatus,
  Inject,
  Injectable,
  Logger,
  Optional,
} from '@nestjs/common';
import {
  ActorType,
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
  type PaginatedResult,
} from '../../../common/types/shared-contracts.interface.js';
import { toMoneyString } from '../../../common/utils/serialization.util.js';
import { Prisma } from '../../../generated/prisma/client.js';
import { PrismaService } from '../../../prisma/prisma.service.js';
import { BillersService } from '../../biller-management/billers/billers.service.js';
import { PaymentsService } from '../../payment-processing/payments/payments.service.js';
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
  SettlementFileResponseDto,
  UpdateReconciliationReportStatusDto,
} from './dto/reconciliation.dto.js';
import {
  buildPaymentLookupIndex,
  buildReconciliationSummary,
  classifyMatchedSettlementRecord,
  classifyMissingInternalPayments,
  DISCREPANCY_MATCH_RESULTS,
  matchSettlementRecordToPayment,
  normalizeMatchingKey,
  type ClassifiedReconciliationEntry,
} from './engine/reconciliation-matcher.util.js';
import { OutboxOnlyReconciliationEventPublisher } from './events/outbox-reconciliation-event.publisher.js';
import {
  SETTLEMENT_FILE_STORAGE,
  type SettlementFileStoragePort,
} from './interfaces/reconciliation-contracts.interface.js';
import {
  RECONCILIATION_EVENT_PUBLISHER,
  RECONCILIATION_EVENT_TYPES,
  type ReconciliationDiscrepancyDetectedEvent,
  type ReconciliationEventPublisher,
  type ReconciliationReportGeneratedEvent,
} from './interfaces/reconciliation-events.interface.js';
import {
  NetCoSettlementParser,
  parseStrictUtcCalendarDate,
  resolveAndVerifyFileChecksum,
  SettlementParserRegistry,
  StandardBillerSettlementCsvParser,
  validateSafeSettlementMetadata,
} from './parsers/settlement-csv.parser.js';
import { LocalSettlementFileStorage } from './storage/local-settlement-file.storage.js';

function isUniqueConstraintError(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    (error as { code?: unknown }).code === 'P2002'
  );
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
 * Settlement & daily reconciliation orchestrator (FR-26, US-27, UC-07, Hard Case #7).
 *
 * Owns: `settlement_files`, `reconciliation_reports`, `reconciliation_entries`.
 * Delegates provider parsing to `SettlementParserRegistry`, matching and
 * classification to pure engine utilities, file reading to `SettlementFileStoragePort`,
 * and all payment reads/resolutions to `PaymentsService` public contracts.
 */
@Injectable()
export class ReconciliationService {
  private readonly logger = new Logger(ReconciliationService.name);
  private readonly parserRegistry: SettlementParserRegistry;
  private readonly fileStorage: SettlementFileStoragePort;
  private readonly eventPublisher: ReconciliationEventPublisher;

  constructor(
    private readonly prisma: PrismaService,
    private readonly billersService: BillersService,
    private readonly paymentsService: PaymentsService,
    private readonly auditService: AuditService,
    private readonly notificationsService: NotificationsService,
    @Optional() parserRegistry?: SettlementParserRegistry,
    @Optional()
    @Inject(SETTLEMENT_FILE_STORAGE)
    fileStorage?: SettlementFileStoragePort,
    @Optional()
    @Inject(RECONCILIATION_EVENT_PUBLISHER)
    eventPublisher?: ReconciliationEventPublisher,
  ) {
    this.parserRegistry =
      parserRegistry ??
      new SettlementParserRegistry(
        new NetCoSettlementParser(),
        new StandardBillerSettlementCsvParser(),
      );
    this.fileStorage = fileStorage ?? new LocalSettlementFileStorage();
    this.eventPublisher =
      eventPublisher ?? new OutboxOnlyReconciliationEventPublisher();
  }

  async ingestAndReconcile(
    dto: IngestSettlementFileDto,
    actor?: AuthenticatedUser,
    ipAddress?: string | null,
  ): Promise<IngestSettlementFileResultDto> {
    const billerId = BigInt(dto.billerId);
    const businessDate = parseStrictUtcCalendarDate(
      dto.businessDate,
      'businessDate',
    );
    const { fileName, storageKey } = validateSafeSettlementMetadata(
      dto.fileName,
      dto.storageKey,
    );

    const rawContent =
      dto.csvContent !== undefined
        ? dto.csvContent
        : await this.fileStorage.readSettlementFile(storageKey);

    if (typeof rawContent !== 'string' || rawContent.trim().length === 0) {
      throw new DomainException(
        DomainErrorCode.VALIDATION_ERROR,
        'Settlement file content must not be empty',
        HttpStatus.BAD_REQUEST,
      );
    }

    const fileChecksum = resolveAndVerifyFileChecksum(
      rawContent,
      dto.fileChecksum,
    );

    // 1. Resolve biller via BillersService public contract
    const biller = await this.billersService.findById(billerId);
    if (!biller) {
      throw new DomainException(
        DomainErrorCode.RESOURCE_NOT_FOUND,
        `Biller ${billerId.toString()} was not found`,
        HttpStatus.NOT_FOUND,
      );
    }

    // 2. Parse & validate ENTIRE file at the provider boundary BEFORE touching DB or payments
    const parser = this.parserRegistry.resolveParser({
      billerCode: biller.code,
      protocol: biller.protocol,
    });
    const parsedRecords = parser.parse(rawContent);

    // 3. Duplicate-file protection via unique settlement_files.file_checksum
    const existing = await this.findExistingByChecksum(fileChecksum);
    let settlementFileId: bigint;

    if (existing) {
      const replay = this.tryBuildReplayOrThrow(existing, billerId);
      if (replay) {
        return replay;
      }
      // Retry path for a previously FAILED settlement file that never produced a report
      const reclaimed = await this.prisma.settlementFile.update({
        where: { id: existing.id },
        data: {
          fileName,
          storageKey,
          businessDate,
          status: SettlementFileStatus.PROCESSING,
          recordCount: parsedRecords.length,
        },
      });
      settlementFileId = reclaimed.id;
    } else {
      try {
        const claimed = await this.prisma.settlementFile.create({
          data: {
            billerId,
            fileName,
            fileChecksum,
            businessDate,
            storageKey,
            status: SettlementFileStatus.PROCESSING,
            recordCount: parsedRecords.length,
          },
        });
        settlementFileId = claimed.id;
      } catch (error) {
        if (isUniqueConstraintError(error)) {
          const concurrent = await this.findExistingByChecksum(fileChecksum);
          if (concurrent) {
            const replay = this.tryBuildReplayOrThrow(concurrent, billerId);
            if (replay) {
              return replay;
            }
          }
        }
        throw error;
      }
    }

    try {
      // 4. Load biller-scoped payments through PaymentsService public contract
      const candidatePayments =
        await this.paymentsService.findPaymentsForReconciliation({
          billerId,
          businessDate,
          paymentReferences: parsedRecords
            .map((r) => r.paymentReference)
            .filter((ref): ref is string => ref !== null),
          externalTransactionReferences: parsedRecords.map(
            (r) => r.billerTransactionRef,
          ),
        });

      const paymentIndex = buildPaymentLookupIndex(candidatePayments);
      const classifiedEntries: ClassifiedReconciliationEntry[] = [];
      const seenRowKeys = new Set<string>();
      const matchedPaymentIds = new Set<bigint>();

      for (const record of parsedRecords) {
        const dedupeKey = normalizeMatchingKey(
          record.paymentReference ?? record.billerTransactionRef,
        );
        const { payment, ambiguousExternalRef } =
          matchSettlementRecordToPayment(record, paymentIndex);

        if (seenRowKeys.has(dedupeKey)) {
          classifiedEntries.push({
            paymentId: payment?.id ?? null,
            billerTransactionRef: record.billerTransactionRef,
            billerStatus: record.rawBillerStatus,
            internalStatus: payment?.status ?? null,
            billerAmount: record.amount,
            internalAmount: payment?.billAmount ?? null,
            matchResult: ReconciliationMatchResult.CRITICAL_DISCREPANCY,
            resolutionAction: 'SUPPORT_REVIEW_DUPLICATE_SETTLEMENT_ROW',
            category: 'duplicateRows',
          });
          continue;
        }
        seenRowKeys.add(dedupeKey);

        if (ambiguousExternalRef) {
          classifiedEntries.push({
            paymentId: null,
            billerTransactionRef: record.billerTransactionRef,
            billerStatus: record.rawBillerStatus,
            internalStatus: null,
            billerAmount: record.amount,
            internalAmount: null,
            matchResult: ReconciliationMatchResult.CRITICAL_DISCREPANCY,
            resolutionAction: 'SUPPORT_REVIEW_AMBIGUOUS_EXTERNAL_REFERENCE',
            category: 'criticalDiscrepancies',
          });
          continue;
        }

        if (!payment) {
          classifiedEntries.push({
            paymentId: null,
            billerTransactionRef: record.billerTransactionRef,
            billerStatus: record.rawBillerStatus,
            internalStatus: null,
            billerAmount: record.amount,
            internalAmount: null,
            matchResult: ReconciliationMatchResult.CRITICAL_DISCREPANCY,
            resolutionAction: 'SUPPORT_REVIEW_UNEXPECTED_SETTLEMENT_RECORD',
            category: 'unexpectedRecords',
          });
          continue;
        }

        matchedPaymentIds.add(payment.id);
        const classification = classifyMatchedSettlementRecord(
          record,
          payment,
          biller.protocol,
        );

        if (classification.resolutionDirective) {
          try {
            await this.paymentsService.resolvePaymentFromReconciliation({
              ...classification.resolutionDirective,
              actor,
              ipAddress,
            });
            classifiedEntries.push(classification.entry);
          } catch (resolutionError) {
            this.logger.error(
              `Failed resolving Payment#${payment.id.toString()} via PaymentsService during reconciliation: ${resolutionError instanceof Error ? resolutionError.message : 'unknown error'}`,
            );
            classifiedEntries.push({
              ...classification.entry,
              matchResult: ReconciliationMatchResult.CRITICAL_DISCREPANCY,
              resolutionAction:
                classification.resolutionDirective.outcome === 'PAID'
                  ? 'SUPPORT_REVIEW_LATE_SETTLEMENT_RESOLUTION_FAILED'
                  : 'SUPPORT_REVIEW_REFUND_RESOLUTION_FAILED',
              category: 'criticalDiscrepancies',
            });
          }
        } else {
          classifiedEntries.push(classification.entry);
        }
      }

      // 5. Flag internal COMPLETED / UNKNOWN / BATCH SENT_TO_BILLER payments omitted from file
      //    (Safety: never auto-refund UNKNOWN solely because settlement has not arrived)
      classifiedEntries.push(
        ...classifyMissingInternalPayments(
          candidatePayments,
          matchedPaymentIds,
          biller.protocol,
        ),
      );

      // 6. Compute exact-decimal totals & breakdown summary
      const { totalRecords, matchedRecords, discrepancyRecords, summaryJson } =
        buildReconciliationSummary(classifiedEntries, {
          billerId: biller.id,
          billerCode: biller.code,
          businessDate,
          fileName,
          fileChecksum,
        });

      const { actorType, actorUserId } = mapActor(actor);

      // 7. Commit SettlementFile (PROCESSED), ReconciliationReport, all Entries,
      //    immutable AuditLogs, and transactional OutboxEvents atomically
      const persisted = await this.prisma.runInTransaction(async (tx) => {
        const processedAt = new Date();
        const updatedFile = await tx.settlementFile.update({
          where: { id: settlementFileId },
          data: {
            status: SettlementFileStatus.PROCESSED,
            recordCount: parsedRecords.length,
            processedAt,
          },
        });

        const report = await tx.reconciliationReport.create({
          data: {
            settlementFileId: updatedFile.id,
            reportDate: businessDate,
            totalRecords,
            matchedRecords,
            discrepancyRecords,
            status: ReconciliationReportStatus.GENERATED,
            summaryJson: summaryJson as unknown as Prisma.InputJsonValue,
          },
        });

        const createdEntries =
          classifiedEntries.length > 0
            ? await tx.reconciliationEntry.createManyAndReturn({
                data: classifiedEntries.map((entry) => ({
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
              parserName: parser.parserName,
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

        const reportGeneratedEvent: ReconciliationReportGeneratedEvent = {
          eventType: RECONCILIATION_EVENT_TYPES.REPORT_GENERATED,
          reportId: report.id.toString(),
          settlementFileId: updatedFile.id.toString(),
          billerId: biller.id.toString(),
          billerCode: biller.code,
          reportDate: summaryJson.businessDate,
          totalRecords: report.totalRecords,
          matchedRecords: report.matchedRecords,
          discrepancyRecords: report.discrepancyRecords,
          status: report.status,
        };

        await tx.outboxEvent.create({
          data: {
            aggregateType: 'ReconciliationReport',
            aggregateId: report.id,
            eventType: reportGeneratedEvent.eventType,
            payload: reportGeneratedEvent as unknown as Prisma.InputJsonValue,
            status: OutboxEventStatus.PENDING,
          },
        });

        let discrepancyEvent: ReconciliationDiscrepancyDetectedEvent | null =
          null;
        if (discrepancyRecords > 0) {
          discrepancyEvent = {
            eventType: RECONCILIATION_EVENT_TYPES.DISCREPANCY_DETECTED,
            reportId: report.id.toString(),
            billerId: biller.id.toString(),
            billerCode: biller.code,
            reportDate: summaryJson.businessDate,
            discrepancyRecords,
            criticalDiscrepancyCount:
              summaryJson.breakdown.criticalDiscrepancies +
              summaryJson.breakdown.duplicateRows +
              summaryJson.breakdown.unexpectedRecords +
              summaryJson.breakdown.unknownStatusRows,
            amountMismatchCount: summaryJson.breakdown.amountMismatches,
            missingInBillerCount: summaryJson.breakdown.missingInBiller,
          };

          await tx.outboxEvent.create({
            data: {
              aggregateType: 'ReconciliationReport',
              aggregateId: report.id,
              eventType: discrepancyEvent.eventType,
              payload: discrepancyEvent as unknown as Prisma.InputJsonValue,
              status: OutboxEventStatus.PENDING,
            },
          });
        }

        return {
          updatedFile,
          report,
          createdEntries,
          reportGeneratedEvent,
          discrepancyEvent,
        };
      });

      // 8. Best-effort post-commit broker publish & Support alert (never fails committed report)
      await this.publishPostCommitEventSafely(persisted.reportGeneratedEvent);
      if (persisted.discrepancyEvent) {
        await this.publishPostCommitEventSafely(persisted.discrepancyEvent);
      }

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
        entries: persisted.createdEntries.map((entry) => mapEntryToDto(entry)),
      };
    } catch (error) {
      try {
        await this.prisma.settlementFile.update({
          where: { id: settlementFileId },
          data: { status: SettlementFileStatus.FAILED },
        });
      } catch (markFailedError) {
        this.logger.error(
          `Failed marking settlement_files#${settlementFileId.toString()} as FAILED: ${markFailedError instanceof Error ? markFailedError.message : 'unknown error'}`,
        );
      }
      throw error;
    }
  }

  private async publishPostCommitEventSafely(
    event:
      | ReconciliationReportGeneratedEvent
      | ReconciliationDiscrepancyDetectedEvent,
  ): Promise<void> {
    try {
      await this.eventPublisher.publish(event);
    } catch (error) {
      this.logger.warn(
        `Post-commit broker publish failed for ${event.eventType} (report#${event.reportId}); durable outbox_events row preserved: ${error instanceof Error ? error.message : 'unknown error'}`,
      );
    }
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

  private tryBuildReplayOrThrow(
    existing: NonNullable<
      Awaited<ReturnType<ReconciliationService['findExistingByChecksum']>>
    >,
    expectedBillerId: bigint,
  ): IngestSettlementFileResultDto | null {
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
        entries: existing.reconciliationReport.entries.map((entry) =>
          mapEntryToDto(entry),
        ),
      };
    }

    if (
      existing.status === SettlementFileStatus.FAILED &&
      existing.reconciliationReport === null
    ) {
      return null;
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
        ? {
            reportDate: parseStrictUtcCalendarDate(
              query.reportDate,
              'reportDate',
            ),
          }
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
        ? {
            reportDate: parseStrictUtcCalendarDate(
              query.reportDate,
              'reportDate',
            ),
          }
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
