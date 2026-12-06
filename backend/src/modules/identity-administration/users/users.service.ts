import { Injectable, NotImplementedException } from '@nestjs/common';
import type { VerificationTier } from '../../../common/enums/domain.enums.js';
import { PrismaService } from '../../../prisma/prisma.service.js';
import { AuditService } from '../../supporting/audit/audit.service.js';
import type {
  RegisterCustomerDto,
  UpdateAccountBlockDto,
} from './dto/user-account.dto.js';

/**
 * Users domain service (FR-01, FR-21, UC-08, US-29).
 *
 * Owns: users.
 * Note: User deletion must always be soft-delete/deactivation (APR-03, DEC-07).
 */
@Injectable()
export class UsersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditService: AuditService,
  ) {}

  async registerCustomer(_dto: RegisterCustomerDto): Promise<unknown> {
    throw new NotImplementedException(
      'UsersService.registerCustomer is ready for sprint implementation',
    );
  }

  async findById(_userId: bigint): Promise<unknown> {
    throw new NotImplementedException(
      'UsersService.findById is ready for sprint implementation',
    );
  }

  async findByPhoneNumber(_phoneNumber: string): Promise<unknown> {
    throw new NotImplementedException(
      'UsersService.findByPhoneNumber is ready for sprint implementation',
    );
  }

  async updateVerificationTier(
    _userId: bigint,
    _tier: VerificationTier,
    _actorUserId: bigint,
  ): Promise<void> {
    throw new NotImplementedException(
      'UsersService.updateVerificationTier is ready for sprint implementation',
    );
  }

  async setManualBlock(
    _userId: bigint,
    _dto: UpdateAccountBlockDto,
    _actorUserId: bigint,
  ): Promise<void> {
    throw new NotImplementedException(
      'UsersService.setManualBlock is ready for sprint implementation',
    );
  }
}
