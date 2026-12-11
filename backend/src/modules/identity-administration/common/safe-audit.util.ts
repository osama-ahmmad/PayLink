import type { PrismaTransactionClient } from '../../../prisma/prisma.types.js';
import type { AuditService } from '../../supporting/audit/audit.service.js';
import type { RecordAuditLogInput } from '../../supporting/audit/interfaces/audit-record.interface.js';

/**
 * Delegates privileged Identity & Administration audit entries through the
 * approved cross-module `AuditService.record(input, tx)` contract (FR-25,
 * NFR-AUD-01, APR-11, DEC-06).
 *
 * Mandatory audit failures are never swallowed: any validation or persistence
 * error propagates immediately to roll back the enclosing ACID transaction.
 */
export async function recordIdentityAudit(
  auditService: AuditService,
  input: RecordAuditLogInput,
  tx?: PrismaTransactionClient,
): Promise<void> {
  await auditService.record(input, tx);
}
