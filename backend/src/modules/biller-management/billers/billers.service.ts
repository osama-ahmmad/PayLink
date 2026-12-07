import { HttpStatus, Injectable } from '@nestjs/common';
import {
  ActorType,
  BillerStatus,
  UserRole,
} from '../../../common/enums/domain.enums.js';
import {
  DomainErrorCode,
  DomainException,
} from '../../../common/exceptions/domain.exception.js';
import type { AuthenticatedUser } from '../../../common/types/authenticated-user.interface.js';
import {
  buildPaginatedResult,
  type BillerReference,
  type PaginatedResult,
} from '../../../common/types/shared-contracts.interface.js';
import type { Prisma } from '../../../generated/prisma/client.js';
import { PrismaService } from '../../../prisma/prisma.service.js';
import type { PrismaTransactionClient } from '../../../prisma/prisma.types.js';
import { AuditService } from '../../supporting/audit/audit.service.js';
import { recordBillerAudit } from '../common/safe-audit.util.js';
import type {
  BillerAdminResponseDto,
  BillerCatalogResponseDto,
  BillerContextDto,
  BillerServiceSchemaResponseDto,
  ListBillersQueryDto,
  UpdateBillerDto,
  UpdateBillerServiceSchemasDto,
} from './dto/biller-management.dto.js';
import type { CreateBillerDto } from './dto/create-biller.dto.js';
import { BillerSchemaValidationService } from './services/biller-schema-validation.service.js';

const BILLER_CODE_PATTERN = /^[A-Z0-9_-]{2,32}$/;
const MAX_BILLER_TIMEOUT_MS = 10_000;

const SCHEMA_SELECT = {
  id: true,
  billerId: true,
  fieldName: true,
  fieldLabel: true,
  fieldType: true,
  isRequired: true,
  validationRegex: true,
  createdAt: true,
  updatedAt: true,
} as const;

const BILLER_WITH_SCHEMAS_SELECT = {
  id: true,
  code: true,
  name: true,
  category: true,
  protocol: true,
  status: true,
  endpointConfig: true,
  createdAt: true,
  updatedAt: true,
  serviceSchemas: {
    select: SCHEMA_SELECT,
    orderBy: [
      { isRequired: 'desc' as const },
      { id: 'asc' as const },
    ] satisfies Prisma.BillerServiceSchemaOrderByWithRelationInput[],
  },
} satisfies Prisma.BillerSelect;

type BillerRowWithSchemas = Prisma.BillerGetPayload<{
  select: typeof BILLER_WITH_SCHEMAS_SELECT;
}>;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function asEndpointConfigRecord(value: unknown): Record<string, unknown> {
  return isPlainObject(value) ? value : {};
}

function validateEndpointConfig(config: Record<string, unknown>): void {
  if (!isPlainObject(config)) {
    throw new DomainException(
      DomainErrorCode.VALIDATION_ERROR,
      'endpointConfig must be a JSON object',
      HttpStatus.BAD_REQUEST,
    );
  }

  if (config.timeoutMs !== undefined) {
    if (
      typeof config.timeoutMs !== 'number' ||
      !Number.isInteger(config.timeoutMs) ||
      config.timeoutMs < 100 ||
      config.timeoutMs > MAX_BILLER_TIMEOUT_MS
    ) {
      throw new DomainException(
        DomainErrorCode.VALIDATION_ERROR,
        `endpointConfig.timeoutMs must be an integer between 100 and ${MAX_BILLER_TIMEOUT_MS} milliseconds (BR-BIL-01)`,
        HttpStatus.BAD_REQUEST,
      );
    }
  }

  if (config.baseUrl !== undefined && config.baseUrl !== null) {
    if (typeof config.baseUrl !== 'string' || config.baseUrl.trim().length === 0) {
      throw new DomainException(
        DomainErrorCode.VALIDATION_ERROR,
        'endpointConfig.baseUrl must be a non-empty URL string when provided',
        HttpStatus.BAD_REQUEST,
      );
    }
    let parsed: URL;
    try {
      parsed = new URL(config.baseUrl.trim());
    } catch {
      throw new DomainException(
        DomainErrorCode.VALIDATION_ERROR,
        'endpointConfig.baseUrl must be a valid HTTP or HTTPS URL',
        HttpStatus.BAD_REQUEST,
      );
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      throw new DomainException(
        DomainErrorCode.VALIDATION_ERROR,
        'endpointConfig.baseUrl must use http:// or https:// protocol',
        HttpStatus.BAD_REQUEST,
      );
    }
  }
}

/**
 * Biller Management, Catalog, and Service Schema domain service
 * (FR-06, FR-07, FR-15, US-08, US-09, US-10, UC-10).
 *
 * Group 2 — Biller Management (Owner: Ahmed).
 * Primary models: `billers`, `biller_service_schemas`.
 * Note: Promotions remain decoupled in `PromotionsModule` (APR-08).
 * Retention policy (`APR-03`): Billers are never physically deleted; they are
 * deactivated via `BillerStatus.DISABLED` to preserve inquiry and payment history.
 */
@Injectable()
export class BillersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditService: AuditService,
    private readonly schemaValidationService: BillerSchemaValidationService,
  ) {}

  /**
   * Lists active billers in the public catalog (FR-07, US-10).
   * Excludes internal `endpointConfig` for non-admin consumers.
   */
  async listActiveBillers(
    query?: Partial<ListBillersQueryDto>,
  ): Promise<PaginatedResult<BillerCatalogResponseDto>> {
    const page = query?.page ?? 1;
    const limit = query?.limit ?? 20;
    const where = this.buildListWhereFilter({
      ...query,
      status: BillerStatus.ACTIVE,
    });

    const skip = (page - 1) * limit;
    const [rows, totalItems] = await Promise.all([
      this.prisma.biller.findMany({
        where,
        select: BILLER_WITH_SCHEMAS_SELECT,
        orderBy: [{ name: 'asc' }, { id: 'asc' }],
        skip,
        take: limit,
      }),
      this.prisma.biller.count({ where }),
    ]);

    return buildPaginatedResult(
      rows.map((row) => this.toCatalogDto(row)),
      totalItems,
      page,
      limit,
    );
  }

  /**
   * Lists billers with role-aware visibility rules:
   * - `CUSTOMER`, `AGENT`, `SUPPORT`: active billers only, no `endpointConfig`.
   * - `ADMIN`: all statuses (or filtered by `status`), with secret-redacted `endpointConfig`.
   */
  async listBillersForRequester(
    requester: AuthenticatedUser,
    query: ListBillersQueryDto,
  ): Promise<
    PaginatedResult<BillerCatalogResponseDto | BillerAdminResponseDto>
  > {
    const isAdmin = requester.role === UserRole.ADMIN;
    if (!isAdmin && query.status === BillerStatus.DISABLED) {
      throw new DomainException(
        DomainErrorCode.FORBIDDEN,
        'Only administrators may view disabled billers',
        HttpStatus.FORBIDDEN,
      );
    }

    const effectiveStatus = isAdmin ? query.status : BillerStatus.ACTIVE;
    const where = this.buildListWhereFilter({
      ...query,
      status: effectiveStatus,
    });

    const skip = (query.page - 1) * query.limit;
    const [rows, totalItems] = await Promise.all([
      this.prisma.biller.findMany({
        where,
        select: BILLER_WITH_SCHEMAS_SELECT,
        orderBy: [{ name: 'asc' }, { id: 'asc' }],
        skip,
        take: query.limit,
      }),
      this.prisma.biller.count({ where }),
    ]);

    const items = rows.map((row) =>
      isAdmin ? this.toAdminDto(row) : this.toCatalogDto(row),
    );
    return buildPaginatedResult(items, totalItems, query.page, query.limit);
  }

  /**
   * Internal / cross-module lookup by BigInt primary key.
   */
  async findById(
    billerId: bigint,
    tx?: PrismaTransactionClient,
  ): Promise<BillerContextDto | null> {
    const db = tx ?? this.prisma;
    const row = await db.biller.findUnique({
      where: { id: billerId },
      select: BILLER_WITH_SCHEMAS_SELECT,
    });
    return row ? this.toContextDto(row) : null;
  }

  /**
   * Internal / cross-module lookup by unique biller code (case-insensitive).
   */
  async findByCode(
    code: string,
    tx?: PrismaTransactionClient,
  ): Promise<BillerContextDto | null> {
    const normalizedCode = code.trim().toUpperCase();
    if (!normalizedCode) {
      return null;
    }

    const db = tx ?? this.prisma;
    const row = await db.biller.findUnique({
      where: { code: normalizedCode },
      select: BILLER_WITH_SCHEMAS_SELECT,
    });
    return row ? this.toContextDto(row) : null;
  }

  /**
   * Public cross-module contract for `BillInquiriesService`, `PaymentsService`,
   * `FeesService`, `PromotionsService`, `RefundsService`, and `ReconciliationService`.
   *
   * Guarantees the biller exists (`404`) and is `ACTIVE` (`422 BILLER_DISABLED`, FR-06).
   */
  async getActiveBillerOrThrow(
    billerId: bigint,
    tx?: PrismaTransactionClient,
  ): Promise<BillerContextDto> {
    const biller = await this.findById(billerId, tx);
    if (!biller) {
      throw new DomainException(
        DomainErrorCode.RESOURCE_NOT_FOUND,
        `Biller ${billerId.toString()} was not found`,
        HttpStatus.NOT_FOUND,
      );
    }

    if (biller.status !== BillerStatus.ACTIVE) {
      throw new DomainException(
        DomainErrorCode.BILLER_DISABLED,
        `Biller "${biller.code}" is currently disabled and cannot process requests`,
        HttpStatus.UNPROCESSABLE_ENTITY,
      );
    }

    return biller;
  }

  /**
   * Maps a biller context to the lightweight shared `BillerReference` contract.
   */
  toBillerReference(
    biller: Pick<BillerContextDto, 'id' | 'code' | 'name'>,
  ): BillerReference {
    return {
      billerId: biller.id,
      code: biller.code,
      name: biller.name,
    };
  }

  /**
   * Retrieves a single biller by ID with role-based visibility enforcement.
   */
  async getBillerByIdForRequester(
    billerId: bigint,
    requester: AuthenticatedUser,
  ): Promise<BillerCatalogResponseDto | BillerAdminResponseDto> {
    const row = await this.prisma.biller.findUnique({
      where: { id: billerId },
      select: BILLER_WITH_SCHEMAS_SELECT,
    });

    if (!row) {
      throw new DomainException(
        DomainErrorCode.RESOURCE_NOT_FOUND,
        `Biller ${billerId.toString()} was not found`,
        HttpStatus.NOT_FOUND,
      );
    }

    const isAdmin = requester.role === UserRole.ADMIN;
    if (!isAdmin && row.status !== BillerStatus.ACTIVE) {
      throw new DomainException(
        DomainErrorCode.BILLER_DISABLED,
        `Biller "${row.code}" is currently disabled`,
        HttpStatus.UNPROCESSABLE_ENTITY,
      );
    }

    return isAdmin ? this.toAdminDto(row) : this.toCatalogDto(row);
  }

  /**
   * Retrieves a single biller by code with role-based visibility enforcement.
   */
  async getBillerByCodeForRequester(
    code: string,
    requester: AuthenticatedUser,
  ): Promise<BillerCatalogResponseDto | BillerAdminResponseDto> {
    const normalizedCode = code.trim().toUpperCase();
    const row = await this.prisma.biller.findUnique({
      where: { code: normalizedCode },
      select: BILLER_WITH_SCHEMAS_SELECT,
    });

    if (!row) {
      throw new DomainException(
        DomainErrorCode.RESOURCE_NOT_FOUND,
        `Biller "${normalizedCode}" was not found`,
        HttpStatus.NOT_FOUND,
      );
    }

    const isAdmin = requester.role === UserRole.ADMIN;
    if (!isAdmin && row.status !== BillerStatus.ACTIVE) {
      throw new DomainException(
        DomainErrorCode.BILLER_DISABLED,
        `Biller "${row.code}" is currently disabled`,
        HttpStatus.UNPROCESSABLE_ENTITY,
      );
    }

    return isAdmin ? this.toAdminDto(row) : this.toCatalogDto(row);
  }

  /**
   * Returns ordered service input schemas for a biller (FR-07, US-10).
   */
  async listServiceSchemasForRequester(
    billerId: bigint,
    requester: AuthenticatedUser,
  ): Promise<readonly BillerServiceSchemaResponseDto[]> {
    const biller = await this.getBillerByIdForRequester(billerId, requester);
    return biller.serviceSchemas;
  }

  /**
   * Creates a new utility biller and its required input service schemas
   * atomically with an immutable audit entry (FR-06, US-08, UC-10, FR-25).
   */
  async createBiller(
    dto: CreateBillerDto,
    actorUserId: bigint,
    ipAddress?: string | null,
  ): Promise<BillerAdminResponseDto> {
    const code = dto.code.trim().toUpperCase();
    const name = dto.name.trim();
    const category = dto.category.trim();

    if (!BILLER_CODE_PATTERN.test(code)) {
      throw new DomainException(
        DomainErrorCode.VALIDATION_ERROR,
        'Biller code must be 2-32 characters of uppercase letters, digits, underscores, or hyphens',
        HttpStatus.BAD_REQUEST,
      );
    }

    if (name.length < 2 || category.length < 2) {
      throw new DomainException(
        DomainErrorCode.VALIDATION_ERROR,
        'Biller name and category must not be blank',
        HttpStatus.BAD_REQUEST,
      );
    }

    validateEndpointConfig(dto.endpointConfig);
    const normalizedSchemas =
      this.schemaValidationService.validateAndNormalizeSchemaDefinitions(
        dto.serviceSchemas,
      );

    return this.prisma.runInTransaction(async (tx) => {
      const existing = await tx.biller.findUnique({
        where: { code },
        select: { id: true },
      });
      if (existing) {
        throw new DomainException(
          DomainErrorCode.CONFLICT,
          `A biller with code "${code}" already exists`,
          HttpStatus.CONFLICT,
        );
      }

      const created = await tx.biller.create({
        data: {
          code,
          name,
          category,
          protocol: dto.protocol,
          status: dto.status ?? BillerStatus.ACTIVE,
          endpointConfig: dto.endpointConfig as Prisma.InputJsonValue,
          serviceSchemas: {
            create: normalizedSchemas.map((schema) => ({
              fieldName: schema.fieldName,
              fieldLabel: schema.fieldLabel,
              fieldType: schema.fieldType,
              isRequired: schema.isRequired,
              validationRegex: schema.validationRegex,
            })),
          },
        },
        select: BILLER_WITH_SCHEMAS_SELECT,
      });

      const adminDto = this.toAdminDto(created);

      await recordBillerAudit(
        this.auditService,
        {
          actorUserId,
          actorType: ActorType.ADMIN,
          action: 'BILLER_CREATED',
          entityType: 'Biller',
          entityId: created.id,
          beforeState: null,
          afterState: {
            code: adminDto.code,
            name: adminDto.name,
            category: adminDto.category,
            protocol: adminDto.protocol,
            status: adminDto.status,
            endpointConfig: adminDto.endpointConfig,
            schemaFieldNames: adminDto.serviceSchemas.map((s) => s.fieldName),
          },
          rationale: `Created biller ${adminDto.code} (${adminDto.protocol})`,
          ipAddress: ipAddress ?? null,
        },
        tx,
      );

      return adminDto;
    });
  }

  /**
   * Updates mutable biller configuration attributes (FR-06, US-08, UC-10, FR-25).
   * Primary key (`id`) and unique `code` are immutable to preserve references.
   */
  async updateBiller(
    billerId: bigint,
    dto: UpdateBillerDto,
    actorUserId: bigint,
    ipAddress?: string | null,
  ): Promise<BillerAdminResponseDto> {
    if (
      dto.name === undefined &&
      dto.category === undefined &&
      dto.protocol === undefined &&
      dto.endpointConfig === undefined
    ) {
      throw new DomainException(
        DomainErrorCode.VALIDATION_ERROR,
        'At least one updatable biller field must be provided',
        HttpStatus.BAD_REQUEST,
      );
    }

    const nextName = dto.name?.trim();
    const nextCategory = dto.category?.trim();

    if (nextName !== undefined && nextName.length < 2) {
      throw new DomainException(
        DomainErrorCode.VALIDATION_ERROR,
        'Biller name must be at least 2 non-blank characters',
        HttpStatus.BAD_REQUEST,
      );
    }

    if (nextCategory !== undefined && nextCategory.length < 2) {
      throw new DomainException(
        DomainErrorCode.VALIDATION_ERROR,
        'Biller category must be at least 2 non-blank characters',
        HttpStatus.BAD_REQUEST,
      );
    }

    if (dto.endpointConfig !== undefined) {
      validateEndpointConfig(dto.endpointConfig);
    }

    return this.prisma.runInTransaction(async (tx) => {
      const existing = await tx.biller.findUnique({
        where: { id: billerId },
        select: BILLER_WITH_SCHEMAS_SELECT,
      });

      if (!existing) {
        throw new DomainException(
          DomainErrorCode.RESOURCE_NOT_FOUND,
          `Biller ${billerId.toString()} was not found`,
          HttpStatus.NOT_FOUND,
        );
      }

      const beforeAdmin = this.toAdminDto(existing);

      const updated = await tx.biller.update({
        where: { id: billerId },
        data: {
          ...(nextName !== undefined ? { name: nextName } : {}),
          ...(nextCategory !== undefined ? { category: nextCategory } : {}),
          ...(dto.protocol !== undefined ? { protocol: dto.protocol } : {}),
          ...(dto.endpointConfig !== undefined
            ? { endpointConfig: dto.endpointConfig as Prisma.InputJsonValue }
            : {}),
        },
        select: BILLER_WITH_SCHEMAS_SELECT,
      });

      const afterAdmin = this.toAdminDto(updated);

      await recordBillerAudit(
        this.auditService,
        {
          actorUserId,
          actorType: ActorType.ADMIN,
          action: 'BILLER_UPDATED',
          entityType: 'Biller',
          entityId: billerId,
          beforeState: {
            name: beforeAdmin.name,
            category: beforeAdmin.category,
            protocol: beforeAdmin.protocol,
            endpointConfig: beforeAdmin.endpointConfig,
          },
          afterState: {
            name: afterAdmin.name,
            category: afterAdmin.category,
            protocol: afterAdmin.protocol,
            endpointConfig: afterAdmin.endpointConfig,
          },
          rationale:
            dto.rationale?.trim() ?? `Updated configuration for biller ${afterAdmin.code}`,
          ipAddress: ipAddress ?? null,
        },
        tx,
      );

      return afterAdmin;
    });
  }

  /**
   * Transitions biller lifecycle status between `ACTIVE` and `DISABLED`
   * (FR-06, US-09, UC-10, FR-25). Rejects redundant no-op transitions.
   */
  async updateBillerStatus(
    billerId: bigint,
    status: BillerStatus,
    actorUserId: bigint,
    rationale: string,
    ipAddress?: string | null,
  ): Promise<BillerAdminResponseDto> {
    const trimmedRationale = rationale.trim();
    if (trimmedRationale.length < 3) {
      throw new DomainException(
        DomainErrorCode.VALIDATION_ERROR,
        'A justification rationale (at least 3 characters) is required for biller status changes',
        HttpStatus.BAD_REQUEST,
      );
    }

    return this.prisma.runInTransaction(async (tx) => {
      const existing = await tx.biller.findUnique({
        where: { id: billerId },
        select: BILLER_WITH_SCHEMAS_SELECT,
      });

      if (!existing) {
        throw new DomainException(
          DomainErrorCode.RESOURCE_NOT_FOUND,
          `Biller ${billerId.toString()} was not found`,
          HttpStatus.NOT_FOUND,
        );
      }

      if (existing.status === status) {
        throw new DomainException(
          DomainErrorCode.INVALID_STATE_TRANSITION,
          `Biller "${existing.code}" is already in status ${status}`,
          HttpStatus.CONFLICT,
        );
      }

      const updated = await tx.biller.update({
        where: { id: billerId },
        data: { status },
        select: BILLER_WITH_SCHEMAS_SELECT,
      });

      const afterAdmin = this.toAdminDto(updated);

      await recordBillerAudit(
        this.auditService,
        {
          actorUserId,
          actorType: ActorType.ADMIN,
          action:
            status === BillerStatus.DISABLED
              ? 'BILLER_DISABLED'
              : 'BILLER_ACTIVATED',
          entityType: 'Biller',
          entityId: billerId,
          beforeState: { status: existing.status },
          afterState: { status: updated.status },
          rationale: trimmedRationale,
          ipAddress: ipAddress ?? null,
        },
        tx,
      );

      return afterAdmin;
    });
  }

  /**
   * Atomically synchronizes a biller's `biller_service_schemas` fields
   * (FR-06, FR-07, US-08, UC-10, FR-25).
   */
  async replaceServiceSchemas(
    billerId: bigint,
    dto: UpdateBillerServiceSchemasDto,
    actorUserId: bigint,
    ipAddress?: string | null,
  ): Promise<BillerAdminResponseDto> {
    const normalizedSchemas =
      this.schemaValidationService.validateAndNormalizeSchemaDefinitions(
        dto.serviceSchemas,
      );

    return this.prisma.runInTransaction(async (tx) => {
      const existing = await tx.biller.findUnique({
        where: { id: billerId },
        select: BILLER_WITH_SCHEMAS_SELECT,
      });

      if (!existing) {
        throw new DomainException(
          DomainErrorCode.RESOURCE_NOT_FOUND,
          `Biller ${billerId.toString()} was not found`,
          HttpStatus.NOT_FOUND,
        );
      }

      const nextFieldNames = normalizedSchemas.map((s) => s.fieldName);

      // Remove schemas no longer present for this biller (no child tables reference biller_service_schemas).
      await tx.billerServiceSchema.deleteMany({
        where: {
          billerId,
          fieldName: { notIn: nextFieldNames },
        },
      });

      for (const schema of normalizedSchemas) {
        await tx.billerServiceSchema.upsert({
          where: {
            billerId_fieldName: {
              billerId,
              fieldName: schema.fieldName,
            },
          },
          create: {
            billerId,
            fieldName: schema.fieldName,
            fieldLabel: schema.fieldLabel,
            fieldType: schema.fieldType,
            isRequired: schema.isRequired,
            validationRegex: schema.validationRegex,
          },
          update: {
            fieldLabel: schema.fieldLabel,
            fieldType: schema.fieldType,
            isRequired: schema.isRequired,
            validationRegex: schema.validationRegex,
          },
        });
      }

      const updated = await tx.biller.findUniqueOrThrow({
        where: { id: billerId },
        select: BILLER_WITH_SCHEMAS_SELECT,
      });

      const afterAdmin = this.toAdminDto(updated);

      await recordBillerAudit(
        this.auditService,
        {
          actorUserId,
          actorType: ActorType.ADMIN,
          action: 'BILLER_SCHEMAS_UPDATED',
          entityType: 'Biller',
          entityId: billerId,
          beforeState: {
            serviceSchemas: existing.serviceSchemas.map((s) => ({
              fieldName: s.fieldName,
              fieldLabel: s.fieldLabel,
              fieldType: s.fieldType,
              isRequired: s.isRequired,
              validationRegex: s.validationRegex,
            })),
          },
          afterState: {
            serviceSchemas: afterAdmin.serviceSchemas.map((s) => ({
              fieldName: s.fieldName,
              fieldLabel: s.fieldLabel,
              fieldType: s.fieldType,
              isRequired: s.isRequired,
              validationRegex: s.validationRegex,
            })),
          },
          rationale:
            dto.rationale?.trim() ??
            `Updated service input schemas for biller ${afterAdmin.code}`,
          ipAddress: ipAddress ?? null,
        },
        tx,
      );

      return afterAdmin;
    });
  }

  private buildListWhereFilter(
    query: Partial<ListBillersQueryDto>,
  ): Prisma.BillerWhereInput {
    const trimmedCategory = query.category?.trim();
    const trimmedSearch = query.search?.trim();

    return {
      ...(query.status ? { status: query.status } : {}),
      ...(query.protocol ? { protocol: query.protocol } : {}),
      ...(trimmedCategory
        ? {
            category: {
              equals: trimmedCategory,
              mode: 'insensitive',
            },
          }
        : {}),
      ...(trimmedSearch
        ? {
            OR: [
              { code: { contains: trimmedSearch, mode: 'insensitive' } },
              { name: { contains: trimmedSearch, mode: 'insensitive' } },
              { category: { contains: trimmedSearch, mode: 'insensitive' } },
            ],
          }
        : {}),
    };
  }

  private toCatalogDto(row: BillerRowWithSchemas): BillerCatalogResponseDto {
    return {
      id: row.id,
      code: row.code,
      name: row.name,
      category: row.category,
      protocol: row.protocol,
      status: row.status,
      serviceSchemas: row.serviceSchemas,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    };
  }

  private toAdminDto(row: BillerRowWithSchemas): BillerAdminResponseDto {
    return {
      ...this.toCatalogDto(row),
      endpointConfig: this.schemaValidationService.sanitizeEndpointConfig(
        asEndpointConfigRecord(row.endpointConfig),
      ),
    };
  }

  private toContextDto(row: BillerRowWithSchemas): BillerContextDto {
    return {
      id: row.id,
      code: row.code,
      name: row.name,
      category: row.category,
      protocol: row.protocol,
      status: row.status,
      endpointConfig: asEndpointConfigRecord(row.endpointConfig),
      serviceSchemas: row.serviceSchemas,
    };
  }
}
