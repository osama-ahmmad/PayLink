import {
  AccountStatus,
  ActorType,
  BillerProtocol,
  BillerStatus,
  EntrySide,
  FeeType,
  JournalTransactionType,
  KycStatus,
  PaymentStatus,
  UserRole,
  VerificationTier,
  WalletFundingStatus,
  WalletFundingType,
} from '../../../src/common/enums/domain.enums.js';
import { Prisma } from '../../../src/generated/prisma/client.js';
import { hashPassword } from '../../../src/modules/identity-administration/users/utils/password-hasher.util.js';
import { SystemLedgerAccountCode } from '../../../src/modules/wallet-financial/ledger/interfaces/ledger-posting.interface.js';
import type { LedgerService } from '../../../src/modules/wallet-financial/ledger/ledger.service.js';
import type { PrismaService } from '../../../src/prisma/prisma.service.js';
import { createE2eTestIds } from '../../helpers/e2e-test-ids.js';
import { CONCURRENCY_TEST_DATA } from '../resources/test-data/concurrency-precision.data.js';

export type E2eTestIds = ReturnType<typeof createE2eTestIds>;

export interface SeededDatabaseEntities {
  readonly ids: E2eTestIds;
  readonly adminUserId: bigint;
  readonly userAId: bigint;
  readonly userBId: bigint;
  readonly walletAId: bigint;
  readonly walletBId: bigint;
  readonly walletAAvailableId: bigint;
  readonly walletBAvailableId: bigint;
  readonly billerId: bigint;
  readonly feeConfigId: bigint;
  readonly paymentId: bigint;
  readonly fundingId: bigint;
  readonly journalId: bigint;
  readonly ledgerEntryId: bigint;
  readonly auditLogId: bigint;
}

export interface SeededFundedWallet {
  readonly userId: bigint;
  readonly walletId: bigint;
  readonly availableAccountId: bigint;
  readonly heldAccountId: bigint;
}

/**
 * Seeds a completely isolated graph of PayLink entities (3 users, 2 funded wallets,
 * 1 biller + fee config, 1 completed payment, 1 completed funding, posted journals,
 * and 1 audit log row) using unique CSPRNG identifiers.
 */
export async function seedCoreDatabaseEntities(
  prisma: PrismaService,
  ledgerService: LedgerService,
  prefix: string,
): Promise<SeededDatabaseEntities> {
  const ids = createE2eTestIds(prefix);
  const passwordHash = await hashPassword('DbIntegrity!2026');

  const [admin, userA, userB] = await Promise.all([
    prisma.user.create({
      data: {
        phoneNumber: ids.phoneNumber(),
        email: ids.email('admin'),
        fullName: `${prefix} Admin`,
        passwordHash,
        role: UserRole.ADMIN,
        verificationTier: VerificationTier.VERIFIED,
        status: AccountStatus.ACTIVE,
        kycStatus: KycStatus.VERIFIED,
      },
    }),
    prisma.user.create({
      data: {
        phoneNumber: ids.phoneNumber(),
        email: ids.email('user-a'),
        fullName: `${prefix} User A`,
        passwordHash,
        role: UserRole.CUSTOMER,
        verificationTier: VerificationTier.BASIC,
        status: AccountStatus.ACTIVE,
        kycStatus: KycStatus.UNVERIFIED,
      },
    }),
    prisma.user.create({
      data: {
        phoneNumber: ids.phoneNumber(),
        email: ids.email('user-b'),
        fullName: `${prefix} User B`,
        passwordHash,
        role: UserRole.AGENT,
        verificationTier: VerificationTier.VERIFIED,
        status: AccountStatus.ACTIVE,
        kycStatus: KycStatus.VERIFIED,
      },
    }),
  ]);

  const walletA = await prisma.wallet.create({
    data: { userId: userA.id, currency: 'EGP' },
  });
  const walletB = await prisma.wallet.create({
    data: { userId: userB.id, currency: 'EGP' },
  });

  const accountsA = await ledgerService.getWalletLedgerAccounts(walletA.id);
  const accountsB = await ledgerService.getWalletLedgerAccounts(walletB.id);

  const biller = await prisma.biller.create({
    data: {
      code: ids.billerCode('DB'),
      name: `${prefix} ElectroCo`,
      category: 'ELECTRICITY',
      protocol: BillerProtocol.REST_SYNC,
      status: BillerStatus.ACTIVE,
      endpointConfig: { mode: 'MOCK' },
    },
  });

  const feeConfig = await prisma.feeConfiguration.create({
    data: {
      billerId: biller.id,
      feeType: FeeType.FIXED,
      fixedAmount: new Prisma.Decimal('2.50'),
    },
  });

  const payment = await prisma.payment.create({
    data: {
      billerId: biller.id,
      initiatedByUserId: userA.id,
      payerWalletId: walletA.id,
      idempotencyKey: ids.idempotencyKey('pay-base'),
      paymentReference: ids.reference('PAY'),
      billReference: 'MTR-DB-1001',
      billAmount: new Prisma.Decimal('100.00'),
      serviceFee: new Prisma.Decimal('2.50'),
      agentCommission: new Prisma.Decimal('0.00'),
      totalAmount: new Prisma.Decimal('102.50'),
      status: PaymentStatus.COMPLETED,
      completedAt: new Date(),
    },
  });

  const funding = await prisma.walletFundingTransaction.create({
    data: {
      walletId: walletA.id,
      sourceWalletId: null,
      initiatedByUserId: userA.id,
      referenceNumber: ids.reference('FND'),
      idempotencyKey: ids.idempotencyKey('fnd-base'),
      transactionType: WalletFundingType.SIMULATED_CARD,
      amount: new Prisma.Decimal(CONCURRENCY_TEST_DATA.initialFundingAmount),
      status: WalletFundingStatus.COMPLETED,
      completedAt: new Date(),
    },
  });

  const clearingAccount = await ledgerService.ensureSystemLedgerAccount(
    SystemLedgerAccountCode.EXTERNAL_CARD_CLEARING,
  );

  const postedA = await ledgerService.postBalancedJournal({
    referenceNumber: ids.reference('JRN-INIT-A'),
    transactionType: JournalTransactionType.TOP_UP_CARD,
    walletFundingTransactionId: funding.id,
    description: `${prefix} initial funding for Wallet A`,
    entries: [
      {
        ledgerAccountId: clearingAccount.id,
        entrySide: EntrySide.DEBIT,
        amount: CONCURRENCY_TEST_DATA.initialFundingAmount,
      },
      {
        ledgerAccountId: accountsA.availableAccount.id,
        entrySide: EntrySide.CREDIT,
        amount: CONCURRENCY_TEST_DATA.initialFundingAmount,
      },
    ],
  });

  await ledgerService.postBalancedJournal({
    referenceNumber: ids.reference('JRN-INIT-B'),
    transactionType: JournalTransactionType.TOP_UP_CARD,
    description: `${prefix} initial funding for Wallet B`,
    entries: [
      {
        ledgerAccountId: clearingAccount.id,
        entrySide: EntrySide.DEBIT,
        amount: CONCURRENCY_TEST_DATA.initialFundingAmount,
      },
      {
        ledgerAccountId: accountsB.availableAccount.id,
        entrySide: EntrySide.CREDIT,
        amount: CONCURRENCY_TEST_DATA.initialFundingAmount,
      },
    ],
  });

  const audit = await prisma.auditLog.create({
    data: {
      actorUserId: admin.id,
      actorType: ActorType.ADMIN,
      action: 'DB_INTEGRITY_SEED',
      entityType: 'Wallet',
      entityId: walletA.id,
      rationale: 'Seed audit row for immutability trigger verification',
    },
  });

  return {
    ids,
    adminUserId: admin.id,
    userAId: userA.id,
    userBId: userB.id,
    walletAId: walletA.id,
    walletBId: walletB.id,
    walletAAvailableId: accountsA.availableAccount.id,
    walletBAvailableId: accountsB.availableAccount.id,
    billerId: biller.id,
    feeConfigId: feeConfig.id,
    paymentId: payment.id,
    fundingId: funding.id,
    journalId: postedA.id,
    ledgerEntryId: postedA.entries[0].id,
    auditLogId: audit.id,
  };
}

/**
 * Seeds an isolated customer wallet pre-funded with the requested EGP amount.
 */
export async function seedFundedWallet(
  prisma: PrismaService,
  ledgerService: LedgerService,
  ids: E2eTestIds,
  tag: string,
  initialBalance: string,
): Promise<SeededFundedWallet> {
  const passwordHash = await hashPassword('SeedWallet!2026');
  const user = await prisma.user.create({
    data: {
      phoneNumber: ids.phoneNumber(),
      email: ids.email(tag),
      fullName: `DB ${tag} User`,
      passwordHash,
      role: UserRole.CUSTOMER,
      verificationTier: VerificationTier.BASIC,
      status: AccountStatus.ACTIVE,
      kycStatus: KycStatus.UNVERIFIED,
    },
  });

  const wallet = await prisma.wallet.create({
    data: { userId: user.id, currency: 'EGP' },
  });

  const accounts = await ledgerService.getWalletLedgerAccounts(wallet.id);
  const clearing = await ledgerService.ensureSystemLedgerAccount(
    SystemLedgerAccountCode.EXTERNAL_CARD_CLEARING,
  );

  await ledgerService.postBalancedJournal({
    referenceNumber: ids.reference(`FUND-${tag}`),
    transactionType: JournalTransactionType.TOP_UP_CARD,
    entries: [
      {
        ledgerAccountId: clearing.id,
        entrySide: EntrySide.DEBIT,
        amount: initialBalance,
      },
      {
        ledgerAccountId: accounts.availableAccount.id,
        entrySide: EntrySide.CREDIT,
        amount: initialBalance,
      },
    ],
  });

  return {
    userId: user.id,
    walletId: wallet.id,
    availableAccountId: accounts.availableAccount.id,
    heldAccountId: accounts.heldAccount.id,
  };
}
