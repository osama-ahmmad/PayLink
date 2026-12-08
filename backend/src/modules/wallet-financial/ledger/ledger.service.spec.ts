import { NotImplementedException } from '@nestjs/common';
import {
  BalanceBucket,
  EntrySide,
  JournalStatus,
  JournalTransactionType,
  LedgerAccountType,
  PaymentStatus,
} from '../../../common/enums/domain.enums.js';
import {
  DomainErrorCode,
  DomainException,
} from '../../../common/exceptions/domain.exception.js';
import { Prisma } from '../../../generated/prisma/client.js';
import type { PrismaService } from '../../../prisma/prisma.service.js';
import type { AuditService } from '../../supporting/audit/audit.service.js';
import { SystemLedgerAccountCode } from './interfaces/ledger-posting.interface.js';
import { LedgerService } from './ledger.service.js';

function createMockLedgerDeps() {
  const txMock = {
    $queryRaw: vi.fn().mockResolvedValue([]),
    wallet: {
      findUnique: vi.fn(),
    },
    ledgerAccount: {
      findMany: vi.fn(),
      create: vi.fn(),
      upsert: vi.fn(),
    },
    journalTransaction: {
      findUnique: vi.fn(),
      create: vi.fn(),
    },
    ledgerEntry: {
      create: vi.fn(),
      groupBy: vi.fn(),
      findMany: vi.fn(),
      count: vi.fn(),
    },
    payment: {
      findMany: vi.fn(),
    },
  };

  const prismaMock = {
    ...txMock,
    runInTransaction: vi.fn(
      async <T>(op: (tx: typeof txMock) => Promise<T>): Promise<T> =>
        op(txMock),
    ),
  };

  const auditMock = {
    record: vi
      .fn()
      .mockRejectedValue(new NotImplementedException('Audit scaffold')),
  };

  const service = new LedgerService(
    prismaMock as unknown as PrismaService,
    auditMock as unknown as AuditService,
  );

  return { service, prismaMock, txMock, auditMock };
}

describe('LedgerService', () => {
  it('posts a balanced double-entry journal atomically with exact Decimal arithmetic', async () => {
    const { service, txMock } = createMockLedgerDeps();

    txMock.journalTransaction.findUnique.mockResolvedValue(null);
    txMock.ledgerAccount.findMany.mockResolvedValue([
      {
        id: 10n,
        walletId: null,
        accountCode: SystemLedgerAccountCode.EXTERNAL_CARD_CLEARING,
        accountType: LedgerAccountType.CLEARING,
        normalSide: EntrySide.DEBIT,
        currency: 'EGP',
        balanceBucket: BalanceBucket.SYSTEM,
      },
      {
        id: 20n,
        walletId: 1n,
        accountCode: 'WALLET_1_AVAILABLE',
        accountType: LedgerAccountType.LIABILITY,
        normalSide: EntrySide.CREDIT,
        currency: 'EGP',
        balanceBucket: BalanceBucket.AVAILABLE,
      },
    ]);

    const now = new Date('2026-12-07T10:00:00.000Z');
    txMock.journalTransaction.create.mockResolvedValue({
      id: 100n,
      referenceNumber: 'JRN-CARD-001',
      transactionType: JournalTransactionType.TOP_UP_CARD,
      status: JournalStatus.POSTED,
      description: 'Card top-up',
      walletFundingTransactionId: 5n,
      paymentId: null,
      refundTransactionId: null,
      createdAt: now,
    });

    let entryIdSeq = 500n;
    txMock.ledgerEntry.create.mockImplementation(
      async (args: {
        data: {
          ledgerAccountId: bigint;
          entrySide: EntrySide;
          amount: Prisma.Decimal;
        };
      }) => {
        entryIdSeq += 1n;
        return {
          id: entryIdSeq,
          ledgerAccountId: args.data.ledgerAccountId,
          journalTransactionId: 100n,
          entrySide: args.data.entrySide,
          amount: args.data.amount,
          createdAt: now,
        };
      },
    );

    const posted = await service.postBalancedJournal({
      referenceNumber: 'JRN-CARD-001',
      transactionType: JournalTransactionType.TOP_UP_CARD,
      description: 'Card top-up',
      walletFundingTransactionId: 5n,
      entries: [
        { ledgerAccountId: 10n, entrySide: EntrySide.DEBIT, amount: '0.10' },
        { ledgerAccountId: 10n, entrySide: EntrySide.DEBIT, amount: '0.20' },
        { ledgerAccountId: 20n, entrySide: EntrySide.CREDIT, amount: '0.30' },
      ],
    });

    expect(posted.id).toBe(100n);
    expect(posted.status).toBe(JournalStatus.POSTED);
    expect(posted.totalDebits).toBe('0.30');
    expect(posted.totalCredits).toBe('0.30');
    expect(posted.entries).toHaveLength(3);
    expect(txMock.$queryRaw).toHaveBeenCalledTimes(1);
    expect(txMock.ledgerEntry.create).toHaveBeenCalledTimes(3);
  });

  it('rejects unbalanced journal entries without touching the database', async () => {
    const { service, prismaMock } = createMockLedgerDeps();

    await expect(
      service.postBalancedJournal({
        referenceNumber: 'JRN-UNBAL-1',
        transactionType: JournalTransactionType.TOP_UP_CARD,
        entries: [
          { ledgerAccountId: 1n, entrySide: EntrySide.DEBIT, amount: '100.00' },
          { ledgerAccountId: 2n, entrySide: EntrySide.CREDIT, amount: '99.99' },
        ],
      }),
    ).rejects.toMatchObject({
      code: DomainErrorCode.UNBALANCED_JOURNAL,
    });

    expect(prismaMock.runInTransaction).not.toHaveBeenCalled();
  });

  it('rejects journals with fewer than 2 lines, zero amounts, or multiple source links (DEC-04)', async () => {
    const { service } = createMockLedgerDeps();

    await expect(
      service.postBalancedJournal({
        referenceNumber: 'JRN-ONE',
        transactionType: JournalTransactionType.TOP_UP_CARD,
        entries: [
          { ledgerAccountId: 1n, entrySide: EntrySide.DEBIT, amount: '50.00' },
        ],
      }),
    ).rejects.toMatchObject({ code: DomainErrorCode.UNBALANCED_JOURNAL });

    await expect(
      service.postBalancedJournal({
        referenceNumber: 'JRN-ZERO',
        transactionType: JournalTransactionType.TOP_UP_CARD,
        entries: [
          { ledgerAccountId: 1n, entrySide: EntrySide.DEBIT, amount: '0.00' },
          { ledgerAccountId: 2n, entrySide: EntrySide.CREDIT, amount: '0.00' },
        ],
      }),
    ).rejects.toMatchObject({ code: DomainErrorCode.VALIDATION_ERROR });

    await expect(
      service.postBalancedJournal({
        referenceNumber: 'JRN-MULTI-SRC',
        transactionType: JournalTransactionType.PAYMENT_HOLD,
        paymentId: 1n,
        walletFundingTransactionId: 2n,
        entries: [
          { ledgerAccountId: 1n, entrySide: EntrySide.DEBIT, amount: '50.00' },
          { ledgerAccountId: 2n, entrySide: EntrySide.CREDIT, amount: '50.00' },
        ],
      }),
    ).rejects.toMatchObject({ code: DomainErrorCode.VALIDATION_ERROR });
  });

  it('prevents negative wallet balances (BR-FIN-03) and rejects insufficient funds before creating journal', async () => {
    const { service, txMock } = createMockLedgerDeps();

    txMock.journalTransaction.findUnique.mockResolvedValue(null);
    txMock.ledgerAccount.findMany.mockResolvedValue([
      {
        id: 20n,
        walletId: 1n,
        accountCode: 'WALLET_1_AVAILABLE',
        accountType: LedgerAccountType.LIABILITY,
        normalSide: EntrySide.CREDIT,
        currency: 'EGP',
        balanceBucket: BalanceBucket.AVAILABLE,
      },
      {
        id: 21n,
        walletId: 1n,
        accountCode: 'WALLET_1_HELD',
        accountType: LedgerAccountType.LIABILITY,
        normalSide: EntrySide.CREDIT,
        currency: 'EGP',
        balanceBucket: BalanceBucket.HELD,
      },
    ]);
    // Current available balance is only 40.00 EGP
    txMock.ledgerEntry.groupBy.mockResolvedValue([
      {
        ledgerAccountId: 20n,
        entrySide: EntrySide.CREDIT,
        _sum: { amount: new Prisma.Decimal('40.00') },
      },
    ]);

    await expect(
      service.postBalancedJournal({
        referenceNumber: 'JRN-OVERDRAFT',
        transactionType: JournalTransactionType.PAYMENT_HOLD,
        paymentId: 10n,
        entries: [
          { ledgerAccountId: 20n, entrySide: EntrySide.DEBIT, amount: '50.00' },
          {
            ledgerAccountId: 21n,
            entrySide: EntrySide.CREDIT,
            amount: '50.00',
          },
        ],
      }),
    ).rejects.toMatchObject({ code: DomainErrorCode.INSUFFICIENT_FUNDS });

    expect(txMock.journalTransaction.create).not.toHaveBeenCalled();
    expect(txMock.ledgerEntry.create).not.toHaveBeenCalled();
  });

  it('rejects duplicate referenceNumber with 409 CONFLICT', async () => {
    const { service, txMock } = createMockLedgerDeps();
    txMock.journalTransaction.findUnique.mockResolvedValue({ id: 99n });

    await expect(
      service.postBalancedJournal({
        referenceNumber: 'JRN-DUP',
        transactionType: JournalTransactionType.TOP_UP_CARD,
        entries: [
          { ledgerAccountId: 1n, entrySide: EntrySide.DEBIT, amount: '10.00' },
          { ledgerAccountId: 2n, entrySide: EntrySide.CREDIT, amount: '10.00' },
        ],
      }),
    ).rejects.toMatchObject({ code: DomainErrorCode.CONFLICT });
  });

  it('derives AVAILABLE and HELD wallet balances dynamically from immutable ledger entries', async () => {
    const { service, prismaMock } = createMockLedgerDeps();

    prismaMock.wallet.findUnique.mockResolvedValue({
      id: 7n,
      currency: 'EGP',
      ledgerAccounts: [
        {
          id: 70n,
          balanceBucket: BalanceBucket.AVAILABLE,
          normalSide: EntrySide.CREDIT,
        },
        {
          id: 71n,
          balanceBucket: BalanceBucket.HELD,
          normalSide: EntrySide.CREDIT,
        },
      ],
    });

    prismaMock.ledgerEntry.groupBy.mockResolvedValue([
      {
        ledgerAccountId: 70n,
        entrySide: EntrySide.CREDIT,
        _sum: { amount: new Prisma.Decimal('1000.00') },
      },
      {
        ledgerAccountId: 70n,
        entrySide: EntrySide.DEBIT,
        _sum: { amount: new Prisma.Decimal('352.50') },
      },
      {
        ledgerAccountId: 71n,
        entrySide: EntrySide.CREDIT,
        _sum: { amount: new Prisma.Decimal('352.50') },
      },
    ]);

    const balance = await service.computeWalletBalance(7n);
    expect(balance).toEqual({
      walletId: 7n,
      currency: 'EGP',
      availableBalance: '647.50',
      heldBalance: '352.50',
    });
  });

  it('replays holdFundsForPayment idempotently on matching referenceNumber and rejects mismatched reuse', async () => {
    const { service, txMock } = createMockLedgerDeps();
    const now = new Date('2026-12-07T11:00:00.000Z');

    txMock.journalTransaction.findUnique.mockResolvedValue({
      id: 200n,
      referenceNumber: 'HOLD-PAY-1',
      transactionType: JournalTransactionType.PAYMENT_HOLD,
      status: JournalStatus.POSTED,
      description: 'Payment hold',
      walletFundingTransactionId: null,
      paymentId: 1n,
      refundTransactionId: null,
      createdAt: now,
      ledgerEntries: [
        {
          id: 1n,
          ledgerAccountId: 20n,
          entrySide: EntrySide.DEBIT,
          amount: new Prisma.Decimal('352.50'),
          createdAt: now,
          ledgerAccount: {
            accountCode: 'WALLET_1_AVAILABLE',
            balanceBucket: BalanceBucket.AVAILABLE,
          },
        },
        {
          id: 2n,
          ledgerAccountId: 21n,
          entrySide: EntrySide.CREDIT,
          amount: new Prisma.Decimal('352.50'),
          createdAt: now,
          ledgerAccount: {
            accountCode: 'WALLET_1_HELD',
            balanceBucket: BalanceBucket.HELD,
          },
        },
      ],
    });
    txMock.wallet.findUnique.mockResolvedValue({
      id: 1n,
      currency: 'EGP',
      ledgerAccounts: [
        {
          id: 20n,
          balanceBucket: BalanceBucket.AVAILABLE,
          normalSide: EntrySide.CREDIT,
        },
        {
          id: 21n,
          balanceBucket: BalanceBucket.HELD,
          normalSide: EntrySide.CREDIT,
        },
      ],
    });
    txMock.ledgerEntry.groupBy.mockResolvedValue([]);

    const replayed = await service.holdFundsForPayment({
      paymentId: 1n,
      payerWalletId: 1n,
      totalAmount: '352.50',
      referenceNumber: 'HOLD-PAY-1',
    });

    expect(replayed.idempotentReplay).toBe(true);
    expect(replayed.journal.totalDebits).toBe('352.50');
    expect(txMock.journalTransaction.create).not.toHaveBeenCalled();

    await expect(
      service.holdFundsForPayment({
        paymentId: 1n,
        payerWalletId: 1n,
        totalAmount: '400.00',
        referenceNumber: 'HOLD-PAY-1',
      }),
    ).rejects.toBeInstanceOf(DomainException);
  });

  it('rejects settlePaymentHold when agentCommission exceeds serviceFee or agentWalletId is missing', async () => {
    const { service } = createMockLedgerDeps();

    await expect(
      service.settlePaymentHold({
        paymentId: 5n,
        payerWalletId: 1n,
        billAmount: '350.00',
        serviceFee: '2.50',
        agentCommission: '1.00',
        referenceNumber: 'SETTLE-5',
      }),
    ).rejects.toMatchObject({ code: DomainErrorCode.VALIDATION_ERROR });

    await expect(
      service.settlePaymentHold({
        paymentId: 5n,
        payerWalletId: 1n,
        billAmount: '350.00',
        serviceFee: '2.50',
        agentWalletId: 2n,
        agentCommission: '3.00',
        referenceNumber: 'SETTLE-5',
      }),
    ).rejects.toMatchObject({ code: DomainErrorCode.VALIDATION_ERROR });
  });

  it('aggregates daily operational totals accurately from ledger entries and payments (FR-28)', async () => {
    const { service, prismaMock } = createMockLedgerDeps();

    prismaMock.ledgerEntry.findMany.mockResolvedValue([
      {
        entrySide: EntrySide.DEBIT,
        amount: new Prisma.Decimal('352.50'),
        ledgerAccount: {
          accountCode: 'WALLET_1_HELD',
          balanceBucket: BalanceBucket.HELD,
        },
        journalTransaction: {
          transactionType: JournalTransactionType.PAYMENT_SETTLEMENT,
        },
      },
      {
        entrySide: EntrySide.CREDIT,
        amount: new Prisma.Decimal('350.00'),
        ledgerAccount: {
          accountCode: SystemLedgerAccountCode.BILLER_SETTLEMENT_CLEARING,
          balanceBucket: BalanceBucket.SYSTEM,
        },
        journalTransaction: {
          transactionType: JournalTransactionType.PAYMENT_SETTLEMENT,
        },
      },
      {
        entrySide: EntrySide.CREDIT,
        amount: new Prisma.Decimal('2.50'),
        ledgerAccount: {
          accountCode: SystemLedgerAccountCode.FEE_REVENUE,
          balanceBucket: BalanceBucket.SYSTEM,
        },
        journalTransaction: {
          transactionType: JournalTransactionType.PAYMENT_SETTLEMENT,
        },
      },
      {
        entrySide: EntrySide.DEBIT,
        amount: new Prisma.Decimal('1.00'),
        ledgerAccount: {
          accountCode: SystemLedgerAccountCode.AGENT_COMMISSION_EXPENSE,
          balanceBucket: BalanceBucket.SYSTEM,
        },
        journalTransaction: {
          transactionType: JournalTransactionType.AGENT_COMMISSION,
        },
      },
      {
        entrySide: EntrySide.CREDIT,
        amount: new Prisma.Decimal('1.00'),
        ledgerAccount: {
          accountCode: 'WALLET_2_AVAILABLE',
          balanceBucket: BalanceBucket.AVAILABLE,
        },
        journalTransaction: {
          transactionType: JournalTransactionType.AGENT_COMMISSION,
        },
      },
    ]);

    prismaMock.payment.findMany.mockResolvedValue([
      {
        billerId: 1n,
        status: PaymentStatus.COMPLETED,
        billAmount: new Prisma.Decimal('350.00'),
        serviceFee: new Prisma.Decimal('2.50'),
        agentCommission: new Prisma.Decimal('1.00'),
        biller: { code: 'ELECTROCO', name: 'ElectroCo' },
      },
      {
        billerId: 1n,
        status: PaymentStatus.FAILED,
        billAmount: new Prisma.Decimal('100.00'),
        serviceFee: new Prisma.Decimal('2.50'),
        agentCommission: new Prisma.Decimal('0.00'),
        biller: { code: 'ELECTROCO', name: 'ElectroCo' },
      },
    ]);

    const report = await service.getDailyOperationalTotals(
      new Date('2026-12-07T00:00:00.000Z'),
    );

    expect(report.date).toBe('2026-12-07');
    expect(report.totals.totalFeesEarned).toBe('2.50');
    expect(report.totals.totalAgentCommissionsPaid).toBe('1.00');
    expect(report.totals.totalPaymentVolume).toBe('350.00');
    expect(report.totals.completedPaymentCount).toBe(1);
    expect(report.totals.failedPaymentCount).toBe(1);
    expect(report.totals.ledgerIntegrity).toEqual({
      totalDebits: '353.50',
      totalCredits: '353.50',
      balanced: true,
    });
    expect(report.byBiller).toHaveLength(1);
    expect(report.byBiller[0].billerCode).toBe('ELECTROCO');
  });
});
