import { HttpStatus } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import {
  DomainErrorCode,
  DomainException,
} from '../../../../common/exceptions/domain.exception.js';

/**
 * Approved simulated card test PANs (docs/requirements.md ASM-04, UC-03):
 * - 4111-1111-1111-1111: succeeds deterministically
 * - 4000-0000-0000-0002: declines deterministically
 */
export const SIMULATED_CARD_DECLINE_PAN = '4000000000000002';

export interface SimulatedCardAuthRequest {
  readonly cardPan: string;
  readonly expiryMonth: number;
  readonly expiryYear: number;
  readonly cvv: string;
  readonly now?: Date;
}

export interface SimulatedCardAuthResult {
  readonly approved: boolean;
  readonly externalReference: string;
  readonly last4: string;
  readonly declineReason?: string;
}

export function normalizeCardPan(rawPan: string): string {
  return rawPan.replace(/[\s-]+/g, '');
}

export function isValidLuhn(digits: string): boolean {
  if (!/^\d{13,19}$/.test(digits)) {
    return false;
  }

  let sum = 0;
  let shouldDouble = false;

  for (let i = digits.length - 1; i >= 0; i -= 1) {
    let digit = Number(digits[i]);
    if (shouldDouble) {
      digit *= 2;
      if (digit > 9) {
        digit -= 9;
      }
    }
    sum += digit;
    shouldDouble = !shouldDouble;
  }

  return sum % 10 === 0;
}

export function validateSimulatedCardInput(
  input: SimulatedCardAuthRequest,
): { readonly normalizedPan: string; readonly last4: string } {
  const normalizedPan = normalizeCardPan(input.cardPan);

  if (!/^\d{16}$/.test(normalizedPan) || !isValidLuhn(normalizedPan)) {
    throw new DomainException(
      DomainErrorCode.VALIDATION_ERROR,
      'cardPan must be a valid 16-digit Luhn card number',
      HttpStatus.BAD_REQUEST,
    );
  }

  if (!/^\d{3,4}$/.test(input.cvv.trim())) {
    throw new DomainException(
      DomainErrorCode.VALIDATION_ERROR,
      'cvv must be 3 or 4 digits',
      HttpStatus.BAD_REQUEST,
    );
  }

  const now = input.now ?? new Date();
  const currentYear = now.getUTCFullYear();
  const currentMonth = now.getUTCMonth() + 1;

  if (
    input.expiryYear < currentYear ||
    (input.expiryYear === currentYear && input.expiryMonth < currentMonth)
  ) {
    throw new DomainException(
      DomainErrorCode.VALIDATION_ERROR,
      'Card has expired',
      HttpStatus.BAD_REQUEST,
    );
  }

  return {
    normalizedPan,
    last4: normalizedPan.slice(-4),
  };
}

/**
 * Deterministic in-process Mock Card Gateway Adapter (ASM-04, UC-03).
 * Never stores or exposes full PAN or CVV.
 */
export function authorizeSimulatedCard(
  input: SimulatedCardAuthRequest,
): SimulatedCardAuthResult {
  const { normalizedPan, last4 } = validateSimulatedCardInput(input);
  const shortId = randomUUID().replace(/-/g, '').slice(0, 12).toUpperCase();

  if (normalizedPan === SIMULATED_CARD_DECLINE_PAN) {
    return {
      approved: false,
      externalReference: `MOCK-CARD-DECLINED-${shortId}`,
      last4,
      declineReason: 'Simulated card authorization was declined by card gateway',
    };
  }

  return {
    approved: true,
    externalReference: `MOCK-CARD-AUTH-${shortId}`,
    last4,
  };
}
