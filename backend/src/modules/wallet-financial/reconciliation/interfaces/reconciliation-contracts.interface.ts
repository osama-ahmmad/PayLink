import type { BillerProtocol } from '../../../../common/enums/domain.enums.js';
import type { DecimalAmountString } from '../../../../common/types/shared-contracts.interface.js';

export type NormalizedSettlementStatus =
  | 'PAID'
  | 'FAILED'
  | 'REVERSED'
  | 'UNKNOWN_STATUS';

/**
 * Internal normalized settlement record contract produced by provider-boundary
 * parsers. Keeps external biller CSV formats isolated from matching & reporting.
 */
export interface NormalizedSettlementRecord {
  readonly rowNumber: number;
  readonly settlementRecordId: string;
  readonly paymentReference: string | null;
  readonly billerTransactionRef: string;
  readonly billReference: string | null;
  readonly amount: DecimalAmountString;
  readonly currency: 'EGP';
  readonly rawBillerStatus: string;
  readonly normalizedStatus: NormalizedSettlementStatus;
  readonly settledAt: string | null;
}

export interface SettlementParserTarget {
  readonly billerCode: string;
  readonly protocol: BillerProtocol;
}

/**
 * Provider-boundary parser port (Strategy pattern).
 * Each external biller can supply its own CSV/text settlement parser without
 * modifying core reconciliation matching or persistence logic.
 */
export interface SettlementFileParser {
  readonly parserName: string;
  supports(target: SettlementParserTarget): boolean;
  parse(content: string): NormalizedSettlementRecord[];
}

export const SETTLEMENT_FILE_STORAGE = Symbol('SETTLEMENT_FILE_STORAGE');

/**
 * Infrastructure port for safely reading settlement files by `storageKey`
 * (aligned with `SettlementFileStorageClient` in `docs/design/class_diagram.md`).
 */
export interface SettlementFileStoragePort {
  readSettlementFile(storageKey: string): Promise<string>;
}
