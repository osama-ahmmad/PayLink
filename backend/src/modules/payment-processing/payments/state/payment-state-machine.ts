import { ConflictException, HttpStatus, Injectable } from '@nestjs/common';
import { PaymentStatus } from '../../../../common/enums/domain.enums.js';
import { DomainErrorCode } from '../../../../common/exceptions/domain.exception.js';

/**
 * Authoritative Payment Lifecycle State Machine (FR-11, BR-PAY-05, AMB-01,
 * docs/design/payment-state-machine.md).
 *
 * Invariants:
 * - COMPLETED, REJECTED, and REFUNDED are permanent terminal states.
 * - UNKNOWN never transitions directly to REFUNDED; funds remain held until
 *   external confirmation moves the payment to COMPLETED or FAILED.
 * - Support-approved refunds for COMPLETED payments create a separate
 *   RefundTransaction without mutating Payment.status (AMB-01).
 */
const ALLOWED_TRANSITIONS: Readonly<
  Record<PaymentStatus, readonly PaymentStatus[]>
> = {
  [PaymentStatus.INITIATED]: [PaymentStatus.FUNDS_HELD, PaymentStatus.REJECTED],
  [PaymentStatus.FUNDS_HELD]: [PaymentStatus.SENT_TO_BILLER],
  [PaymentStatus.SENT_TO_BILLER]: [
    PaymentStatus.COMPLETED,
    PaymentStatus.FAILED,
    PaymentStatus.UNKNOWN,
  ],
  [PaymentStatus.UNKNOWN]: [PaymentStatus.COMPLETED, PaymentStatus.FAILED],
  [PaymentStatus.FAILED]: [PaymentStatus.REFUNDED],
  [PaymentStatus.COMPLETED]: [],
  [PaymentStatus.REJECTED]: [],
  [PaymentStatus.REFUNDED]: [],
};

const TERMINAL_STATUSES = new Set<PaymentStatus>([
  PaymentStatus.COMPLETED,
  PaymentStatus.REJECTED,
  PaymentStatus.REFUNDED,
]);

@Injectable()
export class PaymentStateMachine {
  canTransition(current: PaymentStatus, next: PaymentStatus): boolean {
    return ALLOWED_TRANSITIONS[current].includes(next);
  }

  assertTransition(current: PaymentStatus, next: PaymentStatus): void {
    if (!this.canTransition(current, next)) {
      throw new ConflictException({
        statusCode: HttpStatus.CONFLICT,
        code: DomainErrorCode.INVALID_STATE_TRANSITION,
        error: 'Conflict',
        message: `Invalid payment state transition from ${current} to ${next}`,
      });
    }
  }

  isTerminal(status: PaymentStatus): boolean {
    return TERMINAL_STATUSES.has(status);
  }

  getAllowedNextStates(current: PaymentStatus): readonly PaymentStatus[] {
    return ALLOWED_TRANSITIONS[current];
  }
}
