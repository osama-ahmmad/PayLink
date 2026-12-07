import { Module } from '@nestjs/common';
import { PrismaModule } from '../../../prisma/prisma.module.js';
import { FeesModule } from '../../wallet-financial/fees/fees.module.js';
import { BillersModule } from '../billers/billers.module.js';
import { BillInquiriesController } from './bill-inquiries.controller.js';
import { BillInquiriesService } from './bill-inquiries.service.js';

@Module({
  imports: [PrismaModule, BillersModule, FeesModule],
  controllers: [BillInquiriesController],
  providers: [BillInquiriesService],
  exports: [BillInquiriesService],
})
export class BillInquiriesModule {}
