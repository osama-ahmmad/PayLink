/**
 * Strategy pattern contract for fee calculation models (FR-16, BR-FEE-01..04).
 *
 * All monetary inputs and outputs are exact decimal strings (never IEEE 754 floats).
 */
export interface FeeStrategy {
  calculate(billAmount: string): string;
}

export interface FeeBreakdown {
  readonly billAmount: string;
  readonly serviceFee: string;
  readonly agentCommission: string;
  readonly totalAmount: string;
  readonly promoApplied: boolean;
}
