import { Reflector } from '@nestjs/core';
import { vi } from 'vitest';
import { ROLES_KEY } from '../../../common/decorators/roles.decorator.js';
import { ActorType, UserRole } from '../../../common/enums/domain.enums.js';
import { createAppValidationPipe } from '../../../common/pipes/app-validation.pipe.js';
import { AuditController } from './audit.controller.js';
import type { AuditService } from './audit.service.js';
import { ListAuditLogsQueryDto } from './dto/list-audit-logs-query.dto.js';

describe('AuditController', () => {
  const reflector = new Reflector();

  const createHarness = () => {
    const auditService = {
      queryAuditLogs: vi.fn(),
      findByEntity: vi.fn(),
      findById: vi.fn(),
    } as unknown as AuditService & {
      queryAuditLogs: ReturnType<typeof vi.fn>;
      findByEntity: ReturnType<typeof vi.fn>;
      findById: ReturnType<typeof vi.fn>;
    };

    const controller = new AuditController(auditService);
    return { controller, auditService };
  };

  it('enforces RBAC metadata: ADMIN-only on global query & by-id, ADMIN+SUPPORT on entity trail', () => {
    const queryRoles = reflector.get<UserRole[]>(
      ROLES_KEY,
      AuditController.prototype.queryAuditLogs,
    );
    const entityRoles = reflector.get<UserRole[]>(
      ROLES_KEY,
      AuditController.prototype.findByEntity,
    );
    const byIdRoles = reflector.get<UserRole[]>(
      ROLES_KEY,
      AuditController.prototype.findById,
    );

    expect(queryRoles).toEqual([UserRole.ADMIN]);
    expect(entityRoles).toEqual([UserRole.ADMIN, UserRole.SUPPORT]);
    expect(byIdRoles).toEqual([UserRole.ADMIN]);
  });

  it('delegates queryAuditLogs, findByEntity, and findById directly to AuditService', async () => {
    const { controller, auditService } = createHarness();
    const paginated = {
      items: [],
      meta: { page: 1, limit: 20, totalItems: 0, totalPages: 0 },
    };
    const entityRows = [{ id: 1n, entityType: 'Payment', entityId: 9n }];
    const singleRow = { id: 1n, entityType: 'Payment', entityId: 9n };

    auditService.queryAuditLogs.mockResolvedValueOnce(paginated);
    auditService.findByEntity.mockResolvedValueOnce(entityRows);
    auditService.findById.mockResolvedValueOnce(singleRow);

    const query = new ListAuditLogsQueryDto();
    query.entityType = 'Payment';

    await expect(controller.queryAuditLogs(query)).resolves.toEqual(paginated);
    await expect(controller.findByEntity('Payment', 9n)).resolves.toEqual(
      entityRows,
    );
    await expect(controller.findById(1n)).resolves.toEqual(singleRow);

    expect(auditService.queryAuditLogs).toHaveBeenCalledWith(query);
    expect(auditService.findByEntity).toHaveBeenCalledWith('Payment', 9n);
    expect(auditService.findById).toHaveBeenCalledWith(1n);
  });

  it('validates ListAuditLogsQueryDto rejecting large page sizes (>100), unknown entityType, and non-bigint IDs', async () => {
    const pipe = createAppValidationPipe();

    const valid = (await pipe.transform(
      {
        page: '1',
        limit: '50',
        entityType: 'Payment',
        entityId: '42',
        actorType: ActorType.ADMIN,
      },
      { type: 'query', metatype: ListAuditLogsQueryDto },
    )) as ListAuditLogsQueryDto;

    expect(valid.page).toBe(1);
    expect(valid.limit).toBe(50);
    expect(valid.entityType).toBe('Payment');

    await expect(
      pipe.transform(
        { limit: '101' },
        { type: 'query', metatype: ListAuditLogsQueryDto },
      ),
    ).rejects.toThrow();

    await expect(
      pipe.transform(
        { entityType: 'UnknownTable' },
        { type: 'query', metatype: ListAuditLogsQueryDto },
      ),
    ).rejects.toThrow();

    await expect(
      pipe.transform(
        { entityId: '0' },
        { type: 'query', metatype: ListAuditLogsQueryDto },
      ),
    ).rejects.toThrow();

    await expect(
      pipe.transform(
        { unknownParam: 'x' },
        { type: 'query', metatype: ListAuditLogsQueryDto },
      ),
    ).rejects.toThrow();
  });
});
