import { HttpStatus, Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import {
  AccountStatus,
  ActorType,
  EntrySide,
  JournalStatus,
  JournalTransactionType,
  NotificationChannel,
  UserRole,
  WalletFundingStatus,
  WalletFundingType,
} from '../../../common/enums/domain.enums.js';
import {
  DomainErrorCode,
  DomainException,
} from '../../../common/exceptions/domain.exception.js';
import type { PaginationQueryDto } from '../../../common/dto/pagination-query.dto.js';
import type { AuthenticatedUser } from '../../../common/types/authenticated-user.interface.js';
import {
  buildPaginatedResult,
  DECIMAL_AMOUNT_PATTERN,
  type DecimalAmountString,
  type PaginatedResult,
} from '../../../common/types/shared-contracts.interface.js';
import { toMoneyString } from '../../../common/utils/serialization.util.js';
import { Prisma } from '../../../generated/prisma/client.js';
import { PrismaService } from '../../../prisma/prisma.service.js';
import type { PrismaTransactionClient } from '../../../prisma/prisma.types.js';
import type { UserProfileDto } from '../../identity-administration/users/dto/user-account.dto.js';
import { UsersService } from '../../identity-administration/users/users.service.js';
import { AuditService } from '../../supporting/audit/audit.service.js';
import { NotificationsService } from '../../supporting/notifications/notifications.service.js';
import {
  enqueueFinancialNotification,
  recordFinancialAudit,
} from '../common/safe-supporting.util.js';
import type { ListLedgerEntriesQueryDto } from '../ledger/dto/ledger-query.dto.js';
import {
  type DerivedWalletBalance,
  SystemLedgerAccountCode,
  type WalletLedgerEntryView,
} from '../ledger/interfaces/ledger-posting.interface.js';
import { LedgerService } from '../ledger/ledger.service.js';
import type {
  AgentCashTopUpDto,
  AgentWalletSummaryDto,
  ListWalletFundingsQueryDto,
  SimulatedCardTopUpDto,
  WalletDetailsDto,
  WalletFundingResponseDto,
  WalletFundingResultDto,
  WalletSummaryDto,
} from './dto/wallet-topup.dto.js';
import {
  authorizeSimulatedCard,
  validateSimulatedCardInput,
} from './utils/mock-card-gateway.util.js';

/**
 * Approved per-transaction top-up bounds (FR-04, US-06, UC-03, AMB-03).
 */
export const MIN_TOP_UP_AMOUNT_EGP = new Prisma.Decimal('5.00');
export const MAX_TOP_UP_AMOUNT_EGP = new Prisma.Decimal('10000.00');

function assertValidIdempotencyKey(rawKey: string | undefined): string {
  const trimmed = rawKey?.trim() ?? '';
  if (trimmed.length === 0 || trimmed.length > 128) {
    throw new DomainException(
      DomainErrorCode.VALIDATION_ERROR,
      'Idempotency-Key header is required and must be between 1 and 128 characters',
      HttpStatus.BAD_REQUEST,
    );
  }
  return trimmed;
}

function assertFundingAmountWithinBounds(rawAmount: string): DecimalAmountString {
  const trimmed = rawAmount.trim();
  if (!DECIMAL_AMOUNT_PATTERN.test(trimmed)) {
    throw new DomainException(
      DomainErrorCode.VALIDATION_ERROR,
      'amount must be a valid decimal with up to 2 decimal places',
      HttpStatus.BAD_REQUEST,
    );
  }
  const amount = new Prisma.Decimal(trimmed);
  if (amount.lt(MIN_TOP_UP_AMOUNT_EGP) || amount.gt(MAX_TOP_UP_AMOUNT_EGP)) {
    throw new DomainException(
      DomainErrorCode.LIMIT_EXCEEDED,
      `Top-up amount must be between ${toMoneyString(MIN_TOP_UP_AMOUNT_EGP)} and ${toMoneyString(MAX_TOP_UP_AMOUNT_EGP)} EGP`,
      HttpStatus.UNPROCESSABLE_ENTITY,
    );
  }
  return toMoneyString(amount);
}

function mapRoleToActorType(role: UserRole): ActorType {
  switch (role) {
    case UserRole.ADMIN:
      return ActorType.ADMIN;
    case UserRole.SUPPORT:
      return ActorType.SUPPORT;
    case UserRole.AGENT:
      return ActorType.AGENT;
    case UserRole.CUSTOMER:
      return ActorType.CUSTOMER;
  }
}

function mapFundingRow(row: {
  readonly id: bigint;
  readonly walletId: bigint;
  readonly sourceWalletId: bigint | null;
  readonly initiatedByUserId: bigint;
  readonly referenceNumber: string;
  readonly idempotencyKey: string;
  readonly transactionType: WalletFundingType;
  readonly amount: Prisma.Decimal;
  readonly status: WalletFundingStatus;
  readonly externalReference: string | null;
  readonly completedAt: Date | null;
  readonly createdAt: Date;
  readonly updatedAt: Date;
}): WalletFundingResponseDto {
  return {
    id: row.id,
    walletId: row.walletId,
    sourceWalletId: row.sourceWalletId,
    initiatedByUserId: row.initiatedByUserId,
    referenceNumber: row.referenceNumber,
    idempotencyKey: row.idempotencyKey,
    transactionType: row.transactionType,
    amount: toMoneyString(row.amount),
    status: row.status,
    externalReference: row.externalReference,
    completedAt: row.completedAt,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function generateReference(prefix: string): string {
  const token = randomUUID().replace(/-/g, '').slice(0, 14).toUpperCase();
  return `${prefix}-${token}`;
}

/**
 * Wallets, Wallet Funding / Top-up & Agent Wallet Operations domain service
 * (FR-03, FR-04, FR-05, FR-17, US-04..07, UC-02, UC-03, AMB-03, AMB-04, ASM-04, ASM-05, DEC-05, DEC-08).
 *
 * Primary models: wallets, wallet_funding_transactions.
 * Delegates all ledger balance derivations and double-entry postings to LedgerService.
 * Agent Wallet behavior is strictly transaction-based over Wallet, WalletFundingTransaction,
 * Payment, and LedgerEntry records (APR-06, DEC-08).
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

  private assertUserEligibleForFunding(
    user: UserProfileDto,
    label: string,
  ): void {
    if (
      user.status === AccountStatus.DEACTIVATED ||
      user.deletedAt !== null
    ) {
      throw new DomainException(
        DomainErrorCode.ACCOUNT_BLOCKED,
        `${label} account is deactivated and cannot perform funding operations`,
        HttpStatus.FORBIDDEN,
      );
    }

    // Per FR-19 / BR-FRD-01, VELOCITY_BLOCKED rejects bill payments while
    // permitting balance checks and top-ups. MANUALLY_BLOCKED blocks top-ups.
    if (user.status === AccountStatus.MANUALLY_BLOCKED) {
      throw new DomainException(
        DomainErrorCode.ACCOUNT_BLOCKED,
        `${label} account is blocked and cannot perform funding operations`,
        HttpStatus.FORBIDDEN,
      );
    }
  }

  /**
   * Public contract for resolving a user's wallet metadata without exposing
   * Prisma internals to other modules (used by Payment Processing).
   */
  async getWalletByUserId(
    userId: bigint,
    tx?: PrismaTransactionClient,
  ): Promise<WalletSummaryDto> {
    const db = tx ?? this.prisma;
    const wallet = await db.wallet.findUnique({
      where: { userId },
      select: {
        id: true,
        userId: true,
        currency: true,
        createdAt: true,
        updatedAt: true,
      },
    });

    if (!wallet) {
      throw new DomainException(
        DomainErrorCode.RESOURCE_NOT_FOUND,
        'Wallet not found for this user account',
        HttpStatus.NOT_FOUND,
      );
    }

    return {
      walletId: wallet.id,
      userId: wallet.userId,
      currency: wallet.currency,
      createdAt: wallet.createdAt,
      updatedAt: wallet.updatedAt,
    };
  }

  /**
   * Public contract returning dynamically derived AVAILABLE and HELD balances
   * for a user's wallet (FR-03, FR-05, US-04).
   */
  async getWalletBalanceForUser(
    userId: bigint,
    tx?: PrismaTransactionClient,
  ): Promise<DerivedWalletBalance> {
    const wallet = await this.getWalletByUserId(userId, tx);
    return this.ledgerService.computeWalletBalance(wallet.walletId, tx);
  }

  /**
   * Returns full wallet details (derived balances + independent LedgerAccounts)
   * for the authenticated wallet owner (CUSTOMER or AGENT).
   */
  async getOwnWalletDetails(
    actor: AuthenticatedUser,
  ): Promise<WalletDetailsDto> {
    const wallet = await this.getWalletByUserId(actor.userId);
    const [balance, accounts] = await Promise.all([
      this.ledgerService.computeWalletBalance(wallet.walletId),
      this.ledgerService.getWalletLedgerAccounts(wallet.walletId),
    ]);

    return {
      id: wallet.walletId,
      userId: wallet.userId,
      currency: wallet.currency,
      availableBalance: balance.availableBalance,
      heldBalance: balance.heldBalance,
      ledgerAccounts: [accounts.availableAccount, accounts.heldAccount],
      createdAt: wallet.createdAt,
      updatedAt: wallet.updatedAt,
    };
  }

  /**
   * Enforces strict owner/role access control (IDOR prevention):
   * - CUSTOMER and AGENT may only inspect their own wallet.
   * - SUPPORT and ADMIN may inspect any wallet (including deactivated users'
   *   preserved wallets and financial history per APR-03 / DEC-07).
   */
  async getWalletByIdForRequester(
    walletId: bigint,
    requester: AuthenticatedUser,
  ): Promise<WalletDetailsDto> {
    const wallet = await this.prisma.wallet.findUnique({
      where: { id: walletId },
      select: {
        id: true,
        userId: true,
        currency: true,
        createdAt: true,
        updatedAt: true,
      },
    });

    if (!wallet) {
      throw new DomainException(
        DomainErrorCode.RESOURCE_NOT_FOUND,
        `Wallet ${walletId.toString()} was not found`,
        HttpStatus.NOT_FOUND,
      );
    }

    const isPrivileged =
      requester.role === UserRole.ADMIN || requester.role === UserRole.SUPPORT;
    if (!isPrivileged && wallet.userId !== requester.userId) {
      throw new DomainException(
        DomainErrorCode.FORBIDDEN,
        'You do not have permission to access another user wallet',
        HttpStatus.FORBIDDEN,
      );
    }

    const [balance, accounts] = await Promise.all([
      this.ledgerService.computeWalletBalance(wallet.id),
      this.ledgerService.getWalletLedgerAccounts(wallet.id),
    ]);

    return {
      id: wallet.id,
      userId: wallet.userId,
      currency: wallet.currency,
      availableBalance: balance.availableBalance,
      heldBalance: balance.heldBalance,
      ledgerAccounts: [accounts.availableAccount, accounts.heldAccount],
      createdAt: wallet.createdAt,
      updatedAt: wallet.updatedAt,
    };
  }

  /**
   * Returns paginated immutable ledger entry history for the authenticated user's wallet.
   */
  async listOwnWalletTransactions(
    actor: AuthenticatedUser,
    query: ListLedgerEntriesQueryDto,
  ): Promise<PaginatedResult<WalletLedgerEntryView>> {
    const wallet = await this.getWalletByUserId(actor.userId);
    return this.ledgerService.listWalletEntries(wallet.walletId, query);
  }

  /**
   * Returns paginated immutable ledger entry history for a wallet by ID with
   * strict owner / SUPPORT / ADMIN access control (FR-03, US-05, UC-12).
   */
  async getWalletTransactionsForRequester(
    walletId: bigint,
    requester: AuthenticatedUser,
    query: ListLedgerEntriesQueryDto,
  ): Promise<PaginatedResult<WalletLedgerEntryView>> {
    // Reuses ownership & existence verification
    await this.getWalletByIdForRequester(walletId, requester);
    return this.ledgerService.listWalletEntries(walletId, query);
  }

  /**
   * Returns paginated WalletFundingTransaction history where the authenticated
   * user's wallet is either the credited destination or the agent source wallet.
   */
  async listOwnFundingTransactions(
    actor: AuthenticatedUser,
    query: ListWalletFundingsQueryDto,
  ): Promise<PaginatedResult<WalletFundingResponseDto>> {
    const wallet = await this.getWalletByUserId(actor.userId);
    const where: Prisma.WalletFundingTransactionWhereInput = {
      OR: [{ walletId: wallet.walletId }, { sourceWalletId: wallet.walletId }],
      ...(query.transactionType
        ? { transactionType: query.transactionType }
        : {}),
      ...(query.status ? { status: query.status } : {}),
    };

    const skip = (query.page - 1) * query.limit;

    const [rows, totalItems] = await Promise.all([
      this.prisma.walletFundingTransaction.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip,
        take: query.limit,
      }),
      this.prisma.walletFundingTransaction.count({ where }),
    ]);

    return buildPaginatedResult(
      rows.map(mapFundingRow),
      totalItems,
      query.page,
      query.limit,
    );
  }

  /**
   * Simulated Credit/Debit Card Wallet Top-Up (FR-04, FR-05, US-06, UC-03, AMB-03, ASM-04).
   *
   * - Allowed for CUSTOMER and AGENT (agents also fund their terminal wallet).
   * - Validates 5.00..10,000.00 EGP, Luhn card number, and non-expired date.
   * - Enforces idempotency via unique `idempotencyKey`.
   * - On simulated decline (4000-0000-0000-0002): persists FAILED funding record
   *   with zero ledger entries and returns 422.
   * - On approval: atomically posts balanced TOP_UP_CARD journal
   *   (`DEBIT SYS_EXTERNAL_CARD_CLEARING`, `CREDIT WALLET_AVAILABLE`) and marks COMPLETED.
   */
  async topUpBySimulatedCard(
    actor: AuthenticatedUser,
    idempotencyKey: string,
    dto: SimulatedCardTopUpDto,
    ipAddress?: string | null,
  ): Promise<WalletFundingResultDto> {
    if (actor.role !== UserRole.CUSTOMER && actor.role !== UserRole.AGENT) {
      throw new DomainException(
        DomainErrorCode.FORBIDDEN,
        'Only CUSTOMER or AGENT accounts may perform simulated card wallet top-ups',
        HttpStatus.FORBIDDEN,
      );
    }

    const normalizedKey = assertValidIdempotencyKey(idempotencyKey);
    const normalizedAmount = assertFundingAmountWithinBounds(dto.amount);

    // Validate card format, Luhn check, and expiry before touching persistence
    validateSimulatedCardInput({
      cardPan: dto.cardPan,
      expiryMonth: dto.expiryMonth,
      expiryYear: dto.expiryYear,
      cvv: dto.cvv,
    });

    const user = await this.usersService.findById(actor.userId);
    if (!user) {
      throw new DomainException(
        DomainErrorCode.RESOURCE_NOT_FOUND,
        'User account not found',
        HttpStatus.NOT_FOUND,
      );
    }
    this.assertUserEligibleForFunding(user, 'User');

    const wallet = await this.getWalletByUserId(actor.userId);

    // Check idempotency before initiating a new funding transaction
    const existing = await this.prisma.walletFundingTransaction.findUnique({
      where: { idempotencyKey: normalizedKey },
      include: {
        journalTransactions: {
          select: { referenceNumber: true },
          take: 1,
        },
      },
    });

    if (existing) {
      if (
        existing.initiatedByUserId !== actor.userId ||
        existing.walletId !== wallet.walletId ||
        existing.transactionType !== WalletFundingType.SIMULATED_CARD ||
        toMoneyString(existing.amount) !== normalizedAmount
      ) {
        throw new DomainException(
          DomainErrorCode.DUPLICATE_IDEMPOTENCY_KEY,
          'Idempotency-Key was already used with different top-up parameters',
          HttpStatus.CONFLICT,
        );
      }

      if (existing.status === WalletFundingStatus.FAILED) {
        throw new DomainException(
          DomainErrorCode.VALIDATION_ERROR,
          'Simulated card authorization was declined by card gateway',
          HttpStatus.UNPROCESSABLE_ENTITY,
        );
      }

      if (existing.status === WalletFundingStatus.COMPLETED) {
        const walletBalance = await this.ledgerService.computeWalletBalance(
          wallet.walletId,
        );
        return {
          funding: mapFundingRow(existing),
          journalReferenceNumber:
            existing.journalTransactions[0]?.referenceNumber ?? null,
          walletBalance,
          idempotentReplay: true,
        };
      }

      throw new DomainException(
        DomainErrorCode.CONFLICT,
        'A top-up with this Idempotency-Key is currently in progress',
        HttpStatus.CONFLICT,
      );
    }

    const txOutcome = await this.prisma.runInTransaction(async (tx) => {
      const referenceNumber = generateReference('FND-CARD');

      const initiated = await tx.walletFundingTransaction.create({
        data: {
          walletId: wallet.walletId,
          sourceWalletId: null,
          initiatedByUserId: actor.userId,
          referenceNumber,
          idempotencyKey: normalizedKey,
          transactionType: WalletFundingType.SIMULATED_CARD,
          amount: new Prisma.Decimal(normalizedAmount),
          status: WalletFundingStatus.INITIATED,
        },
      });

      const gatewayResult = authorizeSimulatedCard({
        cardPan: dto.cardPan,
        expiryMonth: dto.expiryMonth,
        expiryYear: dto.expiryYear,
        cvv: dto.cvv,
      });

      if (!gatewayResult.approved) {
        const failedFunding = await tx.walletFundingTransaction.update({
          where: { id: initiated.id },
          data: {
            status: WalletFundingStatus.FAILED,
            externalReference: gatewayResult.externalReference,
          },
        });

        await recordFinancialAudit(
          this.auditService,
          {
            actorUserId: actor.userId,
            actorType: mapRoleToActorType(actor.role),
            action: 'WALLET_CARD_TOP_UP_FAILED',
            entityType: 'WalletFundingTransaction',
            entityId: failedFunding.id,
            beforeState: { status: WalletFundingStatus.INITIATED },
            afterState: {
              status: WalletFundingStatus.FAILED,
              amount: normalizedAmount,
              cardLast4: gatewayResult.last4,
              externalReference: gatewayResult.externalReference,
            },
            rationale:
              gatewayResult.declineReason ?? 'Simulated card authorization declined',
            ipAddress: ipAddress ?? null,
            correlationId: referenceNumber,
          },
          tx,
        );

        return {
          declined: true as const,
          declineReason:
            gatewayResult.declineReason ??
            'Simulated card authorization was declined by card gateway',
        };
      }

      const clearingAccount = await this.ledgerService.ensureSystemLedgerAccount(
        SystemLedgerAccountCode.EXTERNAL_CARD_CLEARING,
        tx,
      );
      const walletAccounts = await this.ledgerService.getWalletLedgerAccounts(
        wallet.walletId,
        tx,
      );

      const journalReferenceNumber = `JRN-${referenceNumber}`;
      const journal = await this.ledgerService.postBalancedJournal(
        {
          referenceNumber: journalReferenceNumber,
          transactionType: JournalTransactionType.TOP_UP_CARD,
          description: `Simulated card top-up (****${gatewayResult.last4})`,
          walletFundingTransactionId: initiated.id,
          actorUserId: actor.userId,
          actorType: mapRoleToActorType(actor.role),
          correlationId: referenceNumber,
          ipAddress: ipAddress ?? null,
          entries: [
            {
              ledgerAccountId: clearingAccount.id,
              entrySide: EntrySide.DEBIT,
              amount: normalizedAmount,
            },
            {
              ledgerAccountId: walletAccounts.availableAccount.id,
              entrySide: EntrySide.CREDIT,
              amount: normalizedAmount,
            },
          ],
        },
        tx,
      );

      const completedFunding = await tx.walletFundingTransaction.update({
        where: { id: initiated.id },
        data: {
          status: WalletFundingStatus.COMPLETED,
          externalReference: gatewayResult.externalReference,
          completedAt: new Date(),
        },
      });

      const walletBalance = await this.ledgerService.computeWalletBalance(
        wallet.walletId,
        tx,
      );

      await recordFinancialAudit(
        this.auditService,
        {
          actorUserId: actor.userId,
          actorType: mapRoleToActorType(actor.role),
          action: 'WALLET_CARD_TOP_UP_COMPLETED',
          entityType: 'WalletFundingTransaction',
          entityId: completedFunding.id,
          beforeState: { status: WalletFundingStatus.INITIATED },
          afterState: {
            status: WalletFundingStatus.COMPLETED,
            amount: normalizedAmount,
            cardLast4: gatewayResult.last4,
            journalReferenceNumber: journal.referenceNumber,
            availableBalance: walletBalance.availableBalance,
          },
          rationale: 'Simulated card wallet top-up completed',
          ipAddress: ipAddress ?? null,
          correlationId: referenceNumber,
        },
        tx,
      );

      await enqueueFinancialNotification(
        this.notificationsService,
        {
          recipientUserId: actor.userId,
          channel: NotificationChannel.SMS,
          destination: user.phoneNumber,
          messageBody: `PayLink: Your wallet has been topped up with ${normalizedAmount} EGP (Ref: ${referenceNumber}). Available balance: ${walletBalance.availableBalance} EGP.`,
        },
        tx,
      );

      await enqueueFinancialNotification(
        this.notificationsService,
        {
          recipientUserId: actor.userId,
          channel: NotificationChannel.PUSH,
          destination: user.phoneNumber,
          messageBody: `Wallet top-up of ${normalizedAmount} EGP succeeded. Available balance: ${walletBalance.availableBalance} EGP.`,
        },
        tx,
      );

      return {
        declined: false as const,
        result: {
          funding: mapFundingRow(completedFunding),
          journalReferenceNumber: journal.referenceNumber,
          walletBalance,
          idempotentReplay: false,
        } satisfies WalletFundingResultDto,
      };
    });

    if (txOutcome.declined) {
      throw new DomainException(
        DomainErrorCode.VALIDATION_ERROR,
        txOutcome.declineReason,
        HttpStatus.UNPROCESSABLE_ENTITY,
      );
    }

    return txOutcome.result;
  }

  /**
   * Agent Cash Deposit Wallet Top-Up (FR-04, FR-05, US-07, UC-03, ASM-05, AMB-03, AMB-04, DEC-08).
   *
   * - Strictly restricted to authenticated AGENT role.
   * - Transfers funds closed-loop from Agent AVAILABLE balance to Customer AVAILABLE balance.
   * - Locks both wallets in ascending ID order (`FOR UPDATE`) to prevent deadlocks & negative balances.
   * - Enforces idempotency via unique `idempotencyKey`.
   */
  async topUpByAgentCash(
    agent: AuthenticatedUser,
    idempotencyKey: string,
    dto: AgentCashTopUpDto,
    ipAddress?: string | null,
  ): Promise<WalletFundingResultDto> {
    if (agent.role !== UserRole.AGENT) {
      throw new DomainException(
        DomainErrorCode.FORBIDDEN,
        'Only authorized retail agents may execute agent cash top-ups',
        HttpStatus.FORBIDDEN,
      );
    }

    const normalizedKey = assertValidIdempotencyKey(idempotencyKey);
    const normalizedAmount = assertFundingAmountWithinBounds(dto.amount);
    const customerPhone = dto.customerPhoneNumber.trim();

    const [agentUser, customerUser] = await Promise.all([
      this.usersService.findById(agent.userId),
      this.usersService.findByPhoneNumber(customerPhone),
    ]);

    if (!agentUser) {
      throw new DomainException(
        DomainErrorCode.RESOURCE_NOT_FOUND,
        'Agent account not found',
        HttpStatus.NOT_FOUND,
      );
    }
    this.assertUserEligibleForFunding(agentUser, 'Agent');

    if (!customerUser) {
      throw new DomainException(
        DomainErrorCode.RESOURCE_NOT_FOUND,
        'Customer account with the provided phone number was not found',
        HttpStatus.NOT_FOUND,
      );
    }

    if (customerUser.id === agentUser.id) {
      throw new DomainException(
        DomainErrorCode.VALIDATION_ERROR,
        'Agent cannot perform an agent cash top-up to their own wallet',
        HttpStatus.UNPROCESSABLE_ENTITY,
      );
    }

    if (customerUser.role !== UserRole.CUSTOMER) {
      throw new DomainException(
        DomainErrorCode.VALIDATION_ERROR,
        'Agent cash top-up destination must be a CUSTOMER account',
        HttpStatus.UNPROCESSABLE_ENTITY,
      );
    }
    this.assertUserEligibleForFunding(customerUser, 'Customer');

    const [agentWallet, customerWallet] = await Promise.all([
      this.getWalletByUserId(agentUser.id),
      this.getWalletByUserId(customerUser.id),
    ]);

    if (agentWallet.walletId === customerWallet.walletId) {
      throw new DomainException(
        DomainErrorCode.VALIDATION_ERROR,
        'Source agent wallet and destination customer wallet must be distinct',
        HttpStatus.UNPROCESSABLE_ENTITY,
      );
    }

    // Check idempotency before executing transfer
    const existing = await this.prisma.walletFundingTransaction.findUnique({
      where: { idempotencyKey: normalizedKey },
      include: {
        journalTransactions: {
          select: { referenceNumber: true },
          take: 1,
        },
      },
    });

    if (existing) {
      if (
        existing.initiatedByUserId !== agent.userId ||
        existing.walletId !== customerWallet.walletId ||
        existing.sourceWalletId !== agentWallet.walletId ||
        existing.transactionType !== WalletFundingType.AGENT_CASH ||
        toMoneyString(existing.amount) !== normalizedAmount
      ) {
        throw new DomainException(
          DomainErrorCode.DUPLICATE_IDEMPOTENCY_KEY,
          'Idempotency-Key was already used with different agent cash top-up parameters',
          HttpStatus.CONFLICT,
        );
      }

      if (existing.status === WalletFundingStatus.COMPLETED) {
        const walletBalance = await this.ledgerService.computeWalletBalance(
          agentWallet.walletId,
        );
        return {
          funding: mapFundingRow(existing),
          journalReferenceNumber:
            existing.journalTransactions[0]?.referenceNumber ?? null,
          walletBalance,
          idempotentReplay: true,
        };
      }

      throw new DomainException(
        DomainErrorCode.CONFLICT,
        'An agent cash top-up with this Idempotency-Key is not in a replayable completed state',
        HttpStatus.CONFLICT,
      );
    }

    return this.prisma.runInTransaction(async (tx) => {
      // Lock both wallets in strictly ascending ID order (BR-FIN-03, deadlock-free)
      await this.ledgerService.lockWalletsForUpdate(
        [agentWallet.walletId, customerWallet.walletId],
        tx,
      );

      const agentBalanceBefore = await this.ledgerService.computeWalletBalance(
        agentWallet.walletId,
        tx,
      );
      if (
        new Prisma.Decimal(agentBalanceBefore.availableBalance).lt(
          new Prisma.Decimal(normalizedAmount),
        )
      ) {
        throw new DomainException(
          DomainErrorCode.INSUFFICIENT_FUNDS,
          'Agent wallet has insufficient available balance for this cash top-up',
          HttpStatus.UNPROCESSABLE_ENTITY,
        );
      }

      const agentAccounts = await this.ledgerService.getWalletLedgerAccounts(
        agentWallet.walletId,
        tx,
      );
      const customerAccounts = await this.ledgerService.getWalletLedgerAccounts(
        customerWallet.walletId,
        tx,
      );

      const referenceNumber = generateReference('FND-AGT');

      const initiated = await tx.walletFundingTransaction.create({
        data: {
          walletId: customerWallet.walletId,
          sourceWalletId: agentWallet.walletId,
          initiatedByUserId: agent.userId,
          referenceNumber,
          idempotencyKey: normalizedKey,
          transactionType: WalletFundingType.AGENT_CASH,
          amount: new Prisma.Decimal(normalizedAmount),
          status: WalletFundingStatus.INITIATED,
        },
      });

      const journalReferenceNumber = `JRN-${referenceNumber}`;
      const journal = await this.ledgerService.postBalancedJournal(
        {
          referenceNumber: journalReferenceNumber,
          transactionType: JournalTransactionType.TOP_UP_AGENT_CASH,
          description: `Agent cash deposit to customer ${customerUser.phoneNumber}`,
          walletFundingTransactionId: initiated.id,
          actorUserId: agent.userId,
          actorType: ActorType.AGENT,
          correlationId: referenceNumber,
          ipAddress: ipAddress ?? null,
          entries: [
            {
              ledgerAccountId: agentAccounts.availableAccount.id,
              entrySide: EntrySide.DEBIT,
              amount: normalizedAmount,
            },
            {
              ledgerAccountId: customerAccounts.availableAccount.id,
              entrySide: EntrySide.CREDIT,
              amount: normalizedAmount,
            },
          ],
        },
        tx,
      );

      const completedFunding = await tx.walletFundingTransaction.update({
        where: { id: initiated.id },
        data: {
          status: WalletFundingStatus.COMPLETED,
          completedAt: new Date(),
        },
      });

      const agentBalanceAfter = await this.ledgerService.computeWalletBalance(
        agentWallet.walletId,
        tx,
      );
      const customerBalanceAfter =
        await this.ledgerService.computeWalletBalance(
          customerWallet.walletId,
          tx,
        );

      await recordFinancialAudit(
        this.auditService,
        {
          actorUserId: agent.userId,
          actorType: ActorType.AGENT,
          action: 'WALLET_AGENT_CASH_TOP_UP_COMPLETED',
          entityType: 'WalletFundingTransaction',
          entityId: completedFunding.id,
          beforeState: {
            status: WalletFundingStatus.INITIATED,
            agentAvailableBalance: agentBalanceBefore.availableBalance,
          },
          afterState: {
            status: WalletFundingStatus.COMPLETED,
            amount: normalizedAmount,
            sourceWalletId: agentWallet.walletId.toString(),
            destinationWalletId: customerWallet.walletId.toString(),
            journalReferenceNumber: journal.referenceNumber,
            agentAvailableBalance: agentBalanceAfter.availableBalance,
          },
          rationale: `Agent cash top-up for customer ${customerUser.phoneNumber}`,
          ipAddress: ipAddress ?? null,
          correlationId: referenceNumber,
        },
        tx,
      );

      await enqueueFinancialNotification(
        this.notificationsService,
        {
          recipientUserId: customerUser.id,
          channel: NotificationChannel.SMS,
          destination: customerUser.phoneNumber,
          messageBody: `PayLink: Your wallet was credited with ${normalizedAmount} EGP via agent cash deposit (Ref: ${referenceNumber}). Available balance: ${customerBalanceAfter.availableBalance} EGP.`,
        },
        tx,
      );

      await enqueueFinancialNotification(
        this.notificationsService,
        {
          recipientUserId: agentUser.id,
          channel: NotificationChannel.SMS,
          destination: agentUser.phoneNumber,
          messageBody: `PayLink Agent: Transferred ${normalizedAmount} EGP cash top-up to ${customerUser.phoneNumber} (Ref: ${referenceNumber}). Available balance: ${agentBalanceAfter.availableBalance} EGP.`,
        },
        tx,
      );

      return {
        funding: mapFundingRow(completedFunding),
        journalReferenceNumber: journal.referenceNumber,
        walletBalance: agentBalanceAfter,
        idempotentReplay: false,
      };
    });
  }

  /**
   * Transaction-based Agent Wallet summary (FR-03, FR-04, FR-17, UC-02, UC-03, APR-06, DEC-08).
   * Aggregates cash top-ups funded (`wallet_funding_transactions.source_wallet_id`)
   * and earned commissions (`AGENT_COMMISSION` ledger entries) without inventing
   * any separate agent balance table or ownership relation.
   */
  async getAgentWalletSummary(
    agent: AuthenticatedUser,
  ): Promise<AgentWalletSummaryDto> {
    if (agent.role !== UserRole.AGENT) {
      throw new DomainException(
        DomainErrorCode.FORBIDDEN,
        'Only retail agents may view agent wallet summaries',
        HttpStatus.FORBIDDEN,
      );
    }

    const wallet = await this.getWalletByUserId(agent.userId);
    const [balance, walletAccounts, fundingAgg] = await Promise.all([
      this.ledgerService.computeWalletBalance(wallet.walletId),
      this.ledgerService.getWalletLedgerAccounts(wallet.walletId),
      this.prisma.walletFundingTransaction.aggregate({
        where: {
          sourceWalletId: wallet.walletId,
          transactionType: WalletFundingType.AGENT_CASH,
          status: WalletFundingStatus.COMPLETED,
        },
        _count: { id: true },
        _sum: { amount: true },
      }),
    ]);

    const commissionAgg = await this.prisma.ledgerEntry.aggregate({
      where: {
        ledgerAccountId: walletAccounts.availableAccount.id,
        entrySide: EntrySide.CREDIT,
        journalTransaction: {
          transactionType: JournalTransactionType.AGENT_COMMISSION,
          status: JournalStatus.POSTED,
        },
      },
      _count: { id: true },
      _sum: { amount: true },
    });

    return {
      walletId: wallet.walletId,
      userId: wallet.userId,
      currency: wallet.currency,
      availableBalance: balance.availableBalance,
      heldBalance: balance.heldBalance,
      cashTopUpsFundedCount: fundingAgg._count.id,
      cashTopUpsFundedTotal: toMoneyString(fundingAgg._sum.amount ?? 0),
      commissionsEarnedCount: commissionAgg._count.id,
      commissionsEarnedTotal: toMoneyString(commissionAgg._sum.amount ?? 0),
    };
  }

  /**
   * Paginated agent commission ledger entries (FR-17, BR-FEE-05, UC-02).
   */
  async listAgentCommissions(
    agent: AuthenticatedUser,
    query: PaginationQueryDto,
  ): Promise<PaginatedResult<WalletLedgerEntryView>> {
    if (agent.role !== UserRole.AGENT) {
      throw new DomainException(
        DomainErrorCode.FORBIDDEN,
        'Only retail agents may view agent commission history',
        HttpStatus.FORBIDDEN,
      );
    }

    const wallet = await this.getWalletByUserId(agent.userId);
    return this.ledgerService.listWalletEntries(wallet.walletId, {
      page: query.page,
      limit: query.limit,
      transactionType: JournalTransactionType.AGENT_COMMISSION,
    });
  }
}
