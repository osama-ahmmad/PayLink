import { Module } from '@nestjs/common';
import { PrismaModule } from '../../../prisma/prisma.module.js';
import { AuditModule } from '../../supporting/audit/audit.module.js';
import { UsersModule } from '../users/users.module.js';
import { KycService } from './kyc.service.js';

@Module({
  imports: [PrismaModule, UsersModule, AuditModule],
  providers: [KycService],
  exports: [KycService],
})
export class KycModule {}
