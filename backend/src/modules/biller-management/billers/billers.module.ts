import { Module } from '@nestjs/common';
import { PrismaModule } from '../../../prisma/prisma.module.js';
import { AuditModule } from '../../supporting/audit/audit.module.js';
import { BillersService } from './billers.service.js';

@Module({
  imports: [PrismaModule, AuditModule],
  providers: [BillersService],
  exports: [BillersService],
})
export class BillersModule {}
