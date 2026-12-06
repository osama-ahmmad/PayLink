import { Injectable, NotImplementedException } from '@nestjs/common';
import { PrismaService } from '../../../prisma/prisma.service.js';
import type { PrismaTransactionClient } from '../../../prisma/prisma.types.js';
import { AuditService } from '../../supporting/audit/audit.service.js';
import type {
  DerivedWalletBalance,
  PostJournalTransactionInput,
} from './interfaces/ledger-posting.interface.js';

/**
 * Double-entry financial ledger domain service (FR-05, FR-28, BR-FIN-01..03, APR-05, APR-10).
 *
 * Primary models: ledger_accounts, journal_transactions, ledger_entries.
 *
 * Financial transaction invariants:
 * - Callers executing multi-step workflows (holds, settlements, top-ups, refunds)
 *   must pass an active `tx: PrismaTransactionClient` from `prisma.runInTransaction(...)`.
 * - Sum of DEBIT entries MUST equal sum of CREDIT entries (BR-FIN-02).
 * - Balances are derived dynamically from immutable ledger entries; never overwritten.
 */
@Injectable()
export class LedgerService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditService: AuditService,
  ) {}

  async postBalancedJournal(
    _input: PostJournalTransactionInput,
    _tx?: PrismaTransactionClient,
  ): Promise<unknown> {
    throw new NotImplementedException(
      'LedgerService.postBalancedJournal is ready for sprint implementation',
    );
  }

  async computeWalletBalance(
    _walletId: bigint,
    _tx?: PrismaTransactionClient,
  ): Promise<DerivedWalletBalance> {
    throw new NotImplementedException(
      'LedgerService.computeWalletBalance is ready for sprint implementation',
    );
  }

  async getDailyOperationalTotals(_date: Date): Promise<unknown> {
    throw new NotImplementedException(
      'LedgerService.getDailyOperationalTotals is ready for sprint implementation',
    );
  }
}
