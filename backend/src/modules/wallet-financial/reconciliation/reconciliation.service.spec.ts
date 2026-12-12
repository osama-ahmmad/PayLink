import { createHash } from 'node:crypto';
import { HttpStatus } from '@nestjs/common';
import { vi } from 'vitest';
import {
  ActorType,
  BillerProtocol,
  BillerStatus,
  PaymentStatus,
  ReconciliationMatchResult,
  ReconciliationReportStatus,
  SettlementFileStatus,
  UserRole,
} from '../../../common/enums/domain.enums.js';
import { DomainErrorCode } from '../../../common/exceptions/domain.exception.js';
import type { AuthenticatedUser } from '../../../common/types/authenticated-user.interface.js';
import { Prisma } from '../../../generated/prisma/client.js';
import type { PrismaService } from '../../../prisma/prisma.service.js';
import type { BillersService } from '../../biller-management/billers/billers.service.js';
import type { PaymentsService } from '../../payment-processing/payments/payments.service.js';
import type { AuditService } from '../../supporting/audit/audit.service.js';
import type { NotificationsService } from '../../supporting/notifications/notifications.service.js';
import { ReconciliationService } from './reconciliation.service.js';

function sha256(content: string): string {
  return createHash('sha256').update(content, 'utf8').digest('hex');
}

function makeSupportActor(): AuthenticatedUser {
  return {
    userId: 77n,
    role: UserRole.SUPPORT,
    phoneNumber: '01000000077',
    email: 'support@paylink.local',
  };
}

function makeBiller(overrides: Record<string, unknown> = {}) {
  return {
    id: 10n,
    code: 'ELECTROCO',
    name: 'ElectroCo Electricity',
    category: 'ELECTRICITY',
    protocol: BillerProtocol.REST_SYNC,
    status: BillerStatus.ACTIVE,
    endpointConfig: {},
    serviceSchemas: [],
    createdAt: new Date('2026-12-01T00:00:00.000Z'),
    updatedAt: new Date('2026-12-01T00:00:00.000Z'),
    ...overrides,
  };
}

function makePaymentSnapshot(overrides: Record<string, unknown> = {}) {
  return {
    id: 501n,
    billerId: 10n,
    paymentReference: 'PAY-20261212-0001',
    billReference: 'MTR-00123456',
    externalTransactionReference: 'EC-TX-PAY-20261212-0001',
    billAmount: '350.00',
    serviceFee: '2.50',
    totalAmount: '352.50',
    status: PaymentStatus.FAILED,
    createdAt: new Date('2026-12-12T08:00:00.000Z'),
    completedAt: null,
    ...overrides,
  };
}

function createHarness() {
  let nextFileId = 100n;
  let nextReportId = 200n;
  let nextEntryId = 300n;

  const settlementFiles = new Map<string, Record<string, unknown>>();
  const reports = new Map<bigint, Record<string, unknown>>();
  const entries: Array<Record<string, unknown>> = [];
  const outboxEvents: Array<Record<string, unknown>> = [];

  const dbOps = {
    settlementFile: {
      findUnique: vi.fn(async ({ where }: { where: { fileChecksum?: string; id?: bigint } }) => {
        if (where.fileChecksum) {
          const found = settlementFiles.get(where.fileChecksum);
          if (!found) return null;
          const report = [...reports.values()].find(
            (r) => r.settlementFileId === found.id,
          );
          return {
            ...found,
            reconciliationReport: report
              ? {
                  ...report,
                  entries: entries.filter(
                    (e) => e.reconciliationReportId === report.id,
                  ),
                }
              : null,
          };
        }
        return null;
      }),
      create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
        const checksum = String(data.fileChecksum);
        if (settlementFiles.has(checksum)) {
          throw Object.assign(new Error('Unique constraint failed'), {
            code: 'P2002',
          });
        }
        const now = new Date();
        const row = {
          id: nextFileId++,
          recordCount: 0,
          receivedAt: now,
          processedAt: null,
          createdAt: now,
          updatedAt: now,
          ...data,
        };
        settlementFiles.set(checksum, row);
        return row;
      }),
      update: vi.fn(
        async ({
          where,
          data,
        }: {
          where: { id: bigint };
          data: Record<string, unknown>;
        }) => {
          for (const [key, val] of settlementFiles.entries()) {
            if (val.id === where.id) {
              const updated = { ...val, ...data, updatedAt: new Date() };
              settlementFiles.set(key, updated);
              return updated;
            }
          }
          throw new Error('SettlementFile not found');
        },
      ),
    },
    reconciliationReport: {
      create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
        const now = new Date();
        const row = {
          id: nextReportId++,
          status: ReconciliationReportStatus.GENERATED,
          createdAt: now,
          updatedAt: now,
          ...data,
        };
        reports.set(row.id as bigint, row);
        return row;
      }),
      findMany: vi.fn(async ({ where }: { where?: Record<string, unknown> } = {}) => {
        const all = [...reports.values()].filter((r) => {
          if (where?.reportDate instanceof Date) {
            return (
              (r.reportDate as Date).toISOString().slice(0, 10) ===
              where.reportDate.toISOString().slice(0, 10)
            );
          }
          return true;
        });
        return all.map((r) => {
          const file = [...settlementFiles.values()].find(
            (f) => f.id === r.settlementFileId,
          );
          return {
            ...r,
            settlementFile: file ?? null,
            entries: entries.filter((e) => e.reconciliationReportId === r.id),
          };
        });
      }),
      findUnique: vi.fn(async ({ where }: { where: { id: bigint } }) => {
        const report = reports.get(where.id);
        if (!report) return null;
        const file = [...settlementFiles.values()].find(
          (f) => f.id === report.settlementFileId,
        );
        return {
          ...report,
          settlementFile: file ?? null,
          entries: entries.filter((e) => e.reconciliationReportId === report.id),
        };
      }),
      count: vi.fn(async () => reports.size),
      update: vi.fn(
        async ({
          where,
          data,
        }: {
          where: { id: bigint };
          data: Record<string, unknown>;
        }) => {
          const existing = reports.get(where.id);
          if (!existing) throw new Error('Report not found');
          const updated = { ...existing, ...data, updatedAt: new Date() };
          reports.set(where.id, updated);
          return updated;
        },
      ),
    },
    reconciliationEntry: {
      create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
        const now = new Date();
        const row = {
          id: nextEntryId++,
          paymentId: null,
          internalStatus: null,
          internalAmount: null,
          resolutionAction: null,
          createdAt: now,
          updatedAt: now,
          ...data,
        };
        entries.push(row);
        return row;
      }),
      createManyAndReturn: vi.fn(
        async ({ data }: { data: Array<Record<string, unknown>> }) => {
          const created = data.map((item) => {
            const now = new Date();
            const row = {
              id: nextEntryId++,
              paymentId: null,
              internalStatus: null,
              internalAmount: null,
              resolutionAction: null,
              createdAt: now,
              updatedAt: now,
              ...item,
              billerAmount: new Prisma.Decimal(item.billerAmount as Prisma.Decimal.Value),
              internalAmount:
                item.internalAmount !== undefined && item.internalAmount !== null
                  ? new Prisma.Decimal(item.internalAmount as Prisma.Decimal.Value)
                  : null,
            };
            entries.push(row);
            return row;
          });
          return created;
        },
      ),
      findMany: vi.fn(async () => entries),
      count: vi.fn(async () => entries.length),
    },
    outboxEvent: {
      create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
        const row = { id: BigInt(outboxEvents.length + 1), ...data };
        outboxEvents.push(row);
        return row;
      }),
    },
  };

  const prismaMock = {
    ...dbOps,
    runInTransaction: vi.fn(async <T>(fn: (tx: typeof dbOps) => Promise<T>) =>
      fn(dbOps),
    ),
  };

  const billersServiceMock = {
    findById: vi.fn(async () => makeBiller()),
  };

  const paymentsServiceMock = {
    findPaymentsForReconciliation: vi.fn(async () => [] as ReturnType<typeof makePaymentSnapshot>[]),
    resolvePaymentFromReconciliation: vi.fn(async () => ({
      id: 501n,
      status: PaymentStatus.COMPLETED,
    })),
  };

  const auditServiceMock = {
    record: vi.fn(async () => undefined),
  };

  const notificationsServiceMock = {
    enqueueNotification: vi.fn(async () => undefined),
  };

  const service = new ReconciliationService(
    prismaMock as unknown as PrismaService,
    billersServiceMock as unknown as BillersService,
    paymentsServiceMock as unknown as PaymentsService,
    auditServiceMock as unknown as AuditService,
    notificationsServiceMock as unknown as NotificationsService,
  );

  return {
    service,
    prismaMock,
    billersServiceMock,
    paymentsServiceMock,
    auditServiceMock,
    notificationsServiceMock,
    settlementFiles,
    reports,
    entries,
    outboxEvents,
  };
}

describe('ReconciliationService (TDD — Hard Case #7 & Settlement Ingestion)', () => {
  it('Hard Case #7: flags a settlement row marked PAID when PayLink payment is FAILED as CRITICAL_DISCREPANCY without modifying payment state or issuing a refund', async () => {
    const harness = createHarness();
    const failedPayment = makePaymentSnapshot({
      id: 501n,
      paymentReference: 'PAY-20261212-HC7',
      externalTransactionReference: 'EC-TX-HC7',
      billAmount: '350.00',
      status: PaymentStatus.FAILED,
    });
    harness.paymentsServiceMock.findPaymentsForReconciliation.mockResolvedValueOnce(
      [failedPayment],
    );

    const csvContent = [
      'payment_reference,external_transaction_reference,bill_reference,amount,currency,status',
      'PAY-20261212-HC7,EC-TX-HC7,MTR-00123456,350.00,EGP,PAID',
    ].join('\n');

    const result = (await harness.service.ingestAndReconcile(
      {
        billerId: '10',
        fileName: 'electroco-2026-12-12.csv',
        fileChecksum: sha256(csvContent),
        businessDate: '2026-12-12',
        storageKey: 'settlements/electroco/2026-12-12.csv',
        csvContent,
      } as never,
      makeSupportActor(),
    )) as {
      idempotentReplay: boolean;
      settlementFile: { status: SettlementFileStatus; recordCount: number };
      report: {
        totalRecords: number;
        matchedRecords: number;
        discrepancyRecords: number;
        status: ReconciliationReportStatus;
      };
      entries: Array<{
        paymentId: bigint | null;
        billerTransactionRef: string;
        billerStatus: string;
        internalStatus: PaymentStatus | null;
        billerAmount: string;
        internalAmount: string | null;
        matchResult: ReconciliationMatchResult;
        resolutionAction: string | null;
      }>;
    };

    expect(result.idempotentReplay).toBe(false);
    expect(result.settlementFile.status).toBe(SettlementFileStatus.PROCESSED);
    expect(result.settlementFile.recordCount).toBe(1);
    expect(result.report.totalRecords).toBe(1);
    expect(result.report.matchedRecords).toBe(0);
    expect(result.report.discrepancyRecords).toBe(1);
    expect(result.report.status).toBe(ReconciliationReportStatus.GENERATED);

    expect(result.entries).toHaveLength(1);
    expect(result.entries[0]).toMatchObject({
      paymentId: 501n,
      billerTransactionRef: 'EC-TX-HC7',
      billerStatus: 'PAID',
      internalStatus: PaymentStatus.FAILED,
      billerAmount: '350.00',
      internalAmount: '350.00',
      matchResult: ReconciliationMatchResult.CRITICAL_DISCREPANCY,
    });
    expect(result.entries[0].resolutionAction).toContain('SUPPORT_REVIEW');

    // CRITICAL: Must NOT silently overwrite FAILED payment state or trigger a refund
    expect(
      harness.paymentsServiceMock.resolvePaymentFromReconciliation,
    ).not.toHaveBeenCalled();

    // Must persist audit trail and transactional discrepancy outbox event
    expect(harness.auditServiceMock.record).toHaveBeenCalledWith(
      expect.objectContaining({
        entityType: 'ReconciliationReport',
        action: 'RECONCILIATION_REPORT_GENERATED',
        actorType: ActorType.SUPPORT,
      }),
      expect.anything(),
    );
    expect(
      harness.outboxEvents.some(
        (ev) => ev.eventType === 'reconciliation.discrepancy.detected',
      ),
    ).toBe(true);
  });

  it('flags PAID settlement row against REFUNDED internal payment as CRITICAL_DISCREPANCY without altering payment state', async () => {
    const harness = createHarness();
    harness.paymentsServiceMock.findPaymentsForReconciliation.mockResolvedValueOnce(
      [
        makePaymentSnapshot({
          id: 502n,
          paymentReference: 'PAY-20261212-REF',
          externalTransactionReference: 'EC-TX-REF',
          billAmount: '125.75',
          status: PaymentStatus.REFUNDED,
        }),
      ],
    );

    const csvContent = [
      'payment_reference,external_transaction_reference,amount,status',
      'PAY-20261212-REF,EC-TX-REF,125.75,PAID',
    ].join('\n');

    const result = (await harness.service.ingestAndReconcile({
      billerId: '10',
      fileName: 'electroco-ref.csv',
      fileChecksum: sha256(csvContent),
      businessDate: '2026-12-12',
      storageKey: 'settlements/electroco/ref.csv',
      csvContent,
    } as never)) as {
      report: { discrepancyRecords: number; matchedRecords: number };
      entries: Array<{
        matchResult: ReconciliationMatchResult;
        internalStatus: PaymentStatus | null;
      }>;
    };

    expect(result.report.discrepancyRecords).toBe(1);
    expect(result.report.matchedRecords).toBe(0);
    expect(result.entries[0].matchResult).toBe(
      ReconciliationMatchResult.CRITICAL_DISCREPANCY,
    );
    expect(result.entries[0].internalStatus).toBe(PaymentStatus.REFUNDED);
    expect(
      harness.paymentsServiceMock.resolvePaymentFromReconciliation,
    ).not.toHaveBeenCalled();
  });

  it('reconciles exact PAID vs COMPLETED matches and flags exact piaster AMOUNT_MISMATCH', async () => {
    const harness = createHarness();
    harness.paymentsServiceMock.findPaymentsForReconciliation.mockResolvedValueOnce(
      [
        makePaymentSnapshot({
          id: 601n,
          paymentReference: 'PAY-MATCH-1',
          externalTransactionReference: 'EC-MATCH-1',
          billAmount: '350.00',
          status: PaymentStatus.COMPLETED,
        }),
        makePaymentSnapshot({
          id: 602n,
          paymentReference: 'PAY-AMT-2',
          externalTransactionReference: 'EC-AMT-2',
          billAmount: '350.00',
          status: PaymentStatus.COMPLETED,
        }),
      ],
    );

    const csvContent = [
      'payment_reference,external_transaction_reference,amount,status',
      'PAY-MATCH-1,EC-MATCH-1,350.00,PAID',
      'PAY-AMT-2,EC-AMT-2,350.01,PAID',
    ].join('\n');

    const result = (await harness.service.ingestAndReconcile({
      billerId: '10',
      fileName: 'electroco-mix.csv',
      fileChecksum: sha256(csvContent),
      businessDate: '2026-12-12',
      storageKey: 'settlements/electroco/mix.csv',
      csvContent,
    } as never)) as {
      report: {
        totalRecords: number;
        matchedRecords: number;
        discrepancyRecords: number;
      };
      entries: Array<{
        paymentId: bigint | null;
        matchResult: ReconciliationMatchResult;
        billerAmount: string;
        internalAmount: string | null;
      }>;
    };

    expect(result.report.totalRecords).toBe(2);
    expect(result.report.matchedRecords).toBe(1);
    expect(result.report.discrepancyRecords).toBe(1);
    expect(result.entries[0]).toMatchObject({
      paymentId: 601n,
      matchResult: ReconciliationMatchResult.RECONCILED,
      billerAmount: '350.00',
      internalAmount: '350.00',
    });
    expect(result.entries[1]).toMatchObject({
      paymentId: 602n,
      matchResult: ReconciliationMatchResult.AMOUNT_MISMATCH,
      billerAmount: '350.01',
      internalAmount: '350.00',
    });
  });

  it('resolves UNKNOWN payment confirmed PAID through PaymentsService public contract, and NEVER automatically refunds UNKNOWN missing from settlement file', async () => {
    const harness = createHarness();
    harness.paymentsServiceMock.findPaymentsForReconciliation.mockResolvedValueOnce(
      [
        makePaymentSnapshot({
          id: 701n,
          paymentReference: 'PAY-UNK-PAID',
          externalTransactionReference: null,
          billAmount: '200.00',
          status: PaymentStatus.UNKNOWN,
        }),
        makePaymentSnapshot({
          id: 702n,
          paymentReference: 'PAY-UNK-MISSING',
          externalTransactionReference: null,
          billAmount: '150.00',
          status: PaymentStatus.UNKNOWN,
        }),
      ],
    );

    const csvContent = [
      'payment_reference,external_transaction_reference,amount,status',
      'PAY-UNK-PAID,EC-LATE-701,200.00,PAID',
    ].join('\n');

    const result = (await harness.service.ingestAndReconcile({
      billerId: '10',
      fileName: 'electroco-unknown.csv',
      fileChecksum: sha256(csvContent),
      businessDate: '2026-12-12',
      storageKey: 'settlements/electroco/unknown.csv',
      csvContent,
    } as never)) as {
      report: {
        totalRecords: number;
        matchedRecords: number;
        discrepancyRecords: number;
      };
      entries: Array<{
        paymentId: bigint | null;
        matchResult: ReconciliationMatchResult;
        resolutionAction: string | null;
      }>;
    };

    expect(
      harness.paymentsServiceMock.resolvePaymentFromReconciliation,
    ).toHaveBeenCalledTimes(1);
    expect(
      harness.paymentsServiceMock.resolvePaymentFromReconciliation,
    ).toHaveBeenCalledWith(
      expect.objectContaining({
        paymentId: 701n,
        outcome: 'PAID',
        externalTransactionReference: 'EC-LATE-701',
      }),
    );

    const lateEntry = result.entries.find((e) => e.paymentId === 701n);
    const missingUnknownEntry = result.entries.find((e) => e.paymentId === 702n);

    expect(lateEntry?.matchResult).toBe(
      ReconciliationMatchResult.RECONCILED_LATE,
    );
    expect(missingUnknownEntry?.matchResult).toBe(
      ReconciliationMatchResult.MISSING_IN_BILLER,
    );
    expect(missingUnknownEntry?.resolutionAction).toBe(
      'AWAITING_BILLER_CONFIRMATION_NO_AUTO_REFUND',
    );
    expect(result.report.matchedRecords).toBe(1);
    expect(result.report.discrepancyRecords).toBe(1);
  });

  it('prevents duplicate file reprocessing by returning idempotentReplay on matching fileChecksum without creating duplicate reports or entries', async () => {
    const harness = createHarness();
    harness.paymentsServiceMock.findPaymentsForReconciliation.mockResolvedValue([
      makePaymentSnapshot({
        id: 801n,
        paymentReference: 'PAY-DUP-FILE',
        externalTransactionReference: 'EC-DUP-FILE',
        billAmount: '100.00',
        status: PaymentStatus.COMPLETED,
      }),
    ]);

    const csvContent = [
      'payment_reference,external_transaction_reference,amount,status',
      'PAY-DUP-FILE,EC-DUP-FILE,100.00,PAID',
    ].join('\n');

    const dto = {
      billerId: '10',
      fileName: 'electroco-dup.csv',
      fileChecksum: sha256(csvContent),
      businessDate: '2026-12-12',
      storageKey: 'settlements/electroco/dup.csv',
      csvContent,
    };

    const first = (await harness.service.ingestAndReconcile(
      dto as never,
    )) as { idempotentReplay: boolean; report: { id: bigint } };
    const second = (await harness.service.ingestAndReconcile(
      dto as never,
    )) as { idempotentReplay: boolean; report: { id: bigint } };

    expect(first.idempotentReplay).toBe(false);
    expect(second.idempotentReplay).toBe(true);
    expect(second.report.id).toBe(first.report.id);
    expect(harness.reports.size).toBe(1);
    expect(harness.entries).toHaveLength(1);
  });

  it('rejects malformed CSV or unsafe file metadata without creating any partial report or entries', async () => {
    const harness = createHarness();

    const invalidCsv = [
      'payment_reference,amount,status',
      'PAY-BAD-AMT,not-a-number,PAID',
    ].join('\n');

    await expect(
      harness.service.ingestAndReconcile({
        billerId: '10',
        fileName: 'electroco-bad.csv',
        fileChecksum: sha256(invalidCsv),
        businessDate: '2026-12-12',
        storageKey: 'settlements/electroco/bad.csv',
        csvContent: invalidCsv,
      } as never),
    ).rejects.toMatchObject({
      code: DomainErrorCode.VALIDATION_ERROR,
      status: HttpStatus.BAD_REQUEST,
    });

    expect(harness.reports.size).toBe(0);
    expect(harness.entries).toHaveLength(0);
    expect(harness.settlementFiles.size).toBe(0);
  });

  it('classifies duplicate rows in file, unexpected external records, and unknown provider statuses as discrepancies', async () => {
    const harness = createHarness();
    harness.paymentsServiceMock.findPaymentsForReconciliation.mockResolvedValueOnce(
      [
        makePaymentSnapshot({
          id: 901n,
          paymentReference: 'PAY-901',
          externalTransactionReference: 'EC-901',
          billAmount: '50.00',
          status: PaymentStatus.COMPLETED,
        }),
        makePaymentSnapshot({
          id: 902n,
          paymentReference: 'PAY-902',
          externalTransactionReference: 'EC-902',
          billAmount: '75.00',
          status: PaymentStatus.COMPLETED,
        }),
      ],
    );

    const csvContent = [
      'payment_reference,external_transaction_reference,amount,status',
      'PAY-901,EC-901,50.00,PAID',
      'PAY-901,EC-901,50.00,PAID',
      'PAY-UNEXPECTED,EC-UNEXPECTED,99.00,PAID',
      'PAY-902,EC-902,75.00,MYSTERY_STATUS',
    ].join('\n');

    const result = (await harness.service.ingestAndReconcile({
      billerId: '10',
      fileName: 'electroco-edge.csv',
      fileChecksum: sha256(csvContent),
      businessDate: '2026-12-12',
      storageKey: 'settlements/electroco/edge.csv',
      csvContent,
    } as never)) as {
      report: {
        totalRecords: number;
        matchedRecords: number;
        discrepancyRecords: number;
      };
      entries: Array<{
        paymentId: bigint | null;
        billerTransactionRef: string;
        matchResult: ReconciliationMatchResult;
        resolutionAction: string | null;
      }>;
    };

    expect(result.report.totalRecords).toBe(4);
    expect(result.report.matchedRecords).toBe(1);
    expect(result.report.discrepancyRecords).toBe(3);

    expect(result.entries[0].matchResult).toBe(
      ReconciliationMatchResult.RECONCILED,
    );
    expect(result.entries[1]).toMatchObject({
      matchResult: ReconciliationMatchResult.CRITICAL_DISCREPANCY,
      resolutionAction: 'SUPPORT_REVIEW_DUPLICATE_SETTLEMENT_ROW',
    });
    expect(result.entries[2]).toMatchObject({
      paymentId: null,
      billerTransactionRef: 'EC-UNEXPECTED',
      matchResult: ReconciliationMatchResult.CRITICAL_DISCREPANCY,
      resolutionAction: 'SUPPORT_REVIEW_UNEXPECTED_SETTLEMENT_RECORD',
    });
    expect(result.entries[3]).toMatchObject({
      paymentId: 902n,
      matchResult: ReconciliationMatchResult.CRITICAL_DISCREPANCY,
      resolutionAction: 'SUPPORT_REVIEW_UNKNOWN_BILLER_STATUS',
    });
  });

  it('retrieves reconciliation reports by UTC date via getReportByDate', async () => {
    const harness = createHarness();
    harness.paymentsServiceMock.findPaymentsForReconciliation.mockResolvedValueOnce(
      [
        makePaymentSnapshot({
          id: 950n,
          paymentReference: 'PAY-DATE-1',
          externalTransactionReference: 'EC-DATE-1',
          billAmount: '100.00',
          status: PaymentStatus.COMPLETED,
        }),
      ],
    );

    const csvContent = [
      'payment_reference,external_transaction_reference,amount,status',
      'PAY-DATE-1,EC-DATE-1,100.00,PAID',
    ].join('\n');

    await harness.service.ingestAndReconcile({
      billerId: '10',
      fileName: 'electroco-date.csv',
      fileChecksum: sha256(csvContent),
      businessDate: '2026-12-12',
      storageKey: 'settlements/electroco/date.csv',
      csvContent,
    } as never);

    const reportsForDay = await harness.service.getReportByDate(
      new Date('2026-12-12T00:00:00.000Z'),
    );
    expect(reportsForDay).toHaveLength(1);
  });
});
