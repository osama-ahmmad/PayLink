import { HttpStatus } from '@nestjs/common';
import {
  AccountStatus,
  KycStatus,
  PaymentStatus,
  UserRole,
  VerificationTier,
} from '../../../../common/enums/domain.enums.js';
import {
  DomainErrorCode,
  DomainException,
} from '../../../../common/exceptions/domain.exception.js';
import { Prisma } from '../../../../generated/prisma/client.js';
import type { PrismaService } from '../../../../prisma/prisma.service.js';
import type { LimitsService } from '../../../identity-administration/limits/limits.service.js';
import type { UserProfileDto } from '../../../identity-administration/users/dto/user-account.dto.js';
import type { UsersService } from '../../../identity-administration/users/users.service.js';
import { FraudService } from '../fraud.service.js';
import type { FraudCheckContext } from '../interfaces/fraud-check.interface.js';
import { AccountStatusFraudCheck } from './account-status.fraud-check.js';
import { RollingDailyLimitFraudCheck } from './rolling-daily-limit.fraud-check.js';
import { SinglePaymentLimitFraudCheck } from './single-payment-limit.fraud-check.js';
import { VelocityLimitFraudCheck } from './velocity-limit.fraud-check.js';

function makeUser(overrides: Partial<UserProfileDto> = {}): UserProfileDto {
  return {
    id: 42n,
    phoneNumber: '01099887766',
    email: 'chain@paylink.eg',
    fullName: 'Chain Test User',
    role: UserRole.CUSTOMER,
    verificationTier: VerificationTier.BASIC,
    status: AccountStatus.ACTIVE,
    kycStatus: KycStatus.UNVERIFIED,
    velocityBlockedUntil: null,
    deletedAt: null,
    walletId: 420n,
    createdAt: new Date('2026-12-01T00:00:00.000Z'),
    updatedAt: new Date('2026-12-01T00:00:00.000Z'),
    ...overrides,
  };
}

describe('FraudModule Chain of Responsibility handlers', () => {
  const now = new Date('2026-12-12T15:00:00.000Z');

  it('registers handlers in exact required order: Account Status -> Single-Payment Limit -> Rolling 24h Limit -> Velocity', () => {
    const service = new FraudService(
      {} as PrismaService,
      {} as UsersService,
      {} as LimitsService,
    );

    expect(service.getEligibilityCheckOrder()).toEqual([
      'AccountStatusFraudCheck',
      'SinglePaymentLimitFraudCheck',
      'RollingDailyLimitFraudCheck',
      'VelocityLimitFraudCheck',
    ]);
  });

  it('short-circuits at Check #1 (Account Status) without querying Limits or Payments', async () => {
    const usersService = {
      findById: vi.fn(async () =>
        makeUser({ status: AccountStatus.MANUALLY_BLOCKED }),
      ),
      clearExpiredVelocityBlock: vi.fn(),
      applyVelocityBlock: vi.fn(),
    } as unknown as UsersService;
    const limitsService = {
      assertPaymentWithinLimits: vi.fn(),
    } as unknown as LimitsService;
    const prisma = {
      payment: {
        findMany: vi.fn(),
        count: vi.fn(),
      },
    } as unknown as PrismaService;

    const service = new FraudService(prisma, usersService, limitsService);

    await expect(
      service.evaluatePaymentEligibility(42n, '1.00', { now }),
    ).rejects.toMatchObject({ code: DomainErrorCode.ACCOUNT_BLOCKED });

    expect(limitsService.assertPaymentWithinLimits).not.toHaveBeenCalled();
    expect(prisma.payment.findMany).not.toHaveBeenCalled();
    expect(prisma.payment.count).not.toHaveBeenCalled();
  });

  it('short-circuits at Check #2 (Single-Payment Limit) before Rolling 24h or Velocity checks', async () => {
    const usersService = {
      findById: vi.fn(async () => makeUser()),
      applyVelocityBlock: vi.fn(),
    } as unknown as UsersService;
    const limitsService = {
      assertPaymentWithinLimits: vi.fn(async () => {
        throw new DomainException(
          DomainErrorCode.LIMIT_EXCEEDED,
          'Amount below minimum 5.00 EGP',
          HttpStatus.UNPROCESSABLE_ENTITY,
        );
      }),
    } as unknown as LimitsService;
    const prisma = {
      payment: {
        findMany: vi.fn(),
        count: vi.fn(async () => 5), // Even if 5 prior attempts exist, Check #2 must fail first!
      },
    } as unknown as PrismaService;

    const service = new FraudService(prisma, usersService, limitsService);

    await expect(
      service.evaluatePaymentEligibility(42n, '2.00', { now }),
    ).rejects.toMatchObject({ code: DomainErrorCode.LIMIT_EXCEEDED });

    expect(prisma.payment.findMany).not.toHaveBeenCalled();
    expect(prisma.payment.count).not.toHaveBeenCalled();
    expect(usersService.applyVelocityBlock).not.toHaveBeenCalled();
  });

  it('short-circuits at Check #3 (Rolling 24h Tier Limit) before Check #4 (Velocity) so daily limit breach does not spuriously velocity-block', async () => {
    const usersService = {
      findById: vi.fn(async () =>
        makeUser({ verificationTier: VerificationTier.BASIC }),
      ),
      applyVelocityBlock: vi.fn(),
    } as unknown as UsersService;
    const limitsService = {
      assertPaymentWithinLimits: vi.fn(
        async (input: { amount: string; rolling24hTotal?: string }) => {
          if (
            input.rolling24hTotal !== undefined &&
            new Prisma.Decimal(input.rolling24hTotal)
              .plus(input.amount)
              .gt('5000.00')
          ) {
            throw new DomainException(
              DomainErrorCode.LIMIT_EXCEEDED,
              'Exceeds BASIC 5,000.00 EGP daily limit',
              HttpStatus.UNPROCESSABLE_ENTITY,
            );
          }
          return {
            verificationTier: VerificationTier.BASIC,
            dailyPaymentLimit: '5000.00',
            minSinglePayment: '5.00',
            maxSinglePayment: '10000.00',
          };
        },
      ),
    } as unknown as LimitsService;
    const prisma = {
      payment: {
        findMany: vi.fn(async () => [{ billAmount: new Prisma.Decimal('4900.00') }]),
        count: vi.fn(async () => 5),
      },
    } as unknown as PrismaService;

    const service = new FraudService(prisma, usersService, limitsService);

    await expect(
      service.evaluatePaymentEligibility(42n, '200.00', { now }),
    ).rejects.toMatchObject({ code: DomainErrorCode.LIMIT_EXCEEDED });

    expect(prisma.payment.findMany).toHaveBeenCalledTimes(1);
    expect(prisma.payment.count).not.toHaveBeenCalled();
    expect(usersService.applyVelocityBlock).not.toHaveBeenCalled();
  });

  it('handles concurrent manual block arriving during expired velocity unblock without clearing MANUALLY_BLOCKED', async () => {
    const usersService = {
      findById: vi.fn(async () =>
        makeUser({
          status: AccountStatus.VELOCITY_BLOCKED,
          velocityBlockedUntil: new Date(now.getTime() - 10_000),
        }),
      ),
      // Simulates concurrent Support manual block winning the race before conditional updateMany
      clearExpiredVelocityBlock: vi.fn(async () =>
        makeUser({
          status: AccountStatus.MANUALLY_BLOCKED,
          velocityBlockedUntil: new Date(now.getTime() - 10_000),
        }),
      ),
    } as unknown as UsersService;

    const check = new AccountStatusFraudCheck(usersService);
    const context: FraudCheckContext = {
      userId: 42n,
      billAmount: '100.00',
      payerWalletId: 420n,
      now,
    };

    await expect(check.handle(context)).rejects.toMatchObject({
      code: DomainErrorCode.ACCOUNT_BLOCKED,
    });
  });

  it('executes each standalone handler and populates FraudCheckContext progressively', async () => {
    const user = makeUser();
    const usersService = {
      findById: vi.fn(async () => user),
      applyVelocityBlock: vi.fn(),
    } as unknown as UsersService;
    const limitsService = {
      assertPaymentWithinLimits: vi.fn(async () => ({
        verificationTier: VerificationTier.BASIC,
        dailyPaymentLimit: '5000.00',
        minSinglePayment: '5.00',
        maxSinglePayment: '10000.00',
      })),
    } as unknown as LimitsService;
    const prisma = {
      payment: {
        findMany: vi.fn(async () => [
          { billAmount: new Prisma.Decimal('120.50') },
          { billAmount: new Prisma.Decimal('79.50') },
        ]),
        count: vi.fn(async () => 4),
      },
    } as unknown as PrismaService;

    const head = new AccountStatusFraudCheck(usersService);
    head
      .setNext(new SinglePaymentLimitFraudCheck(limitsService))
      .setNext(new RollingDailyLimitFraudCheck(prisma, limitsService))
      .setNext(new VelocityLimitFraudCheck(prisma, usersService));

    const context: FraudCheckContext = {
      userId: 42n,
      billAmount: '300.00',
      payerWalletId: null,
      now,
    };

    await expect(head.handle(context)).resolves.toBeUndefined();

    expect(context.user).toEqual(user);
    expect(context.payerWalletId).toBe(420n);
    expect(context.rolling24hTotal).toBe('200.00');
    expect(context.velocityAttemptCount).toBe(4);
    expect(prisma.payment.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          payerWalletId: 420n,
          status: {
            in: [
              PaymentStatus.COMPLETED,
              PaymentStatus.FUNDS_HELD,
              PaymentStatus.SENT_TO_BILLER,
              PaymentStatus.UNKNOWN,
            ],
          },
        }),
      }),
    );
  });
});
