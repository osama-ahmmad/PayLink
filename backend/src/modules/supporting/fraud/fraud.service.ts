import { Injectable } from '@nestjs/common';
import type { DecimalAmountString } from '../../../common/types/shared-contracts.interface.js';
import { PrismaService } from '../../../prisma/prisma.service.js';
import { LimitsService } from '../../identity-administration/limits/limits.service.js';
import { UsersService } from '../../identity-administration/users/users.service.js';
import { AccountStatusFraudCheck } from './handlers/account-status.fraud-check.js';
import { RollingDailyLimitFraudCheck } from './handlers/rolling-daily-limit.fraud-check.js';
import { SinglePaymentLimitFraudCheck } from './handlers/single-payment-limit.fraud-check.js';
import { VelocityLimitFraudCheck } from './handlers/velocity-limit.fraud-check.js';
import type {
  FraudCheckContext,
  FraudCheckHandler,
  FraudEvaluationOptions,
} from './interfaces/fraud-check.interface.js';

export {
  type FraudCheckContext,
  type FraudCheckHandler,
  type FraudEvaluationOptions,
  ROLLING_24H_QUALIFYING_STATUSES,
  ROLLING_24H_WINDOW_MS,
  VELOCITY_BLOCK_DURATION_MS,
  VELOCITY_MAX_PAYMENTS_IN_WINDOW,
  VELOCITY_WINDOW_MS,
} from './interfaces/fraud-check.interface.js';

/**
 * Cross-cutting fraud detection & velocity-control service
 * (FR-18, FR-19, UC-09, BR-PAY-01..02, BR-FRD-01).
 *
 * Owner: Shimaa (Supporting Module).
 * Implements the Chain of Responsibility pattern (Brief §3.4, 5th Design Pattern)
 * with immutable, concurrency-safe handler pipelines executed before wallet hold:
 *   1. AccountStatusFraudCheck
 *   2. SinglePaymentLimitFraudCheck
 *   3. RollingDailyLimitFraudCheck
 *   4. VelocityLimitFraudCheck
 *
 * Does not own wallet balances, ledger postings, or payment state transitions.
 */
@Injectable()
export class FraudService {
  private readonly eligibilityChainHead: FraudCheckHandler;
  private readonly velocityChainHead: FraudCheckHandler;
  private readonly eligibilityCheckOrder: readonly string[];

  constructor(
    private readonly prisma: PrismaService,
    private readonly usersService: UsersService,
    private readonly limitsService: LimitsService,
  ) {
    // Pipeline 1: Full payment eligibility chain (wired once — zero mutable state per request)
    const accountStatusCheck = new AccountStatusFraudCheck(this.usersService);
    const singleLimitCheck = new SinglePaymentLimitFraudCheck(
      this.limitsService,
    );
    const rollingDailyLimitCheck = new RollingDailyLimitFraudCheck(
      this.prisma,
      this.limitsService,
    );
    const velocityCheck = new VelocityLimitFraudCheck(
      this.prisma,
      this.usersService,
    );

    accountStatusCheck
      .setNext(singleLimitCheck)
      .setNext(rollingDailyLimitCheck)
      .setNext(velocityCheck);

    this.eligibilityChainHead = accountStatusCheck;
    this.eligibilityCheckOrder = [
      accountStatusCheck.name,
      singleLimitCheck.name,
      rollingDailyLimitCheck.name,
      velocityCheck.name,
    ];

    // Pipeline 2: Standalone velocity evaluation chain (Account Status -> Velocity)
    const velocityAccountCheck = new AccountStatusFraudCheck(this.usersService);
    const standaloneVelocityCheck = new VelocityLimitFraudCheck(
      this.prisma,
      this.usersService,
    );
    velocityAccountCheck.setNext(standaloneVelocityCheck);
    this.velocityChainHead = velocityAccountCheck;
  }

  /**
   * Exposes the ordered Chain of Responsibility check sequence for observability
   * and unit verification.
   */
  getEligibilityCheckOrder(): readonly string[] {
    return this.eligibilityCheckOrder;
  }

  /**
   * Executes the full 4-step Chain of Responsibility before wallet funds are held.
   */
  async evaluatePaymentEligibility(
    userId: bigint,
    billAmount: DecimalAmountString,
    options?: FraudEvaluationOptions,
  ): Promise<void> {
    const context: FraudCheckContext = {
      userId,
      billAmount,
      payerWalletId: options?.payerWalletId ?? null,
      currentPaymentId: options?.currentPaymentId,
      now: options?.now ?? new Date(),
      tx: options?.tx,
      ipAddress: options?.ipAddress,
    };

    await this.eligibilityChainHead.handle(context);
  }

  /**
   * Executes standalone account-status + 5-in-60s velocity evaluation.
   */
  async evaluateVelocityWindow(
    userId: bigint,
    options?: FraudEvaluationOptions,
  ): Promise<void> {
    const context: FraudCheckContext = {
      userId,
      payerWalletId: options?.payerWalletId ?? null,
      currentPaymentId: options?.currentPaymentId,
      now: options?.now ?? new Date(),
      tx: options?.tx,
      ipAddress: options?.ipAddress,
    };

    await this.velocityChainHead.handle(context);
  }
}
