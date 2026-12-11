import { HttpStatus, Injectable } from '@nestjs/common';
import {
  ActorType,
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
import type { PrismaTransactionClient } from '../../../prisma/prisma.types.js';
import { AuditService } from '../../supporting/audit/audit.service.js';
import { recordFinancialAudit } from '../common/safe-supporting.util.js';
import type { ListLedgerEntriesQueryDto } from './dto/ledger-query.dto.js';
import {
  type DailyBillerOperationalSummary,
  type DailyOperationalTotals,
  type DerivedWalletBalance,
  type HoldPaymentFundsInput,
  type LedgerAccountSummary,
  type PaymentFinancialPostingResult,
  type PaymentSettlementPostingResult,
  type PostDisputeRefundInput,
  type PostedJournalTransaction,
  type PostedLedgerEntryDto,
  type PostJournalTransactionInput,
  type ReleasePaymentHoldInput,
  type SettlePaymentHoldInput,
  SystemLedgerAccountCode,
  type WalletLedgerAccountsPair,
  type WalletLedgerEntryView,
} from './interfaces/ledger-posting.interface.js';

const APPROVED_CURRENCY = 'EGP';

interface SystemAccountSpec {
  readonly accountCode: SystemLedgerAccountCode;
  readonly accountType: LedgerAccountType;
  readonly normalSide: EntrySide;
}

const SYSTEM_LEDGER_ACCOUNT_SPECS: Readonly<
  Record<SystemLedgerAccountCode, SystemAccountSpec>
> = {
  [SystemLedgerAccountCode.EXTERNAL_CARD_CLEARING]: {
    accountCode: SystemLedgerAccountCode.EXTERNAL_CARD_CLEARING,
    accountType: LedgerAccountType.CLEARING,
    normalSide: EntrySide.DEBIT,
  },
  [SystemLedgerAccountCode.BILLER_SETTLEMENT_CLEARING]: {
    accountCode: SystemLedgerAccountCode.BILLER_SETTLEMENT_CLEARING,
    accountType: LedgerAccountType.CLEARING,
    normalSide: EntrySide.CREDIT,
  },
  [SystemLedgerAccountCode.FEE_REVENUE]: {
    accountCode: SystemLedgerAccountCode.FEE_REVENUE,
    accountType: LedgerAccountType.REVENUE,
    normalSide: EntrySide.CREDIT,
  },
  [SystemLedgerAccountCode.AGENT_COMMISSION_EXPENSE]: {
    accountCode: SystemLedgerAccountCode.AGENT_COMMISSION_EXPENSE,
    accountType: LedgerAccountType.EXPENSE,
    normalSide: EntrySide.DEBIT,
  },
  [SystemLedgerAccountCode.REFUND_EXPENSE]: {
    accountCode: SystemLedgerAccountCode.REFUND_EXPENSE,
    accountType: LedgerAccountType.EXPENSE,
    normalSide: EntrySide.DEBIT,
  },
};

function parsePositiveAmount(value: string, fieldName: string): Prisma.Decimal {
  const trimmed = value.trim();
  if (!DECIMAL_AMOUNT_PATTERN.test(trimmed)) {
    throw new DomainException(
      DomainErrorCode.VALIDATION_ERROR,
      `${fieldName} must be a valid decimal with up to 2 decimal places`,
      HttpStatus.BAD_REQUEST,
    );
  }
  const decimal = new Prisma.Decimal(trimmed);
  if (decimal.lte(0)) {
    throw new DomainException(
      DomainErrorCode.VALIDATION_ERROR,
      `${fieldName} must be strictly greater than 0.00 EGP`,
      HttpStatus.BAD_REQUEST,
    );
  }
  return decimal;
}

function parseNonNegativeAmount(
  value: string,
  fieldName: string,
): Prisma.Decimal {
  const trimmed = value.trim();
  if (!DECIMAL_AMOUNT_PATTERN.test(trimmed)) {
    throw new DomainException(
      DomainErrorCode.VALIDATION_ERROR,
      `${fieldName} must be a valid non-negative decimal with up to 2 decimal places`,
      HttpStatus.BAD_REQUEST,
    );
  }
  const decimal = new Prisma.Decimal(trimmed);
  if (decimal.lt(0)) {
    throw new DomainException(
      DomainErrorCode.VALIDATION_ERROR,
      `${fieldName} must not be negative`,
      HttpStatus.BAD_REQUEST,
    );
  }
  return decimal;
}

function computeSignedDelta(
  normalSide: EntrySide,
  entrySide: EntrySide,
  amount: Prisma.Decimal,
): Prisma.Decimal {
  return entrySide === normalSide ? amount : amount.negated();
}

function formatUtcDate(date: Date): string {
  const year = date.getUTCFullYear();
  const month = String(date.getUTCMonth() + 1).padStart(2, '0');
  const day = String(date.getUTCDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function getUtcDayRange(date: Date): {
  readonly dateStr: string;
  readonly start: Date;
  readonly end: Date;
} {
  const dateStr = formatUtcDate(date);
  const start = new Date(`${dateStr}T00:00:00.000Z`);
  const end = new Date(start.getTime() + 24 * 60 * 60 * 1000);
  return { dateStr, start, end };
}

type DbClient = PrismaService | PrismaTransactionClient;

/**
 * Double-entry financial ledger domain service (FR-05, FR-28, BR-FIN-01..03, APR-05, APR-10, DEC-05).
 *
 * Primary models: ledger_accounts, journal_transactions, ledger_entries.
 *
 * Financial transaction invariants:
 * - Every LedgerEntry references an independent LedgerAccount (APR-05).
 * - Wallet-scoped accounts (AVAILABLE/HELD) require walletId; SYSTEM accounts require walletId = NULL (APR-10, DEC-05).
 * - Sum of DEBIT entries MUST equal sum of CREDIT entries using exact Prisma.Decimal arithmetic (BR-FIN-01, BR-FIN-02).
 * - Target wallets are row-locked in ascending ID order (`SELECT ... FOR UPDATE`) to prevent deadlocks and negative balances (BR-FIN-03, NFR-CORR-01).
 * - Balances are derived dynamically from immutable ledger entries; never overwritten.
 * - Posted journals and ledger entries are never updated or deleted.
 */
@Injectable()
export class LedgerService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditService: AuditService,
  ) {}

  private async runWithTx<T>(
    tx: PrismaTransactionClient | undefined,
    work: (client: PrismaTransactionClient) => Promise<T>,
  ): Promise<T> {
    if (tx) {
      return work(tx);
    }
    return this.prisma.runInTransaction(work);
  }

  /**
   * Acquires PostgreSQL row-level locks (`FOR UPDATE`) on wallets in strictly
   * ascending ID order to eliminate deadlocks and enforce BR-FIN-03 under concurrency.
   */
  async lockWalletsForUpdate(
    walletIds: readonly bigint[],
    tx: PrismaTransactionClient,
  ): Promise<void> {
    const uniqueSortedIds = Array.from(new Set(walletIds)).sort((a, b) =>
      a < b ? -1 : a > b ? 1 : 0,
    );
    if (uniqueSortedIds.length === 0) {
      return;
    }

    await tx.$queryRaw(
      Prisma.sql`SELECT "id" FROM "wallets" WHERE "id" IN (${Prisma.join(uniqueSortedIds)}) ORDER BY "id" ASC FOR UPDATE`,
    );
  }

  /**
   * Ensures an approved system-level LedgerAccount (`balanceBucket = SYSTEM`,
   * `walletId = NULL`) exists (APR-05, APR-10, DEC-05).
   */
  async ensureSystemLedgerAccount(
    code: SystemLedgerAccountCode,
    tx?: PrismaTransactionClient,
  ): Promise<LedgerAccountSummary> {
    const spec = SYSTEM_LEDGER_ACCOUNT_SPECS[code];
    const db: DbClient = tx ?? this.prisma;

    const account = await db.ledgerAccount.upsert({
      where: { accountCode: spec.accountCode },
      update: {},
      create: {
        walletId: null,
        accountCode: spec.accountCode,
        accountType: spec.accountType,
        normalSide: spec.normalSide,
        currency: APPROVED_CURRENCY,
        balanceBucket: BalanceBucket.SYSTEM,
      },
    });

    return {
      id: account.id,
      walletId: account.walletId,
      accountCode: account.accountCode,
      accountType: account.accountType,
      normalSide: account.normalSide,
      currency: account.currency,
      balanceBucket: account.balanceBucket,
    };
  }

  /**
   * Resolves a wallet's independent AVAILABLE and HELD LedgerAccount records
   * (APR-05, APR-10, DEC-05).
   */
  async getWalletLedgerAccounts(
    walletId: bigint,
    tx?: PrismaTransactionClient,
  ): Promise<WalletLedgerAccountsPair> {
    const db: DbClient = tx ?? this.prisma;

    const wallet = await db.wallet.findUnique({
      where: { id: walletId },
      select: {
        id: true,
        currency: true,
        ledgerAccounts: {
          where: {
            balanceBucket: {
              in: [BalanceBucket.AVAILABLE, BalanceBucket.HELD],
            },
          },
        },
      },
    });

    if (!wallet) {
      throw new DomainException(
        DomainErrorCode.RESOURCE_NOT_FOUND,
        `Wallet ${walletId.toString()} was not found`,
        HttpStatus.NOT_FOUND,
      );
    }

    let available = wallet.ledgerAccounts.find(
      (a) => a.balanceBucket === BalanceBucket.AVAILABLE,
    );
    let held = wallet.ledgerAccounts.find(
      (a) => a.balanceBucket === BalanceBucket.HELD,
    );

    if (!available) {
      available = await db.ledgerAccount.create({
        data: {
          walletId: wallet.id,
          accountCode: `WALLET_${wallet.id.toString()}_AVAILABLE`,
          accountType: LedgerAccountType.LIABILITY,
          normalSide: EntrySide.CREDIT,
          currency: wallet.currency,
          balanceBucket: BalanceBucket.AVAILABLE,
        },
      });
    }

    if (!held) {
      held = await db.ledgerAccount.create({
        data: {
          walletId: wallet.id,
          accountCode: `WALLET_${wallet.id.toString()}_HELD`,
          accountType: LedgerAccountType.LIABILITY,
          normalSide: EntrySide.CREDIT,
          currency: wallet.currency,
          balanceBucket: BalanceBucket.HELD,
        },
      });
    }

    return {
      walletId: wallet.id,
      currency: wallet.currency,
      availableAccount: {
        id: available.id,
        walletId: available.walletId,
        accountCode: available.accountCode,
        accountType: available.accountType,
        normalSide: available.normalSide,
        currency: available.currency,
        balanceBucket: available.balanceBucket,
      },
      heldAccount: {
        id: held.id,
        walletId: held.walletId,
        accountCode: held.accountCode,
        accountType: held.accountType,
        normalSide: held.normalSide,
        currency: held.currency,
        balanceBucket: held.balanceBucket,
      },
    };
  }

  private async computeBalancesForAccountIds(
    accounts: readonly {
      readonly id: bigint;
      readonly normalSide: EntrySide;
    }[],
    db: DbClient,
  ): Promise<Map<bigint, Prisma.Decimal>> {
    const balances = new Map<bigint, Prisma.Decimal>();
    if (accounts.length === 0) {
      return balances;
    }

    const normalSideById = new Map<bigint, EntrySide>();
    const accountIds: bigint[] = [];
    for (const acc of accounts) {
      balances.set(acc.id, new Prisma.Decimal(0));
      normalSideById.set(acc.id, acc.normalSide);
      accountIds.push(acc.id);
    }

    const grouped = await db.ledgerEntry.groupBy({
      by: ['ledgerAccountId', 'entrySide'],
      where: {
        ledgerAccountId: { in: accountIds },
        journalTransaction: {
          status: JournalStatus.POSTED,
        },
      },
      _sum: {
        amount: true,
      },
    });

    for (const row of grouped) {
      const amount = row._sum.amount
        ? new Prisma.Decimal(row._sum.amount)
        : new Prisma.Decimal(0);
      const normalSide = normalSideById.get(row.ledgerAccountId);
      if (!normalSide) {
        continue;
      }
      const prev = balances.get(row.ledgerAccountId) ?? new Prisma.Decimal(0);
      balances.set(
        row.ledgerAccountId,
        prev.plus(computeSignedDelta(normalSide, row.entrySide, amount)),
      );
    }

    return balances;
  }

  private mapJournalToDto(journal: {
    readonly id: bigint;
    readonly referenceNumber: string;
    readonly transactionType: JournalTransactionType;
    readonly status: JournalStatus;
    readonly description: string | null;
    readonly walletFundingTransactionId: bigint | null;
    readonly paymentId: bigint | null;
    readonly refundTransactionId: bigint | null;
    readonly createdAt: Date;
    readonly ledgerEntries: readonly {
      readonly id: bigint;
      readonly ledgerAccountId: bigint;
      readonly entrySide: EntrySide;
      readonly amount: Prisma.Decimal;
      readonly createdAt: Date;
      readonly ledgerAccount: {
        readonly accountCode: string;
        readonly balanceBucket: BalanceBucket;
      };
    }[];
  }): PostedJournalTransaction {
    let totalDebits = new Prisma.Decimal(0);
    let totalCredits = new Prisma.Decimal(0);

    const entries: PostedLedgerEntryDto[] = journal.ledgerEntries.map(
      (entry) => {
        const amount = new Prisma.Decimal(entry.amount);
        if (entry.entrySide === EntrySide.DEBIT) {
          totalDebits = totalDebits.plus(amount);
        } else {
          totalCredits = totalCredits.plus(amount);
        }
        return {
          id: entry.id,
          ledgerAccountId: entry.ledgerAccountId,
          accountCode: entry.ledgerAccount.accountCode,
          balanceBucket: entry.ledgerAccount.balanceBucket,
          entrySide: entry.entrySide,
          amount: toMoneyString(amount),
          createdAt: entry.createdAt,
        };
      },
    );

    return {
      id: journal.id,
      referenceNumber: journal.referenceNumber,
      transactionType: journal.transactionType,
      status: journal.status,
      description: journal.description,
      walletFundingTransactionId: journal.walletFundingTransactionId,
      paymentId: journal.paymentId,
      refundTransactionId: journal.refundTransactionId,
      totalDebits: toMoneyString(totalDebits),
      totalCredits: toMoneyString(totalCredits),
      entries,
      createdAt: journal.createdAt,
    };
  }

  /**
   * Atomically posts a balanced double-entry JournalTransaction and its immutable
   * LedgerEntry lines (FR-05, BR-FIN-01..03, APR-05, APR-10, DEC-04, DEC-05).
   */
  async postBalancedJournal(
    input: PostJournalTransactionInput,
    tx?: PrismaTransactionClient,
  ): Promise<PostedJournalTransaction> {
    const referenceNumber = input.referenceNumber.trim();
    if (referenceNumber.length === 0) {
      throw new DomainException(
        DomainErrorCode.VALIDATION_ERROR,
        'referenceNumber must be a non-empty string',
        HttpStatus.BAD_REQUEST,
      );
    }

    if (!Array.isArray(input.entries) || input.entries.length < 2) {
      throw new DomainException(
        DomainErrorCode.UNBALANCED_JOURNAL,
        'A double-entry journal transaction requires at least 2 ledger entry lines',
        HttpStatus.UNPROCESSABLE_ENTITY,
      );
    }

    const sourceLinkCount = [
      input.walletFundingTransactionId,
      input.paymentId,
      input.refundTransactionId,
    ].filter((id) => id !== undefined && id !== null).length;

    if (sourceLinkCount > 1) {
      throw new DomainException(
        DomainErrorCode.VALIDATION_ERROR,
        'A journal transaction may link to at most one originating transaction (walletFundingTransactionId, paymentId, or refundTransactionId)',
        HttpStatus.BAD_REQUEST,
      );
    }

    let totalDebits = new Prisma.Decimal(0);
    let totalCredits = new Prisma.Decimal(0);
    const parsedLines = input.entries.map((line, idx) => {
      if (
        line.entrySide !== EntrySide.DEBIT &&
        line.entrySide !== EntrySide.CREDIT
      ) {
        throw new DomainException(
          DomainErrorCode.VALIDATION_ERROR,
          `entries[${idx}].entrySide must be DEBIT or CREDIT`,
          HttpStatus.BAD_REQUEST,
        );
      }

      const amount = parsePositiveAmount(
        line.amount,
        `entries[${idx}].amount`,
      );

      if (line.entrySide === EntrySide.DEBIT) {
        totalDebits = totalDebits.plus(amount);
      } else {
        totalCredits = totalCredits.plus(amount);
      }

      return {
        ledgerAccountId: line.ledgerAccountId,
        entrySide: line.entrySide,
        amount,
      };
    });

    if (totalDebits.lte(0) || !totalDebits.equals(totalCredits)) {
      throw new DomainException(
        DomainErrorCode.UNBALANCED_JOURNAL,
        `Journal transaction is unbalanced: debits (${toMoneyString(totalDebits)}) must equal credits (${toMoneyString(totalCredits)})`,
        HttpStatus.UNPROCESSABLE_ENTITY,
      );
    }

    return this.runWithTx(tx, async (client) => {
      const existingRef = await client.journalTransaction.findUnique({
        where: { referenceNumber },
        select: { id: true },
      });
      if (existingRef) {
        throw new DomainException(
          DomainErrorCode.CONFLICT,
          `A journal transaction with reference "${referenceNumber}" already exists`,
          HttpStatus.CONFLICT,
        );
      }

      const distinctAccountIds = Array.from(
        new Set(parsedLines.map((l) => l.ledgerAccountId)),
      );

      const accounts = await client.ledgerAccount.findMany({
        where: { id: { in: distinctAccountIds } },
      });

      if (accounts.length !== distinctAccountIds.length) {
        throw new DomainException(
          DomainErrorCode.RESOURCE_NOT_FOUND,
          'One or more referenced ledger accounts do not exist',
          HttpStatus.NOT_FOUND,
        );
      }

      const accountById = new Map(accounts.map((a) => [a.id, a]));
      const involvedWalletIds: bigint[] = [];

      for (const account of accounts) {
        if (account.currency !== APPROVED_CURRENCY) {
          throw new DomainException(
            DomainErrorCode.VALIDATION_ERROR,
            `Unsupported ledger account currency "${account.currency}"; PayLink operates strictly in ${APPROVED_CURRENCY}`,
            HttpStatus.UNPROCESSABLE_ENTITY,
          );
        }

        if (
          (account.balanceBucket === BalanceBucket.AVAILABLE ||
            account.balanceBucket === BalanceBucket.HELD) &&
          account.walletId === null
        ) {
          throw new DomainException(
            DomainErrorCode.CONFLICT,
            'Wallet-scoped ledger account is missing walletId',
            HttpStatus.CONFLICT,
          );
        }

        if (
          account.balanceBucket === BalanceBucket.SYSTEM &&
          account.walletId !== null
        ) {
          throw new DomainException(
            DomainErrorCode.CONFLICT,
            'System ledger account must not belong to a wallet',
            HttpStatus.CONFLICT,
          );
        }

        if (account.walletId !== null) {
          involvedWalletIds.push(account.walletId);
        }
      }

      // Lock all involved wallets in ascending ID order before checking/posting (BR-FIN-03).
      await this.lockWalletsForUpdate(involvedWalletIds, client);

      // Compute net balance change per wallet-scoped account and enforce zero-negative-balance invariant.
      const netDeltaByWalletAccount = new Map<bigint, Prisma.Decimal>();
      for (const line of parsedLines) {
        const account = accountById.get(line.ledgerAccountId)!;
        if (account.walletId !== null) {
          const delta = computeSignedDelta(
            account.normalSide,
            line.entrySide,
            line.amount,
          );
          const prev =
            netDeltaByWalletAccount.get(account.id) ?? new Prisma.Decimal(0);
          netDeltaByWalletAccount.set(account.id, prev.plus(delta));
        }
      }

      const decreasingWalletAccounts = accounts.filter((account) => {
        const netDelta = netDeltaByWalletAccount.get(account.id);
        return netDelta !== undefined && netDelta.lt(0);
      });

      if (decreasingWalletAccounts.length > 0) {
        const currentBalances = await this.computeBalancesForAccountIds(
          decreasingWalletAccounts,
          client,
        );

        for (const account of decreasingWalletAccounts) {
          const current =
            currentBalances.get(account.id) ?? new Prisma.Decimal(0);
          const netDelta =
            netDeltaByWalletAccount.get(account.id) ?? new Prisma.Decimal(0);
          if (current.plus(netDelta).lt(0)) {
            throw new DomainException(
              DomainErrorCode.INSUFFICIENT_FUNDS,
              `Insufficient ${account.balanceBucket.toLowerCase()} wallet balance for this operation`,
              HttpStatus.UNPROCESSABLE_ENTITY,
            );
          }
        }
      }

      const journal = await client.journalTransaction.create({
        data: {
          referenceNumber,
          transactionType: input.transactionType,
          status: JournalStatus.POSTED,
          description: input.description?.trim() || null,
          walletFundingTransactionId: input.walletFundingTransactionId ?? null,
          paymentId: input.paymentId ?? null,
          refundTransactionId: input.refundTransactionId ?? null,
        },
      });

      const createdEntries: PostedLedgerEntryDto[] = [];
      for (const line of parsedLines) {
        const account = accountById.get(line.ledgerAccountId)!;
        const normalizedAmount = toMoneyString(line.amount);

        const created = await client.ledgerEntry.create({
          data: {
            ledgerAccountId: line.ledgerAccountId,
            journalTransactionId: journal.id,
            entrySide: line.entrySide,
            amount: new Prisma.Decimal(normalizedAmount),
          },
        });

        await recordFinancialAudit(
          this.auditService,
          {
            actorUserId: input.actorUserId ?? null,
            actorType: input.actorType ?? ActorType.SYSTEM,
            ledgerEntryId: created.id,
            action: `LEDGER_${input.transactionType}_${line.entrySide}`,
            entityType: 'LedgerEntry',
            entityId: created.id,
            beforeState: null,
            afterState: {
              journalTransactionId: journal.id.toString(),
              referenceNumber: journal.referenceNumber,
              transactionType: journal.transactionType,
              ledgerAccountId: account.id.toString(),
              accountCode: account.accountCode,
              balanceBucket: account.balanceBucket,
              entrySide: created.entrySide,
              amount: normalizedAmount,
            },
            rationale:
              input.description?.trim() ||
              `Posted ${input.transactionType} ledger entry`,
            ipAddress: input.ipAddress ?? null,
            correlationId: input.correlationId ?? journal.referenceNumber,
          },
          client,
        );

        createdEntries.push({
          id: created.id,
          ledgerAccountId: created.ledgerAccountId,
          accountCode: account.accountCode,
          balanceBucket: account.balanceBucket,
          entrySide: created.entrySide,
          amount: normalizedAmount,
          createdAt: created.createdAt,
        });
      }

      return {
        id: journal.id,
        referenceNumber: journal.referenceNumber,
        transactionType: journal.transactionType,
        status: journal.status,
        description: journal.description,
        walletFundingTransactionId: journal.walletFundingTransactionId,
        paymentId: journal.paymentId,
        refundTransactionId: journal.refundTransactionId,
        totalDebits: toMoneyString(totalDebits),
        totalCredits: toMoneyString(totalCredits),
        entries: createdEntries,
        createdAt: journal.createdAt,
      };
    });
  }

  /**
   * Dynamically derives a wallet's exact AVAILABLE and HELD balances from
   * immutable ledger entries (FR-03, FR-05, BR-FIN-01, BR-FIN-02).
   */
  async computeWalletBalance(
    walletId: bigint,
    tx?: PrismaTransactionClient,
  ): Promise<DerivedWalletBalance> {
    const db: DbClient = tx ?? this.prisma;

    const wallet = await db.wallet.findUnique({
      where: { id: walletId },
      select: {
        id: true,
        currency: true,
        ledgerAccounts: {
          where: {
            balanceBucket: {
              in: [BalanceBucket.AVAILABLE, BalanceBucket.HELD],
            },
          },
          select: {
            id: true,
            balanceBucket: true,
            normalSide: true,
          },
        },
      },
    });

    if (!wallet) {
      throw new DomainException(
        DomainErrorCode.RESOURCE_NOT_FOUND,
        `Wallet ${walletId.toString()} was not found`,
        HttpStatus.NOT_FOUND,
      );
    }

    const balancesByAccountId = await this.computeBalancesForAccountIds(
      wallet.ledgerAccounts,
      db,
    );

    const availableAccount = wallet.ledgerAccounts.find(
      (a) => a.balanceBucket === BalanceBucket.AVAILABLE,
    );
    const heldAccount = wallet.ledgerAccounts.find(
      (a) => a.balanceBucket === BalanceBucket.HELD,
    );

    const available = availableAccount
      ? (balancesByAccountId.get(availableAccount.id) ?? new Prisma.Decimal(0))
      : new Prisma.Decimal(0);
    const held = heldAccount
      ? (balancesByAccountId.get(heldAccount.id) ?? new Prisma.Decimal(0))
      : new Prisma.Decimal(0);

    return {
      walletId: wallet.id,
      currency: wallet.currency,
      availableBalance: toMoneyString(available),
      heldBalance: toMoneyString(held),
    };
  }

  /**
   * Paginated immutable ledger entry history for a wallet's AVAILABLE/HELD accounts
   * (FR-03, FR-05, US-05).
   */
  async listWalletEntries(
    walletId: bigint,
    query: ListLedgerEntriesQueryDto,
  ): Promise<PaginatedResult<WalletLedgerEntryView>> {
    const accounts = await this.prisma.ledgerAccount.findMany({
      where: {
        walletId,
        ...(query.balanceBucket
          ? { balanceBucket: query.balanceBucket }
          : {
              balanceBucket: {
                in: [BalanceBucket.AVAILABLE, BalanceBucket.HELD],
              },
            }),
      },
      select: { id: true },
    });

    if (accounts.length === 0) {
      return buildPaginatedResult([], 0, query.page, query.limit);
    }

    const accountIds = accounts.map((a) => a.id);
    const where: Prisma.LedgerEntryWhereInput = {
      ledgerAccountId: { in: accountIds },
      ...(query.transactionType
        ? {
            journalTransaction: {
              transactionType: query.transactionType,
            },
          }
        : {}),
    };

    const skip = (query.page - 1) * query.limit;

    const [rows, totalItems] = await Promise.all([
      this.prisma.ledgerEntry.findMany({
        where,
        include: {
          ledgerAccount: {
            select: {
              accountCode: true,
              balanceBucket: true,
              currency: true,
            },
          },
          journalTransaction: {
            select: {
              referenceNumber: true,
              transactionType: true,
              status: true,
              description: true,
              walletFundingTransactionId: true,
              paymentId: true,
              refundTransactionId: true,
            },
          },
        },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip,
        take: query.limit,
      }),
      this.prisma.ledgerEntry.count({ where }),
    ]);

    const items: WalletLedgerEntryView[] = rows.map((row) => ({
      entryId: row.id,
      journalTransactionId: row.journalTransactionId,
      referenceNumber: row.journalTransaction.referenceNumber,
      transactionType: row.journalTransaction.transactionType,
      journalStatus: row.journalTransaction.status,
      description: row.journalTransaction.description,
      ledgerAccountId: row.ledgerAccountId,
      accountCode: row.ledgerAccount.accountCode,
      balanceBucket: row.ledgerAccount.balanceBucket,
      entrySide: row.entrySide,
      amount: toMoneyString(row.amount),
      currency: row.ledgerAccount.currency,
      walletFundingTransactionId:
        row.journalTransaction.walletFundingTransactionId,
      paymentId: row.journalTransaction.paymentId,
      refundTransactionId: row.journalTransaction.refundTransactionId,
      createdAt: row.createdAt,
    }));

    return buildPaginatedResult(items, totalItems, query.page, query.limit);
  }

  /**
   * Public financial contract for Payment Processing (UC-01 step 7-8, BR-PAY-04, BR-FIN-03).
   * Atomically moves `totalAmount` from payer wallet AVAILABLE to HELD.
   * Idempotent by `referenceNumber`.
   */
  async holdFundsForPayment(
    input: HoldPaymentFundsInput,
    tx?: PrismaTransactionClient,
  ): Promise<PaymentFinancialPostingResult> {
    const totalDecimal = parsePositiveAmount(input.totalAmount, 'totalAmount');
    const normalizedTotal = toMoneyString(totalDecimal);
    const referenceNumber = input.referenceNumber.trim();

    return this.runWithTx(tx, async (client) => {
      const existing = await client.journalTransaction.findUnique({
        where: { referenceNumber },
        include: {
          ledgerEntries: {
            include: {
              ledgerAccount: {
                select: { accountCode: true, balanceBucket: true },
              },
            },
          },
        },
      });

      if (existing) {
        const mapped = this.mapJournalToDto(existing);
        if (
          existing.transactionType !== JournalTransactionType.PAYMENT_HOLD ||
          existing.paymentId !== input.paymentId ||
          mapped.totalDebits !== normalizedTotal
        ) {
          throw new DomainException(
            DomainErrorCode.DUPLICATE_IDEMPOTENCY_KEY,
            `Reference "${referenceNumber}" was already used for a different journal posting`,
            HttpStatus.CONFLICT,
          );
        }
        const walletBalance = await this.computeWalletBalance(
          input.payerWalletId,
          client,
        );
        return {
          journal: mapped,
          walletBalance,
          idempotentReplay: true,
        };
      }

      const accounts = await this.getWalletLedgerAccounts(
        input.payerWalletId,
        client,
      );

      const journal = await this.postBalancedJournal(
        {
          referenceNumber,
          transactionType: JournalTransactionType.PAYMENT_HOLD,
          description:
            input.description ??
            `Payment hold for payment #${input.paymentId.toString()}`,
          paymentId: input.paymentId,
          actorUserId: input.actorUserId ?? null,
          actorType: input.actorType ?? ActorType.SYSTEM,
          correlationId: input.correlationId ?? referenceNumber,
          entries: [
            {
              ledgerAccountId: accounts.availableAccount.id,
              entrySide: EntrySide.DEBIT,
              amount: normalizedTotal,
            },
            {
              ledgerAccountId: accounts.heldAccount.id,
              entrySide: EntrySide.CREDIT,
              amount: normalizedTotal,
            },
          ],
        },
        client,
      );

      const walletBalance = await this.computeWalletBalance(
        input.payerWalletId,
        client,
      );

      return {
        journal,
        walletBalance,
        idempotentReplay: false,
      };
    });
  }

  /**
   * Public financial contract for Payment Processing (UC-01 step 12, UC-02 step 9-11, FR-17).
   * Atomically settles a held payment into Biller Settlement Clearing + Fee Revenue,
   * and (if agent-assisted with commission > 0) credits the Agent Wallet from Commission Expense.
   * Idempotent by `referenceNumber`.
   */
  async settlePaymentHold(
    input: SettlePaymentHoldInput,
    tx?: PrismaTransactionClient,
  ): Promise<PaymentSettlementPostingResult> {
    const billDecimal = parsePositiveAmount(input.billAmount, 'billAmount');
    const feeDecimal = parseNonNegativeAmount(input.serviceFee, 'serviceFee');
    const commissionDecimal = parseNonNegativeAmount(
      input.agentCommission ?? '0.00',
      'agentCommission',
    );

    if (
      commissionDecimal.gt(0) &&
      (input.agentWalletId === undefined || input.agentWalletId === null)
    ) {
      throw new DomainException(
        DomainErrorCode.VALIDATION_ERROR,
        'agentWalletId is required when agentCommission is greater than 0.00 EGP',
        HttpStatus.BAD_REQUEST,
      );
    }

    if (commissionDecimal.gt(feeDecimal)) {
      throw new DomainException(
        DomainErrorCode.VALIDATION_ERROR,
        'agentCommission cannot exceed serviceFee',
        HttpStatus.BAD_REQUEST,
      );
    }

    const normalizedBill = toMoneyString(billDecimal);
    const normalizedFee = toMoneyString(feeDecimal);
    const normalizedCommission = toMoneyString(commissionDecimal);
    const normalizedTotal = sumMoneyAmounts(billDecimal, feeDecimal);
    const referenceNumber = input.referenceNumber.trim();
    const commissionRef = (
      input.commissionReferenceNumber ?? `${referenceNumber}-COMM`
    ).trim();

    return this.runWithTx(tx, async (client) => {
      const existingSettlement = await client.journalTransaction.findUnique({
        where: { referenceNumber },
        include: {
          ledgerEntries: {
            include: {
              ledgerAccount: {
                select: { accountCode: true, balanceBucket: true },
              },
            },
          },
        },
      });

      if (existingSettlement) {
        const mappedSettlement = this.mapJournalToDto(existingSettlement);
        if (
          existingSettlement.transactionType !==
            JournalTransactionType.PAYMENT_SETTLEMENT ||
          existingSettlement.paymentId !== input.paymentId ||
          mappedSettlement.totalDebits !== normalizedTotal
        ) {
          throw new DomainException(
            DomainErrorCode.DUPLICATE_IDEMPOTENCY_KEY,
            `Reference "${referenceNumber}" was already used for a different settlement posting`,
            HttpStatus.CONFLICT,
          );
        }

        const existingCommission =
          commissionDecimal.gt(0)
            ? await client.journalTransaction.findUnique({
                where: { referenceNumber: commissionRef },
                include: {
                  ledgerEntries: {
                    include: {
                      ledgerAccount: {
                        select: { accountCode: true, balanceBucket: true },
                      },
                    },
                  },
                },
              })
            : null;

        const payerWalletBalance = await this.computeWalletBalance(
          input.payerWalletId,
          client,
        );
        const agentWalletBalance = input.agentWalletId
          ? await this.computeWalletBalance(input.agentWalletId, client)
          : null;

        return {
          settlementJournal: mappedSettlement,
          commissionJournal: existingCommission
            ? this.mapJournalToDto(existingCommission)
            : null,
          payerWalletBalance,
          agentWalletBalance,
          idempotentReplay: true,
        };
      }

      const walletIdsToLock = input.agentWalletId
        ? [input.payerWalletId, input.agentWalletId]
        : [input.payerWalletId];
      await this.lockWalletsForUpdate(walletIdsToLock, client);

      const payerAccounts = await this.getWalletLedgerAccounts(
        input.payerWalletId,
        client,
      );
      const billerClearing = await this.ensureSystemLedgerAccount(
        SystemLedgerAccountCode.BILLER_SETTLEMENT_CLEARING,
        client,
      );

      const settlementEntries: {
        ledgerAccountId: bigint;
        entrySide: EntrySide;
        amount: DecimalAmountString;
      }[] = [
        {
          ledgerAccountId: payerAccounts.heldAccount.id,
          entrySide: EntrySide.DEBIT,
          amount: normalizedTotal,
        },
        {
          ledgerAccountId: billerClearing.id,
          entrySide: EntrySide.CREDIT,
          amount: normalizedBill,
        },
      ];

      if (feeDecimal.gt(0)) {
        const feeRevenue = await this.ensureSystemLedgerAccount(
          SystemLedgerAccountCode.FEE_REVENUE,
          client,
        );
        settlementEntries.push({
          ledgerAccountId: feeRevenue.id,
          entrySide: EntrySide.CREDIT,
          amount: normalizedFee,
        });
      }

      const settlementJournal = await this.postBalancedJournal(
        {
          referenceNumber,
          transactionType: JournalTransactionType.PAYMENT_SETTLEMENT,
          description:
            input.description ??
            `Payment settlement for payment #${input.paymentId.toString()}`,
          paymentId: input.paymentId,
          actorUserId: input.actorUserId ?? null,
          actorType: input.actorType ?? ActorType.SYSTEM,
          correlationId: input.correlationId ?? referenceNumber,
          entries: settlementEntries,
        },
        client,
      );

      let commissionJournal: PostedJournalTransaction | null = null;
      if (input.agentWalletId && commissionDecimal.gt(0)) {
        const agentAccounts = await this.getWalletLedgerAccounts(
          input.agentWalletId,
          client,
        );
        const commissionExpense = await this.ensureSystemLedgerAccount(
          SystemLedgerAccountCode.AGENT_COMMISSION_EXPENSE,
          client,
        );

        commissionJournal = await this.postBalancedJournal(
          {
            referenceNumber: commissionRef,
            transactionType: JournalTransactionType.AGENT_COMMISSION,
            description: `Agent commission (40% of fee) for payment #${input.paymentId.toString()}`,
            paymentId: input.paymentId,
            actorUserId: input.actorUserId ?? null,
            actorType: input.actorType ?? ActorType.SYSTEM,
            correlationId: input.correlationId ?? referenceNumber,
            entries: [
              {
                ledgerAccountId: commissionExpense.id,
                entrySide: EntrySide.DEBIT,
                amount: normalizedCommission,
              },
              {
                ledgerAccountId: agentAccounts.availableAccount.id,
                entrySide: EntrySide.CREDIT,
                amount: normalizedCommission,
              },
            ],
          },
          client,
        );
      }

      const payerWalletBalance = await this.computeWalletBalance(
        input.payerWalletId,
        client,
      );
      const agentWalletBalance = input.agentWalletId
        ? await this.computeWalletBalance(input.agentWalletId, client)
        : null;

      return {
        settlementJournal,
        commissionJournal,
        payerWalletBalance,
        agentWalletBalance,
        idempotentReplay: false,
      };
    });
  }

  /**
   * Public financial contract for Payment Processing (UC-04, BR-PAY-04).
   * Atomically releases held funds from HELD back to AVAILABLE on biller refusal.
   * Idempotent by `referenceNumber`.
   */
  async releasePaymentHold(
    input: ReleasePaymentHoldInput,
    tx?: PrismaTransactionClient,
  ): Promise<PaymentFinancialPostingResult> {
    const totalDecimal = parsePositiveAmount(input.totalAmount, 'totalAmount');
    const normalizedTotal = toMoneyString(totalDecimal);
    const referenceNumber = input.referenceNumber.trim();

    return this.runWithTx(tx, async (client) => {
      const existing = await client.journalTransaction.findUnique({
        where: { referenceNumber },
        include: {
          ledgerEntries: {
            include: {
              ledgerAccount: {
                select: { accountCode: true, balanceBucket: true },
              },
            },
          },
        },
      });

      if (existing) {
        const mapped = this.mapJournalToDto(existing);
        if (
          existing.transactionType !==
            JournalTransactionType.PAYMENT_HOLD_RELEASE ||
          existing.paymentId !== input.paymentId ||
          mapped.totalDebits !== normalizedTotal
        ) {
          throw new DomainException(
            DomainErrorCode.DUPLICATE_IDEMPOTENCY_KEY,
            `Reference "${referenceNumber}" was already used for a different hold release posting`,
            HttpStatus.CONFLICT,
          );
        }
        const walletBalance = await this.computeWalletBalance(
          input.payerWalletId,
          client,
        );
        return {
          journal: mapped,
          walletBalance,
          idempotentReplay: true,
        };
      }

      const accounts = await this.getWalletLedgerAccounts(
        input.payerWalletId,
        client,
      );

      const journal = await this.postBalancedJournal(
        {
          referenceNumber,
          transactionType: JournalTransactionType.PAYMENT_HOLD_RELEASE,
          description:
            input.reason ??
            `Hold release for failed payment #${input.paymentId.toString()}`,
          paymentId: input.paymentId,
          actorUserId: input.actorUserId ?? null,
          actorType: input.actorType ?? ActorType.SYSTEM,
          correlationId: input.correlationId ?? referenceNumber,
          entries: [
            {
              ledgerAccountId: accounts.heldAccount.id,
              entrySide: EntrySide.DEBIT,
              amount: normalizedTotal,
            },
            {
              ledgerAccountId: accounts.availableAccount.id,
              entrySide: EntrySide.CREDIT,
              amount: normalizedTotal,
            },
          ],
        },
        client,
      );

      const walletBalance = await this.computeWalletBalance(
        input.payerWalletId,
        client,
      );

      return {
        journal,
        walletBalance,
        idempotentReplay: false,
      };
    });
  }

  /**
   * Public financial contract for Completed-Payment Refunds (UC-06, BR-REF-01, AMB-01).
   * Credits bill amount only back to the customer's AVAILABLE wallet account;
   * service fees and agent commissions remain untouched.
   * Idempotent by `referenceNumber`.
   */
  async postCompletedPaymentRefund(
    input: PostDisputeRefundInput,
    tx?: PrismaTransactionClient,
  ): Promise<PaymentFinancialPostingResult> {
    const refundDecimal = parsePositiveAmount(
      input.refundAmount,
      'refundAmount',
    );
    const normalizedRefund = toMoneyString(refundDecimal);
    const referenceNumber = input.referenceNumber.trim();
    const sourceCode =
      input.sourceAccountCode ??
      SystemLedgerAccountCode.BILLER_SETTLEMENT_CLEARING;

    return this.runWithTx(tx, async (client) => {
      const existing = await client.journalTransaction.findUnique({
        where: { referenceNumber },
        include: {
          ledgerEntries: {
            include: {
              ledgerAccount: {
                select: { accountCode: true, balanceBucket: true },
              },
            },
          },
        },
      });

      if (existing) {
        const mapped = this.mapJournalToDto(existing);
        if (
          existing.transactionType !== JournalTransactionType.DISPUTE_REFUND ||
          existing.refundTransactionId !== input.refundTransactionId ||
          mapped.totalDebits !== normalizedRefund
        ) {
          throw new DomainException(
            DomainErrorCode.DUPLICATE_IDEMPOTENCY_KEY,
            `Reference "${referenceNumber}" was already used for a different refund posting`,
            HttpStatus.CONFLICT,
          );
        }
        const walletBalance = await this.computeWalletBalance(
          input.recipientWalletId,
          client,
        );
        return {
          journal: mapped,
          walletBalance,
          idempotentReplay: true,
        };
      }

      const recipientAccounts = await this.getWalletLedgerAccounts(
        input.recipientWalletId,
        client,
      );
      const sourceAccount = await this.ensureSystemLedgerAccount(
        sourceCode,
        client,
      );

      const journal = await this.postBalancedJournal(
        {
          referenceNumber,
          transactionType: JournalTransactionType.DISPUTE_REFUND,
          description:
            input.reason ??
            `Approved dispute refund #${input.refundTransactionId.toString()} (bill amount only)`,
          refundTransactionId: input.refundTransactionId,
          actorUserId: input.actorUserId ?? null,
          actorType:
            input.actorType ??
            (input.actorUserId !== undefined && input.actorUserId !== null
              ? ActorType.SUPPORT
              : ActorType.SYSTEM),
          correlationId: input.correlationId ?? referenceNumber,
          entries: [
            {
              ledgerAccountId: sourceAccount.id,
              entrySide: EntrySide.DEBIT,
              amount: normalizedRefund,
            },
            {
              ledgerAccountId: recipientAccounts.availableAccount.id,
              entrySide: EntrySide.CREDIT,
              amount: normalizedRefund,
            },
          ],
        },
        client,
      );

      const walletBalance = await this.computeWalletBalance(
        input.recipientWalletId,
        client,
      );

      return {
        journal,
        walletBalance,
        idempotentReplay: false,
      };
    });
  }

  /**
   * Aggregated daily operational financial totals derived from immutable ledger
   * entries and payment records for a UTC calendar date (FR-28, US-32).
   */
  async getDailyOperationalTotals(date: Date): Promise<DailyOperationalTotals> {
    const { dateStr, start, end } = getUtcDayRange(date);

    const [entries, payments] = await Promise.all([
      this.prisma.ledgerEntry.findMany({
        where: {
          createdAt: { gte: start, lt: end },
          journalTransaction: {
            status: JournalStatus.POSTED,
          },
        },
        select: {
          entrySide: true,
          amount: true,
          ledgerAccount: {
            select: {
              accountCode: true,
              balanceBucket: true,
            },
          },
          journalTransaction: {
            select: {
              transactionType: true,
            },
          },
        },
      }),
      this.prisma.payment.findMany({
        where: {
          createdAt: { gte: start, lt: end },
        },
        select: {
          billerId: true,
          status: true,
          billAmount: true,
          serviceFee: true,
          agentCommission: true,
          biller: {
            select: {
              code: true,
              name: true,
            },
          },
        },
      }),
    ]);

    let totalDebits = new Prisma.Decimal(0);
    let totalCredits = new Prisma.Decimal(0);
    let totalFeesEarned = new Prisma.Decimal(0);
    let totalAgentCommissionsPaid = new Prisma.Decimal(0);
    let totalCardTopUps = new Prisma.Decimal(0);
    let totalAgentCashTopUps = new Prisma.Decimal(0);
    let totalDisputeRefunds = new Prisma.Decimal(0);

    for (const entry of entries) {
      const amount = new Prisma.Decimal(entry.amount);
      if (entry.entrySide === EntrySide.DEBIT) {
        totalDebits = totalDebits.plus(amount);
      } else {
        totalCredits = totalCredits.plus(amount);
      }

      if (
        entry.ledgerAccount.accountCode ===
          SystemLedgerAccountCode.FEE_REVENUE &&
        entry.entrySide === EntrySide.CREDIT
      ) {
        totalFeesEarned = totalFeesEarned.plus(amount);
      }

      if (
        entry.journalTransaction.transactionType ===
          JournalTransactionType.AGENT_COMMISSION &&
        entry.entrySide === EntrySide.CREDIT
      ) {
        totalAgentCommissionsPaid = totalAgentCommissionsPaid.plus(amount);
      }

      if (
        entry.journalTransaction.transactionType ===
          JournalTransactionType.TOP_UP_CARD &&
        entry.entrySide === EntrySide.CREDIT
      ) {
        totalCardTopUps = totalCardTopUps.plus(amount);
      }

      if (
        entry.journalTransaction.transactionType ===
          JournalTransactionType.TOP_UP_AGENT_CASH &&
        entry.entrySide === EntrySide.CREDIT
      ) {
        totalAgentCashTopUps = totalAgentCashTopUps.plus(amount);
      }

      if (
        entry.journalTransaction.transactionType ===
          JournalTransactionType.DISPUTE_REFUND &&
        entry.entrySide === EntrySide.CREDIT
      ) {
        totalDisputeRefunds = totalDisputeRefunds.plus(amount);
      }
    }

    let completedPaymentCount = 0;
    let failedPaymentCount = 0;
    let refundedPaymentCount = 0;
    let rejectedPaymentCount = 0;
    let totalPaymentVolume = new Prisma.Decimal(0);

    const billerAgg = new Map<
      bigint,
      {
        billerId: bigint;
        billerCode: string;
        billerName: string;
        totalPayments: number;
        completedCount: number;
        failedCount: number;
        refundedCount: number;
        rejectedCount: number;
        totalBillAmount: Prisma.Decimal;
        totalServiceFees: Prisma.Decimal;
        totalAgentCommissions: Prisma.Decimal;
      }
    >();

    for (const payment of payments) {
      let bucket = billerAgg.get(payment.billerId);
      if (!bucket) {
        bucket = {
          billerId: payment.billerId,
          billerCode: payment.biller.code,
          billerName: payment.biller.name,
          totalPayments: 0,
          completedCount: 0,
          failedCount: 0,
          refundedCount: 0,
          rejectedCount: 0,
          totalBillAmount: new Prisma.Decimal(0),
          totalServiceFees: new Prisma.Decimal(0),
          totalAgentCommissions: new Prisma.Decimal(0),
        };
        billerAgg.set(payment.billerId, bucket);
      }

      bucket.totalPayments += 1;
      if (payment.status === PaymentStatus.COMPLETED) {
        completedPaymentCount += 1;
        bucket.completedCount += 1;
        const bill = new Prisma.Decimal(payment.billAmount);
        const fee = new Prisma.Decimal(payment.serviceFee);
        const commission = new Prisma.Decimal(payment.agentCommission);
        totalPaymentVolume = totalPaymentVolume.plus(bill);
        bucket.totalBillAmount = bucket.totalBillAmount.plus(bill);
        bucket.totalServiceFees = bucket.totalServiceFees.plus(fee);
        bucket.totalAgentCommissions =
          bucket.totalAgentCommissions.plus(commission);
      } else if (payment.status === PaymentStatus.FAILED) {
        failedPaymentCount += 1;
        bucket.failedCount += 1;
      } else if (payment.status === PaymentStatus.REFUNDED) {
        refundedPaymentCount += 1;
        bucket.refundedCount += 1;
      } else if (payment.status === PaymentStatus.REJECTED) {
        rejectedPaymentCount += 1;
        bucket.rejectedCount += 1;
      }
    }

    const byBiller: DailyBillerOperationalSummary[] = Array.from(
      billerAgg.values(),
    )
      .sort((a, b) => a.billerCode.localeCompare(b.billerCode))
      .map((item) => ({
        billerId: item.billerId,
        billerCode: item.billerCode,
        billerName: item.billerName,
        totalPayments: item.totalPayments,
        completedCount: item.completedCount,
        failedCount: item.failedCount,
        refundedCount: item.refundedCount,
        rejectedCount: item.rejectedCount,
        totalBillAmount: toMoneyString(item.totalBillAmount),
        totalServiceFees: toMoneyString(item.totalServiceFees),
        totalAgentCommissions: toMoneyString(item.totalAgentCommissions),
      }));

    return {
      date: dateStr,
      currency: APPROVED_CURRENCY,
      totals: {
        paymentCount: payments.length,
        completedPaymentCount,
        failedPaymentCount,
        refundedPaymentCount,
        rejectedPaymentCount,
        totalPaymentVolume: toMoneyString(totalPaymentVolume),
        totalFeesEarned: toMoneyString(totalFeesEarned),
        totalAgentCommissionsPaid: toMoneyString(totalAgentCommissionsPaid),
        totalCardTopUps: toMoneyString(totalCardTopUps),
        totalAgentCashTopUps: toMoneyString(totalAgentCashTopUps),
        totalDisputeRefunds: toMoneyString(totalDisputeRefunds),
        ledgerIntegrity: {
          totalDebits: toMoneyString(totalDebits),
          totalCredits: toMoneyString(totalCredits),
          balanced: totalDebits.equals(totalCredits),
        },
      },
      byBiller,
    };
  }
}
