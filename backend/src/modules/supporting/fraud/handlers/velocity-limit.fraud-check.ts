import { HttpStatus } from '@nestjs/common';
import { PaymentStatus } from '../../../../common/enums/domain.enums.js';
import {
  DomainErrorCode,
  DomainException,
} from '../../../../common/exceptions/domain.exception.js';
import type { PrismaService } from '../../../../prisma/prisma.service.js';
import type { UsersService } from '../../../identity-administration/users/users.service.js';
import {
  type FraudCheckContext,
  VELOCITY_BLOCK_DURATION_MS,
  VELOCITY_MAX_PAYMENTS_IN_WINDOW,
  VELOCITY_WINDOW_MS,
} from '../interfaces/fraud-check.interface.js';
import { AbstractFraudCheckHandler } from './abstract-fraud-check.handler.js';

/**
 * Fraud Check #4 — Velocity 5-in-60s Check (FR-19, UC-09, US-24, BR-FRD-01).
 *
 * Counts already-evaluated payment attempts (`status != INITIATED`, excluding
 * the current payment) within the rolling 60-second window. When 5 prior
 * attempts exist (meaning this 6th attempt exceeds 5 payments in 60s), sets
 * `users.status = VELOCITY_BLOCKED` for 10 minutes via `UsersService` and
 * rejects with `422 VELOCITY_BLOCKED`.
 */
export class VelocityLimitFraudCheck extends AbstractFraudCheckHandler {
  readonly name = 'VelocityLimitFraudCheck';

  constructor(
    private readonly prisma: PrismaService,
    private readonly usersService: UsersService,
  ) {
    super();
  }

  protected async check(context: FraudCheckContext): Promise<void> {
    if (!context.user) {
      throw new DomainException(
        DomainErrorCode.INTERNAL_ERROR,
        'AccountStatusFraudCheck must execute before VelocityLimitFraudCheck',
        HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }

    const db = context.tx ?? this.prisma;
    const windowStart = new Date(context.now.getTime() - VELOCITY_WINDOW_MS);

    const priorAttemptsInWindow = await db.payment.count({
      where: {
        ...(context.payerWalletId !== null
          ? { payerWalletId: context.payerWalletId }
          : { initiatedByUserId: context.user.id }),
        ...(context.currentPaymentId !== undefined
          ? { id: { not: context.currentPaymentId } }
          : {}),
        createdAt: { gte: windowStart },
        status: { not: PaymentStatus.INITIATED },
      },
    });

    context.velocityAttemptCount = priorAttemptsInWindow;

    if (priorAttemptsInWindow >= VELOCITY_MAX_PAYMENTS_IN_WINDOW) {
      const blockedUntil = new Date(
        context.now.getTime() + VELOCITY_BLOCK_DURATION_MS,
      );
      const rationale = `Velocity limit exceeded: more than ${VELOCITY_MAX_PAYMENTS_IN_WINDOW} payment attempts within 60 seconds (${priorAttemptsInWindow + 1} attempts detected)`;

      await this.usersService.applyVelocityBlock(
        context.user.id,
        blockedUntil,
        rationale,
        context.tx,
        context.ipAddress,
      );

      throw new DomainException(
        DomainErrorCode.VELOCITY_BLOCKED,
        `Velocity limit exceeded: more than ${VELOCITY_MAX_PAYMENTS_IN_WINDOW} payment attempts within 60 seconds. Account is blocked for 10 minutes until ${blockedUntil.toISOString()}`,
        HttpStatus.UNPROCESSABLE_ENTITY,
      );
    }
  }
}
