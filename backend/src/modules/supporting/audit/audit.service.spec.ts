import { HttpStatus } from '@nestjs/common';
import { vi } from 'vitest';
import { ActorType } from '../../../common/enums/domain.enums.js';
import { DomainErrorCode } from '../../../common/exceptions/domain.exception.js';
import type { PrismaService } from '../../../prisma/prisma.service.js';
import type { PrismaTransactionClient } from '../../../prisma/prisma.types.js';
import { AuditService } from './audit.service.js';
import type { RecordAuditLogInput } from './interfaces/audit-record.interface.js';

function createAuditDbMock() {
  return {
    auditLog: {
      create: vi.fn(),
      findMany: vi.fn(),
      findUnique: vi.fn(),
      count: vi.fn(),
    },
  };
}

function makeAuditRow(overrides: Record<string, unknown> = {}) {
  return {
    id: 101n,
    actorUserId: 1n,
    ledgerEntryId: null,
    actorType: ActorType.ADMIN,
    action: 'LIMIT_CONFIGURATION_UPDATED',
    entityType: 'LimitConfiguration',
    entityId: 5n,
    beforeState: { dailyPaymentLimit: '5000.00' },
    afterState: { dailyPaymentLimit: '10000.00' },
    rationale: 'Updated BASIC daily limit',
    ipAddress: '127.0.0.1',
    correlationId: 'corr-1',
    createdAt: new Date('2026-12-11T22:00:00.000Z'),
    ...overrides,
  };
}

describe('AuditService (TDD)', () => {
  const createHarness = () => {
    const prismaMock = createAuditDbMock();
    const txMock = createAuditDbMock();

    const service = new AuditService(prismaMock as unknown as PrismaService);

    return {
      service,
      prismaMock,
      txMock,
      tx: txMock as unknown as PrismaTransactionClient,
    };
  };

  describe('record', () => {
    it('persists a normalized audit log atomically using the caller transaction client (tx)', async () => {
      const { service, prismaMock, txMock, tx } = createHarness();
      txMock.auditLog.create.mockResolvedValueOnce(makeAuditRow());

      const input: RecordAuditLogInput = {
        actorUserId: 1n,
        actorType: ActorType.ADMIN,
        action: '  LIMIT_CONFIGURATION_UPDATED  ',
        entityType: 'LimitConfiguration',
        entityId: 5n,
        beforeState: { dailyPaymentLimit: '5000.00' },
        afterState: { dailyPaymentLimit: '10000.00' },
        rationale: '  Updated BASIC daily limit  ',
        ipAddress: ' 127.0.0.1 ',
        correlationId: ' corr-1 ',
      };

      await service.record(input, tx);

      expect(txMock.auditLog.create).toHaveBeenCalledTimes(1);
      expect(prismaMock.auditLog.create).not.toHaveBeenCalled();

      const createArgs = txMock.auditLog.create.mock.calls[0][0];
      expect(createArgs.data).toMatchObject({
        actorUserId: 1n,
        ledgerEntryId: null,
        actorType: ActorType.ADMIN,
        action: 'LIMIT_CONFIGURATION_UPDATED',
        entityType: 'LimitConfiguration',
        entityId: 5n,
        beforeState: { dailyPaymentLimit: '5000.00' },
        afterState: { dailyPaymentLimit: '10000.00' },
        rationale: 'Updated BASIC daily limit',
        ipAddress: '127.0.0.1',
        correlationId: 'corr-1',
      });
    });

    it('falls back to PrismaService when no transaction client is provided and permits null actorUserId for SYSTEM/BILLER_CALLBACK', async () => {
      const { service, prismaMock } = createHarness();
      prismaMock.auditLog.create.mockResolvedValueOnce(
        makeAuditRow({
          actorUserId: null,
          actorType: ActorType.BILLER_CALLBACK,
          entityType: 'PaymentCallback',
          entityId: 77n,
          action: 'PAYMENT_CALLBACK_INVALID_SIGNATURE',
        }),
      );

      await service.record({
        actorUserId: null,
        actorType: ActorType.BILLER_CALLBACK,
        action: 'PAYMENT_CALLBACK_INVALID_SIGNATURE',
        entityType: 'PaymentCallback',
        entityId: 77n,
        beforeState: null,
        afterState: { signatureValid: false },
      });

      expect(prismaMock.auditLog.create).toHaveBeenCalledTimes(1);
      expect(prismaMock.auditLog.create.mock.calls[0][0].data).toMatchObject({
        actorUserId: null,
        actorType: ActorType.BILLER_CALLBACK,
        entityType: 'PaymentCallback',
        entityId: 77n,
      });
    });

    it('rejects human actor types when actorUserId is missing (DEC-06)', async () => {
      const { service, tx, txMock } = createHarness();

      await expect(
        service.record(
          {
            actorUserId: null,
            actorType: ActorType.ADMIN,
            action: 'USER_ROLE_UPDATED',
            entityType: 'User',
            entityId: 10n,
          },
          tx,
        ),
      ).rejects.toMatchObject({
        code: DomainErrorCode.VALIDATION_ERROR,
        status: HttpStatus.BAD_REQUEST,
      });

      expect(txMock.auditLog.create).not.toHaveBeenCalled();
    });

    it('rejects unknown entity types, invalid entity IDs, and blank/malformed actions', async () => {
      const { service, tx, txMock } = createHarness();

      await expect(
        service.record(
          {
            actorUserId: 1n,
            actorType: ActorType.ADMIN,
            action: 'UNKNOWN_OP',
            entityType: 'ArbitraryUnregisteredTable',
            entityId: 1n,
          },
          tx,
        ),
      ).rejects.toMatchObject({
        code: DomainErrorCode.VALIDATION_ERROR,
        status: HttpStatus.BAD_REQUEST,
      });

      await expect(
        service.record(
          {
            actorUserId: 1n,
            actorType: ActorType.ADMIN,
            action: 'USER_UPDATED',
            entityType: 'User',
            entityId: 0n,
          },
          tx,
        ),
      ).rejects.toMatchObject({
        code: DomainErrorCode.VALIDATION_ERROR,
        status: HttpStatus.BAD_REQUEST,
      });

      await expect(
        service.record(
          {
            actorUserId: 1n,
            actorType: ActorType.ADMIN,
            action: '   ',
            entityType: 'User',
            entityId: 1n,
          },
          tx,
        ),
      ).rejects.toMatchObject({
        code: DomainErrorCode.VALIDATION_ERROR,
        status: HttpStatus.BAD_REQUEST,
      });

      expect(txMock.auditLog.create).not.toHaveBeenCalled();
    });

    it('sanitizes secrets, passwords, JWTs, OTPs, provider secrets, and sensitive KYC document references while preserving safe fields', async () => {
      const { service, tx, txMock } = createHarness();
      txMock.auditLog.create.mockResolvedValueOnce(makeAuditRow());

      const fakeJwt =
        'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxIn0.signature12345';

      await service.record(
        {
          actorUserId: 2n,
          actorType: ActorType.CUSTOMER,
          action: 'KYC_SUBMITTED',
          entityType: 'KycSubmission',
          entityId: 55n,
          beforeState: {
            password: 'PlainPassword!1',
            passwordHash: 'scrypt$salt$hash',
            accessToken: fakeJwt,
            otpCode: '123456',
            cardLast4: '4242',
            cardNumber: '4111111111114242',
            cvv: '999',
          },
          afterState: {
            documentType: 'NATIONAL_ID',
            documentReference: 's3://kyc-private/national-id-2990101.png',
            rawDocument: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUg==',
            endpointConfig: {
              baseUrl: 'https://electroco.internal/api',
              apiKey: 'live_provider_key_xyz',
              webhookSecret: 'whsec_super_secret',
            },
            note: `Bearer ${fakeJwt}`,
          },
          rationale: `Reviewed token ${fakeJwt}`,
        },
        tx,
      );

      const createArgs = txMock.auditLog.create.mock.calls[0][0];
      expect(createArgs.data.beforeState).toEqual({
        password: '[REDACTED]',
        passwordHash: '[REDACTED]',
        accessToken: '[REDACTED]',
        otpCode: '[REDACTED]',
        cardLast4: '4242',
        cardNumber: '[REDACTED]',
        cvv: '[REDACTED]',
      });
      expect(createArgs.data.afterState).toEqual({
        documentType: 'NATIONAL_ID',
        documentReference: '[REDACTED]',
        rawDocument: '[REDACTED]',
        endpointConfig: {
          baseUrl: 'https://electroco.internal/api',
          apiKey: '[REDACTED]',
          webhookSecret: '[REDACTED]',
        },
        note: '[REDACTED]',
      });
      expect(createArgs.data.rationale).not.toContain(fakeJwt);
      expect(createArgs.data.rationale).toContain('[REDACTED]');
    });

    it('handles circular references, BigInt, Date, Buffer, and unsupported values safely without throwing', async () => {
      const { service, tx, txMock } = createHarness();
      txMock.auditLog.create.mockResolvedValueOnce(makeAuditRow());

      const circular: Record<string, unknown> = {
        walletId: 42n,
        occurredAt: new Date('2026-12-11T10:00:00.000Z'),
        binaryPayload: Buffer.from('raw-bytes'),
        fn: () => 'ignored',
        sym: Symbol('ignored'),
        undef: undefined,
        nanVal: Number.NaN,
      };
      circular.self = circular;

      await service.record(
        {
          actorUserId: 1n,
          actorType: ActorType.SYSTEM,
          action: 'PAYMENT_INITIATED',
          entityType: 'Payment',
          entityId: 99n,
          afterState: circular,
        },
        tx,
      );

      const storedAfter = txMock.auditLog.create.mock.calls[0][0].data.afterState;
      expect(storedAfter).toEqual({
        walletId: '42',
        occurredAt: '2026-12-11T10:00:00.000Z',
        binaryPayload: '[BinaryDataRedacted]',
        nanVal: null,
        self: '[Circular]',
      });
    });

    it('rejects oversized state metadata exceeding the maximum byte budget', async () => {
      const { service, tx, txMock } = createHarness();

      await expect(
        service.record(
          {
            actorUserId: 1n,
            actorType: ActorType.ADMIN,
            action: 'BILLER_UPDATED',
            entityType: 'Biller',
            entityId: 3n,
            afterState: {
              hugeText: 'A'.repeat(20_000),
            },
          },
          tx,
        ),
      ).rejects.toMatchObject({
        code: DomainErrorCode.VALIDATION_ERROR,
        status: HttpStatus.BAD_REQUEST,
      });

      expect(txMock.auditLog.create).not.toHaveBeenCalled();
    });
  });

  describe('findByEntity', () => {
    it('returns matching audit records for the requested entityType and entityId', async () => {
      const { service, prismaMock } = createHarness();
      const row = makeAuditRow({
        id: 201n,
        entityType: 'Payment',
        entityId: 88n,
        action: 'PAYMENT_COMPLETED',
      });
      prismaMock.auditLog.findMany.mockResolvedValueOnce([row]);

      const results = await service.findByEntity('Payment', 88n);

      expect(prismaMock.auditLog.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { entityType: 'Payment', entityId: 88n },
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        }),
      );
      expect(results).toEqual([row]);
    });

    it('rejects unknown entity types and invalid entity IDs in findByEntity', async () => {
      const { service, prismaMock } = createHarness();

      await expect(
        service.findByEntity('NotARealEntity', 1n),
      ).rejects.toMatchObject({
        code: DomainErrorCode.VALIDATION_ERROR,
        status: HttpStatus.BAD_REQUEST,
      });

      await expect(
        service.findByEntity('Payment', -5n),
      ).rejects.toMatchObject({
        code: DomainErrorCode.VALIDATION_ERROR,
        status: HttpStatus.BAD_REQUEST,
      });

      expect(prismaMock.auditLog.findMany).not.toHaveBeenCalled();
    });
  });

  describe('queryAuditLogs', () => {
    it('returns paginated audit records with filters and pagination metadata', async () => {
      const { service, prismaMock } = createHarness();
      const row = makeAuditRow({ id: 301n });
      prismaMock.auditLog.findMany.mockResolvedValueOnce([row]);
      prismaMock.auditLog.count.mockResolvedValueOnce(1);

      const result = await service.queryAuditLogs({
        page: 2,
        limit: 10,
        entityType: 'LimitConfiguration',
        entityId: '5',
        actorUserId: '1',
        actorType: ActorType.ADMIN,
        action: 'LIMIT_CONFIGURATION_UPDATED',
        correlationId: 'corr-1',
      });

      expect(prismaMock.auditLog.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            entityType: 'LimitConfiguration',
            entityId: 5n,
            actorUserId: 1n,
            actorType: ActorType.ADMIN,
            action: 'LIMIT_CONFIGURATION_UPDATED',
            correlationId: 'corr-1',
          },
          skip: 10,
          take: 10,
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        }),
      );
      expect(result).toEqual({
        items: [row],
        meta: {
          page: 2,
          limit: 10,
          totalItems: 1,
          totalPages: 1,
        },
      });
    });

    it('rejects inverted date ranges (from > to)', async () => {
      const { service, prismaMock } = createHarness();

      await expect(
        service.queryAuditLogs({
          page: 1,
          limit: 20,
          from: '2026-12-12T00:00:00.000Z',
          to: '2026-12-11T00:00:00.000Z',
        }),
      ).rejects.toMatchObject({
        code: DomainErrorCode.VALIDATION_ERROR,
        status: HttpStatus.BAD_REQUEST,
      });

      expect(prismaMock.auditLog.findMany).not.toHaveBeenCalled();
    });
  });
});
