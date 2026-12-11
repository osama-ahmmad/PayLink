import type { ActorType } from '../../../../common/enums/domain.enums.js';

/**
 * Exhaustive allowlist of PayLink domain entity names grounded in
 * `backend/prisma/schema.prisma` (prevents arbitrary/unrecognized entity types
 * from polluting `audit_logs`).
 */
export const AUDIT_ENTITY_TYPES = [
  'User',
  'KycSubmission',
  'Wallet',
  'LimitConfiguration',
  'LedgerAccount',
  'JournalTransaction',
  'LedgerEntry',
  'WalletFundingTransaction',
  'Biller',
  'BillerServiceSchema',
  'BillInquiry',
  'Payment',
  'PaymentStateHistory',
  'PaymentCallback',
  'AgentPaymentApproval',
  'DisputeTicket',
  'RefundTransaction',
  'FeeConfiguration',
  'Promotion',
  'Notification',
  'OutboxEvent',
  'SettlementFile',
  'ReconciliationReport',
  'ReconciliationEntry',
] as const;

export type AuditEntityType = (typeof AUDIT_ENTITY_TYPES)[number];

/**
 * Cross-module contract for writing immutable audit log entries (FR-25, NFR-AUD-01, DEC-06).
 */
export interface RecordAuditLogInput {
  readonly actorUserId?: bigint | null;
  readonly ledgerEntryId?: bigint | null;
  readonly actorType: ActorType;
  readonly action: string;
  readonly entityType: string;
  readonly entityId: bigint;
  readonly beforeState?: Record<string, unknown> | null;
  readonly afterState?: Record<string, unknown> | null;
  readonly rationale?: string | null;
  readonly ipAddress?: string | null;
  readonly correlationId?: string | null;
}

/**
 * Safe API projection of an immutable `audit_logs` row (FR-25, UC-12, APR-11).
 */
export interface AuditLogResponseDto {
  readonly id: bigint;
  readonly actorUserId: bigint | null;
  readonly ledgerEntryId: bigint | null;
  readonly actorType: ActorType;
  readonly action: string;
  readonly entityType: string;
  readonly entityId: bigint;
  readonly beforeState: unknown;
  readonly afterState: unknown;
  readonly rationale: string | null;
  readonly ipAddress: string | null;
  readonly correlationId: string | null;
  readonly createdAt: Date;
}
