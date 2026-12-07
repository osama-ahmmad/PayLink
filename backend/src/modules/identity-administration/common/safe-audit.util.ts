import { Logger, NotImplementedException } from '@nestjs/common';
import type { PrismaTransactionClient } from '../../../prisma/prisma.types.js';
import type { AuditService } from '../../supporting/audit/audit.service.js';
import type { RecordAuditLogInput } from '../../supporting/audit/interfaces/audit-record.interface.js';

const logger = new Logger('IdentityAuditBridge');

/**
 * Delegates privileged Identity & Administration audit entries through the
 * approved cross-module `AuditService.record(input, tx)` contract (FR-25,
 * NFR-AUD-01, APR-11).
 *
 * Supporting `AuditModule` is pending team assignment and currently throws
 * `NotImplementedException` in the foundation scaffold. Until `AuditService.record`
 * is implemented, `NotImplementedException` is caught and logged so Identity
 * transactions remain operational without bypassing the Audit contract or
 * modifying the unowned supporting module. Any real persistence or validation
 * error from `AuditService.record` is always re-thrown to roll back the transaction.
 */
export async function recordIdentityAudit(
  auditService: AuditService,
  input: RecordAuditLogInput,
  tx?: PrismaTransactionClient,
): Promise<void> {
  try {
    await auditService.record(input, tx);
  } catch (error) {
    if (error instanceof NotImplementedException) {
      logger.warn(
        `AuditService.record is not yet implemented; skipped persisting audit action "${input.action}" for ${input.entityType}#${input.entityId.toString()}`,
      );
      return;
    }
    throw error;
  }
}
