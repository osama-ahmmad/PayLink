import { Injectable, NotImplementedException } from '@nestjs/common';
import type { AuthenticatedUser } from '../../../common/types/authenticated-user.interface.js';
import { PrismaService } from '../../../prisma/prisma.service.js';
import { BillInquiriesService } from '../../biller-management/bill-inquiries/bill-inquiries.service.js';
import { BillersService } from '../../biller-management/billers/billers.service.js';
import { UsersService } from '../../identity-administration/users/users.service.js';
import { AuditService } from '../../supporting/audit/audit.service.js';
import { FraudService } from '../../supporting/fraud/fraud.service.js';
import { NotificationsService } from '../../supporting/notifications/notifications.service.js';
import { FeesService } from '../../wallet-financial/fees/fees.service.js';
import { LedgerService } from '../../wallet-financial/ledger/ledger.service.js';
import { WalletsService } from '../../wallet-financial/wallets/wallets.service.js';
import type {
  InitiatePaymentDto,
  ProcessBillerCallbackDto,
} from './dto/payment.dto.js';
import { PaymentStateMachine } from './state/payment-state-machine.js';

/**
 * Payment orchestration domain service (FR-09..FR-15, FR-17, FR-20, UC-01, UC-02, UC-04, UC-05).
 *
 * Owns: payments, payment_state_history, payment_callbacks, agent_payment_approvals.
 */
@Injectable()
export class PaymentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly stateMachine: PaymentStateMachine,
    private readonly usersService: UsersService,
    private readonly walletsService: WalletsService,
    private readonly ledgerService: LedgerService,
    private readonly billersService: BillersService,
    private readonly billInquiriesService: BillInquiriesService,
    private readonly feesService: FeesService,
    private readonly fraudService: FraudService,
    private readonly auditService: AuditService,
    private readonly notificationsService: NotificationsService,
  ) {}

  async initiatePayment(
    _actor: AuthenticatedUser,
    _idempotencyKey: string,
    _dto: InitiatePaymentDto,
  ): Promise<unknown> {
    throw new NotImplementedException(
      'PaymentsService.initiatePayment is ready for sprint implementation',
    );
  }

  async findByReference(_paymentReference: string): Promise<unknown> {
    throw new NotImplementedException(
      'PaymentsService.findByReference is ready for sprint implementation',
    );
  }

  async processBillerCallback(_dto: ProcessBillerCallbackDto): Promise<void> {
    throw new NotImplementedException(
      'PaymentsService.processBillerCallback is ready for sprint implementation',
    );
  }

  async requeryUnknownPayment(_paymentId: bigint): Promise<unknown> {
    throw new NotImplementedException(
      'PaymentsService.requeryUnknownPayment is ready for sprint implementation',
    );
  }
}
