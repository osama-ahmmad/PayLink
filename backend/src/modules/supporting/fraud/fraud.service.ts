import { HttpStatus, Injectable } from '@nestjs/common';
import {
  AccountStatus,
  PaymentStatus,
} from '../../../common/enums/domain.enums.js';
import {
  DomainErrorCode,
  DomainException,
} from '../../../common/exceptions/domain.exception.js';
import type { DecimalAmountString } from '../../../common/types/shared-contracts.interface.js';
import { sumMoneyAmounts } from '../../../common/utils/serialization.util.js';
import { PrismaService } from '../../../prisma/prisma.service.js';
import type { PrismaTransactionClient } from '../../../prisma/prisma.types.js';
import { LimitsService } from '../../identity-administration/limits/limits.service.js';
import type { UserProfileDto } from '../../identity-administration/users/dto/user-account.dto.js';
import { UsersService } from '../../identity-administration/users/users.service.js';

export const ROLLING_24H_WINDOW_MS = 24 * 60 * 60_000;
export const VELOCITY_WINDOW_MS = 60_000;
export const VELOCITY_MAX_PAYMENTS_IN_WINDOW = 5;
export const VELOCITY_BLOCK_DURATION_MS = 10 * 60_000;

export const ROLLING_24H_QUALIFYING_STATUSES: readonly PaymentStatus[] = [
  PaymentStatus.COMPLETED,
  PaymentStatus.FUNDS_HELD,
  PaymentStatus.SENT_TO_BILLER,
  PaymentStatus.UNKNOWN,
];

export interface FraudEvaluationOptions {
  readonly payerWalletId?: bigint;
  readonly currentPaymentId?: bigint;
  readonly now?: Date;
  readonly tx?: PrismaTransactionClient;
  readonly ipAddress?: string | null;
}

/**
 * Cross-cutting fraud detection & velocity-control service (FR-18, FR-19, UC-09, BR-PAY-01..02, BR-FRD-01).
 *
 * Owner: Shimaa (Supporting Module).
 * Evaluates checks in required order before wallet funds are held:
 *   1. Account Status Check (including safe auto-expiry of VELOCITY_BLOCKED)
 *   2. Single-Payment Limit Check
 *   3. Rolling 24-Hour Tier Limit Check
 *   4. Velocity 5-in-60s Check (sets VELOCITY_BLOCKED for 10 minutes on 6th attempt)
 */
@Injectable()
export class FraudService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly usersService: UsersService,
    private readonly limitsService: LimitsService,
  ) {}

  private async evaluateAccountStatus(
    userId: bigint,
    now: Date,
    tx?: PrismaTransactionClient,
    ipAddress?: string | null,
  ): Promise<UserProfileDto> {
    let user = await this.usersService.findById(userId, tx);
    if (!user) {
      throw new DomainException(
        DomainErrorCode.RESOURCE_NOT_FOUND,
        'User account not found',
        HttpStatus.NOT_FOUND,
      );
    }

    if (
      user.status === AccountStatus.DEACTIVATED ||
      user.deletedAt !== null
    ) {
      throw new DomainException(
        DomainErrorCode.ACCOUNT_BLOCKED,
        'Account is deactivated and cannot initiate payments',
        HttpStatus.FORBIDDEN,
      );
    }

    if (user.status === AccountStatus.MANUALLY_BLOCKED) {
      throw new DomainException(
        DomainErrorCode.ACCOUNT_BLOCKED,
        'Account is manually blocked and cannot initiate payments',
        HttpStatus.FORBIDDEN,
      );
    }

    if (user.status === AccountStatus.VELOCITY_BLOCKED) {
      if (
        user.velocityBlockedUntil !== null &&
        user.velocityBlockedUntil.getTime() > now.getTime()
      ) {
        throw new DomainException(
          DomainErrorCode.VELOCITY_BLOCKED,
          `Account is temporarily velocity-blocked until ${user.velocityBlockedUntil.toISOString()}`,
          HttpStatus.UNPROCESSABLE_ENTITY,
        );
      }

      const refreshed = await this.usersService.clearExpiredVelocityBlock(
        user.id,
        now,
        tx,
        ipAddress,
      );
      if (!refreshed) {
        throw new DomainException(
          DomainErrorCode.RESOURCE_NOT_FOUND,
          'User account not found',
          HttpStatus.NOT_FOUND,
        );
      }

      if (
        refreshed.status === AccountStatus.DEACTIVATED ||
        refreshed.deletedAt !== null ||
        refreshed.status === AccountStatus.MANUALLY_BLOCKED
      ) {
        throw new DomainException(
          DomainErrorCode.ACCOUNT_BLOCKED,
          'Account is blocked or deactivated and cannot initiate payments',
          HttpStatus.FORBIDDEN,
        );
      }

      user = refreshed;
    }

    return user;
  }

  private async checkVelocityForUser(
    user: UserProfileDto,
    options?: FraudEvaluationOptions,
  ): Promise<void> {
    const now = options?.now ?? new Date();
    const db = options?.tx ?? this.prisma;
    const payerWalletId = options?.payerWalletId ?? user.walletId;
    const windowStart = new Date(now.getTime() - VELOCITY_WINDOW_MS);

    const priorAttemptsInWindow = await db.payment.count({
      where: {
        ...(payerWalletId !== null
          ? { payerWalletId }
          : { initiatedByUserId: user.id }),
        ...(options?.currentPaymentId !== undefined
          ? { id: { not: options.currentPaymentId } }
          : {}),
        createdAt: { gte: windowStart },
        status: { not: PaymentStatus.INITIATED },
      },
    });

    if (priorAttemptsInWindow >= VELOCITY_MAX_PAYMENTS_IN_WINDOW) {
      const blockedUntil = new Date(now.getTime() + VELOCITY_BLOCK_DURATION_MS);
      const rationale = `Velocity limit exceeded: more than ${VELOCITY_MAX_PAYMENTS_IN_WINDOW} payment attempts within 60 seconds (${priorAttemptsInWindow + 1} attempts detected)`;

      await this.usersService.applyVelocityBlock(
        user.id,
        blockedUntil,
        rationale,
        options?.tx,
        options?.ipAddress,
      );

      throw new DomainException(
        DomainErrorCode.VELOCITY_BLOCKED,
        `Velocity limit exceeded: more than ${VELOCITY_MAX_PAYMENTS_IN_WINDOW} payment attempts within 60 seconds. Account is blocked for 10 minutes until ${blockedUntil.toISOString()}`,
        HttpStatus.UNPROCESSABLE_ENTITY,
      );
    }
  }

  async evaluatePaymentEligibility(
    userId: bigint,
    billAmount: DecimalAmountString,
    options?: FraudEvaluationOptions,
  ): Promise<void> {
    const now = options?.now ?? new Date();
    const tx = options?.tx;

    // 1. Account Status Check (including safe expired-velocity auto-unblock)
    const user = await this.evaluateAccountStatus(
      userId,
      now,
      tx,
      options?.ipAddress,
    );

    // 2. Single-Payment Limit Check (BR-PAY-01, FR-18)
    await this.limitsService.assertPaymentWithinLimits(
      {
        verificationTier: user.verificationTier,
        amount: billAmount,
      },
      tx,
    );

    // 3. Rolling 24-Hour Tier Limit Check (BR-PAY-02, FR-18)
    const db = tx ?? this.prisma;
    const payerWalletId = options?.payerWalletId ?? user.walletId;
    const window24hStart = new Date(now.getTime() - ROLLING_24H_WINDOW_MS);

    const recentPayments = await db.payment.findMany({
      where: {
        ...(payerWalletId !== null
          ? { payerWalletId }
          : { initiatedByUserId: user.id }),
        ...(options?.currentPaymentId !== undefined
          ? { id: { not: options.currentPaymentId } }
          : {}),
        createdAt: { gte: window24hStart },
        status: { in: [...ROLLING_24H_QUALIFYING_STATUSES] },
      },
      select: { billAmount: true },
    });

    const rolling24hTotal =
      recentPayments.length > 0
        ? sumMoneyAmounts(...recentPayments.map((p) => p.billAmount))
        : '0.00';

    await this.limitsService.assertPaymentWithinLimits(
      {
        verificationTier: user.verificationTier,
        amount: billAmount,
        rolling24hTotal,
      },
      tx,
    );

    // 4. Velocity 5-in-60s Check (BR-FRD-01, FR-19, UC-09)
    await this.checkVelocityForUser(user, { ...options, now });
  }

  async evaluateVelocityWindow(
    userId: bigint,
    options?: FraudEvaluationOptions,
  ): Promise<void> {
    const now = options?.now ?? new Date();
    const user = await this.evaluateAccountStatus(
      userId,
      now,
      options?.tx,
      options?.ipAddress,
    );
    await this.checkVelocityForUser(user, { ...options, now });
  }
}
