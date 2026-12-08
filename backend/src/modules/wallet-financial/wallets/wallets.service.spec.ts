import { NotImplementedException } from '@nestjs/common';
import {
  AccountStatus,
  BalanceBucket,
  EntrySide,
  JournalStatus,
  JournalTransactionType,
  KycStatus,
  LedgerAccountType,
  UserRole,
  VerificationTier,
  WalletFundingStatus,
  WalletFundingType,
} from '../../../common/enums/domain.enums.js';
import { DomainErrorCode } from '../../../common/exceptions/domain.exception.js';
import { Prisma } from '../../../generated/prisma/client.js';
import type { PrismaService } from '../../../prisma/prisma.service.js';
import type { UserProfileDto } from '../../identity-administration/users/dto/user-account.dto.js';
import type { UsersService } from '../../identity-administration/users/users.service.js';
import type { AuditService } from '../../supporting/audit/audit.service.js';
import type { NotificationsService } from '../../supporting/notifications/notifications.service.js';
import { SystemLedgerAccountCode } from '../ledger/interfaces/ledger-posting.interface.js';
import type { LedgerService } from '../ledger/ledger.service.js';
import { WalletsService } from './wallets.service.js';

function makeUserProfile(overrides: Partial<UserProfileDto> = {}): UserProfileDto {
  const now = new Date('2026-12-07T00:00:00.000Z');
  return {
    id: 1n,
    phoneNumber: '01000000001',
    email: 'customer@paylink.test',
    fullName: 'Test Customer',
    role: UserRole.CUSTOMER,
    verificationTier: VerificationTier.BASIC,
    status: AccountStatus.ACTIVE,
    kycStatus: KycStatus.UNVERIFIED,
    velocityBlockedUntil: null,
    deletedAt: null,
    walletId: 10n,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

function createMockWalletsDeps() {
  const txMock = {
    wallet: { findUnique: vi.fn() },
    walletFundingTransaction: {
      findUnique: vi.fn(),
      findMany: vi.fn(),
      count: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      aggregate: vi.fn(),
    },
    ledgerEntry: {
      aggregate: vi.fn(),
    },
  };

  const prismaMock = {
    ...txMock,
    runInTransaction: vi.fn(
      async <T>(op: (tx: typeof txMock) => Promise<T>): Promise<T> =>
        op(txMock),
    ),
  };

  const usersMock = {
    findById: vi.fn(),
    findByPhoneNumber: vi.fn(),
  };

  const ledgerMock = {
    computeWalletBalance: vi.fn(),
    getWalletLedgerAccounts: vi.fn(),
    ensureSystemLedgerAccount: vi.fn(),
    lockWalletsForUpdate: vi.fn().mockResolvedValue(undefined),
    postBalancedJournal: vi.fn(),
    listWalletEntries: vi.fn(),
  };

  const auditMock = {
    record: vi
      .fn()
      .mockRejectedValue(new NotImplementedException('Audit scaffold')),
  };

  const notificationsMock = {
    enqueueNotification: vi
      .fn()
      .mockRejectedValue(new NotImplementedException('Notifications scaffold')),
  };

  const service = new WalletsService(
    prismaMock as unknown as PrismaService,
    usersMock as unknown as UsersService,
    ledgerMock as unknown as LedgerService,
    auditMock as unknown as AuditService,
    notificationsMock as unknown as NotificationsService,
  );

  return { service, prismaMock, txMock, usersMock, ledgerMock };
}

describe('WalletsService', () => {
  describe('Ownership & Role Access Control', () => {
    it('blocks cross-user wallet inspection (IDOR) for CUSTOMER and permits SUPPORT/ADMIN', async () => {
      const { service, prismaMock, ledgerMock } = createMockWalletsDeps();
      const now = new Date('2026-12-07T00:00:00.000Z');

      prismaMock.wallet.findUnique.mockResolvedValue({
        id: 10n,
        userId: 1n,
        currency: 'EGP',
        createdAt: now,
        updatedAt: now,
      });
      ledgerMock.computeWalletBalance.mockResolvedValue({
        walletId: 10n,
        currency: 'EGP',
        availableBalance: '250.00',
        heldBalance: '0.00',
      });
      ledgerMock.getWalletLedgerAccounts.mockResolvedValue({
        walletId: 10n,
        currency: 'EGP',
        availableAccount: {
          id: 100n,
          walletId: 10n,
          accountCode: 'WALLET_10_AVAILABLE',
          accountType: LedgerAccountType.LIABILITY,
          normalSide: EntrySide.CREDIT,
          currency: 'EGP',
          balanceBucket: BalanceBucket.AVAILABLE,
        },
        heldAccount: {
          id: 101n,
          walletId: 10n,
          accountCode: 'WALLET_10_HELD',
          accountType: LedgerAccountType.LIABILITY,
          normalSide: EntrySide.CREDIT,
          currency: 'EGP',
          balanceBucket: BalanceBucket.HELD,
        },
      });

      await expect(
        service.getWalletByIdForRequester(10n, {
          userId: 2n,
          role: UserRole.CUSTOMER,
          phoneNumber: '01000000002',
        }),
      ).rejects.toMatchObject({ code: DomainErrorCode.FORBIDDEN });

      const supportView = await service.getWalletByIdForRequester(10n, {
        userId: 99n,
        role: UserRole.SUPPORT,
        phoneNumber: '01000000099',
      });
      expect(supportView.id).toBe(10n);
      expect(supportView.availableBalance).toBe('250.00');
      expect(supportView.ledgerAccounts).toHaveLength(2);
    });
  });

  describe('Simulated Card Top-Up (UC-03, AMB-03, ASM-04, BR-FRD-01)', () => {
    it('rejects out-of-bounds amounts (< 5.00 or > 10,000.00 EGP) and invalid Luhn card numbers', async () => {
      const { service } = createMockWalletsDeps();
      const actor = {
        userId: 1n,
        role: UserRole.CUSTOMER,
        phoneNumber: '01000000001',
      };

      await expect(
        service.topUpBySimulatedCard(actor, 'key-low', {
          amount: '4.99',
          cardPan: '4111-1111-1111-1111',
          expiryMonth: 12,
          expiryYear: 2030,
          cvv: '123',
        }),
      ).rejects.toMatchObject({ code: DomainErrorCode.LIMIT_EXCEEDED });

      await expect(
        service.topUpBySimulatedCard(actor, 'key-high', {
          amount: '10000.01',
          cardPan: '4111-1111-1111-1111',
          expiryMonth: 12,
          expiryYear: 2030,
          cvv: '123',
        }),
      ).rejects.toMatchObject({ code: DomainErrorCode.LIMIT_EXCEEDED });

      await expect(
        service.topUpBySimulatedCard(actor, 'key-bad-luhn', {
          amount: '100.00',
          cardPan: '4111-1111-1111-1112',
          expiryMonth: 12,
          expiryYear: 2030,
          cvv: '123',
        }),
      ).rejects.toMatchObject({ code: DomainErrorCode.VALIDATION_ERROR });
    });

    it('permits VELOCITY_BLOCKED users to top up (BR-FRD-01) while blocking MANUALLY_BLOCKED accounts', async () => {
      const { service, prismaMock, txMock, usersMock, ledgerMock } =
        createMockWalletsDeps();
      const now = new Date('2026-12-07T10:00:00.000Z');
      const actor = {
        userId: 1n,
        role: UserRole.CUSTOMER,
        phoneNumber: '01000000001',
      };

      usersMock.findById.mockResolvedValueOnce(
        makeUserProfile({ status: AccountStatus.MANUALLY_BLOCKED }),
      );

      await expect(
        service.topUpBySimulatedCard(actor, 'key-blocked', {
          amount: '100.00',
          cardPan: '4111-1111-1111-1111',
          expiryMonth: 12,
          expiryYear: 2030,
          cvv: '123',
        }),
      ).rejects.toMatchObject({ code: DomainErrorCode.ACCOUNT_BLOCKED });

      // VELOCITY_BLOCKED is explicitly allowed to top up (FR-19 / BR-FRD-01)
      usersMock.findById.mockResolvedValueOnce(
        makeUserProfile({ status: AccountStatus.VELOCITY_BLOCKED }),
      );
      prismaMock.wallet.findUnique.mockResolvedValue({
        id: 10n,
        userId: 1n,
        currency: 'EGP',
        createdAt: now,
        updatedAt: now,
      });
      prismaMock.walletFundingTransaction.findUnique.mockResolvedValue(null);
      txMock.walletFundingTransaction.create.mockResolvedValue({
        id: 50n,
        walletId: 10n,
        sourceWalletId: null,
        initiatedByUserId: 1n,
        referenceNumber: 'FND-CARD-1',
        idempotencyKey: 'key-vel-ok',
        transactionType: WalletFundingType.SIMULATED_CARD,
        amount: new Prisma.Decimal('100.00'),
        status: WalletFundingStatus.INITIATED,
        externalReference: null,
        completedAt: null,
        createdAt: now,
        updatedAt: now,
      });
      ledgerMock.ensureSystemLedgerAccount.mockResolvedValue({
        id: 1n,
        walletId: null,
        accountCode: SystemLedgerAccountCode.EXTERNAL_CARD_CLEARING,
      });
      ledgerMock.getWalletLedgerAccounts.mockResolvedValue({
        walletId: 10n,
        currency: 'EGP',
        availableAccount: { id: 100n },
        heldAccount: { id: 101n },
      });
      ledgerMock.postBalancedJournal.mockResolvedValue({
        id: 90n,
        referenceNumber: 'JRN-FND-CARD-1',
        status: JournalStatus.POSTED,
      });
      txMock.walletFundingTransaction.update.mockResolvedValue({
        id: 50n,
        walletId: 10n,
        sourceWalletId: null,
        initiatedByUserId: 1n,
        referenceNumber: 'FND-CARD-1',
        idempotencyKey: 'key-vel-ok',
        transactionType: WalletFundingType.SIMULATED_CARD,
        amount: new Prisma.Decimal('100.00'),
        status: WalletFundingStatus.COMPLETED,
        externalReference: 'MOCK-CARD-AUTH-1',
        completedAt: now,
        createdAt: now,
        updatedAt: now,
      });
      ledgerMock.computeWalletBalance.mockResolvedValue({
        walletId: 10n,
        currency: 'EGP',
        availableBalance: '100.00',
        heldBalance: '0.00',
      });

      const res = await service.topUpBySimulatedCard(actor, 'key-vel-ok', {
        amount: '100.00',
        cardPan: '4111-1111-1111-1111',
        expiryMonth: 12,
        expiryYear: 2030,
        cvv: '123',
      });

      expect(res.funding.status).toBe(WalletFundingStatus.COMPLETED);
      expect(res.walletBalance.availableBalance).toBe('100.00');
      expect(res.idempotentReplay).toBe(false);
    });

    it('records FAILED funding with zero ledger entries when test decline card 4000-0000-0000-0002 is used', async () => {
      const { service, prismaMock, txMock, usersMock, ledgerMock } =
        createMockWalletsDeps();
      const now = new Date('2026-12-07T10:00:00.000Z');
      const actor = {
        userId: 1n,
        role: UserRole.CUSTOMER,
        phoneNumber: '01000000001',
      };

      usersMock.findById.mockResolvedValue(makeUserProfile());
      prismaMock.wallet.findUnique.mockResolvedValue({
        id: 10n,
        userId: 1n,
        currency: 'EGP',
        createdAt: now,
        updatedAt: now,
      });
      prismaMock.walletFundingTransaction.findUnique.mockResolvedValue(null);
      txMock.walletFundingTransaction.create.mockResolvedValue({
        id: 51n,
        walletId: 10n,
        sourceWalletId: null,
        initiatedByUserId: 1n,
        referenceNumber: 'FND-CARD-DECL',
        idempotencyKey: 'key-decline',
        transactionType: WalletFundingType.SIMULATED_CARD,
        amount: new Prisma.Decimal('200.00'),
        status: WalletFundingStatus.INITIATED,
        externalReference: null,
        completedAt: null,
        createdAt: now,
        updatedAt: now,
      });
      txMock.walletFundingTransaction.update.mockResolvedValue({
        id: 51n,
        status: WalletFundingStatus.FAILED,
      });

      await expect(
        service.topUpBySimulatedCard(actor, 'key-decline', {
          amount: '200.00',
          cardPan: '4000-0000-0000-0002',
          expiryMonth: 12,
          expiryYear: 2030,
          cvv: '123',
        }),
      ).rejects.toMatchObject({ code: DomainErrorCode.VALIDATION_ERROR });

      expect(txMock.walletFundingTransaction.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 51n },
          data: expect.objectContaining({
            status: WalletFundingStatus.FAILED,
          }),
        }),
      );
      expect(ledgerMock.postBalancedJournal).not.toHaveBeenCalled();
    });
  });

  describe('Agent Cash Top-Up & Transaction-Based Agent Wallet (ASM-05, DEC-08)', () => {
    it('rejects non-agent role and insufficient agent liquidity', async () => {
      const { service, prismaMock, usersMock, ledgerMock } =
        createMockWalletsDeps();
      const now = new Date('2026-12-07T10:00:00.000Z');

      await expect(
        service.topUpByAgentCash(
          {
            userId: 1n,
            role: UserRole.CUSTOMER,
            phoneNumber: '01000000001',
          },
          'agt-key-1',
          { customerPhoneNumber: '01000000002', amount: '100.00' },
        ),
      ).rejects.toMatchObject({ code: DomainErrorCode.FORBIDDEN });

      usersMock.findById.mockResolvedValue(
        makeUserProfile({
          id: 2n,
          phoneNumber: '01000000009',
          role: UserRole.AGENT,
          walletId: 20n,
        }),
      );
      usersMock.findByPhoneNumber.mockResolvedValue(
        makeUserProfile({
          id: 3n,
          phoneNumber: '01000000003',
          role: UserRole.CUSTOMER,
          walletId: 30n,
        }),
      );
      prismaMock.wallet.findUnique
        .mockResolvedValueOnce({
          id: 20n,
          userId: 2n,
          currency: 'EGP',
          createdAt: now,
          updatedAt: now,
        })
        .mockResolvedValueOnce({
          id: 30n,
          userId: 3n,
          currency: 'EGP',
          createdAt: now,
          updatedAt: now,
        });
      prismaMock.walletFundingTransaction.findUnique.mockResolvedValue(null);
      ledgerMock.computeWalletBalance.mockResolvedValue({
        walletId: 20n,
        currency: 'EGP',
        availableBalance: '50.00',
        heldBalance: '0.00',
      });

      await expect(
        service.topUpByAgentCash(
          {
            userId: 2n,
            role: UserRole.AGENT,
            phoneNumber: '01000000009',
          },
          'agt-key-low',
          { customerPhoneNumber: '01000000003', amount: '100.00' },
        ),
      ).rejects.toMatchObject({ code: DomainErrorCode.INSUFFICIENT_FUNDS });

      expect(ledgerMock.lockWalletsForUpdate).toHaveBeenCalledWith(
        [20n, 30n],
        expect.anything(),
      );
      expect(ledgerMock.postBalancedJournal).not.toHaveBeenCalled();
    });

    it('computes transaction-based agent wallet summary from funding and commission ledger records', async () => {
      const { service, prismaMock, ledgerMock } = createMockWalletsDeps();
      const now = new Date('2026-12-07T10:00:00.000Z');

      prismaMock.wallet.findUnique.mockResolvedValue({
        id: 20n,
        userId: 2n,
        currency: 'EGP',
        createdAt: now,
        updatedAt: now,
      });
      ledgerMock.computeWalletBalance.mockResolvedValue({
        walletId: 20n,
        currency: 'EGP',
        availableBalance: '4501.00',
        heldBalance: '0.00',
      });
      ledgerMock.getWalletLedgerAccounts.mockResolvedValue({
        walletId: 20n,
        currency: 'EGP',
        availableAccount: { id: 200n },
        heldAccount: { id: 201n },
      });
      prismaMock.walletFundingTransaction.aggregate.mockResolvedValue({
        _count: { id: 2 },
        _sum: { amount: new Prisma.Decimal('500.00') },
      });
      prismaMock.ledgerEntry.aggregate.mockResolvedValue({
        _count: { id: 1 },
        _sum: { amount: new Prisma.Decimal('1.00') },
      });

      const summary = await service.getAgentWalletSummary({
        userId: 2n,
        role: UserRole.AGENT,
        phoneNumber: '01000000009',
      });

      expect(summary).toEqual({
        walletId: 20n,
        userId: 2n,
        currency: 'EGP',
        availableBalance: '4501.00',
        heldBalance: '0.00',
        cashTopUpsFundedCount: 2,
        cashTopUpsFundedTotal: '500.00',
        commissionsEarnedCount: 1,
        commissionsEarnedTotal: '1.00',
      });
    });

    it('lists agent commission entries via LedgerService with AGENT_COMMISSION filter', async () => {
      const { service, prismaMock, ledgerMock } = createMockWalletsDeps();
      const now = new Date('2026-12-07T10:00:00.000Z');

      prismaMock.wallet.findUnique.mockResolvedValue({
        id: 20n,
        userId: 2n,
        currency: 'EGP',
        createdAt: now,
        updatedAt: now,
      });
      ledgerMock.listWalletEntries.mockResolvedValue({
        items: [],
        meta: { page: 1, limit: 20, totalItems: 0, totalPages: 0 },
      });

      await service.listAgentCommissions(
        {
          userId: 2n,
          role: UserRole.AGENT,
          phoneNumber: '01000000009',
        },
        { page: 1, limit: 20 },
      );

      expect(ledgerMock.listWalletEntries).toHaveBeenCalledWith(20n, {
        page: 1,
        limit: 20,
        transactionType: JournalTransactionType.AGENT_COMMISSION,
      });
    });
  });
});
