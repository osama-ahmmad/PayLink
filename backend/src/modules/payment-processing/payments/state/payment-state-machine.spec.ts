import { ConflictException } from '@nestjs/common';
import { PaymentStatus } from '../../../../common/enums/domain.enums.js';
import { DomainErrorCode } from '../../../../common/exceptions/domain.exception.js';
import { PaymentStateMachine } from './payment-state-machine.js';

describe('PaymentStateMachine', () => {
  const machine = new PaymentStateMachine();

  const validTransitions: Array<[PaymentStatus, PaymentStatus]> = [
    [PaymentStatus.INITIATED, PaymentStatus.FUNDS_HELD],
    [PaymentStatus.INITIATED, PaymentStatus.REJECTED],
    [PaymentStatus.FUNDS_HELD, PaymentStatus.SENT_TO_BILLER],
    [PaymentStatus.SENT_TO_BILLER, PaymentStatus.COMPLETED],
    [PaymentStatus.SENT_TO_BILLER, PaymentStatus.FAILED],
    [PaymentStatus.SENT_TO_BILLER, PaymentStatus.UNKNOWN],
    [PaymentStatus.UNKNOWN, PaymentStatus.COMPLETED],
    [PaymentStatus.UNKNOWN, PaymentStatus.FAILED],
    [PaymentStatus.FAILED, PaymentStatus.REFUNDED],
  ];

  const validTransitionSet = new Set(
    validTransitions.map(([from, to]) => `${from}->${to}`),
  );

  it.each(validTransitions)(
    'allows approved transition %s -> %s',
    (from, to) => {
      expect(machine.canTransition(from, to)).toBe(true);
      expect(() => machine.assertTransition(from, to)).not.toThrow();
    },
  );

  it('rejects every single unapproved pair across the exhaustive 8x8 transition matrix with INVALID_STATE_TRANSITION', () => {
    const allStates = Object.values(PaymentStatus);

    for (const from of allStates) {
      for (const to of allStates) {
        const key = `${from}->${to}`;
        const expected = validTransitionSet.has(key);
        expect(machine.canTransition(from, to)).toBe(expected);

        if (!expected) {
          let caught: unknown;
          try {
            machine.assertTransition(from, to);
          } catch (error) {
            caught = error;
          }
          expect(caught).toBeInstanceOf(ConflictException);
          const response = (caught as ConflictException).getResponse() as {
            code?: string;
          };
          expect(response.code).toBe(DomainErrorCode.INVALID_STATE_TRANSITION);
        }
      }
    }
  });

  it('forbids direct UNKNOWN -> REFUNDED transition (Strict Rule 2.5)', () => {
    expect(
      machine.canTransition(PaymentStatus.UNKNOWN, PaymentStatus.REFUNDED),
    ).toBe(false);
    expect(() =>
      machine.assertTransition(PaymentStatus.UNKNOWN, PaymentStatus.REFUNDED),
    ).toThrow(ConflictException);
  });

  it('enforces terminal immutability for COMPLETED, REJECTED, and REFUNDED (AMB-01 / BR-PAY-05)', () => {
    const terminalStates = [
      PaymentStatus.COMPLETED,
      PaymentStatus.REJECTED,
      PaymentStatus.REFUNDED,
    ];
    const allStates = Object.values(PaymentStatus);

    for (const terminal of terminalStates) {
      expect(machine.isTerminal(terminal)).toBe(true);
      expect(machine.getAllowedNextStates(terminal)).toEqual([]);

      for (const next of allStates) {
        expect(machine.canTransition(terminal, next)).toBe(false);
        expect(() => machine.assertTransition(terminal, next)).toThrow(
          ConflictException,
        );
      }
    }
  });

  it('marks non-terminal states accurately and rejects skipped stages', () => {
    expect(machine.isTerminal(PaymentStatus.INITIATED)).toBe(false);
    expect(machine.isTerminal(PaymentStatus.FUNDS_HELD)).toBe(false);
    expect(machine.isTerminal(PaymentStatus.SENT_TO_BILLER)).toBe(false);
    expect(machine.isTerminal(PaymentStatus.UNKNOWN)).toBe(false);
    expect(machine.isTerminal(PaymentStatus.FAILED)).toBe(false);

    expect(
      machine.canTransition(PaymentStatus.INITIATED, PaymentStatus.COMPLETED),
    ).toBe(false);
    expect(
      machine.canTransition(PaymentStatus.FUNDS_HELD, PaymentStatus.COMPLETED),
    ).toBe(false);
    expect(
      machine.canTransition(PaymentStatus.FAILED, PaymentStatus.COMPLETED),
    ).toBe(false);
  });
});
