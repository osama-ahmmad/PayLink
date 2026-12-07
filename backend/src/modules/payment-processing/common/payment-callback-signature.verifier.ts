import { Injectable } from '@nestjs/common';
import type { ProcessBillerCallbackDto } from '../payments/dto/payment.dto.js';
import type { PaymentBillerContext } from './payment-biller.gateway.js';

export const PAYMENT_CALLBACK_SIGNATURE_VERIFIER = Symbol(
  'PAYMENT_CALLBACK_SIGNATURE_VERIFIER',
);

export interface CallbackSignatureVerificationInput {
  readonly biller: PaymentBillerContext;
  readonly dto: ProcessBillerCallbackDto;
  readonly headers: Readonly<Record<string, string | string[] | undefined>>;
}

/**
 * Pluggable webhook signature authenticity verifier (FR-14, BR-BIL-04).
 *
 * Per `docs/requirements.md` §12.2 (`OQ-03`) and the Foundation contract
 * (`ProcessBillerCallbackDto.signatureValid`), no provider-specific hashing
 * algorithm or custom signature header is invented here. Until an approved
 * provider signing specification is supplied, verification delegates strictly
 * to the documented `signatureValid` contract field.
 */
export interface PaymentCallbackSignatureVerifier {
  verify(input: CallbackSignatureVerificationInput): boolean;
}

@Injectable()
export class DefaultPaymentCallbackSignatureVerifier implements PaymentCallbackSignatureVerifier {
  verify(input: CallbackSignatureVerificationInput): boolean {
    return input.dto.signatureValid === true;
  }
}
