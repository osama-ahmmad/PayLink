import { Module } from '@nestjs/common';
import { PrismaModule } from '../../../prisma/prisma.module.js';
import { AuditModule } from '../../supporting/audit/audit.module.js';
import { LimitsService } from './limits.service.js';

@Module({
  imports: [PrismaModule, AuditModule],
  providers: [LimitsService],
  exports: [LimitsService],
})
export class LimitsModule {}
