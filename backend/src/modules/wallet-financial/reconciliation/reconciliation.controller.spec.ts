import { HttpStatus } from '@nestjs/common';
import type { Response } from 'express';
import { vi } from 'vitest';
import { ROLES_KEY } from '../../../common/decorators/roles.decorator.js';
import {
  ReconciliationReportStatus,
  UserRole,
} from '../../../common/enums/domain.enums.js';
import type {
  AuthenticatedUser,
  RequestWithUser,
} from '../../../common/types/authenticated-user.interface.js';
import { ReconciliationController } from './reconciliation.controller.js';
import type { ReconciliationService } from './reconciliation.service.js';

describe('ReconciliationController', () => {
  const supportUser: AuthenticatedUser = {
    userId: 5n,
    role: UserRole.SUPPORT,
    phoneNumber: '01000000005',
  };

  it('restricts all reconciliation routes to SUPPORT and ADMIN roles via @Roles metadata', () => {
    const roles = Reflect.getMetadata(ROLES_KEY, ReconciliationController);
    expect(roles).toEqual([UserRole.SUPPORT, UserRole.ADMIN]);
  });

  it('sets HTTP 201 on new settlement ingestion and HTTP 200 on idempotent replay', async () => {
    const ingestAndReconcile = vi
      .fn()
      .mockResolvedValueOnce({ idempotentReplay: false, report: { id: 1n } })
      .mockResolvedValueOnce({ idempotentReplay: true, report: { id: 1n } });

    const controller = new ReconciliationController({
      ingestAndReconcile,
    } as unknown as ReconciliationService);

    const statusSpy = vi.fn();
    const res = { status: statusSpy } as unknown as Response;
    const req = { ip: '127.0.0.1', headers: {} } as RequestWithUser;

    const dto = {
      billerId: '10',
      fileName: 'electroco-2026-12-12.csv',
      businessDate: '2026-12-12',
      storageKey: 'settlements/electroco/2026-12-12.csv',
      csvContent: 'payment_reference,amount,status\nPAY-1,100.00,PAID',
    };

    await controller.ingestSettlementFile(dto, supportUser, req, res);
    expect(statusSpy).toHaveBeenLastCalledWith(HttpStatus.CREATED);

    await controller.ingestSettlementFile(dto, supportUser, req, res);
    expect(statusSpy).toHaveBeenLastCalledWith(HttpStatus.OK);
  });

  it('delegates Support queries and report status transitions to ReconciliationService', async () => {
    const serviceMock = {
      listReports: vi.fn().mockResolvedValue({ items: [], meta: {} }),
      listDiscrepancies: vi.fn().mockResolvedValue({ items: [], meta: {} }),
      getReportById: vi.fn().mockResolvedValue({ id: 1n, entries: [] }),
      listReportEntries: vi.fn().mockResolvedValue({ items: [], meta: {} }),
      updateReportStatus: vi.fn().mockResolvedValue({
        id: 1n,
        status: ReconciliationReportStatus.IN_REVIEW,
      }),
    };

    const controller = new ReconciliationController(
      serviceMock as unknown as ReconciliationService,
    );

    await controller.listReports({ page: 1, limit: 20 });
    await controller.listDiscrepancies({ page: 1, limit: 20 });
    await controller.getReportById(1n);
    await controller.listReportEntries(1n, { page: 1, limit: 20 });
    await controller.updateReportStatus(
      1n,
      {
        status: ReconciliationReportStatus.IN_REVIEW,
        rationale: 'Investigating Hard Case #7 mismatch',
      },
      supportUser,
      { ip: '127.0.0.1', headers: {} },
    );

    expect(serviceMock.listReports).toHaveBeenCalledTimes(1);
    expect(serviceMock.listDiscrepancies).toHaveBeenCalledTimes(1);
    expect(serviceMock.getReportById).toHaveBeenCalledWith(1n);
    expect(serviceMock.listReportEntries).toHaveBeenCalledWith(1n, {
      page: 1,
      limit: 20,
    });
    expect(serviceMock.updateReportStatus).toHaveBeenCalledWith(
      1n,
      {
        status: ReconciliationReportStatus.IN_REVIEW,
        rationale: 'Investigating Hard Case #7 mismatch',
      },
      supportUser,
      '127.0.0.1',
    );
  });
});
