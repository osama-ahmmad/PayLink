import { HttpStatus } from '@nestjs/common';
import {
  AccountStatus,
  KycStatus,
  PaymentStatus,
  UserRole,
  VerificationTier,
} from '../../../common/enums/domain.enums.js';
import {
  DomainErrorCode,
  DomainException,
} from '../../../common/exceptions/domain.exception.js';
import { Prisma } from '../../../generated/prisma/client.js';
import type { PrismaService } from '../../../prisma/prisma.service.js';
import type { PrismaTransactionClient } from '../../../prisma/prisma.types.js';
import type {
  LimitsService,
  TierLimitPolicy,
} from '../../identity-administration/limits/limits.service.js';
import type { UserProfileDto } from '../../identity-administration/users/dto/user-account.dto.js';
import type { UsersService } from '../../identity-administration/users/users.service.js';
import { FraudService } from './fraud.service.js';

interface TestPaymentRecord {
  id: bigint;
  payerWalletId: bigint;
  initiatedByUserId: bigint;
  billAmount: Prisma.Decimal;
  status: PaymentStatus;
  createdAt: Date;
}

const DEFAULT_POLICIES: Record<VerificationTier, TierLimitPolicy> = {
  [VerificationTier.BASIC]: {
    verificationTier: VerificationTier.BASIC,
    dailyPaymentLimit: '5000.00',
    minSinglePayment: '5.00',
    maxSinglePayment: '10000.00',
  },
  [VerificationTier.VERIFIED]: {
    verificationTier: VerificationTier.VERIFIED,
    dailyPaymentLimit: '30000.00',
    minSinglePayment: '5.00',
    maxSinglePayment: '10000.00',
  },
};

function makeUser(overrides: Partial<UserProfileDto> = {}): UserProfileDto {
  return {
    id: 10n,
    phoneNumber: '01012345678',
    email: 'customer@paylink.eg',
    fullName: 'Shimaa Fraud Test User',
    role: UserRole.CUSTOMER,
    verificationTier: VerificationTier.BASIC,
    status: AccountStatus.ACTIVE,
    kycStatus: KycStatus.UNVERIFIED,
    velocityBlockedUntil: null,
    deletedAt: null,
    walletId: 100n,
    createdAt: new Date('2026-12-01T00:00:00.000Z'),
    updatedAt: new Date('2026-12-01T00:00:00.000Z'),
    ...overrides,
  };
}

function createFraudHarness(options?: {
  user?: UserProfileDto | null;
  payments?: TestPaymentRecord[];
  policies?: Partial<Record<VerificationTier, TierLimitPolicy>>;
}) {
  let currentUser: UserProfileDto | null =
    options && 'user' in options ? (options.user ?? null) : makeUser();
  const payments: TestPaymentRecord[] = [...(options?.payments ?? [])];
  const policies: Record<VerificationTier, TierLimitPolicy> = {
    ...DEFAULT_POLICIES,
    ...(options?.policies ?? {}),
  };

  const filterPayments = (where: {
    payerWalletId?: bigint;
    initiatedByUserId?: bigint;
    id?: { not?: bigint };
    createdAt?: { gte?: Date; gt?: Date };
    status?: { in?: PaymentStatus[]; not?: PaymentStatus };
  }): TestPaymentRecord[] => {
    return payments.filter((p) => {
      if (
        where.payerWalletId !== undefined &&
        p.payerWalletId !== where.payerWalletId
      ) {
        return false;
      }
      if (
        where.initiatedByUserId !== undefined &&
        p.initiatedByUserId !== where.initiatedByUserId
      ) {
        return false;
      }
      if (where.id?.not !== undefined && p.id === where.id.not) {
        return false;
      }
      if (
        where.createdAt?.gte !== undefined &&
        p.createdAt.getTime() < where.createdAt.gte.getTime()
      ) {
        return false;
      }
      if (
        where.createdAt?.gt !== undefined &&
        p.createdAt.getTime() <= where.createdAt.gt.getTime()
      ) {
        return false;
      }
      if (where.status?.in !== undefined && !where.status.in.includes(p.status)) {
        return false;
      }
      if (
        where.status?.not !== undefined &&
        p.status === where.status.not
      ) {
        return false;
      }
      return true;
    });
  };

  const prismaMock = {
    payment: {
      findMany: vi.fn(
        async (args: {
          where: Parameters<typeof filterPayments>[0];
          select?: { billAmount?: boolean };
        }) => {
          return filterPayments(args.where).map((p) => ({
            billAmount: p.billAmount,
          }));
        },
      ),
      count: vi.fn(
        async (args: { where: Parameters<typeof filterPayments>[0] }) => {
          return filterPayments(args.where).length;
        },
      ),
    },
    runInTransaction: vi.fn(
      async <T>(fn: (tx: PrismaTransactionClient) => Promise<T>) => {
        return fn(prismaMock as unknown as PrismaTransactionClient);
      },
    ),
  };

  const usersServiceMock = {
    findById: vi.fn(async (userId: bigint) => {
      if (currentUser && currentUser.id === userId) {
        return currentUser;
      }
      return null;
    }),
    applyVelocityBlock: vi.fn(
      async (
        userId: bigint,
        blockedUntil: Date,
        _rationale: string,
        _tx?: PrismaTransactionClient,
        _ipAddress?: string | null,
      ) => {
        if (
          currentUser &&
          currentUser.id === userId &&
          (currentUser.status === AccountStatus.ACTIVE ||
            currentUser.status === AccountStatus.VELOCITY_BLOCKED) &&
          currentUser.deletedAt === null
        ) {
          currentUser = {
            ...currentUser,
            status: AccountStatus.VELOCITY_BLOCKED,
            velocityBlockedUntil: blockedUntil,
          };
          return currentUser;
        }
        return currentUser;
      },
    ),
    clearExpiredVelocityBlock: vi.fn(
      async (
        userId: bigint,
        now: Date,
        _tx?: PrismaTransactionClient,
        _ipAddress?: string | null,
      ) => {
        if (
          currentUser &&
          currentUser.id === userId &&
          currentUser.status === AccountStatus.VELOCITY_BLOCKED &&
          (currentUser.velocityBlockedUntil === null ||
            currentUser.velocityBlockedUntil.getTime() <= now.getTime())
        ) {
          currentUser = {
            ...currentUser,
            status: AccountStatus.ACTIVE,
            velocityBlockedUntil: null,
          };
        }
        return currentUser;
      },
    ),
  };

  const limitsServiceMock = {
    getTierLimit: vi.fn(async (tier: VerificationTier) => policies[tier]),
    assertPaymentWithinLimits: vi.fn(
      async (input: {
        verificationTier: VerificationTier;
        amount: string;
        rolling24hTotal?: string;
      }) => {
        const policy = policies[input.verificationTier];
        const amount = new Prisma.Decimal(input.amount);
        if (
          amount.lt(policy.minSinglePayment) ||
          amount.gt(policy.maxSinglePayment)
        ) {
          throw new DomainException(
            DomainErrorCode.LIMIT_EXCEEDED,
            `Payment amount must be between ${policy.minSinglePayment} and ${policy.maxSinglePayment} EGP`,
            HttpStatus.UNPROCESSABLE_ENTITY,
          );
        }
        if (input.rolling24hTotal !== undefined) {
          const total = new Prisma.Decimal(input.rolling24hTotal).plus(amount);
          if (total.gt(policy.dailyPaymentLimit)) {
            throw new DomainException(
              DomainErrorCode.LIMIT_EXCEEDED,
              `Payment exceeds the rolling 24-hour daily limit of ${policy.dailyPaymentLimit} EGP for tier ${policy.verificationTier}`,
              HttpStatus.UNPROCESSABLE_ENTITY,
            );
          }
        }
        return policy;
      },
    ),
  };

  const service = new FraudService(
    prismaMock as unknown as PrismaService,
    usersServiceMock as unknown as UsersService,
    limitsServiceMock as unknown as LimitsService,
  );

  return {
    service,
    prismaMock,
    usersServiceMock,
    limitsServiceMock,
    getUser: () => currentUser,
    setUser: (u: UserProfileDto | null) => {
      currentUser = u;
    },
    payments,
  };
}

describe('FraudService (TDD — FR-18, FR-19, UC-09, BR-PAY-01..02, BR-FRD-01)', () => {
  const baseNow = new Date('2026-12-12T12:00:00.000Z');

  describe('Velocity blocking (> 5 payments within 60 seconds -> 10-minute VELOCITY_BLOCKED)', () => {
    it('triggers VELOCITY_BLOCKED for 10 minutes on the 6th qualifying payment within 60 seconds', async () => {
      const priorFivePayments: TestPaymentRecord[] = Array.from(
        { length: 5 },
        (_, idx) => ({
          id: BigInt(idx + 1),
          payerWalletId: 100n,
          initiatedByUserId: 10n,
          billAmount: new Prisma.Decimal('100.00'),
          status: PaymentStatus.COMPLETED,
          createdAt: new Date(baseNow.getTime() - (50 - idx * 10) * 1000),
        }),
      );

      const h = createFraudHarness({ payments: priorFivePayments });

      await expect(
        h.service.evaluatePaymentEligibility(10n, '100.00', {
          payerWalletId: 100n,
          currentPaymentId: 6n,
          now: baseNow,
        }),
      ).rejects.toMatchObject({
        code: DomainErrorCode.VELOCITY_BLOCKED,
      });

      const expectedUntil = new Date(baseNow.getTime() + 10 * 60_000);
      expect(h.usersServiceMock.applyVelocityBlock).toHaveBeenCalledTimes(1);
      expect(h.usersServiceMock.applyVelocityBlock).toHaveBeenCalledWith(
        10n,
        expectedUntil,
        expect.stringContaining('5'),
        undefined,
        undefined,
      );
      expect(h.getUser()?.status).toBe(AccountStatus.VELOCITY_BLOCKED);
      expect(h.getUser()?.velocityBlockedUntil?.toISOString()).toBe(
        expectedUntil.toISOString(),
      );
    });

    it('allows the 5th qualifying payment within 60 seconds without triggering velocity block', async () => {
      const priorFourPayments: TestPaymentRecord[] = Array.from(
        { length: 4 },
        (_, idx) => ({
          id: BigInt(idx + 1),
          payerWalletId: 100n,
          initiatedByUserId: 10n,
          billAmount: new Prisma.Decimal('100.00'),
          status: PaymentStatus.COMPLETED,
          createdAt: new Date(baseNow.getTime() - (45 - idx * 10) * 1000),
        }),
      );

      const h = createFraudHarness({ payments: priorFourPayments });

      await expect(
        h.service.evaluatePaymentEligibility(10n, '100.00', {
          payerWalletId: 100n,
          currentPaymentId: 5n,
          now: baseNow,
        }),
      ).resolves.toBeUndefined();

      expect(h.usersServiceMock.applyVelocityBlock).not.toHaveBeenCalled();
      expect(h.getUser()?.status).toBe(AccountStatus.ACTIVE);
    });

    it('ignores payments strictly outside the 60-second rolling window', async () => {
      const oldAndRecentPayments: TestPaymentRecord[] = [
        // 3 payments strictly older than 60s (61s, 90s, 120s ago)
        {
          id: 1n,
          payerWalletId: 100n,
          initiatedByUserId: 10n,
          billAmount: new Prisma.Decimal('50.00'),
          status: PaymentStatus.COMPLETED,
          createdAt: new Date(baseNow.getTime() - 61_000),
        },
        {
          id: 2n,
          payerWalletId: 100n,
          initiatedByUserId: 10n,
          billAmount: new Prisma.Decimal('50.00'),
          status: PaymentStatus.COMPLETED,
          createdAt: new Date(baseNow.getTime() - 90_000),
        },
        {
          id: 3n,
          payerWalletId: 100n,
          initiatedByUserId: 10n,
          billAmount: new Prisma.Decimal('50.00'),
          status: PaymentStatus.COMPLETED,
          createdAt: new Date(baseNow.getTime() - 120_000),
        },
        // 4 payments inside 60s window
        ...Array.from({ length: 4 }, (_, idx) => ({
          id: BigInt(idx + 4),
          payerWalletId: 100n,
          initiatedByUserId: 10n,
          billAmount: new Prisma.Decimal('50.00'),
          status: PaymentStatus.COMPLETED,
          createdAt: new Date(baseNow.getTime() - (40 - idx * 5) * 1000),
        })),
      ];

      const h = createFraudHarness({ payments: oldAndRecentPayments });

      await expect(
        h.service.evaluatePaymentEligibility(10n, '50.00', {
          payerWalletId: 100n,
          currentPaymentId: 8n,
          now: baseNow,
        }),
      ).resolves.toBeUndefined();

      expect(h.usersServiceMock.applyVelocityBlock).not.toHaveBeenCalled();
    });

    it('supports standalone evaluateVelocityWindow(userId) contract', async () => {
      const priorFivePayments: TestPaymentRecord[] = Array.from(
        { length: 5 },
        (_, idx) => ({
          id: BigInt(idx + 1),
          payerWalletId: 100n,
          initiatedByUserId: 10n,
          billAmount: new Prisma.Decimal('50.00'),
          status: PaymentStatus.FUNDS_HELD,
          createdAt: new Date(baseNow.getTime() - (30 - idx * 5) * 1000),
        }),
      );

      const h = createFraudHarness({ payments: priorFivePayments });

      await expect(
        h.service.evaluateVelocityWindow(10n, { now: baseNow }),
      ).rejects.toMatchObject({
        code: DomainErrorCode.VELOCITY_BLOCKED,
      });

      expect(h.usersServiceMock.applyVelocityBlock).toHaveBeenCalledTimes(1);
    });
  });

  describe('Account status checks and velocity block expiry', () => {
    it('allows an ACTIVE account with valid amount and no limit breaches', async () => {
      const h = createFraudHarness();

      await expect(
        h.service.evaluatePaymentEligibility(10n, '250.00', { now: baseNow }),
      ).resolves.toBeUndefined();
    });

    it('rejects a MANUALLY_BLOCKED account with ACCOUNT_BLOCKED (403)', async () => {
      const h = createFraudHarness({
        user: makeUser({ status: AccountStatus.MANUALLY_BLOCKED }),
      });

      await expect(
        h.service.evaluatePaymentEligibility(10n, '100.00', { now: baseNow }),
      ).rejects.toMatchObject({
        code: DomainErrorCode.ACCOUNT_BLOCKED,
      });

      expect(h.limitsServiceMock.assertPaymentWithinLimits).not.toHaveBeenCalled();
    });

    it('rejects a DEACTIVATED account with ACCOUNT_BLOCKED (403)', async () => {
      const h = createFraudHarness({
        user: makeUser({
          status: AccountStatus.DEACTIVATED,
          deletedAt: new Date('2026-12-10T00:00:00.000Z'),
        }),
      });

      await expect(
        h.service.evaluatePaymentEligibility(10n, '100.00', { now: baseNow }),
      ).rejects.toMatchObject({
        code: DomainErrorCode.ACCOUNT_BLOCKED,
      });
    });

    it('rejects an actively VELOCITY_BLOCKED account during the 10-minute lock', async () => {
      const h = createFraudHarness({
        user: makeUser({
          status: AccountStatus.VELOCITY_BLOCKED,
          velocityBlockedUntil: new Date(baseNow.getTime() + 5 * 60_000),
        }),
      });

      await expect(
        h.service.evaluatePaymentEligibility(10n, '100.00', { now: baseNow }),
      ).rejects.toMatchObject({
        code: DomainErrorCode.VELOCITY_BLOCKED,
      });

      expect(
        h.usersServiceMock.clearExpiredVelocityBlock,
      ).not.toHaveBeenCalled();
      expect(h.limitsServiceMock.assertPaymentWithinLimits).not.toHaveBeenCalled();
    });

    it('automatically clears an expired VELOCITY_BLOCKED status and allows payment', async () => {
      const h = createFraudHarness({
        user: makeUser({
          status: AccountStatus.VELOCITY_BLOCKED,
          velocityBlockedUntil: new Date(baseNow.getTime() - 1000),
        }),
      });

      await expect(
        h.service.evaluatePaymentEligibility(10n, '100.00', { now: baseNow }),
      ).resolves.toBeUndefined();

      expect(h.usersServiceMock.clearExpiredVelocityBlock).toHaveBeenCalledWith(
        10n,
        baseNow,
        undefined,
        undefined,
      );
      expect(h.getUser()?.status).toBe(AccountStatus.ACTIVE);
      expect(h.getUser()?.velocityBlockedUntil).toBeNull();
    });

    it('NEVER clears an independent MANUALLY_BLOCKED status even if velocityBlockedUntil has expired', async () => {
      const h = createFraudHarness({
        user: makeUser({
          status: AccountStatus.MANUALLY_BLOCKED,
          velocityBlockedUntil: new Date(baseNow.getTime() - 60_000),
        }),
      });

      await expect(
        h.service.evaluatePaymentEligibility(10n, '100.00', { now: baseNow }),
      ).rejects.toMatchObject({
        code: DomainErrorCode.ACCOUNT_BLOCKED,
      });

      expect(
        h.usersServiceMock.clearExpiredVelocityBlock,
      ).not.toHaveBeenCalled();
      expect(h.getUser()?.status).toBe(AccountStatus.MANUALLY_BLOCKED);
    });
  });

  describe('Single-payment and rolling 24-hour tier limits (FR-18, BR-PAY-01..02)', () => {
    it('rejects single payments below 5.00 EGP or above 10,000.00 EGP', async () => {
      const h = createFraudHarness({
        user: makeUser({ verificationTier: VerificationTier.VERIFIED }),
      });

      await expect(
        h.service.evaluatePaymentEligibility(10n, '4.99', { now: baseNow }),
      ).rejects.toMatchObject({ code: DomainErrorCode.LIMIT_EXCEEDED });

      await expect(
        h.service.evaluatePaymentEligibility(10n, '10000.01', { now: baseNow }),
      ).rejects.toMatchObject({ code: DomainErrorCode.LIMIT_EXCEEDED });

      // Exact boundary values pass for VERIFIED tier
      await expect(
        h.service.evaluatePaymentEligibility(10n, '5.00', { now: baseNow }),
      ).resolves.toBeUndefined();
      await expect(
        h.service.evaluatePaymentEligibility(10n, '10000.00', { now: baseNow }),
      ).resolves.toBeUndefined();
    });

    it('enforces BASIC 5,000.00 EGP rolling 24h limit with exact decimal arithmetic and excludes non-qualifying or >24h payments', async () => {
      const h = createFraudHarness({
        user: makeUser({ verificationTier: VerificationTier.BASIC }),
        payments: [
          // Qualifying inside 24h: 2500.00 + 2300.00 = 4800.00
          {
            id: 1n,
            payerWalletId: 100n,
            initiatedByUserId: 10n,
            billAmount: new Prisma.Decimal('2500.00'),
            status: PaymentStatus.COMPLETED,
            createdAt: new Date(baseNow.getTime() - 2 * 60 * 60_000),
          },
          {
            id: 2n,
            payerWalletId: 100n,
            initiatedByUserId: 10n,
            billAmount: new Prisma.Decimal('2300.00'),
            status: PaymentStatus.UNKNOWN,
            createdAt: new Date(baseNow.getTime() - 1 * 60 * 60_000),
          },
          // Non-qualifying statuses (REFUNDED, REJECTED, FAILED) must NOT count
          {
            id: 3n,
            payerWalletId: 100n,
            initiatedByUserId: 10n,
            billAmount: new Prisma.Decimal('1000.00'),
            status: PaymentStatus.REFUNDED,
            createdAt: new Date(baseNow.getTime() - 30 * 60_000),
          },
          {
            id: 4n,
            payerWalletId: 100n,
            initiatedByUserId: 10n,
            billAmount: new Prisma.Decimal('1000.00'),
            status: PaymentStatus.REJECTED,
            createdAt: new Date(baseNow.getTime() - 20 * 60_000),
          },
          // Outside rolling 24h window (25h ago) must NOT count
          {
            id: 5n,
            payerWalletId: 100n,
            initiatedByUserId: 10n,
            billAmount: new Prisma.Decimal('4000.00'),
            status: PaymentStatus.COMPLETED,
            createdAt: new Date(baseNow.getTime() - 25 * 60 * 60_000),
          },
        ],
      });

      // 4800.00 + 200.00 = 5000.00 -> exact boundary PASSES
      await expect(
        h.service.evaluatePaymentEligibility(10n, '200.00', { now: baseNow }),
      ).resolves.toBeUndefined();

      // 4800.00 + 200.01 = 5000.01 -> EXCEEDS 5000.00 -> REJECTS
      await expect(
        h.service.evaluatePaymentEligibility(10n, '200.01', { now: baseNow }),
      ).rejects.toMatchObject({ code: DomainErrorCode.LIMIT_EXCEEDED });
    });

    it('enforces VERIFIED 30,000.00 EGP rolling 24h limit', async () => {
      const h = createFraudHarness({
        user: makeUser({ verificationTier: VerificationTier.VERIFIED }),
        payments: [
          {
            id: 1n,
            payerWalletId: 100n,
            initiatedByUserId: 10n,
            billAmount: new Prisma.Decimal('10000.00'),
            status: PaymentStatus.COMPLETED,
            createdAt: new Date(baseNow.getTime() - 5 * 60 * 60_000),
          },
          {
            id: 2n,
            payerWalletId: 100n,
            initiatedByUserId: 10n,
            billAmount: new Prisma.Decimal('10000.00'),
            status: PaymentStatus.FUNDS_HELD,
            createdAt: new Date(baseNow.getTime() - 4 * 60 * 60_000),
          },
          {
            id: 3n,
            payerWalletId: 100n,
            initiatedByUserId: 10n,
            billAmount: new Prisma.Decimal('9500.00'),
            status: PaymentStatus.SENT_TO_BILLER,
            createdAt: new Date(baseNow.getTime() - 3 * 60 * 60_000),
          },
        ],
      });

      // 29,500.00 + 500.00 = 30,000.00 -> PASSES
      await expect(
        h.service.evaluatePaymentEligibility(10n, '500.00', { now: baseNow }),
      ).resolves.toBeUndefined();

      // 29,500.00 + 500.01 = 30,000.01 -> REJECTS
      await expect(
        h.service.evaluatePaymentEligibility(10n, '500.01', { now: baseNow }),
      ).rejects.toMatchObject({ code: DomainErrorCode.LIMIT_EXCEEDED });
    });
  });
});
