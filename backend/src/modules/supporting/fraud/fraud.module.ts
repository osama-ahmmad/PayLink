import { Module } from '@nestjs/common';
import { PrismaModule } from '../../../prisma/prisma.module.js';
import { LimitsModule } from '../../identity-administration/limits/limits.module.js';
import { UsersModule } from '../../identity-administration/users/users.module.js';
import { AuditModule } from '../audit/audit.module.js';
import { FraudService } from './fraud.service.js';

@Module({
  imports: [PrismaModule, UsersModule, LimitsModule, AuditModule],
  providers: [FraudService],
  exports: [FraudService],
})
export class FraudModule {}
