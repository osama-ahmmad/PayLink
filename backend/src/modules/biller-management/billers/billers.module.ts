import { Module } from '@nestjs/common';
import { PrismaModule } from '../../../prisma/prisma.module.js';
import { AuditModule } from '../../supporting/audit/audit.module.js';
import { AquaCoAdapter } from './adapters/aquaco.adapter.js';
import { BillerAdapterFactory } from './adapters/biller-adapter.factory.js';
import { ElectroCoAdapter } from './adapters/electroco.adapter.js';
import { NetCoAdapter } from './adapters/netco.adapter.js';
import { TopUpNetAdapter } from './adapters/topupnet.adapter.js';
import { BillersController } from './billers.controller.js';
import { BillersService } from './billers.service.js';
import { BillerSchemaValidationService } from './services/biller-schema-validation.service.js';

@Module({
  imports: [PrismaModule, AuditModule],
  controllers: [BillersController],
  providers: [
    BillerSchemaValidationService,
    ElectroCoAdapter,
    AquaCoAdapter,
    TopUpNetAdapter,
    NetCoAdapter,
    BillerAdapterFactory,
    BillersService,
  ],
  exports: [BillersService, BillerSchemaValidationService, BillerAdapterFactory],
})
export class BillersModule {}
