import { Module } from '@nestjs/common';
import { PrismaModule } from '../../../prisma/prisma.module.js';
import { AuditModule } from '../../supporting/audit/audit.module.js';
import { UsersService } from './users.service.js';

@Module({
  imports: [PrismaModule, AuditModule],
  providers: [UsersService],
  exports: [UsersService],
})
export class UsersModule {}
