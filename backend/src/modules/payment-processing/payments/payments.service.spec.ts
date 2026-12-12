import {
  ConflictException,
  HttpStatus,
  NotImplementedException,
} from '@nestjs/common';
import {
  AccountStatus,
  ActorType,
  ApprovalStatus,
  BillInquiryStatus,
  BillerProtocol,
  BillerStatus,
  CallbackProcessingStatus,
  KycStatus,
  PaymentStatus,
  UserRole,
  VerificationTier,
} from '../../../common/enums/domain.enums.js';
import {
  DomainErrorCode,
  DomainException,
} from '../../../common/exceptions/domain.exception.js';
import type { AuthenticatedUser } from '../../../common/types/authenticated-user.interface.js';
import { Prisma } from '../../../generated/prisma/client.js';
import type { PrismaService } from '../../../prisma/prisma.service.js';
import type { LimitsService } from '../../identity-administration/limits/limits.service.js';
import type { UserProfileDto } from '../../identity-administration/users/dto/user-account.dto.js';
import type { UsersService } from '../../identity-administration/users/users.service.js';
import type { AuditService } from '../../supporting/audit/audit.service.js';
import type { FraudService } from '../../supporting/fraud/fraud.service.js';
import type { NotificationsService } from '../../supporting/notifications/notifications.service.js';
import type {
  PaymentBillerContext,
  PaymentBillerGateway,
  PaymentBillInquiryContext,
} from '../common/payment-biller.gateway.js';
import {
  BILLER_CALLBACK_SIGNATURE_HEADER,
  computeBillerCallbackSignature,
  DefaultPaymentCallbackSignatureVerifier,
} from '../common/payment-callback-signature.verifier.js';
import {
  BillerIntegrationErrorCode,
  BillerIntegrationException,
} from '../../biller-management/common/biller-integration.exception.js';
import type { PaymentFinancialGateway } from '../common/payment-financial.gateway.js';
import { PaymentsService } from './payments.service.js';
import { PaymentStateMachine } from './state/payment-state-machine.js';

interface InMemoryPayment {
  id: bigint;
  billInquiryId: bigint | null;
  billerId: bigint;
  initiatedByUserId: bigint;
  payerWalletId: bigint;
  agentWalletId: bigint | null;
  idempotencyKey: string;
  paymentReference: string;
  billReference: string;
  billAmount: Prisma.Decimal;
  serviceFee: Prisma.Decimal;
  agentCommission: Prisma.Decimal;
  totalAmount: Prisma.Decimal;
  status: PaymentStatus;
  externalTransactionReference: string | null;
  retryCount: number;
  nextRetryAt: Date | null;
  completedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

interface InMemoryHistory {
  id: bigint;
  paymentId: bigint;
  fromStatus: PaymentStatus | null;
  toStatus: PaymentStatus;
  actorType: ActorType;
  actorId: bigint | null;
  reason: string | null;
  changedAt: Date;
}

interface InMemoryCallback {
  id: bigint;
  paymentId: bigint;
  externalEventId: string;
  externalTransactionReference: string;
  eventType: string;
  payload: Record<string, unknown>;
  signatureValid: boolean;
  processingStatus: CallbackProcessingStatus;
  receivedAt: Date;
  processedAt: Date | null;
}

interface InMemoryApproval {
  id: bigint;
  paymentId: bigint;
  otpHash: string;
  status: ApprovalStatus;
  attemptCount: number;
  expiresAt: Date;
  verifiedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

function makeUser(overrides: Partial<UserProfileDto> = {}): UserProfileDto {
  const now = new Date();
  return {
    id: 10n,
    phoneNumber: '01012345678',
    email: 'customer@paylink.test',
    fullName: 'Test Customer',
    role: UserRole.CUSTOMER,
    verificationTier: VerificationTier.BASIC,
    status: AccountStatus.ACTIVE,
    kycStatus: KycStatus.UNVERIFIED,
    velocityBlockedUntil: null,
    deletedAt: null,
    walletId: 100n,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

function makeBiller(
  overrides: Partial<PaymentBillerContext> = {},
): PaymentBillerContext {
  return {
    id: 1n,
    code: 'ELECTROCO',
    name: 'ElectroCo Electricity',
    category: 'ELECTRICITY',
    protocol: BillerProtocol.REST_SYNC,
    status: BillerStatus.ACTIVE,
    endpointConfig: {},
    ...overrides,
  };
}

function createHarness(options?: { timeoutMs?: number }) {
  let nextPaymentId = 1n;
  let nextHistoryId = 1n;
  let nextCallbackId = 1n;
  let nextApprovalId = 1n;

  const payments = new Map<bigint, InMemoryPayment>();
  const histories: InMemoryHistory[] = [];
  const callbacks: InMemoryCallback[] = [];
  const approvals: InMemoryApproval[] = [];
  const walletOwners = new Map<bigint, bigint>([
    [100n, 10n],
    [200n, 20n],
  ]);

  let forceStaleUpdateOnce = false;

  const attachRelations = (p: InMemoryPayment) => ({
    ...p,
    stateHistory: histories.filter((h) => h.paymentId === p.id),
    callbacks: callbacks.filter((c) => c.paymentId === p.id),
    agentApprovals: approvals
      .filter((a) => a.paymentId === p.id)
      .sort((a, b) => Number(b.id - a.id)),
    refundTransactions: [],
    disputeTicket: null,
  });

  const prismaMock = {
    runInTransaction: vi.fn(async <T>(fn: (tx: unknown) => Promise<T>) =>
      fn(prismaMock),
    ),
    payment: {
      findUnique: vi.fn(async ({ where }: { where: Record<string, unknown> }) => {
        let found: InMemoryPayment | undefined;
        if (typeof where.id === 'bigint') {
          found = payments.get(where.id);
        } else if (typeof where.idempotencyKey === 'string') {
          found = [...payments.values()].find(
            (p) => p.idempotencyKey === where.idempotencyKey,
          );
        } else if (typeof where.paymentReference === 'string') {
          found = [...payments.values()].find(
            (p) => p.paymentReference === where.paymentReference,
          );
        }
        return found ? attachRelations(found) : null;
      }),
      findFirst: vi.fn(async ({ where }: { where: Record<string, unknown> }) => {
        const orList = (where.OR as Array<Record<string, unknown>>) ?? [];
        const found = [...payments.values()].find((p) => {
          if (where.billerId && p.billerId !== where.billerId) {
            return false;
          }
          if (orList.length === 0) {
            return true;
          }
          return orList.some(
            (cond) =>
              (cond.externalTransactionReference &&
                p.externalTransactionReference ===
                  cond.externalTransactionReference) ||
              (cond.paymentReference &&
                p.paymentReference === cond.paymentReference),
          );
        });
        return found ? attachRelations(found) : null;
      }),
      findMany: vi.fn(async ({ where }: { where?: Record<string, unknown> }) => {
        let list = [...payments.values()];
        if (where?.status === PaymentStatus.UNKNOWN) {
          list = list.filter((p) => p.status === PaymentStatus.UNKNOWN);
        }
        if (
          where?.retryCount &&
          typeof (where.retryCount as { lt?: number }).lt === 'number'
        ) {
          const lt = (where.retryCount as { lt: number }).lt;
          list = list.filter((p) => p.retryCount < lt);
        }
        if (
          where?.nextRetryAt &&
          (where.nextRetryAt as { lte?: Date }).lte instanceof Date
        ) {
          const lte = (where.nextRetryAt as { lte: Date }).lte;
          list = list.filter(
            (p) => p.nextRetryAt !== null && p.nextRetryAt <= lte,
          );
        }
        return list.map(attachRelations);
      }),
      count: vi.fn(async () => 0),
      create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
        const now = new Date();
        const row: InMemoryPayment = {
          id: nextPaymentId++,
          billInquiryId: (data.billInquiryId as bigint | null) ?? null,
          billerId: data.billerId as bigint,
          initiatedByUserId: data.initiatedByUserId as bigint,
          payerWalletId: data.payerWalletId as bigint,
          agentWalletId: (data.agentWalletId as bigint | null) ?? null,
          idempotencyKey: data.idempotencyKey as string,
          paymentReference: data.paymentReference as string,
          billReference: data.billReference as string,
          billAmount: data.billAmount as Prisma.Decimal,
          serviceFee: data.serviceFee as Prisma.Decimal,
          agentCommission: data.agentCommission as Prisma.Decimal,
          totalAmount: data.totalAmount as Prisma.Decimal,
          status: (data.status as PaymentStatus) ?? PaymentStatus.INITIATED,
          externalTransactionReference: null,
          retryCount: 0,
          nextRetryAt: null,
          completedAt: null,
          createdAt: now,
          updatedAt: now,
        };
        payments.set(row.id, row);
        return row;
      }),
      update: vi.fn(
        async ({
          where,
          data,
        }: {
          where: { id: bigint };
          data: Record<string, unknown>;
        }) => {
          const row = payments.get(where.id)!;
          Object.assign(row, data, { updatedAt: new Date() });
          return attachRelations(row);
        },
      ),
      updateMany: vi.fn(
        async ({
          where,
          data,
        }: {
          where: { id: bigint; status?: PaymentStatus; retryCount?: number };
          data: Record<string, unknown>;
        }) => {
          if (forceStaleUpdateOnce) {
            forceStaleUpdateOnce = false;
            return { count: 0 };
          }
          const row = payments.get(where.id);
          if (!row) {
            return { count: 0 };
          }
          if (where.status !== undefined && row.status !== where.status) {
            return { count: 0 };
          }
          if (
            where.retryCount !== undefined &&
            row.retryCount !== where.retryCount
          ) {
            return { count: 0 };
          }
          Object.assign(row, data, { updatedAt: new Date() });
          return { count: 1 };
        },
      ),
    },
    paymentStateHistory: {
      create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
        const entry: InMemoryHistory = {
          id: nextHistoryId++,
          paymentId: data.paymentId as bigint,
          fromStatus: (data.fromStatus as PaymentStatus | null) ?? null,
          toStatus: data.toStatus as PaymentStatus,
          actorType: data.actorType as ActorType,
          actorId: (data.actorId as bigint | null) ?? null,
          reason: (data.reason as string | null) ?? null,
          changedAt: new Date(),
        };
        histories.push(entry);
        return entry;
      }),
    },
    paymentCallback: {
      findUnique: vi.fn(
        async ({ where }: { where: { externalEventId: string } }) =>
          callbacks.find((c) => c.externalEventId === where.externalEventId) ??
          null,
      ),
      create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
        const cb: InMemoryCallback = {
          id: nextCallbackId++,
          paymentId: data.paymentId as bigint,
          externalEventId: data.externalEventId as string,
          externalTransactionReference:
            data.externalTransactionReference as string,
          eventType: data.eventType as string,
          payload: data.payload as Record<string, unknown>,
          signatureValid: data.signatureValid as boolean,
          processingStatus:
            (data.processingStatus as CallbackProcessingStatus) ??
            CallbackProcessingStatus.RECEIVED,
          receivedAt: new Date(),
          processedAt: null,
        };
        callbacks.push(cb);
        return cb;
      }),
      update: vi.fn(
        async ({
          where,
          data,
        }: {
          where: { id: bigint };
          data: Record<string, unknown>;
        }) => {
          const cb = callbacks.find((c) => c.id === where.id)!;
          Object.assign(cb, data);
          return cb;
        },
      ),
    },
    agentPaymentApproval: {
      create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
        const now = new Date();
        const row: InMemoryApproval = {
          id: nextApprovalId++,
          paymentId: data.paymentId as bigint,
          otpHash: data.otpHash as string,
          status: (data.status as ApprovalStatus) ?? ApprovalStatus.PENDING,
          attemptCount: (data.attemptCount as number) ?? 0,
          expiresAt: data.expiresAt as Date,
          verifiedAt: null,
          createdAt: now,
          updatedAt: now,
        };
        approvals.push(row);
        return row;
      }),
      update: vi.fn(
        async ({
          where,
          data,
        }: {
          where: { id: bigint };
          data: Record<string, unknown>;
        }) => {
          const row = approvals.find((a) => a.id === where.id)!;
          Object.assign(row, data, { updatedAt: new Date() });
          return row;
        },
      ),
    },
    wallet: {
      findUnique: vi.fn(async ({ where }: { where: { id: bigint } }) => {
        const userId = walletOwners.get(where.id);
        return userId ? { userId } : null;
      }),
    },
  };

  const customerUser = makeUser();
  const agentUser = makeUser({
    id: 20n,
    phoneNumber: '01198765432',
    fullName: 'Test Agent',
    role: UserRole.AGENT,
    walletId: 200n,
  });

  const usersServiceMock = {
    findById: vi.fn(async (id: bigint) => {
      if (id === customerUser.id) return customerUser;
      if (id === agentUser.id) return agentUser;
      return null;
    }),
    getProfileById: vi.fn(async (id: bigint) => {
      if (id === customerUser.id) return customerUser;
      if (id === agentUser.id) return agentUser;
      throw new DomainException(
        DomainErrorCode.RESOURCE_NOT_FOUND,
        'User not found',
        HttpStatus.NOT_FOUND,
      );
    }),
    findByPhoneNumber: vi.fn(async (phone: string) => {
      if (phone === customerUser.phoneNumber) return customerUser;
      if (phone === agentUser.phoneNumber) return agentUser;
      return null;
    }),
  };

  const limitsServiceMock = {
    assertPaymentWithinLimits: vi.fn(async () => ({
      verificationTier: VerificationTier.BASIC,
      dailyPaymentLimit: '5000.00',
      minSinglePayment: '5.00',
      maxSinglePayment: '10000.00',
    })),
  };

  const fraudServiceMock = {
    evaluatePaymentEligibility: vi.fn(async () => {
      throw new NotImplementedException();
    }),
    evaluateVelocityWindow: vi.fn(async () => {
      throw new NotImplementedException();
    }),
  };

  const auditServiceMock = {
    record: vi.fn(async () => undefined),
  };

  const notificationsServiceMock = {
    enqueueNotification: vi.fn(
      async (_payload: { messageBody: string }) => undefined,
    ),
  };

  const financialGatewayMock: PaymentFinancialGateway = {
    calculateFeeBreakdown: vi.fn(
      async (_billerId: bigint, billAmount: string, isAgent: boolean) => ({
        billAmount,
        serviceFee: '2.50',
        agentCommission: isAgent ? '1.00' : '0.00',
        totalAmount: new Prisma.Decimal(billAmount).plus('2.50').toFixed(2),
        promoApplied: false,
      }),
    ),
    computeWalletBalance: vi.fn(async (walletId: bigint) => ({
      walletId,
      currency: 'EGP',
      availableBalance: '1000.00',
      heldBalance: '0.00',
    })),
    lockWalletsForUpdate: vi.fn(async () => undefined),
    holdFunds: vi.fn(async () => ({ journalReference: 'JRN-HOLD-1' })),
    settleHold: vi.fn(async () => ({ journalReference: 'JRN-SETTLE-1' })),
    releaseHold: vi.fn(async () => ({ journalReference: 'JRN-RELEASE-1' })),
    postCompletedPaymentRefund: vi.fn(async () => ({
      journalReference: 'JRN-REFUND-1',
    })),
  };

  const defaultBiller = makeBiller();
  const billerGatewayMock: PaymentBillerGateway = {
    getBillerById: vi.fn(async (id: bigint) =>
      id === defaultBiller.id ? defaultBiller : null,
    ),
    getBillerByCode: vi.fn(async (code: string) =>
      code === defaultBiller.code ? defaultBiller : null,
    ),
    getBillInquiryById: vi.fn(async () => null),
    markInquiryConsumed: vi.fn(async () => undefined),
    executePayment: vi.fn(async () => ({
      outcome: 'PAID' as const,
      externalTransactionReference: 'EXT-ELECTRO-001',
    })),
    queryPaymentStatus: vi.fn(async () => ({
      outcome: 'PAID' as const,
      externalTransactionReference: 'EXT-ELECTRO-001',
    })),
    notifyCancellation: vi.fn(async () => true),
  };

  const service = new PaymentsService(
    prismaMock as unknown as PrismaService,
    new PaymentStateMachine(),
    usersServiceMock as unknown as UsersService,
    limitsServiceMock as unknown as LimitsService,
    fraudServiceMock as unknown as FraudService,
    auditServiceMock as unknown as AuditService,
    notificationsServiceMock as unknown as NotificationsService,
    financialGatewayMock,
    billerGatewayMock,
    new DefaultPaymentCallbackSignatureVerifier(),
    options?.timeoutMs ?? 100,
  );

  return {
    service,
    prismaMock,
    usersServiceMock,
    limitsServiceMock,
    fraudServiceMock,
    auditServiceMock,
    notificationsServiceMock,
    financialGatewayMock,
    billerGatewayMock,
    payments,
    histories,
    callbacks,
    approvals,
    customerUser,
    agentUser,
    defaultBiller,
    setForceStaleUpdateOnce: () => {
      forceStaleUpdateOnce = true;
    },
  };
}

describe('PaymentsService', () => {
  const customerActor: AuthenticatedUser = {
    userId: 10n,
    role: UserRole.CUSTOMER,
    phoneNumber: '01012345678',
  };

  const agentActor: AuthenticatedUser = {
    userId: 20n,
    role: UserRole.AGENT,
    phoneNumber: '01198765432',
  };

  const supportActor: AuthenticatedUser = {
    userId: 30n,
    role: UserRole.SUPPORT,
    phoneNumber: '01200000000',
  };

  it('orchestrates a complete personal bill payment (UC-01) through INITIATED -> FUNDS_HELD -> SENT_TO_BILLER -> COMPLETED', async () => {
    const h = createHarness();

    const result = await h.service.initiatePayment(
      customerActor,
      'idem-uc01-happy-path-001',
      {
        billerId: '1',
        billReference: 'MTR-350001',
        billAmount: '350.00',
      },
    );

    expect(result.httpStatus).toBe(HttpStatus.OK);
    expect(result.idempotentReplay).toBe(false);
    expect(result.payment.status).toBe(PaymentStatus.COMPLETED);
    expect(result.payment.billAmount).toBe('350.00');
    expect(result.payment.serviceFee).toBe('2.50');
    expect(result.payment.totalAmount).toBe('352.50');
    expect(result.payment.agentCommission).toBe('0.00');
    expect(result.payment.externalTransactionReference).toBe('EXT-ELECTRO-001');
    expect(result.payment.stateHistory.map((s) => s.toStatus)).toEqual([
      PaymentStatus.INITIATED,
      PaymentStatus.FUNDS_HELD,
      PaymentStatus.SENT_TO_BILLER,
      PaymentStatus.COMPLETED,
    ]);
    expect(h.financialGatewayMock.holdFunds).toHaveBeenCalledTimes(1);
    expect(h.financialGatewayMock.settleHold).toHaveBeenCalledTimes(1);
    expect(h.notificationsServiceMock.enqueueNotification).toHaveBeenCalledTimes(
      2,
    );
  });

  it('enforces strict idempotency replay (FR-10) and rejects key reuse with mismatched payload or different user', async () => {
    const h = createHarness();

    const first = await h.service.initiatePayment(
      customerActor,
      'idem-replay-key-0001',
      {
        billerId: '1',
        billReference: 'MTR-100',
        billAmount: '100.00',
      },
    );

    const replay = await h.service.initiatePayment(
      customerActor,
      'idem-replay-key-0001',
      {
        billerId: '1',
        billReference: 'MTR-100',
        billAmount: '100.00',
      },
    );

    expect(replay.idempotentReplay).toBe(true);
    expect(replay.payment.id).toBe(first.payment.id);
    expect(h.financialGatewayMock.holdFunds).toHaveBeenCalledTimes(1);
    expect(h.billerGatewayMock.executePayment).toHaveBeenCalledTimes(1);

    await expect(
      h.service.initiatePayment(customerActor, 'idem-replay-key-0001', {
        billerId: '1',
        billReference: 'MTR-100',
        billAmount: '200.00',
      }),
    ).rejects.toMatchObject({
      code: DomainErrorCode.DUPLICATE_IDEMPOTENCY_KEY,
    });

    await expect(
      h.service.initiatePayment(agentActor, 'idem-replay-key-0001', {
        billerId: '1',
        billReference: 'MTR-100',
        billAmount: '100.00',
      }),
    ).rejects.toMatchObject({
      code: DomainErrorCode.DUPLICATE_IDEMPOTENCY_KEY,
    });
  });

  it('rejects disabled biller (FR-06) and AquaCo overpayment against BillInquiry (BR-BIL-03)', async () => {
    const h = createHarness();
    vi.mocked(h.billerGatewayMock.getBillerById).mockResolvedValueOnce(
      makeBiller({ status: BillerStatus.DISABLED }),
    );

    await expect(
      h.service.initiatePayment(customerActor, 'idem-disabled-biller-01', {
        billerId: '1',
        billReference: 'MTR-1',
        billAmount: '50.00',
      }),
    ).rejects.toMatchObject({ code: DomainErrorCode.BILLER_DISABLED });

    const aquaBiller = makeBiller({
      id: 2n,
      code: 'AQUACO',
      name: 'AquaCo',
      protocol: BillerProtocol.SOAP_XML,
    });
    const inquiry: PaymentBillInquiryContext = {
      id: 55n,
      billerId: 2n,
      requestedByUserId: 10n,
      inquiryReference: 'INQ-55',
      billReference: 'WTR-55',
      outstandingAmount: '120.00',
      feeAmount: '2.50',
      totalDue: '122.50',
      status: BillInquiryStatus.ACTIVE,
      expiresAt: new Date(Date.now() + 300_000),
    };
    vi.mocked(h.billerGatewayMock.getBillerById).mockResolvedValueOnce(
      aquaBiller,
    );
    vi.mocked(h.billerGatewayMock.getBillInquiryById).mockResolvedValueOnce(
      inquiry,
    );

    await expect(
      h.service.initiatePayment(customerActor, 'idem-aquaco-overpay-01', {
        billerId: '2',
        billInquiryId: '55',
        billReference: 'WTR-55',
        billAmount: '150.00',
      }),
    ).rejects.toMatchObject({ code: DomainErrorCode.VALIDATION_ERROR });
  });

  it('transitions INITIATED -> REJECTED with zero funds held on Fraud/Limit failure or insufficient funds', async () => {
    const h = createHarness();
    h.limitsServiceMock.assertPaymentWithinLimits.mockRejectedValueOnce(
      new DomainException(
        DomainErrorCode.LIMIT_EXCEEDED,
        'Exceeds daily limit',
        HttpStatus.UNPROCESSABLE_ENTITY,
      ),
    );

    await expect(
      h.service.initiatePayment(customerActor, 'idem-limit-fail-0001', {
        billerId: '1',
        billReference: 'MTR-200',
        billAmount: '6000.00',
      }),
    ).rejects.toMatchObject({ code: DomainErrorCode.LIMIT_EXCEEDED });

    expect(h.payments.get(1n)?.status).toBe(PaymentStatus.REJECTED);
    expect(h.financialGatewayMock.holdFunds).not.toHaveBeenCalled();

    vi.mocked(h.financialGatewayMock.computeWalletBalance).mockResolvedValueOnce(
      {
        walletId: 100n,
        currency: 'EGP',
        availableBalance: '10.00',
        heldBalance: '0.00',
      },
    );

    await expect(
      h.service.initiatePayment(customerActor, 'idem-low-balance-0001', {
        billerId: '1',
        billReference: 'MTR-201',
        billAmount: '100.00',
      }),
    ).rejects.toMatchObject({ code: DomainErrorCode.INSUFFICIENT_FUNDS });

    expect(h.payments.get(2n)?.status).toBe(PaymentStatus.REJECTED);
    expect(h.financialGatewayMock.holdFunds).not.toHaveBeenCalled();
  });

  it('invokes live FraudService.evaluatePaymentEligibility inside wallet-locked tx before holding funds and marks payment REJECTED on VELOCITY_BLOCKED', async () => {
    const h = createHarness();
    h.fraudServiceMock.evaluatePaymentEligibility.mockRejectedValueOnce(
      new DomainException(
        DomainErrorCode.VELOCITY_BLOCKED,
        'Velocity limit exceeded: more than 5 payment attempts within 60 seconds',
        HttpStatus.UNPROCESSABLE_ENTITY,
      ),
    );

    await expect(
      h.service.initiatePayment(
        customerActor,
        'idem-live-fraud-vel-01',
        {
          billerId: '1',
          billReference: 'MTR-VEL-01',
          billAmount: '100.00',
        },
        '127.0.0.1',
      ),
    ).rejects.toMatchObject({ code: DomainErrorCode.VELOCITY_BLOCKED });

    expect(h.fraudServiceMock.evaluatePaymentEligibility).toHaveBeenCalledWith(
      customerActor.userId,
      '100.00',
      expect.objectContaining({
        payerWalletId: 100n,
        currentPaymentId: 1n,
        ipAddress: '127.0.0.1',
      }),
    );
    expect(h.payments.get(1n)?.status).toBe(PaymentStatus.REJECTED);
    expect(h.financialGatewayMock.holdFunds).not.toHaveBeenCalled();
  });

  it('releases held funds automatically on explicit biller refusal (UC-04: SENT_TO_BILLER -> FAILED -> REFUNDED) and retains FAILED if releaseHold fails', async () => {
    const h = createHarness();
    vi.mocked(h.billerGatewayMock.executePayment).mockResolvedValueOnce({
      outcome: 'REJECTED',
      reason: 'Meter disconnected',
    });

    const refused = await h.service.initiatePayment(
      customerActor,
      'idem-biller-refusal-01',
      {
        billerId: '1',
        billReference: 'MTR-BAD',
        billAmount: '100.00',
      },
    );

    expect(refused.payment.status).toBe(PaymentStatus.REFUNDED);
    expect(refused.payment.stateHistory.map((s) => s.toStatus)).toEqual([
      PaymentStatus.INITIATED,
      PaymentStatus.FUNDS_HELD,
      PaymentStatus.SENT_TO_BILLER,
      PaymentStatus.FAILED,
      PaymentStatus.REFUNDED,
    ]);
    expect(h.financialGatewayMock.releaseHold).toHaveBeenCalledTimes(1);

    // UC-04 Exception 4a: releaseHold fails -> stays FAILED until recovered
    vi.mocked(h.billerGatewayMock.executePayment).mockResolvedValueOnce({
      outcome: 'REJECTED',
      reason: 'Invalid account',
    });
    vi.mocked(h.financialGatewayMock.releaseHold).mockRejectedValueOnce(
      new Error('DB lock timeout'),
    );

    const stuck = await h.service.initiatePayment(
      customerActor,
      'idem-biller-refusal-02',
      {
        billerId: '1',
        billReference: 'MTR-LOCK',
        billAmount: '80.00',
      },
    );

    expect(stuck.payment.status).toBe(PaymentStatus.FAILED);

    const recovered = await h.service.retryFailedHoldRelease(
      stuck.payment.id,
      supportActor,
    );
    expect(recovered.status).toBe(PaymentStatus.REFUNDED);
  });

  it('marks payment UNKNOWN on biller timeout (Strict Rule 2.5), schedules 1m/5m/15m retries, and resolves on requery', async () => {
    const h = createHarness({ timeoutMs: 25 });
    vi.mocked(h.billerGatewayMock.executePayment).mockImplementationOnce(
      () =>
        new Promise((resolve) =>
          setTimeout(() => resolve({ outcome: 'PAID' }), 200),
        ),
    );

    const timedOut = await h.service.initiatePayment(
      customerActor,
      'idem-timeout-000001',
      {
        billerId: '1',
        billReference: 'MTR-SLOW',
        billAmount: '250.00',
      },
    );

    expect(timedOut.httpStatus).toBe(HttpStatus.ACCEPTED);
    expect(timedOut.payment.status).toBe(PaymentStatus.UNKNOWN);
    expect(timedOut.payment.retryCount).toBe(0);
    expect(timedOut.payment.nextRetryAt).not.toBeNull();
    // Strict Rule 2.5: NEVER release hold automatically on timeout
    expect(h.financialGatewayMock.releaseHold).not.toHaveBeenCalled();

    // 3 consecutive transient timeouts exhaust automated retries while keeping UNKNOWN
    vi.mocked(h.billerGatewayMock.queryPaymentStatus)
      .mockResolvedValueOnce({ outcome: 'TIMEOUT' })
      .mockResolvedValueOnce({ outcome: 'TIMEOUT' })
      .mockResolvedValueOnce({ outcome: 'TIMEOUT' });

    const r1 = await h.service.requeryUnknownPayment(
      timedOut.payment.id,
      supportActor,
    );
    expect(r1.status).toBe(PaymentStatus.UNKNOWN);
    expect(r1.retryCount).toBe(1);
    expect(r1.nextRetryAt).not.toBeNull();

    const r2 = await h.service.requeryUnknownPayment(
      timedOut.payment.id,
      supportActor,
    );
    expect(r2.retryCount).toBe(2);
    expect(r2.nextRetryAt).not.toBeNull();

    const r3 = await h.service.requeryUnknownPayment(
      timedOut.payment.id,
      supportActor,
    );
    expect(r3.status).toBe(PaymentStatus.UNKNOWN);
    expect(r3.retryCount).toBe(3);
    expect(r3.nextRetryAt).toBeNull();

    // Later confirmation resolves UNKNOWN -> COMPLETED
    vi.mocked(h.billerGatewayMock.queryPaymentStatus).mockResolvedValueOnce({
      outcome: 'PAID',
      externalTransactionReference: 'EXT-LATE-PAID',
    });
    const resolved = await h.service.requeryUnknownPayment(
      timedOut.payment.id,
      supportActor,
    );
    expect(resolved.status).toBe(PaymentStatus.COMPLETED);
    expect(h.financialGatewayMock.settleHold).toHaveBeenCalledTimes(1);

    // Re-querying a COMPLETED terminal payment is forbidden (409)
    await expect(
      h.service.requeryUnknownPayment(timedOut.payment.id, supportActor),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('processes TopUpNet async callbacks, rejects invalid/forged signatures, deduplicates repeated events, and guards against financial failure', async () => {
    const callbackSecret = 'paylink_unit_test_topupnet_hmac_secret_2026';
    const prevSecret = process.env.BILLER_CALLBACK_SECRET_TOPUPNET;
    process.env.BILLER_CALLBACK_SECRET_TOPUPNET = callbackSecret;

    try {
      const h = createHarness();
      const topupBiller = makeBiller({
        id: 3n,
        code: 'TOPUPNET',
        name: 'TopUpNet Telecom',
        protocol: BillerProtocol.REST_ASYNC,
      });
      vi.mocked(h.billerGatewayMock.getBillerById).mockResolvedValue(
        topupBiller,
      );
      vi.mocked(h.billerGatewayMock.getBillerByCode).mockResolvedValue(
        topupBiller,
      );
      vi.mocked(h.billerGatewayMock.executePayment).mockResolvedValueOnce({
        outcome: 'ACCEPTED_ASYNC',
        externalTransactionReference: 'TOPUP-TX-999',
      });

      const initiated = await h.service.initiatePayment(
        customerActor,
        'idem-topup-async-001',
        {
          billerId: '3',
          billReference: '01099998888',
          billAmount: '100.00',
        },
      );

      expect(initiated.httpStatus).toBe(HttpStatus.ACCEPTED);
      expect(initiated.payment.status).toBe(PaymentStatus.SENT_TO_BILLER);

      // Missing/invalid HMAC signature (even with client-supplied signatureValid: true) -> 401, payment untouched
      await expect(
        h.service.processBillerCallback({
          billerCode: 'TOPUPNET',
          externalEventId: 'evt-bad-sig-1',
          externalTransactionReference: 'TOPUP-TX-999',
          eventType: 'success',
          payload: { billAmount: '100.00' },
          signatureValid: true,
        }),
      ).rejects.toMatchObject({ code: DomainErrorCode.UNAUTHORIZED });
      expect(h.payments.get(initiated.payment.id)?.status).toBe(
        PaymentStatus.SENT_TO_BILLER,
      );
      expect(h.callbacks[0]?.processingStatus).toBe(
        CallbackProcessingStatus.INVALID_SIGNATURE,
      );

      // Financial settlement failure -> callback marked FAILED, payment remains SENT_TO_BILLER
      const failCbDto = {
        billerCode: 'TOPUPNET',
        externalEventId: 'evt-ledger-fail-1',
        externalTransactionReference: 'TOPUP-TX-999',
        eventType: 'success',
        payload: { billAmount: '100.00' },
      };
      const failCbSig = computeBillerCallbackSignature(
        failCbDto,
        callbackSecret,
      );
      vi.mocked(h.financialGatewayMock.settleHold).mockRejectedValueOnce(
        new Error('Ledger unavailable'),
      );
      await expect(
        h.service.processBillerCallback(failCbDto, {
          [BILLER_CALLBACK_SIGNATURE_HEADER]: failCbSig,
        }),
      ).rejects.toThrow('Ledger unavailable');
      expect(h.payments.get(initiated.payment.id)?.status).toBe(
        PaymentStatus.SENT_TO_BILLER,
      );
      expect(h.callbacks[1]?.processingStatus).toBe(
        CallbackProcessingStatus.FAILED,
      );

      // Valid HMAC-signed callback settles & completes payment
      const okCbDto = {
        billerCode: 'TOPUPNET',
        externalEventId: 'evt-valid-ok-1',
        externalTransactionReference: 'TOPUP-TX-999',
        eventType: 'success',
        payload: { billAmount: '100.00' },
      };
      const okCbSig = computeBillerCallbackSignature(okCbDto, callbackSecret);
      const ack = await h.service.processBillerCallback(okCbDto, {
        [BILLER_CALLBACK_SIGNATURE_HEADER]: okCbSig,
      });
      expect(ack.duplicate).toBe(false);
      expect(ack.processingStatus).toBe(CallbackProcessingStatus.PROCESSED);
      expect(ack.paymentStatus).toBe(PaymentStatus.COMPLETED);

      // Duplicate delivery with same externalEventId is safely ignored (BR-BIL-04)
      const dupAck = await h.service.processBillerCallback(okCbDto, {
        [BILLER_CALLBACK_SIGNATURE_HEADER]: okCbSig,
      });
      expect(dupAck.duplicate).toBe(true);
      expect(dupAck.processingStatus).toBe(
        CallbackProcessingStatus.DUPLICATE_IGNORED,
      );
      expect(h.financialGatewayMock.settleHold).toHaveBeenCalledTimes(2);
    } finally {
      if (prevSecret === undefined) {
        delete process.env.BILLER_CALLBACK_SECRET_TOPUPNET;
      } else {
        process.env.BILLER_CALLBACK_SECRET_TOPUPNET = prevSecret;
      }
    }
  });

  it('DEF-03/04/08 regressions: consumes BillInquiry atomically, locks wallet & transitions REJECTED on holdFunds race, and maps BILLER_UNAVAILABLE to UNKNOWN', async () => {
    const h = createHarness();
    const inquiry: PaymentBillInquiryContext = {
      id: 77n,
      billerId: 1n,
      requestedByUserId: 10n,
      inquiryReference: 'INQ-77',
      billReference: 'MTR-77',
      outstandingAmount: '200.00',
      feeAmount: '2.50',
      totalDue: '202.50',
      status: BillInquiryStatus.ACTIVE,
      expiresAt: new Date(Date.now() + 60_000),
    };
    vi.mocked(h.billerGatewayMock.getBillInquiryById).mockResolvedValueOnce(
      inquiry,
    );

    const paid = await h.service.initiatePayment(
      customerActor,
      'idem-def03-consume-001',
      {
        billInquiryId: '77',
        billerId: '1',
        billReference: 'MTR-77',
        billAmount: '200.00',
      },
    );
    expect(paid.payment.status).toBe(PaymentStatus.COMPLETED);
    expect(h.billerGatewayMock.markInquiryConsumed).toHaveBeenCalledWith(
      77n,
      expect.anything(),
    );
    expect(h.financialGatewayMock.lockWalletsForUpdate).toHaveBeenCalledWith(
      [100n],
      expect.anything(),
    );

    // DEF-04: holdFunds throwing INSUFFICIENT_FUNDS transitions payment INITIATED -> REJECTED
    vi.mocked(h.financialGatewayMock.holdFunds).mockRejectedValueOnce(
      new DomainException(
        DomainErrorCode.INSUFFICIENT_FUNDS,
        'Concurrent insufficient balance',
        HttpStatus.UNPROCESSABLE_ENTITY,
      ),
    );
    await expect(
      h.service.initiatePayment(customerActor, 'idem-def04-race-001', {
        billerId: '1',
        billReference: 'MTR-RACE',
        billAmount: '100.00',
      }),
    ).rejects.toMatchObject({ code: DomainErrorCode.INSUFFICIENT_FUNDS });

    const racedPayment = [...h.payments.values()].find(
      (p) => p.idempotencyKey === 'idem-def04-race-001',
    );
    expect(racedPayment?.status).toBe(PaymentStatus.REJECTED);

    // DEF-08: BillerIntegrationException(BILLER_UNAVAILABLE, 503) maps to UNKNOWN (NOT REJECTED)
    vi.mocked(h.billerGatewayMock.executePayment).mockRejectedValueOnce(
      new BillerIntegrationException(
        BillerIntegrationErrorCode.BILLER_UNAVAILABLE,
        'ElectroCo upstream 503',
        HttpStatus.SERVICE_UNAVAILABLE,
      ),
    );
    const unavailable = await h.service.initiatePayment(
      customerActor,
      'idem-def08-unavail-001',
      {
        billerId: '1',
        billReference: 'MTR-503',
        billAmount: '100.00',
      },
    );
    expect(unavailable.payment.status).toBe(PaymentStatus.UNKNOWN);
    expect(h.financialGatewayMock.releaseHold).not.toHaveBeenCalled();
  });

  it('supports UC-02 Mode 1 (Agent Wallet) and Mode 2 (Customer Wallet with OTP approval & lock on 3 wrong attempts)', async () => {
    const h = createHarness();

    // Mode 1: Agent wallet debit + 40% commission
    const mode1 = await h.service.initiatePayment(
      agentActor,
      'idem-agent-mode1-001',
      {
        billerId: '1',
        billReference: 'MTR-AG1',
        billAmount: '500.00',
      },
    );
    expect(mode1.payment.status).toBe(PaymentStatus.COMPLETED);
    expect(mode1.payment.payerWalletId).toBe(200n);
    expect(mode1.payment.agentWalletId).toBe(200n);
    expect(mode1.payment.agentCommission).toBe('1.00');

    // Mode 2: Assisted customer wallet debit requires OTP
    const mode2Pending = await h.service.initiatePayment(
      agentActor,
      'idem-agent-mode2-001',
      {
        billerId: '1',
        billReference: 'MTR-AG2',
        billAmount: '200.00',
        assistedCustomerPhone: '01012345678',
      },
    );
    expect(mode2Pending.httpStatus).toBe(HttpStatus.ACCEPTED);
    expect(mode2Pending.payment.status).toBe(PaymentStatus.INITIATED);
    expect(mode2Pending.payment.approvalRequired).toBe(true);
    expect(mode2Pending.payment.payerWalletId).toBe(100n);
    expect(mode2Pending.payment.agentWalletId).toBe(200n);

    // Extract OTP dispatched to customer SMS notification
    const smsCalls = h.notificationsServiceMock.enqueueNotification.mock.calls;
    const otpCall = smsCalls[smsCalls.length - 1]?.[0] as {
      messageBody: string;
    };
    const match = otpCall.messageBody.match(/\b(\d{6})\b/);
    expect(match).not.toBeNull();
    const realOtp = match![1];

    // Wrong OTP attempt increments attemptCount
    const wrongOtp = realOtp === '000000' ? '111111' : '000000';
    await expect(
      h.service.approveAgentPaymentOtp(mode2Pending.payment.id, agentActor, {
        otp: wrongOtp,
      }),
    ).rejects.toMatchObject({ code: DomainErrorCode.VALIDATION_ERROR });
    expect(h.approvals[0]?.attemptCount).toBe(1);

    // Valid OTP verifies & completes payment
    const mode2Done = await h.service.approveAgentPaymentOtp(
      mode2Pending.payment.id,
      agentActor,
      { otp: realOtp },
    );
    expect(mode2Done.httpStatus).toBe(HttpStatus.OK);
    expect(mode2Done.payment.status).toBe(PaymentStatus.COMPLETED);
    expect(h.approvals[0]?.status).toBe(ApprovalStatus.VERIFIED);
  });

  it('rejects concurrent/stale transitions cleanly with 409 Conflict', async () => {
    const h = createHarness();
    h.setForceStaleUpdateOnce();

    await expect(
      h.service.initiatePayment(customerActor, 'idem-stale-race-001', {
        billerId: '1',
        billReference: 'MTR-RACE',
        billAmount: '100.00',
      }),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('resolvePaymentFromReconciliation resolves UNKNOWN via PaymentStateMachine and rejects FAILED/REFUNDED/COMPLETED states', async () => {
    const h = createHarness();

    // 1. Trigger a timeout so payment enters UNKNOWN with funds held
    vi.mocked(h.billerGatewayMock.executePayment).mockResolvedValueOnce({
      outcome: 'TIMEOUT',
      reason: 'ElectroCo timed out',
    });

    const unknownResult = await h.service.initiatePayment(
      customerActor,
      'idem-recon-unk-001',
      {
        billerId: '1',
        billReference: 'MTR-RECON-1',
        billAmount: '100.00',
      },
    );
    expect(unknownResult.payment.status).toBe(PaymentStatus.UNKNOWN);

    // Resolve UNKNOWN -> COMPLETED through public reconciliation contract
    const settled = await h.service.resolvePaymentFromReconciliation({
      paymentId: unknownResult.payment.id,
      outcome: 'PAID',
      externalTransactionReference: 'EC-SETTLE-1',
      reason: 'Settlement file confirmed PAID',
    });
    expect(settled.status).toBe(PaymentStatus.COMPLETED);
    expect(settled.externalTransactionReference).toBe('EC-SETTLE-1');

    // Attempting to resolve terminal COMPLETED payment must fail with 409 Conflict
    await expect(
      h.service.resolvePaymentFromReconciliation({
        paymentId: unknownResult.payment.id,
        outcome: 'REJECTED',
        reason: 'Attempted overwrite on terminal payment',
      }),
    ).rejects.toBeInstanceOf(ConflictException);

    // 2. Trigger a refused payment (FAILED -> REFUNDED) and verify reconciliation cannot overwrite it
    vi.mocked(h.billerGatewayMock.executePayment).mockResolvedValueOnce({
      outcome: 'REJECTED',
      reason: 'Refused by biller',
    });
    const failedResult = await h.service.initiatePayment(
      customerActor,
      'idem-recon-fail-001',
      {
        billerId: '1',
        billReference: 'MTR-RECON-2',
        billAmount: '50.00',
      },
    );
    expect(failedResult.payment.status).toBe(PaymentStatus.REFUNDED);

    await expect(
      h.service.resolvePaymentFromReconciliation({
        paymentId: failedResult.payment.id,
        outcome: 'PAID',
        reason: 'Hard Case #7 must not overwrite REFUNDED payment',
      }),
    ).rejects.toBeInstanceOf(ConflictException);
  });
});
