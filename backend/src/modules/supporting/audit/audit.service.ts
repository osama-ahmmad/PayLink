import { Injectable, NotImplementedException } from '@nestjs/common';
import { PrismaService } from '../../../prisma/prisma.service.js';
import type { PrismaTransactionClient } from '../../../prisma/prisma.types.js';
import type { RecordAuditLogInput } from './interfaces/audit-record.interface.js';

/**
 * Audit domain service (FR-25, NFR-AUD-01, APR-11, DEC-06).
 *
 * Primary model: audit_logs.
 * Accepts optional `tx` so financial & administrative actions can commit their
 * audit log atomically inside the same PostgreSQL transaction.
 */
@Injectable()
export class AuditService {
  constructor(private readonly prisma: PrismaService) {}

  async record(
    _input: RecordAuditLogInput,
    _tx?: PrismaTransactionClient,
  ): Promise<void> {
    throw new NotImplementedException(
      'AuditService.record is ready for sprint implementation',
    );
  }

  async findByEntity(
    _entityType: string,
    _entityId: bigint,
  ): Promise<unknown[]> {
    throw new NotImplementedException(
      'AuditService.findByEntity is ready for sprint implementation',
    );
  }
}
