import { ConflictException, HttpStatus } from '@nestjs/common';
import {
  BillerCancellationStatus,
  BillerProtocol,
  BillerStatus,
  DisputeStatus,
  PaymentStatus,
  RefundStatus,
  UserRole,
} from '../../../common/enums/domain.enums.js';
import { DomainErrorCode } from '../../../common/exceptions/domain.exception.js';
import type { AuthenticatedUser } from '../../../common/types/authenticated-user.interface.js';
import { Prisma } from '../../../generated/prisma/client.js';
import type { PrismaService } from '../../../prisma/prisma.service.js';
import type { AuditService } from '../../supporting/audit/audit.service.js';
import type { NotificationsService } from '../../supporting/notifications/notifications.service.js';
import type { PaymentBillerGateway } from '../common/payment-biller.gateway.js';
import type { PaymentFinancialGateway } from '../common/payment-financial.gateway.js';
import type {
  InternalPaymentWorkflowContext,
  PaymentsService,
} from '../payments/payments.service.js';
import { RefundsService } from './refunds.service.js';

function createRefundHarness(
  paymentOverrides: Partial<InternalPaymentWorkflowContext> = {},
) {
  let nextRefundId = 1n;
  const refunds: Array<{
    id: bigint;
    paymentId: bigint;
    disputeTicketId: bigint | null;
    refundAmount: Prisma.Decimal;
    status: RefundStatus;
    reason: string;
    billerCancellationStatus: BillerCancellationStatus;
    createdAt: Date;
    updatedAt: Date;
  }> = [];

  const payment: InternalPaymentWorkflowContext = {
    id: 100n,
    billerId: 1n,
    billerCode: 'ELECTROCO',
    initiatedByUserId: 10n,
    payerUserId: 10n,
    payerWalletId: 50n,
    agentWalletId: 60n,
    paymentReference: 'PAY-COMPLETED-100',
    billReference: 'MTR-100',
    billAmount: '350.00',
    serviceFee: '2.50',
    agentCommission: '1.00',
    totalAmount: '352.50',
    status: PaymentStatus.COMPLETED,
    ...paymentOverrides,
  };

  let disputeRow: {
    id: bigint;
    paymentId: bigint;
    status: DisputeStatus;
    refundTransaction: { id: bigint; status: RefundStatus } | null;
  } | null = {
    id: 77n,
    paymentId: 100n,
    status: DisputeStatus.APPROVED,
    refundTransaction: null,
  };

  const prismaMock = {
    $queryRaw: vi.fn(async () => [{ id: payment.id }]),
    runInTransaction: vi.fn(async <T>(fn: (tx: unknown) => Promise<T>) =>
      fn(prismaMock),
    ),
    refundTransaction: {
      findFirst: vi.fn(
        async ({ where }: { where: { paymentId: bigint; status?: { in: RefundStatus[] } } }) =>
          refunds.find(
            (r) =>
              r.paymentId === where.paymentId &&
              (!where.status || where.status.in.includes(r.status)),
          ) ?? null,
      ),
      create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
        const now = new Date();
        const row = {
          id: nextRefundId++,
          paymentId: data.paymentId as bigint,
          disputeTicketId: (data.disputeTicketId as bigint | null) ?? null,
          refundAmount: data.refundAmount as Prisma.Decimal,
          status: (data.status as RefundStatus) ?? RefundStatus.INITIATED,
          reason: data.reason as string,
          billerCancellationStatus:
            (data.billerCancellationStatus as BillerCancellationStatus) ??
            BillerCancellationStatus.NOT_SENT,
          createdAt: now,
          updatedAt: now,
        };
        refunds.push(row);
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
          const row = refunds.find((r) => r.id === where.id)!;
          Object.assign(row, data, { updatedAt: new Date() });
          return {
            ...row,
            payment: {
              serviceFee: new Prisma.Decimal(payment.serviceFee),
              agentCommission: new Prisma.Decimal(payment.agentCommission),
              initiatedByUserId: payment.initiatedByUserId,
              payerWallet: { userId: payment.payerUserId },
            },
          };
        },
      ),
    },
    disputeTicket: {
      findUnique: vi.fn(async ({ where }: { where: { id: bigint } }) =>
        disputeRow && disputeRow.id === where.id ? disputeRow : null,
      ),
    },
  };

  const paymentsServiceMock = {
    findPaymentForInternalWorkflow: vi.fn(async (id: bigint) =>
      id === payment.id ? payment : null,
    ),
  };

  const financialGatewayMock: PaymentFinancialGateway = {
    calculateFeeBreakdown: vi.fn(),
    computeWalletBalance: vi.fn(),
    holdFunds: vi.fn(),
    settleHold: vi.fn(),
    releaseHold: vi.fn(),
    postCompletedPaymentRefund: vi.fn(async () => ({
      journalReference: 'JRN-REFUND-1',
    })),
  };

  const billerGatewayMock: PaymentBillerGateway = {
    getBillerById: vi.fn(async () => ({
      id: 1n,
      code: 'ELECTROCO',
      name: 'ElectroCo',
      category: 'ELECTRICITY',
      protocol: BillerProtocol.REST_SYNC,
      status: BillerStatus.ACTIVE,
      endpointConfig: {},
    })),
    getBillerByCode: vi.fn(),
    getBillInquiryById: vi.fn(),
    executePayment: vi.fn(),
    queryPaymentStatus: vi.fn(),
    notifyCancellation: vi.fn(async () => true),
  };

  const auditServiceMock = { record: vi.fn(async () => undefined) };
  const notificationsServiceMock = {
    enqueueNotification: vi.fn(async () => undefined),
  };

  const service = new RefundsService(
    prismaMock as unknown as PrismaService,
    paymentsServiceMock as unknown as PaymentsService,
    auditServiceMock as unknown as AuditService,
    notificationsServiceMock as unknown as NotificationsService,
    financialGatewayMock,
    billerGatewayMock,
  );

  return {
    service,
    refunds,
    payment,
    prismaMock,
    financialGatewayMock,
    billerGatewayMock,
    setDisputeRow: (next: typeof disputeRow) => {
      disputeRow = next;
    },
  };
}

describe('RefundsService', () => {
  const supportActor: AuthenticatedUser = {
    userId: 30n,
    role: UserRole.SUPPORT,
    phoneNumber: '01200000001',
  };

  const customerActor: AuthenticatedUser = {
    userId: 10n,
    role: UserRole.CUSTOMER,
    phoneNumber: '01012345678',
  };

  it('refunds strictly the billAmount only (retaining service fee and agent commission per BR-REF-01) while keeping Payment COMPLETED (AMB-01)', async () => {
    const h = createRefundHarness();

    const result = await h.service.executeCompletedPaymentRefund(supportActor, {
      paymentId: '100',
      disputeTicketId: '77',
      reason: 'Wrong meter number paid by mistake',
    });

    expect(result.status).toBe(RefundStatus.COMPLETED);
    expect(result.refundAmount).toBe('350.00');
    expect(result.retainedServiceFee).toBe('2.50');
    expect(result.retainedAgentCommission).toBe('1.00');
    expect(result.billerCancellationStatus).toBe(
      BillerCancellationStatus.CONFIRMED,
    );
    expect(h.payment.status).toBe(PaymentStatus.COMPLETED);
    expect(
      h.financialGatewayMock.postCompletedPaymentRefund,
    ).toHaveBeenCalledWith(
      expect.objectContaining({
        refundAmount: '350.00',
        retainedServiceFee: '2.50',
        retainedAgentCommission: '1.00',
      }),
      expect.anything(),
    );
  });

  it('prevents duplicate completed-payment refunds and rejects non-COMPLETED payments', async () => {
    const h = createRefundHarness();
    await h.service.executeCompletedPaymentRefund(supportActor, {
      paymentId: '100',
      reason: 'Initial approved refund',
    });

    await expect(
      h.service.executeCompletedPaymentRefund(supportActor, {
        paymentId: '100',
        reason: 'Duplicate refund attempt',
      }),
    ).rejects.toMatchObject({ code: DomainErrorCode.CONFLICT });

    const unknownHarness = createRefundHarness({
      status: PaymentStatus.UNKNOWN,
    });
    await expect(
      unknownHarness.service.executeCompletedPaymentRefund(supportActor, {
        paymentId: '100',
        reason: 'Cannot refund UNKNOWN payment',
      }),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('marks refund FAILED with REJECTED_BY_BILLER without crediting wallet when biller rejects cancellation (UC-06 8a)', async () => {
    const h = createRefundHarness();
    vi.mocked(h.billerGatewayMock.notifyCancellation).mockResolvedValueOnce(
      false,
    );

    await expect(
      h.service.executeCompletedPaymentRefund(supportActor, {
        paymentId: '100',
        reason: 'Customer requested cancellation',
      }),
    ).rejects.toMatchObject({
      code: DomainErrorCode.CONFLICT,
    });

    expect(h.refunds[0]?.status).toBe(RefundStatus.FAILED);
    expect(h.refunds[0]?.billerCancellationStatus).toBe(
      BillerCancellationStatus.REJECTED_BY_BILLER,
    );
    expect(
      h.financialGatewayMock.postCompletedPaymentRefund,
    ).not.toHaveBeenCalled();
  });

  it('marks refund FAILED if financial posting fails and blocks non-privileged roles', async () => {
    const h = createRefundHarness();
    vi.mocked(
      h.financialGatewayMock.postCompletedPaymentRefund,
    ).mockRejectedValueOnce(new Error('Ledger posting failed'));

    await expect(
      h.service.executeCompletedPaymentRefund(supportActor, {
        paymentId: '100',
        reason: 'Financial reversal failure test',
      }),
    ).rejects.toThrow('Ledger posting failed');
    expect(h.refunds[0]?.status).toBe(RefundStatus.FAILED);

    await expect(
      h.service.executeCompletedPaymentRefund(customerActor, {
        paymentId: '100',
        reason: 'Unauthorized customer attempt',
      }),
    ).rejects.toMatchObject({
      code: DomainErrorCode.FORBIDDEN,
    });
    expect(HttpStatus.FORBIDDEN).toBe(403);
  });

  it('DEF-05/06: locks Payment row (FOR UPDATE) and reuses a FAILED dispute RefundTransaction on retry without duplicate rows', async () => {
    const h = createRefundHarness();
    vi.mocked(
      h.financialGatewayMock.postCompletedPaymentRefund,
    ).mockRejectedValueOnce(new Error('Transient ledger failure'));

    // First attempt creates RefundTransaction #1 and marks it FAILED
    await expect(
      h.service.executeCompletedPaymentRefund(supportActor, {
        paymentId: '100',
        disputeTicketId: '77',
        reason: 'Approved dispute refund initial attempt',
      }),
    ).rejects.toThrow('Transient ledger failure');

    expect(h.prismaMock.$queryRaw).toHaveBeenCalledTimes(1);
    expect(h.refunds).toHaveLength(1);
    expect(h.refunds[0]?.status).toBe(RefundStatus.FAILED);

    // Link the FAILED refund onto the dispute ticket (as PostgreSQL relation would)
    h.prismaMock.disputeTicket.findUnique.mockResolvedValueOnce({
      id: 77n,
      paymentId: 100n,
      status: DisputeStatus.APPROVED,
      refundTransaction: { id: h.refunds[0]!.id, status: RefundStatus.FAILED },
    });

    // Retry reuses RefundTransaction #1 instead of inserting a second row
    const retried = await h.service.executeCompletedPaymentRefund(
      supportActor,
      {
        paymentId: '100',
        disputeTicketId: '77',
        reason: 'Approved dispute refund retry',
      },
    );

    expect(retried.id).toBe(h.refunds[0]!.id);
    expect(retried.status).toBe(RefundStatus.COMPLETED);
    expect(h.refunds).toHaveLength(1);
    expect(h.prismaMock.$queryRaw).toHaveBeenCalledTimes(2);
  });
});
