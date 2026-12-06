import { Module } from '@nestjs/common';
import { PrismaModule } from '../../../prisma/prisma.module.js';
import { BillersModule } from '../../biller-management/billers/billers.module.js';
import { AuditModule } from '../../supporting/audit/audit.module.js';
import { PromotionsModule } from '../../supporting/promotions/promotions.module.js';
import { FeesService } from './fees.service.js';

@Module({
  imports: [PrismaModule, BillersModule, PromotionsModule, AuditModule],
  providers: [FeesService],
  exports: [FeesService],
})
export class FeesModule {}
