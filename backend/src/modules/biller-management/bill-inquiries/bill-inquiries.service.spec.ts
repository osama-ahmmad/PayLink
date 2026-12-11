import { HttpStatus, NotImplementedException } from '@nestjs/common';
import { vi } from 'vitest';
import {
  BillInquiryStatus,
  BillerProtocol,
  BillerStatus,
  UserRole,
} from '../../../common/enums/domain.enums.js';
import {
  DomainErrorCode,
  DomainException,
} from '../../../common/exceptions/domain.exception.js';
import type { AuthenticatedUser } from '../../../common/types/authenticated-user.interface.js';
import { Prisma } from '../../../generated/prisma/client.js';
import type { PrismaService } from '../../../prisma/prisma.service.js';
import type { FeesService } from '../../wallet-financial/fees/fees.service.js';
import type { BillerAdapterFactory } from '../billers/adapters/biller-adapter.factory.js';
import type { BillersService } from '../billers/billers.service.js';
import type { BillerContextDto } from '../billers/dto/biller-management.dto.js';
import type { BillerAdapter } from '../billers/interfaces/biller-adapter.interface.js';
import { BillerSchemaValidationService } from '../billers/services/biller-schema-validation.service.js';
import {
  BillerIntegrationErrorCode,
  BillerIntegrationException,
} from '../common/biller-integration.exception.js';
import { BillInquiriesService } from './bill-inquiries.service.js';

describe('BillInquiriesService', () => {
  const customerA: AuthenticatedUser = {
    userId: 101n,
    role: UserRole.CUSTOMER,
    phoneNumber: '01010000001',
  };
  const customerB: AuthenticatedUser = {
    userId: 102n,
    role: UserRole.CUSTOMER,
    phoneNumber: '01010000002',
  };
  const agentUser: AuthenticatedUser = {
    userId: 103n,
    role: UserRole.AGENT,
    phoneNumber: '01010000003',
  };
  const supportUser: AuthenticatedUser = {
    userId: 104n,
    role: UserRole.SUPPORT,
    phoneNumber: '01010000004',
  };

  const now = new Date('2026-12-07T12:00:00.000Z');
  const futureExpiry = new Date(Date.now() + 15 * 60 * 1000);
  const pastExpiry = new Date(Date.now() - 60 * 1000);

  const electroCoBiller: BillerContextDto = {
    id: 10n,
    code: 'ELECTROCO',
    name: 'ElectroCo Electricity',
    category: 'Electricity',
    protocol: BillerProtocol.REST_SYNC,
    status: BillerStatus.ACTIVE,
    endpointConfig: { mode: 'MOCK' },
    serviceSchemas: [
      {
        id: 100n,
        billerId: 10n,
        fieldName: 'meter_number',
        fieldLabel: 'Meter Number',
        fieldType: 'string',
        isRequired: true,
        validationRegex: '^[0-9]{8,12}$',
        createdAt: now,
        updatedAt: now,
      },
    ],
  };

  function makeInquiryRow(overrides: Record<string, unknown> = {}) {
    return {
      id: 500n,
      billerId: 10n,
      requestedByUserId: customerA.userId,
      inquiryReference: 'INQ-ELECTROC-123-ABCDEF',
      billReference: '1234567890',
      inquiryData: { parameters: { meter_number: '1234567890' } },
      outstandingAmount: new Prisma.Decimal('350.00'),
      feeAmount: new Prisma.Decimal('2.50'),
      totalDue: new Prisma.Decimal('352.50'),
      status: BillInquiryStatus.ACTIVE,
      expiresAt: futureExpiry,
      createdAt: now,
      updatedAt: now,
      biller: {
        id: 10n,
        code: 'ELECTROCO',
        name: 'ElectroCo Electricity',
        category: 'Electricity',
        protocol: BillerProtocol.REST_SYNC,
        status: BillerStatus.ACTIVE,
      },
      ...overrides,
    };
  }

  function createHarness() {
    const prisma = {
      billInquiry: {
        create: vi.fn(),
        findUnique: vi.fn(),
        findMany: vi.fn(),
        count: vi.fn(),
        updateMany: vi.fn(),
      },
    } as unknown as PrismaService & {
      billInquiry: {
        create: ReturnType<typeof vi.fn>;
        findUnique: ReturnType<typeof vi.fn>;
        findMany: ReturnType<typeof vi.fn>;
        count: ReturnType<typeof vi.fn>;
        updateMany: ReturnType<typeof vi.fn>;
      };
    };

    const billersService = {
      getActiveBillerOrThrow: vi.fn().mockResolvedValue(electroCoBiller),
    } as unknown as BillersService & {
      getActiveBillerOrThrow: ReturnType<typeof vi.fn>;
    };

    const adapter: BillerAdapter = {
      supports: vi.fn().mockReturnValue(true),
      inquireBill: vi.fn().mockResolvedValue({
        billReference: '1234567890',
        outstandingAmount: '350.00',
        rawData: { source: 'MOCK_ADAPTER' },
      }),
      executePayment: vi.fn(),
      queryPaymentStatus: vi.fn(),
      notifyCancellation: vi.fn(),
    };

    const adapterFactory = {
      resolveAdapter: vi.fn().mockReturnValue(adapter),
    } as unknown as BillerAdapterFactory & {
      resolveAdapter: ReturnType<typeof vi.fn>;
    };

    const feesService = {
      calculateFeeBreakdown: vi.fn().mockResolvedValue({
        billAmount: '350.00',
        serviceFee: '2.50',
        agentCommission: '0.00',
        totalAmount: '352.50',
        promoApplied: false,
      }),
    } as unknown as FeesService & {
      calculateFeeBreakdown: ReturnType<typeof vi.fn>;
    };

    const schemaValidator = new BillerSchemaValidationService();
    const service = new BillInquiriesService(
      prisma,
      billersService,
      schemaValidator,
      adapterFactory,
      feesService,
    );

    return {
      service,
      prisma,
      billersService,
      adapter,
      adapterFactory,
      feesService,
    };
  }

  it('executes a live bill inquiry linked to mandatory billerId with exact decimal fee breakdown (FR-08, APR-07)', async () => {
    const { service, prisma, feesService } = createHarness();
    prisma.billInquiry.create.mockResolvedValue(makeInquiryRow());

    const result = await service.inquireBill(customerA, {
      billerId: '10',
      billReference: '1234567890',
      parameters: { meter_number: '1234567890' },
    });

    expect(result.billerId).toBe(10n);
    expect(result.biller.code).toBe('ELECTROCO');
    expect(result.outstandingAmount).toBe('350.00');
    expect(result.feeAmount).toBe('2.50');
    expect(result.totalDue).toBe('352.50');
    expect(feesService.calculateFeeBreakdown).toHaveBeenCalledWith(
      10n,
      '350.00',
      false,
    );
    expect(prisma.billInquiry.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          billerId: 10n,
          requestedByUserId: customerA.userId,
          status: BillInquiryStatus.ACTIVE,
        }),
      }),
    );
  });

  it('passes isAgentAssisted=true to FeesService when an AGENT executes an inquiry', async () => {
    const { service, prisma, feesService } = createHarness();
    prisma.billInquiry.create.mockResolvedValue(
      makeInquiryRow({ requestedByUserId: agentUser.userId }),
    );

    await service.inquireBill(agentUser, {
      billerId: '10',
      billReference: '1234567890',
      parameters: { meter_number: '1234567890' },
    });

    expect(feesService.calculateFeeBreakdown).toHaveBeenCalledWith(
      10n,
      '350.00',
      true,
    );
  });

  it('bridges unimplemented FeesService stub safely with 0.00 fee while re-throwing real FeesService errors', async () => {
    const { service, prisma, feesService } = createHarness();
    feesService.calculateFeeBreakdown.mockRejectedValueOnce(
      new NotImplementedException(),
    );
    prisma.billInquiry.create.mockResolvedValue(
      makeInquiryRow({
        feeAmount: new Prisma.Decimal('0.00'),
        totalDue: new Prisma.Decimal('350.00'),
        inquiryData: { feePreviewSource: 'PENDING_FEES_MODULE' },
      }),
    );

    const bridged = await service.inquireBill(customerA, {
      billerId: '10',
      billReference: '1234567890',
      parameters: { meter_number: '1234567890' },
    });
    expect(bridged.feeAmount).toBe('0.00');
    expect(bridged.totalDue).toBe('350.00');

    feesService.calculateFeeBreakdown.mockRejectedValueOnce(
      new DomainException(
        DomainErrorCode.INTERNAL_ERROR,
        'Fee configuration missing',
        HttpStatus.INTERNAL_SERVER_ERROR,
      ),
    );
    await expect(
      service.inquireBill(customerA, {
        billerId: '10',
        billReference: '1234567890',
        parameters: { meter_number: '1234567890' },
      }),
    ).rejects.toThrow('Fee configuration missing');
  });

  it('rejects SUPPORT role from creating inquiries and validates schema before calling external adapter', async () => {
    const { service, adapter } = createHarness();

    await expect(
      service.inquireBill(supportUser, {
        billerId: '10',
        billReference: '1234567890',
        parameters: { meter_number: '1234567890' },
      }),
    ).rejects.toMatchObject({
      code: DomainErrorCode.FORBIDDEN,
    });

    await expect(
      service.inquireBill(customerA, {
        billerId: '10',
        billReference: '1234567890',
        parameters: { meter_number: 'BAD' },
      }),
    ).rejects.toMatchObject({
      code: DomainErrorCode.VALIDATION_ERROR,
    });

    expect(adapter.inquireBill).not.toHaveBeenCalled();
  });

  it('records a FAILED inquiry linked to mandatory billerId and surfaces mapped error on provider failure', async () => {
    const { service, prisma, adapter } = createHarness();
    vi.mocked(adapter.inquireBill).mockRejectedValueOnce(
      new BillerIntegrationException(
        BillerIntegrationErrorCode.BILLER_TIMEOUT,
        'ElectroCo timed out after 10000ms',
        HttpStatus.GATEWAY_TIMEOUT,
      ),
    );
    prisma.billInquiry.create.mockResolvedValue(
      makeInquiryRow({ status: BillInquiryStatus.FAILED }),
    );

    await expect(
      service.inquireBill(customerA, {
        billerId: '10',
        billReference: '1234567890',
        parameters: { meter_number: '1234567890' },
      }),
    ).rejects.toMatchObject({
      code: BillerIntegrationErrorCode.BILLER_TIMEOUT,
    });

    expect(prisma.billInquiry.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          billerId: 10n,
          requestedByUserId: customerA.userId,
          status: BillInquiryStatus.FAILED,
        }),
      }),
    );
  });

  it('enforces cross-user ownership denial while permitting SUPPORT inspection', async () => {
    const { service, prisma } = createHarness();
    prisma.billInquiry.findUnique.mockResolvedValue(makeInquiryRow());

    await expect(
      service.getInquiryByIdForRequester(500n, customerA),
    ).resolves.toMatchObject({ id: 500n, billerId: 10n });

    await expect(
      service.getInquiryByIdForRequester(500n, customerB),
    ).rejects.toMatchObject({
      code: DomainErrorCode.FORBIDDEN,
    });

    await expect(
      service.getInquiryByIdForRequester(500n, supportUser),
    ).resolves.toMatchObject({ id: 500n });
  });

  it('validates inquiry for Payment Processing and atomically marks inquiry CONSUMED', async () => {
    const { service, prisma } = createHarness();
    prisma.billInquiry.findUnique.mockResolvedValueOnce(makeInquiryRow());

    const context = await service.validateInquiryForPayment(
      500n,
      customerA.userId,
      10n,
    );
    expect(context).toMatchObject({
      inquiryId: 500n,
      billerId: 10n,
      billerCode: 'ELECTROCO',
      outstandingAmount: '350.00',
      feeAmount: '2.50',
      totalDue: '352.50',
      status: BillInquiryStatus.ACTIVE,
    });

    // Rejects mismatched biller
    prisma.billInquiry.findUnique.mockResolvedValueOnce(makeInquiryRow());
    await expect(
      service.validateInquiryForPayment(500n, customerA.userId, 99n),
    ).rejects.toMatchObject({
      code: DomainErrorCode.VALIDATION_ERROR,
    });

    // Rejects disabled biller
    prisma.billInquiry.findUnique.mockResolvedValueOnce(
      makeInquiryRow({
        biller: {
          id: 10n,
          code: 'ELECTROCO',
          name: 'ElectroCo Electricity',
          category: 'Electricity',
          protocol: BillerProtocol.REST_SYNC,
          status: BillerStatus.DISABLED,
        },
      }),
    );
    await expect(
      service.validateInquiryForPayment(500n, customerA.userId, 10n),
    ).rejects.toMatchObject({
      code: DomainErrorCode.BILLER_DISABLED,
    });

    // Marks expired inquiry as EXPIRED and rejects payment
    prisma.billInquiry.findUnique.mockResolvedValueOnce(
      makeInquiryRow({ expiresAt: pastExpiry }),
    );
    prisma.billInquiry.updateMany.mockResolvedValueOnce({ count: 1 });
    await expect(
      service.validateInquiryForPayment(500n, customerA.userId, 10n),
    ).rejects.toMatchObject({
      code: DomainErrorCode.INVALID_STATE_TRANSITION,
    });

    // Atomic markInquiryConsumed succeeds once and rejects second attempt
    prisma.billInquiry.updateMany.mockResolvedValueOnce({ count: 1 });
    await expect(service.markInquiryConsumed(500n)).resolves.toBeUndefined();

    prisma.billInquiry.updateMany.mockResolvedValueOnce({ count: 0 });
    prisma.billInquiry.findUnique.mockResolvedValueOnce({
      status: BillInquiryStatus.CONSUMED,
      expiresAt: futureExpiry,
    });
    await expect(service.markInquiryConsumed(500n)).rejects.toMatchObject({
      code: DomainErrorCode.INVALID_STATE_TRANSITION,
    });
  });

  it('DEF-03: handles 0.00 outstandingAmount without calling FeesService and supports Mode 2 allowedRequesterUserIds', async () => {
    const { service, prisma, billersService, adapterFactory, feesService } =
      createHarness();

    billersService.getActiveBillerOrThrow.mockResolvedValueOnce(
      electroCoBiller,
    );
    const mockAdapter: BillerAdapter = {
      supports: () => true,
      inquireBill: vi.fn().mockResolvedValue({
        billReference: '1234567890',
        outstandingAmount: '0.00',
        rawData: { paid: true },
      }),
      executePayment: vi.fn(),
      queryPaymentStatus: vi.fn(),
      notifyCancellation: vi.fn(),
    };
    adapterFactory.resolveAdapter.mockReturnValueOnce(mockAdapter);
    prisma.billInquiry.create.mockResolvedValueOnce(
      makeInquiryRow({
        outstandingAmount: new Prisma.Decimal('0.00'),
        feeAmount: new Prisma.Decimal('0.00'),
        totalDue: new Prisma.Decimal('0.00'),
      }),
    );

    const zeroResult = await service.inquireBill(customerA, {
      billerId: '10',
      billReference: '1234567890',
      parameters: { meter_number: '1234567890' },
    });

    expect(zeroResult.outstandingAmount).toBe('0.00');
    expect(zeroResult.feeAmount).toBe('0.00');
    expect(zeroResult.totalDue).toBe('0.00');
    expect(feesService.calculateFeeBreakdown).not.toHaveBeenCalled();

    // Mode 2: agent pays an inquiry originally created by assisted customerA
    prisma.billInquiry.findUnique.mockResolvedValueOnce(
      makeInquiryRow({ requestedByUserId: customerA.userId }),
    );
    const mode2Context = await service.validateInquiryForPayment(
      500n,
      agentUser.userId,
      10n,
      undefined,
      [agentUser.userId, customerA.userId],
    );
    expect(mode2Context.inquiryId).toBe(500n);
  });
});
