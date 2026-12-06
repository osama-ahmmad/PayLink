import { Injectable, NotImplementedException } from '@nestjs/common';
import type { DecimalAmountString } from '../../../common/types/shared-contracts.interface.js';
import { PrismaService } from '../../../prisma/prisma.service.js';
import { LimitsService } from '../../identity-administration/limits/limits.service.js';
import { UsersService } from '../../identity-administration/users/users.service.js';
import { AuditService } from '../audit/audit.service.js';

/**
 * Cross-cutting fraud detection & velocity-control service (FR-18, FR-19, UC-09, BR-PAY-01..02, BR-FRD-01).
 *
 * Supporting module (final ownership pending team approval).
 * Reads tier & single-payment limits from LimitsService (Identity & Administration — Shimaa)
 * and enforces single limits, rolling 24h limits, and >5 attempts/60s 10-minute velocity blocks.
 */
@Injectable()
export class FraudService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly usersService: UsersService,
    private readonly limitsService: LimitsService,
    private readonly auditService: AuditService,
  ) {}

  async evaluatePaymentEligibility(
    _userId: bigint,
    _billAmount: DecimalAmountString,
  ): Promise<void> {
    throw new NotImplementedException(
      'FraudService.evaluatePaymentEligibility is ready for sprint implementation',
    );
  }

  async evaluateVelocityWindow(_userId: bigint): Promise<void> {
    throw new NotImplementedException(
      'FraudService.evaluateVelocityWindow is ready for sprint implementation',
    );
  }
}
