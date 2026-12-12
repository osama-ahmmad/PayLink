import { HttpStatus } from '@nestjs/common';
import {
  DomainErrorCode,
  DomainException,
} from '../../../../common/exceptions/domain.exception.js';
import type { LimitsService } from '../../../identity-administration/limits/limits.service.js';
import type { FraudCheckContext } from '../interfaces/fraud-check.interface.js';
import { AbstractFraudCheckHandler } from './abstract-fraud-check.handler.js';

/**
 * Fraud Check #2 — Single-Payment Limit Check (FR-18, BR-PAY-01, FR-24).
 *
 * Delegates exact-decimal bounds validation (default 5.00..10,000.00 EGP, dynamically
 * configurable per tier via Admin API) to `LimitsService`.
 */
export class SinglePaymentLimitFraudCheck extends AbstractFraudCheckHandler {
  readonly name = 'SinglePaymentLimitFraudCheck';

  constructor(private readonly limitsService: LimitsService) {
    super();
  }

  protected async check(context: FraudCheckContext): Promise<void> {
    if (!context.user) {
      throw new DomainException(
        DomainErrorCode.INTERNAL_ERROR,
        'AccountStatusFraudCheck must execute before SinglePaymentLimitFraudCheck',
        HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }

    if (context.billAmount === undefined) {
      throw new DomainException(
        DomainErrorCode.VALIDATION_ERROR,
        'billAmount is required for single-payment limit evaluation',
        HttpStatus.BAD_REQUEST,
      );
    }

    context.tierLimitPolicy =
      await this.limitsService.assertPaymentWithinLimits(
        {
          verificationTier: context.user.verificationTier,
          amount: context.billAmount,
        },
        context.tx,
      );
  }
}
