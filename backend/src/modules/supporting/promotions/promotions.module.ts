import { Module } from '@nestjs/common';
import { PrismaModule } from '../../../prisma/prisma.module.js';
import { BillersModule } from '../../biller-management/billers/billers.module.js';
import { AuditModule } from '../audit/audit.module.js';
import { PromotionsService } from './promotions.service.js';

@Module({
  imports: [PrismaModule, BillersModule, AuditModule],
  providers: [PromotionsService],
  exports: [PromotionsService],
})
export class PromotionsModule {}
