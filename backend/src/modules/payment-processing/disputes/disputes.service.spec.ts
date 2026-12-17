import { ConflictException, Logger } from '@nestjs/common';
import {
  BillerCancellationStatus,
  DisputeStatus,
  NotificationChannel,
  PaymentStatus,
  RefundStatus,
  UserRole,
} from '../../../common/enums/domain.enums.js';
import { DomainErrorCode } from '../../../common/exceptions/domain.exception.js';
import type { AuthenticatedUser } from '../../../common/types/authenticated-user.interface.js';
import type { PrismaService } from '../../../prisma/prisma.service.js';
import type { UsersService } from '../../identity-administration/users/users.service.js';
import type { AuditService } from '../../supporting/audit/audit.service.js';
import { NOTIFICATION_EVENT_TYPES } from '../../supporting/notifications/interfaces/notification-events.interface.js';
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
    enqueueNotification: vi.fn(
      async (_payload: { destination: string }, _tx?: unknown) => undefined,
    ),
  };
  const usersServiceMock = {
    findById: vi.fn(
      async (userId: bigint): Promise<{ id: bigint; phoneNumber: string } | null> => ({
        id: userId,
        phoneNumber: '01012345678',
      }),
    ),
  };

  const service = new DisputesService(
    prismaMock as unknown as PrismaService,
    paymentsServiceMock as unknown as PaymentsService,
    refundsServiceMock as unknown as RefundsService,
    usersServiceMock as unknown as UsersService,
    auditServiceMock as unknown as AuditService,
    notificationsServiceMock as unknown as NotificationsService,
  );

  return {
    service,
    tickets,
    refundByTicketId,
    refundsServiceMock,
    usersServiceMock,
    notificationsServiceMock,
  };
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

  it('DEF-13: resolves customer phone number via UsersService for dispute-rejection SMS and never passes userId as destination', async () => {
    const h = createDisputeHarness();
    const opened = await h.service.openDispute(customerActor, {
      paymentId: '100',
      reason: 'Customer disputes electricity payment',
    });

    h.usersServiceMock.findById.mockResolvedValueOnce({
      id: 10n,
      phoneNumber: ' 01012345678 ',
    });

    const rejected = await h.service.rejectDispute(opened.id, supportActor, {
      notes: 'Utility biller verified meter credit was applied',
    });

    expect(rejected.status).toBe(DisputeStatus.REJECTED);
    expect(h.usersServiceMock.findById).toHaveBeenCalledWith(10n, undefined);
    expect(h.notificationsServiceMock.enqueueNotification).toHaveBeenCalledWith(
      expect.objectContaining({
        recipientUserId: 10n,
        paymentId: 100n,
        channel: NotificationChannel.SMS,
        destination: '01012345678',
        eventType: NOTIFICATION_EVENT_TYPES.DISPUTE_REJECTED,
      }),
      undefined,
    );
    const callArg =
      h.notificationsServiceMock.enqueueNotification.mock.calls[0]?.[0];
    expect(callArg?.destination).not.toBe('10');
  });

  it('DEF-13: handles missing phone number safely on dispute rejection without passing userId or failing rejection', async () => {
    const warnSpy = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => {});
    try {
      const h1 = createDisputeHarness();
      const opened1 = await h1.service.openDispute(customerActor, {
        paymentId: '100',
        reason: 'Dispute rejection with missing user record',
      });
      h1.usersServiceMock.findById.mockResolvedValueOnce(null);

      const rejected1 = await h1.service.rejectDispute(opened1.id, supportActor, {
        notes: 'Rejected despite missing user lookup',
      });
      expect(rejected1.status).toBe(DisputeStatus.REJECTED);
      expect(
        h1.notificationsServiceMock.enqueueNotification,
      ).not.toHaveBeenCalled();

      const h2 = createDisputeHarness();
      const opened2 = await h2.service.openDispute(customerActor, {
        paymentId: '100',
        reason: 'Dispute rejection with blank phone number',
      });
      h2.usersServiceMock.findById.mockResolvedValueOnce({
        id: 10n,
        phoneNumber: '',
      });

      const rejected2 = await h2.service.rejectDispute(opened2.id, supportActor, {
        notes: 'Rejected despite empty phone number',
      });
      expect(rejected2.status).toBe(DisputeStatus.REJECTED);
      expect(
        h2.notificationsServiceMock.enqueueNotification,
      ).not.toHaveBeenCalled();
      expect(warnSpy).toHaveBeenCalled();
    } finally {
      warnSpy.mockRestore();
    }
  });

  it('DEF-13: handles invalid phone number safely on dispute rejection without enqueueing or logging sensitive phone data', async () => {
    const warnSpy = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => {});
    const errorSpy = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => {});
    const sensitiveInvalidPhone = 'INVALID-PHONE-9999';
    try {
      const h = createDisputeHarness();
      const opened = await h.service.openDispute(customerActor, {
        paymentId: '100',
        reason: 'Dispute rejection with invalid stored phone',
      });
      h.usersServiceMock.findById.mockResolvedValueOnce({
        id: 10n,
        phoneNumber: sensitiveInvalidPhone,
      });

      const rejected = await h.service.rejectDispute(opened.id, supportActor, {
        notes: 'Biller confirmed settlement completed',
      });

      expect(rejected.status).toBe(DisputeStatus.REJECTED);
      expect(
        h.notificationsServiceMock.enqueueNotification,
      ).not.toHaveBeenCalled();
      expect(warnSpy).toHaveBeenCalled();
      const allLogs = [
        ...warnSpy.mock.calls.map((c) => String(c[0])),
        ...errorSpy.mock.calls.map((c) => String(c[0])),
      ].join(' ');
      expect(allLogs).not.toContain(sensitiveInvalidPhone);
    } finally {
      warnSpy.mockRestore();
      errorSpy.mockRestore();
    }
  });

  it('DEF-13: notification enqueue failure or user lookup error does not reverse a rejected dispute (BR-NOT-01)', async () => {
    const errorSpy = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => {});
    try {
      const h1 = createDisputeHarness();
      const opened1 = await h1.service.openDispute(customerActor, {
        paymentId: '100',
        reason: 'Dispute rejection with notification enqueue failure',
      });
      h1.notificationsServiceMock.enqueueNotification.mockRejectedValueOnce(
        new Error('Notification outbox unavailable'),
      );

      const rejected1 = await h1.service.rejectDispute(opened1.id, supportActor, {
        notes: 'Biller confirmed valid settlement',
      });
      expect(rejected1.status).toBe(DisputeStatus.REJECTED);
      expect(h1.tickets.get(opened1.id)?.status).toBe(DisputeStatus.REJECTED);

      const h2 = createDisputeHarness();
      const opened2 = await h2.service.openDispute(customerActor, {
        paymentId: '100',
        reason: 'Dispute rejection with users lookup error',
      });
      h2.usersServiceMock.findById.mockRejectedValueOnce(
        new Error('Users service read error'),
      );

      const rejected2 = await h2.service.rejectDispute(opened2.id, supportActor, {
        notes: 'Biller confirmed valid settlement',
      });
      expect(rejected2.status).toBe(DisputeStatus.REJECTED);
      expect(h2.tickets.get(opened2.id)?.status).toBe(DisputeStatus.REJECTED);
    } finally {
      errorSpy.mockRestore();
    }
  });
});
