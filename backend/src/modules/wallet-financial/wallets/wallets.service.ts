import { Injectable, NotImplementedException } from '@nestjs/common';
import type { AuthenticatedUser } from '../../../common/types/authenticated-user.interface.js';
import { PrismaService } from '../../../prisma/prisma.service.js';
import { UsersService } from '../../identity-administration/users/users.service.js';
import { AuditService } from '../../supporting/audit/audit.service.js';
import { NotificationsService } from '../../supporting/notifications/notifications.service.js';
import type { DerivedWalletBalance } from '../ledger/interfaces/ledger-posting.interface.js';
import { LedgerService } from '../ledger/ledger.service.js';
import type {
  AgentCashTopUpDto,
  SimulatedCardTopUpDto,
} from './dto/wallet-topup.dto.js';

/**
 * Wallets & wallet funding domain service (FR-03, FR-04, US-04..07, UC-03).
 *
 * Owns: wallets, wallet_funding_transactions.
 * Delegates all ledger balance derivations and postings to LedgerService.
 */
@Injectable()
export class WalletsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly usersService: UsersService,
    private readonly ledgerService: LedgerService,
    private readonly auditService: AuditService,
    private readonly notificationsService: NotificationsService,
  ) {}

  async getWalletBalanceForUser(
    _userId: bigint,
  ): Promise<DerivedWalletBalance> {
    throw new NotImplementedException(
      'WalletsService.getWalletBalanceForUser is ready for sprint implementation',
    );
  }

  async topUpBySimulatedCard(
    _actor: AuthenticatedUser,
    _idempotencyKey: string,
    _dto: SimulatedCardTopUpDto,
  ): Promise<unknown> {
    throw new NotImplementedException(
      'WalletsService.topUpBySimulatedCard is ready for sprint implementation',
    );
  }

  async topUpByAgentCash(
    _agent: AuthenticatedUser,
    _idempotencyKey: string,
    _dto: AgentCashTopUpDto,
  ): Promise<unknown> {
    throw new NotImplementedException(
      'WalletsService.topUpByAgentCash is ready for sprint implementation',
    );
  }
}
