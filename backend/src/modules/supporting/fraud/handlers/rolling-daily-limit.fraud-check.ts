import { HttpStatus } from '@nestjs/common';
import {
  DomainErrorCode,
  DomainException,
} from '../../../../common/exceptions/domain.exception.js';
import { sumMoneyAmounts } from '../../../../common/utils/serialization.util.js';
import type { PrismaService } from '../../../../prisma/prisma.service.js';
import type { LimitsService } from '../../../identity-administration/limits/limits.service.js';
import {
  type FraudCheckContext,
  ROLLING_24H_QUALIFYING_STATUSES,
  ROLLING_24H_WINDOW_MS,
} from '../interfaces/fraud-check.interface.js';
import { AbstractFraudCheckHandler } from './abstract-fraud-check.handler.js';

/**
 * Fraud Check #3 — Rolling 24-Hour Tier Limit Check (FR-18, BR-PAY-02, FR-24).
 *
 * Aggregates exact decimal `billAmount` across qualifying payments
 * (`COMPLETED`, `FUNDS_HELD`, `SENT_TO_BILLER`, `UNKNOWN`) within the rolling
 * 24-hour window and verifies `rolling24hTotal + billAmount <= tier dailyPaymentLimit`
 * via `LimitsService` (default 5,000.00 EGP BASIC / 30,000.00 EGP VERIFIED).
 */
export class RollingDailyLimitFraudCheck extends AbstractFraudCheckHandler {
  readonly name = 'RollingDailyLimitFraudCheck';

  constructor(
    private readonly prisma: PrismaService,
    private readonly limitsService: LimitsService,
  ) {
    super();
  }

  protected async check(context: FraudCheckContext): Promise<void> {
    if (!context.user) {
      throw new DomainException(
        DomainErrorCode.INTERNAL_ERROR,
        'AccountStatusFraudCheck must execute before RollingDailyLimitFraudCheck',
        HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }

    if (context.billAmount === undefined) {
      throw new DomainException(
        DomainErrorCode.VALIDATION_ERROR,
        'billAmount is required for rolling 24-hour limit evaluation',
        HttpStatus.BAD_REQUEST,
      );
    }

    const db = context.tx ?? this.prisma;
    const windowStart = new Date(
      context.now.getTime() - ROLLING_24H_WINDOW_MS,
    );

    const recentPayments = await db.payment.findMany({
      where: {
        ...(context.payerWalletId !== null
          ? { payerWalletId: context.payerWalletId }
          : { initiatedByUserId: context.user.id }),
        ...(context.currentPaymentId !== undefined
          ? { id: { not: context.currentPaymentId } }
          : {}),
        createdAt: { gte: windowStart },
        status: { in: [...ROLLING_24H_QUALIFYING_STATUSES] },
      },
      select: { billAmount: true },
    });

    const rolling24hTotal =
      recentPayments.length > 0
        ? sumMoneyAmounts(...recentPayments.map((p) => p.billAmount))
        : '0.00';

    context.rolling24hTotal = rolling24hTotal;

    context.tierLimitPolicy =
      await this.limitsService.assertPaymentWithinLimits(
        {
          verificationTier: context.user.verificationTier,
          amount: context.billAmount,
          rolling24hTotal,
        },
        context.tx,
      );
  }
}
