import { HttpStatus, NotImplementedException } from '@nestjs/common';
import { vi } from 'vitest';
import {
  BillerProtocol,
  BillerStatus,
  UserRole,
} from '../../../common/enums/domain.enums.js';
import {
  DomainErrorCode,
  DomainException,
} from '../../../common/exceptions/domain.exception.js';
import type { AuthenticatedUser } from '../../../common/types/authenticated-user.interface.js';
import type { PrismaService } from '../../../prisma/prisma.service.js';
import type { AuditService } from '../../supporting/audit/audit.service.js';
import { BillersService } from './billers.service.js';
import { BillerSchemaValidationService } from './services/biller-schema-validation.service.js';

describe('BillersService', () => {
  const adminUser: AuthenticatedUser = {
    userId: 1n,
    role: UserRole.ADMIN,
    phoneNumber: '01000000001',
  };

  const customerUser: AuthenticatedUser = {
    userId: 2n,
    role: UserRole.CUSTOMER,
    phoneNumber: '01000000002',
  };

  const now = new Date('2026-12-07T10:00:00.000Z');

  function makeBillerRow(overrides: Record<string, unknown> = {}) {
    return {
      id: 10n,
      code: 'ELECTROCO',
      name: 'ElectroCo Electricity',
      category: 'Electricity',
      protocol: BillerProtocol.REST_SYNC,
      status: BillerStatus.ACTIVE,
      endpointConfig: {
        mode: 'MOCK',
        timeoutMs: 10000,
        apiKey: 'secret-value',
      },
      createdAt: now,
      updatedAt: now,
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
      ...overrides,
    };
  }

  function createHarness() {
    const tx = {
      biller: {
        findMany: vi.fn(),
        count: vi.fn(),
        findUnique: vi.fn(),
        findUniqueOrThrow: vi.fn(),
        create: vi.fn(),
        update: vi.fn(),
      },
      billerServiceSchema: {
        deleteMany: vi.fn(),
        upsert: vi.fn(),
      },
    };

    const prisma = {
      ...tx,
      runInTransaction: vi.fn(
        async <T>(op: (client: typeof tx) => Promise<T>): Promise<T> => op(tx),
      ),
    } as unknown as PrismaService;

    const auditService = {
      record: vi.fn().mockResolvedValue(undefined),
    } as unknown as AuditService & { record: ReturnType<typeof vi.fn> };

    const schemaValidator = new BillerSchemaValidationService();
    const service = new BillersService(prisma, auditService, schemaValidator);

    return { service, tx, auditService };
  }

  it('creates a biller with normalized uppercase code, redacts secrets in response, and records audit', async () => {
    const { service, tx, auditService } = createHarness();
    tx.biller.findUnique.mockResolvedValue(null);
    tx.biller.create.mockResolvedValue(makeBillerRow());

    const result = await service.createBiller(
      {
        code: ' electroco ',
        name: 'ElectroCo Electricity',
        category: 'Electricity',
        protocol: BillerProtocol.REST_SYNC,
        endpointConfig: {
          mode: 'MOCK',
          timeoutMs: 10000,
          apiKey: 'secret-value',
        },
        serviceSchemas: [
          {
            fieldName: 'meter_number',
            fieldLabel: 'Meter Number',
            fieldType: 'string',
            isRequired: true,
            validationRegex: '^[0-9]{8,12}$',
          },
        ],
      },
      adminUser.userId,
      '127.0.0.1',
    );

    expect(result.code).toBe('ELECTROCO');
    expect(result.endpointConfig).toEqual({
      mode: 'MOCK',
      timeoutMs: 10000,
      apiKey: '[REDACTED]',
    });
    expect(auditService.record).toHaveBeenCalledTimes(1);
    expect(auditService.record).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'BILLER_CREATED',
        entityType: 'Biller',
        entityId: 10n,
      }),
      tx,
    );
  });

  it('rejects duplicate biller codes with 409 CONFLICT and invalid timeoutMs > 10000ms with 400', async () => {
    const { service, tx } = createHarness();
    tx.biller.findUnique.mockResolvedValue({ id: 10n });

    await expect(
      service.createBiller(
        {
          code: 'ELECTROCO',
          name: 'ElectroCo',
          category: 'Electricity',
          protocol: BillerProtocol.REST_SYNC,
          endpointConfig: { mode: 'MOCK' },
          serviceSchemas: [
            {
              fieldName: 'meter_number',
              fieldLabel: 'Meter',
              fieldType: 'string',
              isRequired: true,
            },
          ],
        },
        adminUser.userId,
      ),
    ).rejects.toMatchObject({
      code: DomainErrorCode.CONFLICT,
    });

    await expect(
      service.createBiller(
        {
          code: 'AQUACO',
          name: 'AquaCo',
          category: 'Water',
          protocol: BillerProtocol.SOAP_XML,
          endpointConfig: { timeoutMs: 15000 },
          serviceSchemas: [
            {
              fieldName: 'account_number',
              fieldLabel: 'Account',
              fieldType: 'string',
              isRequired: true,
            },
          ],
        },
        adminUser.userId,
      ),
    ).rejects.toMatchObject({
      code: DomainErrorCode.VALIDATION_ERROR,
    });
  });

  it('tolerates NotImplementedException from AuditService stub but re-throws real audit errors', async () => {
    const { service, tx, auditService } = createHarness();
    tx.biller.findUnique.mockResolvedValue(null);
    tx.biller.create.mockResolvedValue(makeBillerRow());
    auditService.record.mockRejectedValueOnce(new NotImplementedException());

    await expect(
      service.createBiller(
        {
          code: 'ELECTROCO',
          name: 'ElectroCo',
          category: 'Electricity',
          protocol: BillerProtocol.REST_SYNC,
          endpointConfig: { mode: 'MOCK' },
          serviceSchemas: [
            {
              fieldName: 'meter_number',
              fieldLabel: 'Meter',
              fieldType: 'string',
              isRequired: true,
            },
          ],
        },
        adminUser.userId,
      ),
    ).resolves.toBeDefined();

    auditService.record.mockRejectedValueOnce(new Error('DB connection lost'));
    await expect(
      service.createBiller(
        {
          code: 'ELECTROCO',
          name: 'ElectroCo',
          category: 'Electricity',
          protocol: BillerProtocol.REST_SYNC,
          endpointConfig: { mode: 'MOCK' },
          serviceSchemas: [
            {
              fieldName: 'meter_number',
              fieldLabel: 'Meter',
              fieldType: 'string',
              isRequired: true,
            },
          ],
        },
        adminUser.userId,
      ),
    ).rejects.toThrow('DB connection lost');
  });

  it('hides endpointConfig and disabled billers from customers while allowing admin visibility', async () => {
    const { service, tx } = createHarness();
    const activeRow = makeBillerRow();
    const disabledRow = makeBillerRow({
      id: 11n,
      code: 'AQUACO',
      status: BillerStatus.DISABLED,
    });

    tx.biller.findMany.mockResolvedValue([activeRow]);
    tx.biller.count.mockResolvedValue(1);

    const customerList = await service.listBillersForRequester(customerUser, {
      page: 1,
      limit: 20,
    });
    expect(customerList.items).toHaveLength(1);
    expect('endpointConfig' in customerList.items[0]).toBe(false);

    await expect(
      service.listBillersForRequester(customerUser, {
        page: 1,
        limit: 20,
        status: BillerStatus.DISABLED,
      }),
    ).rejects.toMatchObject({
      code: DomainErrorCode.FORBIDDEN,
    });

    tx.biller.findUnique.mockResolvedValue(disabledRow);
    await expect(
      service.getBillerByIdForRequester(11n, customerUser),
    ).rejects.toMatchObject({
      code: DomainErrorCode.BILLER_DISABLED,
    });

    const adminView = await service.getBillerByIdForRequester(11n, adminUser);
    expect(adminView.status).toBe(BillerStatus.DISABLED);
    expect('endpointConfig' in adminView).toBe(true);
  });

  it('enforces valid status transitions and rejects redundant status updates', async () => {
    const { service, tx, auditService } = createHarness();
    tx.biller.findUnique.mockResolvedValue(makeBillerRow());
    tx.biller.update.mockResolvedValue(
      makeBillerRow({ status: BillerStatus.DISABLED }),
    );

    const disabled = await service.updateBillerStatus(
      10n,
      BillerStatus.DISABLED,
      adminUser.userId,
      'Upstream maintenance outage',
    );
    expect(disabled.status).toBe(BillerStatus.DISABLED);
    expect(auditService.record).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'BILLER_DISABLED' }),
      tx,
    );

    try {
      await service.updateBillerStatus(
        10n,
        BillerStatus.ACTIVE,
        adminUser.userId,
        'Redundant activation',
      );
      expect.unreachable('Expected redundant status transition to fail');
    } catch (error) {
      expect(error).toBeInstanceOf(DomainException);
      expect((error as DomainException).code).toBe(
        DomainErrorCode.INVALID_STATE_TRANSITION,
      );
      expect((error as DomainException).getStatus()).toBe(HttpStatus.CONFLICT);
    }
  });

  it('enforces getActiveBillerOrThrow for missing and disabled billers', async () => {
    const { service, tx } = createHarness();
    tx.biller.findUnique.mockResolvedValueOnce(null);
    await expect(service.getActiveBillerOrThrow(999n)).rejects.toMatchObject({
      code: DomainErrorCode.RESOURCE_NOT_FOUND,
    });

    tx.biller.findUnique.mockResolvedValueOnce(
      makeBillerRow({ status: BillerStatus.DISABLED }),
    );
    await expect(service.getActiveBillerOrThrow(10n)).rejects.toMatchObject({
      code: DomainErrorCode.BILLER_DISABLED,
    });

    tx.biller.findUnique.mockResolvedValueOnce(makeBillerRow());
    const active = await service.getActiveBillerOrThrow(10n);
    expect(active.id).toBe(10n);
    expect(active.code).toBe('ELECTROCO');
  });

  it('atomically replaces service schemas and records audit entry', async () => {
    const { service, tx, auditService } = createHarness();
    tx.biller.findUnique.mockResolvedValue(makeBillerRow());
    tx.billerServiceSchema.deleteMany.mockResolvedValue({ count: 0 });
    tx.billerServiceSchema.upsert.mockResolvedValue({});
    tx.biller.findUniqueOrThrow.mockResolvedValue(makeBillerRow());

    await service.replaceServiceSchemas(
      10n,
      {
        serviceSchemas: [
          {
            fieldName: 'meter_number',
            fieldLabel: 'Smart Meter Number',
            fieldType: 'string',
            isRequired: true,
            validationRegex: '^[0-9]{10}$',
          },
        ],
        rationale: 'Updated smart meter format',
      },
      adminUser.userId,
    );

    expect(tx.billerServiceSchema.deleteMany).toHaveBeenCalledTimes(1);
    expect(tx.billerServiceSchema.upsert).toHaveBeenCalledTimes(1);
    expect(auditService.record).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'BILLER_SCHEMAS_UPDATED' }),
      tx,
    );
  });
});
