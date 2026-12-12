import { PaymentStatus } from '../../../../common/enums/domain.enums.js';
import type { DecimalAmountString } from '../../../../common/types/shared-contracts.interface.js';
import type { PrismaTransactionClient } from '../../../../prisma/prisma.types.js';
import type { TierLimitPolicy } from '../../../identity-administration/limits/limits.service.js';
import type { UserProfileDto } from '../../../identity-administration/users/dto/user-account.dto.js';

/** Rolling 24-hour window in milliseconds for daily tier limits (BR-PAY-02, FR-18). */
export const ROLLING_24H_WINDOW_MS = 24 * 60 * 60_000;

/** Rolling 60-second window in milliseconds for velocity detection (BR-FRD-01, FR-19). */
export const VELOCITY_WINDOW_MS = 60_000;

/** Maximum allowed payment attempts within 60s before triggering block (6th triggers block). */
export const VELOCITY_MAX_PAYMENTS_IN_WINDOW = 5;

/** Automated velocity block duration in milliseconds (10 minutes per BR-FRD-01, FR-19). */
export const VELOCITY_BLOCK_DURATION_MS = 10 * 60_000;

/**
 * Qualifying payment statuses counted toward the rolling 24-hour tier limit (BR-PAY-02):
 * settled payments, active holds, dispatched payments, and pending unknown payments.
 */
export const ROLLING_24H_QUALIFYING_STATUSES: readonly PaymentStatus[] = [
  PaymentStatus.COMPLETED,
  PaymentStatus.FUNDS_HELD,
  PaymentStatus.SENT_TO_BILLER,
  PaymentStatus.UNKNOWN,
];

/**
 * Optional transactional & payment context passed by callers (e.g., PaymentsService)
 * so all fraud checks execute atomically inside the caller's wallet-locked transaction.
 */
export interface FraudEvaluationOptions {
  readonly payerWalletId?: bigint;
  readonly currentPaymentId?: bigint;
  readonly now?: Date;
  readonly tx?: PrismaTransactionClient;
  readonly ipAddress?: string | null;
}

/**
 * Mutable per-evaluation context flowing sequentially through the
 * Chain of Responsibility fraud check pipeline.
 */
export interface FraudCheckContext {
  readonly userId: bigint;
  readonly billAmount?: DecimalAmountString;
  payerWalletId: bigint | null;
  readonly currentPaymentId?: bigint;
  readonly now: Date;
  readonly tx?: PrismaTransactionClient;
  readonly ipAddress?: string | null;
  user?: UserProfileDto;
  tierLimitPolicy?: TierLimitPolicy;
  rolling24hTotal?: DecimalAmountString;
  velocityAttemptCount?: number;
}

/**
 * Chain of Responsibility handler contract for PayLink fraud & limit checks
 * (Brief §3.4 Design Pattern #5 — Chain of Responsibility).
 */
export interface FraudCheckHandler {
  readonly name: string;
  setNext(next: FraudCheckHandler): FraudCheckHandler;
  handle(context: FraudCheckContext): Promise<void>;
}
