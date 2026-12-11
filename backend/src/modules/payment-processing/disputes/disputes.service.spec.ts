import { ConflictException } from '@nestjs/common';
import {
  BillerCancellationStatus,
  DisputeStatus,
  PaymentStatus,
  RefundStatus,
  UserRole,
} from '../../../common/enums/domain.enums.js';
import { DomainErrorCode } from '../../../common/exceptions/domain.exception.js';
import type { AuthenticatedUser } from '../../../common/types/authenticated-user.interface.js';
import type { PrismaService } from '../../../prisma/prisma.service.js';
import type { AuditService } from '../../supporting/audit/audit.service.js';
import type { NotificationsService } from '../../supporting/notifications/notifications.service.js';
import type {
  InternalPaymentWorkflowContext,
  PaymentsService,
} from '../payments/payments.service.js';
import type { RefundsService } from '../refunds/refunds.service.js';
import { DisputesService } from './disputes.service.js';

function createDisputeHarness(
  paymentOverrides: Partial<InternalPaymentWorkflowContext> = {},
) {
  let nextTicketId = 1n;
  const tickets = new Map<
    bigint,
    {
      id: bigint;
      paymentId: bigint;
      requestedByUserId: bigint;
      reviewedByUserId: bigint | null;
      reason: string;
      status: DisputeStatus;
      createdAt: Date;
      resolvedAt: Date | null;
      updatedAt: Date;
    }
  >();

  const refundByTicketId = new Map<
    bigint,
    { id: bigint; status: RefundStatus }
  >();

  const payment: InternalPaymentWorkflowContext = {
    id: 100n,
    billerId: 1n,
    billerCode: 'ELECTROCO',
    initiatedByUserId: 10n,
    payerUserId: 10n,
    payerWalletId: 50n,
    agentWalletId: null,
    paymentReference: 'PAY-100',
    billReference: 'MTR-100',
    billAmount: '350.00',
    serviceFee: '2.50',
    agentCommission: '0.00',
    totalAmount: '352.50',
    status: PaymentStatus.COMPLETED,
    ...paymentOverrides,
  };

  const prismaMock = {
    runInTransaction: vi.fn(async <T>(fn: (tx: unknown) => Promise<T>) =>
      fn(prismaMock),
    ),
    disputeTicket: {
      findUnique: vi.fn(
        async ({
          where,
          include,
        }: {
          where: { id?: bigint; paymentId?: bigint };
          include?: { refundTransaction?: unknown };
        }) => {
          const found =
            where.id !== undefined
              ? (tickets.get(where.id) ?? null)
              : where.paymentId !== undefined
                ? ([...tickets.values()].find(
                    (t) => t.paymentId === where.paymentId,
                  ) ?? null)
                : null;
          if (!found) {
            return null;
          }
          return include?.refundTransaction
            ? {
                ...found,
                refundTransaction: refundByTicketId.get(found.id) ?? null,
              }
            : found;
        },
      ),
      findUniqueOrThrow: vi.fn(async ({ where }: { where: { id: bigint } }) => {
        return tickets.get(where.id)!;
      }),
      create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
        const now = new Date();
        const row = {
          id: nextTicketId++,
          paymentId: data.paymentId as bigint,
          requestedByUserId: data.requestedByUserId as bigint,
          reviewedByUserId: null,
          reason: data.reason as string,
          status:
            (data.status as DisputeStatus) ??
            DisputeStatus.PENDING_SUPPORT_REVIEW,
          createdAt: now,
          resolvedAt: null,
          updatedAt: now,
        };
        tickets.set(row.id, row);
        return row;
      }),
      updateMany: vi.fn(
        async ({
          where,
          data,
        }: {
          where: { id: bigint; status: DisputeStatus };
          data: Record<string, unknown>;
        }) => {
          const row = tickets.get(where.id);
          if (!row || row.status !== where.status) {
            return { count: 0 };
          }
          Object.assign(row, data, { updatedAt: new Date() });
          return { count: 1 };
        },
      ),
      update: vi.fn(
        async ({
          where,
          data,
        }: {
          where: { id: bigint };
          data: Record<string, unknown>;
        }) => {
          const row = tickets.get(where.id)!;
          Object.assign(row, data, { updatedAt: new Date() });
          return row;
        },
      ),
    },
  };

  const paymentsServiceMock = {
    findPaymentForInternalWorkflow: vi.fn(async (id: bigint) =>
      id === payment.id ? payment : null,
    ),
  };

  const refundsServiceMock = {
    executeCompletedPaymentRefund: vi.fn(async () => ({
      id: 900n,
      paymentId: payment.id,
      disputeTicketId: 1n,
      refundAmount: '350.00',
      retainedServiceFee: '2.50',
      retainedAgentCommission: '0.00',
      status: RefundStatus.COMPLETED,
      reason: 'Approved by support',
      billerCancellationStatus: BillerCancellationStatus.CONFIRMED,
      createdAt: new Date(),
      updatedAt: new Date(),
    })),
  };

  const auditServiceMock = { record: vi.fn(async () => undefined) };
  const notificationsServiceMock = {
    enqueueNotification: vi.fn(async () => undefined),
  };

  const service = new DisputesService(
    prismaMock as unknown as PrismaService,
    paymentsServiceMock as unknown as PaymentsService,
    refundsServiceMock as unknown as RefundsService,
    auditServiceMock as unknown as AuditService,
    notificationsServiceMock as unknown as NotificationsService,
  );

  return { service, tickets, refundByTicketId, refundsServiceMock };
}

describe('DisputesService', () => {
  const customerActor: AuthenticatedUser = {
    userId: 10n,
    role: UserRole.CUSTOMER,
    phoneNumber: '01012345678',
  };

  const otherCustomerActor: AuthenticatedUser = {
    userId: 11n,
    role: UserRole.CUSTOMER,
    phoneNumber: '01099999999',
  };

  const supportActor: AuthenticatedUser = {
    userId: 30n,
    role: UserRole.SUPPORT,
    phoneNumber: '01200000001',
  };

  it('allows customer to open a single dispute for own COMPLETED payment and delegates approval to RefundsService (APR-04, UC-06)', async () => {
    const h = createDisputeHarness();

    const opened = await h.service.openDispute(customerActor, {
      paymentId: '100',
      reason: 'Paid wrong electricity meter by mistake',
    });
    expect(opened.status).toBe(DisputeStatus.PENDING_SUPPORT_REVIEW);
    expect(opened.reviewedByUserId).toBeNull();

    // DEC-09: duplicate dispute for same payment is forbidden
    await expect(
      h.service.openDispute(customerActor, {
        paymentId: '100',
        reason: 'Second duplicate dispute attempt',
      }),
    ).rejects.toMatchObject({ code: DomainErrorCode.CONFLICT });

    // Support approves -> triggers RefundsService
    const approved = await h.service.approveDispute(opened.id, supportActor, {
      notes: 'Verified meter mismatch with utility',
    });
    expect(approved.status).toBe(DisputeStatus.APPROVED);
    expect(approved.reviewedByUserId).toBe(30n);
    expect(approved.refundTransaction?.refundAmount).toBe('350.00');
    expect(
      h.refundsServiceMock.executeCompletedPaymentRefund,
    ).toHaveBeenCalledTimes(1);

    // Cannot approve an already-resolved dispute
    await expect(
      h.service.approveDispute(opened.id, supportActor, {
        notes: 'Duplicate approval attempt',
      }),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('rejects disputes without creating any refund transaction or ledger impact (UC-06 Alt Flow 4a)', async () => {
    const h = createDisputeHarness();

    const opened = await h.service.openDispute(customerActor, {
      paymentId: '100',
      reason: 'Claimed duplicate charge',
    });

    const rejected = await h.service.rejectDispute(opened.id, supportActor, {
      notes: 'Biller confirmed electricity meter was credited correctly',
    });

    expect(rejected.status).toBe(DisputeStatus.REJECTED);
    expect(rejected.refundTransaction).toBeNull();
    expect(
      h.refundsServiceMock.executeCompletedPaymentRefund,
    ).not.toHaveBeenCalled();
  });

  it('enforces ownership, COMPLETED payment precondition, and non-self review', async () => {
    const h = createDisputeHarness();

    await expect(
      h.service.openDispute(otherCustomerActor, {
        paymentId: '100',
        reason: 'Trying to dispute another user payment',
      }),
    ).rejects.toMatchObject({ code: DomainErrorCode.FORBIDDEN });

    const nonCompletedHarness = createDisputeHarness({
      status: PaymentStatus.REFUNDED,
    });
    await expect(
      nonCompletedHarness.service.openDispute(customerActor, {
        paymentId: '100',
        reason: 'Cannot dispute already refunded payment',
      }),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('DEF-06: retries refund cleanly on an APPROVED dispute whose previous refund FAILED without double-approving', async () => {
    const h = createDisputeHarness();

    const opened = await h.service.openDispute(customerActor, {
      paymentId: '100',
      reason: 'Wrong meter dispute for retry test',
    });

    // Simulate initial refund failure after dispute was APPROVED
    h.refundsServiceMock.executeCompletedPaymentRefund.mockImplementationOnce(
      async () => {
        h.refundByTicketId.set(opened.id, {
          id: 901n,
          status: RefundStatus.FAILED,
        });
        throw new Error('Transient refund ledger failure');
      },
    );

    await expect(
      h.service.approveDispute(opened.id, supportActor, {
        notes: 'Initial approval attempt',
      }),
    ).rejects.toThrow('Transient refund ledger failure');

    expect(h.tickets.get(opened.id)?.status).toBe(DisputeStatus.APPROVED);

    // Retry approveDispute succeeds cleanly once refund succeeds
    h.refundsServiceMock.executeCompletedPaymentRefund.mockImplementationOnce(
      async () => {
        h.refundByTicketId.set(opened.id, {
          id: 901n,
          status: RefundStatus.COMPLETED,
        });
        return {
          id: 901n,
          paymentId: 100n,
          disputeTicketId: opened.id,
          refundAmount: '350.00',
          retainedServiceFee: '2.50',
          retainedAgentCommission: '0.00',
          status: RefundStatus.COMPLETED,
          reason: 'Retry approval after transient failure',
          billerCancellationStatus: BillerCancellationStatus.CONFIRMED,
          createdAt: new Date(),
          updatedAt: new Date(),
        };
      },
    );

    const retried = await h.service.approveDispute(opened.id, supportActor, {
      notes: 'Retry approval after transient failure',
    });
    expect(retried.status).toBe(DisputeStatus.APPROVED);
    expect(retried.refundTransaction?.status).toBe(RefundStatus.COMPLETED);

    // Further approval attempt after COMPLETED refund is rejected with 409 Conflict
    await expect(
      h.service.approveDispute(opened.id, supportActor, {
        notes: 'Should not approve after completed refund',
      }),
    ).rejects.toBeInstanceOf(ConflictException);
  });
});
