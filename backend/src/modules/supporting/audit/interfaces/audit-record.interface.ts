import type { ActorType } from '../../../../common/enums/domain.enums.js';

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
