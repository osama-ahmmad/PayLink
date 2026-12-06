import { Module } from '@nestjs/common';
import { PrismaModule } from '../../../prisma/prisma.module.js';
import { AuditModule } from '../../supporting/audit/audit.module.js';
import { LedgerService } from './ledger.service.js';

@Module({
  imports: [PrismaModule, AuditModule],
  providers: [LedgerService],
  exports: [LedgerService],
})
export class LedgerModule {}
