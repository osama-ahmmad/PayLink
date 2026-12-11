import { randomBytes } from 'node:crypto';
import {
  HttpStatus,
  Injectable,
  Logger,
  NotImplementedException,
} from '@nestjs/common';
import {
  BillInquiryStatus,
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
  type DecimalAmountString,
  type PaginatedResult,
} from '../../../common/types/shared-contracts.interface.js';
import {
  sumMoneyAmounts,
  toMoneyString,
} from '../../../common/utils/serialization.util.js';
import { Prisma } from '../../../generated/prisma/client.js';
import { PrismaService } from '../../../prisma/prisma.service.js';
import type { PrismaTransactionClient } from '../../../prisma/prisma.types.js';
import { FeesService } from '../../wallet-financial/fees/fees.service.js';
import { BillerAdapterFactory } from '../billers/adapters/biller-adapter.factory.js';
import { BillersService } from '../billers/billers.service.js';
import type { BillerInquiryResult } from '../billers/interfaces/biller-adapter.interface.js';
import { BillerSchemaValidationService } from '../billers/services/biller-schema-validation.service.js';
import {
  BillerIntegrationErrorCode,
  BillerIntegrationException,
} from '../common/biller-integration.exception.js';
import type {
  BillInquiryResponseDto,
  ListBillInquiriesQueryDto,
  PaymentInquiryContextDto,
} from './dto/bill-inquiry-response.dto.js';
import type { CreateBillInquiryDto } from './dto/create-bill-inquiry.dto.js';

const DEFAULT_INQUIRY_TTL_SECONDS = 900;

const BILL_INQUIRY_SELECT = {
  id: true,
  billerId: true,
  requestedByUserId: true,
  inquiryReference: true,
  billReference: true,
  inquiryData: true,
  outstandingAmount: true,
  feeAmount: true,
  totalDue: true,
  status: true,
  expiresAt: true,
  createdAt: true,
  updatedAt: true,
  biller: {
    select: {
      id: true,
      code: true,
      name: true,
      category: true,
      protocol: true,
      status: true,
    },
  },
} as const;

type BillInquiryRow = Prisma.BillInquiryGetPayload<{
  select: typeof BILL_INQUIRY_SELECT;
}>;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function generateInquiryReference(billerCode: string): string {
  const suffix = randomBytes(6).toString('hex').toUpperCase();
  const compactCode = billerCode.replace(/[^A-Z0-9]/g, '').slice(0, 8);
  return `INQ-${compactCode}-${Date.now()}-${suffix}`;
}

function resolveDefaultInquiryTtlSeconds(): number {
  const raw = process.env.BILL_INQUIRY_TTL_SECONDS;
  if (typeof raw === 'string' && raw.trim().length > 0) {
    const parsed = Number(raw.trim());
    if (Number.isInteger(parsed) && parsed >= 30 && parsed <= 86_400) {
      return parsed;
    }
  }
  return DEFAULT_INQUIRY_TTL_SECONDS;
}

function resolveExpiresAt(
  rawData: Record<string, unknown>,
  now: Date,
): Date {
  if (typeof rawData.expiresAt === 'string') {
    const candidate = new Date(rawData.expiresAt);
    if (!Number.isNaN(candidate.getTime()) && candidate.getTime() > now.getTime()) {
      return candidate;
    }
  }
  return new Date(now.getTime() + resolveDefaultInquiryTtlSeconds() * 1000);
}

/**
 * Bill Inquiry domain service (FR-08, US-11, US-12, APR-07, UC-01, UC-02).
 *
 * Group 2 — Biller Management (Owner: Ahmed).
 * Primary model: `bill_inquiries`.
 *
 * Enforces the approved mandatory relationship (`APR-07`):
 * - Every `BillInquiry` references a required existing `Biller` (`billerId NOT NULL`).
 * - A `Biller` may have one or more `BillInquiry` records.
 *
 * Exports public read and payment-validation contracts for Osama's `PaymentsModule`
 * without creating Payment, Wallet, or Ledger records.
 */
@Injectable()
export class BillInquiriesService {
  private readonly logger = new Logger(BillInquiriesService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly billersService: BillersService,
    private readonly schemaValidationService: BillerSchemaValidationService,
    private readonly adapterFactory: BillerAdapterFactory,
    private readonly feesService: FeesService,
  ) {}

  /**
   * Executes a live bill inquiry for a `CUSTOMER` or `AGENT` (FR-08, US-11, US-12, APR-07).
   *
   * 1. Validates requester role (`CUSTOMER` or `AGENT`).
   * 2. Verifies target `Biller` exists (`404`) and is `ACTIVE` (`422 BILLER_DISABLED`).
   * 3. Validates `parameters` against the biller's persisted `BillerServiceSchema[]`.
   * 4. Dispatches inquiry through the resolved concrete `BillerAdapter`.
   *    On provider error/timeout, records a `FAILED` `BillInquiry` row linked to the
   *    biller and surfaces the sanitized error.
   * 5. Calculates fee preview via `FeesService.calculateFeeBreakdown` (with a safe
   *    temporary bridge if `FeesModule` still throws `NotImplementedException`).
   * 6. Persists the `ACTIVE` `BillInquiry` with exact `DECIMAL(18, 2)` totals.
   */
  async inquireBill(
    requester: AuthenticatedUser,
    dto: CreateBillInquiryDto,
  ): Promise<BillInquiryResponseDto> {
    if (
      requester.role !== UserRole.CUSTOMER &&
      requester.role !== UserRole.AGENT
    ) {
      throw new DomainException(
        DomainErrorCode.FORBIDDEN,
        'Only customers and agents may execute bill inquiries',
        HttpStatus.FORBIDDEN,
      );
    }

    const billerId = BigInt(dto.billerId);
    const billReference = dto.billReference.trim();
    if (billReference.length === 0) {
      throw new DomainException(
        DomainErrorCode.VALIDATION_ERROR,
        'billReference must not be blank',
        HttpStatus.BAD_REQUEST,
      );
    }

    const biller = await this.billersService.getActiveBillerOrThrow(billerId);
    const validatedParameters =
      this.schemaValidationService.validateInquiryParameters(
        biller.serviceSchemas,
        dto.parameters,
      );

    const adapter = this.adapterFactory.resolveAdapter({
      code: biller.code,
      protocol: biller.protocol,
    });

    const inquiryReference = generateInquiryReference(biller.code);
    const now = new Date();

    let adapterResult: BillerInquiryResult;
    try {
      adapterResult = await adapter.inquireBill(billReference, {
        billerCode: biller.code,
        protocol: biller.protocol,
        endpointConfig: biller.endpointConfig,
        parameters: validatedParameters,
      });
    } catch (error) {
      const failureException =
        error instanceof BillerIntegrationException
          ? error
          : new BillerIntegrationException(
              BillerIntegrationErrorCode.BILLER_UNAVAILABLE,
              `Failed to query biller "${biller.code}"`,
              HttpStatus.BAD_GATEWAY,
            );

      await this.prisma.billInquiry.create({
        data: {
          billerId: biller.id,
          requestedByUserId: requester.userId,
          inquiryReference,
          billReference,
          inquiryData: {
            parameters: validatedParameters,
            failureCode: failureException.code,
            failureReason: failureException.message,
          } as Prisma.InputJsonValue,
          outstandingAmount: new Prisma.Decimal('0.00'),
          feeAmount: new Prisma.Decimal('0.00'),
          totalDue: new Prisma.Decimal('0.00'),
          status: BillInquiryStatus.FAILED,
          expiresAt: now,
        },
      });

      throw failureException;
    }

    const outstandingAmount = toMoneyString(adapterResult.outstandingAmount);
    const isAgentAssisted = requester.role === UserRole.AGENT;
    const feeResult = await this.resolveFeePreview(
      biller.id,
      outstandingAmount,
      isAgentAssisted,
    );

    const totalDue = sumMoneyAmounts(outstandingAmount, feeResult.serviceFee);
    const expiresAt = resolveExpiresAt(adapterResult.rawData, now);

    const inquiryData: Record<string, unknown> = {
      parameters: validatedParameters,
      providerData: adapterResult.rawData,
      promoApplied: feeResult.promoApplied,
      feePreviewSource: feeResult.source,
    };

    const created = await this.prisma.billInquiry.create({
      data: {
        billerId: biller.id,
        requestedByUserId: requester.userId,
        inquiryReference,
        billReference: adapterResult.billReference,
        inquiryData: inquiryData as Prisma.InputJsonValue,
        outstandingAmount: new Prisma.Decimal(outstandingAmount),
        feeAmount: new Prisma.Decimal(feeResult.serviceFee),
        totalDue: new Prisma.Decimal(totalDue),
        status: BillInquiryStatus.ACTIVE,
        expiresAt,
      },
      select: BILL_INQUIRY_SELECT,
    });

    return this.toResponseDto(created, now);
  }

  /**
   * Lists the authenticated customer or agent's own bill inquiries (paginated).
   */
  async listMyInquiries(
    requester: AuthenticatedUser,
    query: ListBillInquiriesQueryDto,
  ): Promise<PaginatedResult<BillInquiryResponseDto>> {
    const where: Prisma.BillInquiryWhereInput = {
      requestedByUserId: requester.userId,
      ...(query.billerId ? { billerId: BigInt(query.billerId) } : {}),
      ...(query.status ? { status: query.status } : {}),
    };

    const skip = (query.page - 1) * query.limit;
    const [rows, totalItems] = await Promise.all([
      this.prisma.billInquiry.findMany({
        where,
        select: BILL_INQUIRY_SELECT,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip,
        take: query.limit,
      }),
      this.prisma.billInquiry.count({ where }),
    ]);

    const now = new Date();
    return buildPaginatedResult(
      rows.map((row) => this.toResponseDto(row, now)),
      totalItems,
      query.page,
      query.limit,
    );
  }

  /**
   * Retrieves an inquiry by BigInt ID with strict ownership checks:
   * - `CUSTOMER` / `AGENT`: own inquiries only (`403 FORBIDDEN` otherwise).
   * - `SUPPORT` / `ADMIN`: any inquiry.
   */
  async getInquiryByIdForRequester(
    inquiryId: bigint,
    requester: AuthenticatedUser,
  ): Promise<BillInquiryResponseDto> {
    const row = await this.prisma.billInquiry.findUnique({
      where: { id: inquiryId },
      select: BILL_INQUIRY_SELECT,
    });

    if (!row) {
      throw new DomainException(
        DomainErrorCode.RESOURCE_NOT_FOUND,
        `Bill inquiry ${inquiryId.toString()} was not found`,
        HttpStatus.NOT_FOUND,
      );
    }

    this.assertRequesterCanReadInquiry(row, requester);
    return this.toResponseDto(row, new Date());
  }

  /**
   * Retrieves an inquiry by `inquiryReference` with strict ownership checks.
   */
  async getInquiryByReferenceForRequester(
    inquiryReference: string,
    requester: AuthenticatedUser,
  ): Promise<BillInquiryResponseDto> {
    const normalizedRef = inquiryReference.trim();
    const row = await this.prisma.billInquiry.findUnique({
      where: { inquiryReference: normalizedRef },
      select: BILL_INQUIRY_SELECT,
    });

    if (!row) {
      throw new DomainException(
        DomainErrorCode.RESOURCE_NOT_FOUND,
        `Bill inquiry "${normalizedRef}" was not found`,
        HttpStatus.NOT_FOUND,
      );
    }

    this.assertRequesterCanReadInquiry(row, requester);
    return this.toResponseDto(row, new Date());
  }

  /**
   * Cross-module lookup by unique `inquiryReference` (MODULE_CONTRACTS.md).
   */
  async findByReference(
    inquiryReference: string,
    tx?: PrismaTransactionClient,
  ): Promise<BillInquiryResponseDto | null> {
    const normalizedRef = inquiryReference.trim();
    if (!normalizedRef) {
      return null;
    }

    const db = tx ?? this.prisma;
    const row = await db.billInquiry.findUnique({
      where: { inquiryReference: normalizedRef },
      select: BILL_INQUIRY_SELECT,
    });
    return row ? this.toResponseDto(row, new Date()) : null;
  }

  /**
   * Cross-module lookup by BigInt ID for Payment Processing.
   */
  async findById(
    inquiryId: bigint,
    tx?: PrismaTransactionClient,
  ): Promise<BillInquiryResponseDto | null> {
    const db = tx ?? this.prisma;
    const row = await db.billInquiry.findUnique({
      where: { id: inquiryId },
      select: BILL_INQUIRY_SELECT,
    });
    return row ? this.toResponseDto(row, new Date()) : null;
  }

  /**
   * Public contract for Osama's `PaymentsModule`: validates that an inquiry
   * exists, belongs to the initiating user, matches the expected biller (if provided),
   * references an `ACTIVE` biller, and is currently `ACTIVE` and unexpired.
   *
   * Does not create or mutate Payment, Wallet, or Ledger records.
   */
  async validateInquiryForPayment(
    inquiryId: bigint,
    requesterUserId: bigint,
    expectedBillerId?: bigint,
    tx?: PrismaTransactionClient,
    allowedRequesterUserIds?: readonly bigint[],
  ): Promise<PaymentInquiryContextDto> {
    const db = tx ?? this.prisma;
    const row = await db.billInquiry.findUnique({
      where: { id: inquiryId },
      select: BILL_INQUIRY_SELECT,
    });

    if (!row) {
      throw new DomainException(
        DomainErrorCode.RESOURCE_NOT_FOUND,
        `Bill inquiry ${inquiryId.toString()} was not found`,
        HttpStatus.NOT_FOUND,
      );
    }

    const allowedIds =
      allowedRequesterUserIds && allowedRequesterUserIds.length > 0
        ? allowedRequesterUserIds
        : [requesterUserId];
    if (!allowedIds.includes(row.requestedByUserId)) {
      throw new DomainException(
        DomainErrorCode.FORBIDDEN,
        'Bill inquiry does not belong to the initiating user',
        HttpStatus.FORBIDDEN,
      );
    }

    if (expectedBillerId !== undefined && row.billerId !== expectedBillerId) {
      throw new DomainException(
        DomainErrorCode.VALIDATION_ERROR,
        'Bill inquiry does not match the specified biller',
        HttpStatus.BAD_REQUEST,
      );
    }

    if (row.biller.status !== BillerStatus.ACTIVE) {
      throw new DomainException(
        DomainErrorCode.BILLER_DISABLED,
        `Biller "${row.biller.code}" is currently disabled and cannot accept payments`,
        HttpStatus.UNPROCESSABLE_ENTITY,
      );
    }

    const now = new Date();
    if (
      row.status === BillInquiryStatus.ACTIVE &&
      row.expiresAt.getTime() <= now.getTime()
    ) {
      await db.billInquiry.updateMany({
        where: {
          id: inquiryId,
          status: BillInquiryStatus.ACTIVE,
        },
        data: { status: BillInquiryStatus.EXPIRED },
      });

      throw new DomainException(
        DomainErrorCode.INVALID_STATE_TRANSITION,
        'Bill inquiry has expired and can no longer be used for payment',
        HttpStatus.CONFLICT,
      );
    }

    if (row.status !== BillInquiryStatus.ACTIVE) {
      throw new DomainException(
        DomainErrorCode.INVALID_STATE_TRANSITION,
        `Bill inquiry in status ${row.status} cannot be used for payment`,
        HttpStatus.CONFLICT,
      );
    }

    return {
      inquiryId: row.id,
      inquiryReference: row.inquiryReference,
      billerId: row.billerId,
      billerCode: row.biller.code,
      billerName: row.biller.name,
      billerProtocol: row.biller.protocol,
      requestedByUserId: row.requestedByUserId,
      billReference: row.billReference,
      outstandingAmount: toMoneyString(row.outstandingAmount),
      feeAmount: toMoneyString(row.feeAmount),
      totalDue: toMoneyString(row.totalDue),
      status: row.status,
      expiresAt: row.expiresAt,
    };
  }

  /**
   * Public contract for Osama's `PaymentsModule`: atomically transitions an
   * `ACTIVE`, unexpired `BillInquiry` to `CONSUMED` inside the caller's ACID
   * transaction so a single inquiry can never be consumed by two payments.
   */
  async markInquiryConsumed(
    inquiryId: bigint,
    tx?: PrismaTransactionClient,
  ): Promise<void> {
    const db = tx ?? this.prisma;
    const now = new Date();

    const updated = await db.billInquiry.updateMany({
      where: {
        id: inquiryId,
        status: BillInquiryStatus.ACTIVE,
        expiresAt: { gt: now },
      },
      data: { status: BillInquiryStatus.CONSUMED },
    });

    if (updated.count === 0) {
      const existing = await db.billInquiry.findUnique({
        where: { id: inquiryId },
        select: { status: true, expiresAt: true },
      });

      if (!existing) {
        throw new DomainException(
          DomainErrorCode.RESOURCE_NOT_FOUND,
          `Bill inquiry ${inquiryId.toString()} was not found`,
          HttpStatus.NOT_FOUND,
        );
      }

      if (
        existing.status === BillInquiryStatus.ACTIVE &&
        existing.expiresAt.getTime() <= now.getTime()
      ) {
        await db.billInquiry.updateMany({
          where: { id: inquiryId, status: BillInquiryStatus.ACTIVE },
          data: { status: BillInquiryStatus.EXPIRED },
        });
        throw new DomainException(
          DomainErrorCode.INVALID_STATE_TRANSITION,
          'Bill inquiry has expired and cannot be consumed',
          HttpStatus.CONFLICT,
        );
      }

      throw new DomainException(
        DomainErrorCode.INVALID_STATE_TRANSITION,
        `Bill inquiry in status ${existing.status} cannot transition to CONSUMED`,
        HttpStatus.CONFLICT,
      );
    }
  }

  private assertRequesterCanReadInquiry(
    row: Pick<BillInquiryRow, 'requestedByUserId'>,
    requester: AuthenticatedUser,
  ): void {
    if (
      requester.role === UserRole.ADMIN ||
      requester.role === UserRole.SUPPORT
    ) {
      return;
    }

    if (row.requestedByUserId !== requester.userId) {
      throw new DomainException(
        DomainErrorCode.FORBIDDEN,
        'You do not have permission to access another user bill inquiry',
        HttpStatus.FORBIDDEN,
      );
    }
  }

  /**
   * Delegates fee calculation to Mohammed's `FeesService.calculateFeeBreakdown`.
   *
   * Temporary integration bridge: if `FeesService` still throws
   * `NotImplementedException` (Group 3 unmerged foundation scaffold), logs a
   * warning and uses `0.00` while tagging `PENDING_FEES_MODULE` so inquiry flows
   * remain operational without duplicating `FeesModule` business logic. Any real
   * error from `FeesService` is always re-thrown.
   */
  private async resolveFeePreview(
    billerId: bigint,
    outstandingAmount: DecimalAmountString,
    isAgentAssisted: boolean,
  ): Promise<{
    serviceFee: DecimalAmountString;
    promoApplied: boolean;
    source: 'FEES_SERVICE' | 'PENDING_FEES_MODULE';
  }> {
    if (new Prisma.Decimal(outstandingAmount).eq(0)) {
      return {
        serviceFee: '0.00',
        promoApplied: false,
        source: 'FEES_SERVICE',
      };
    }

    try {
      const breakdown = await this.feesService.calculateFeeBreakdown(
        billerId,
        outstandingAmount,
        isAgentAssisted,
      );
      const serviceFee = toMoneyString(breakdown.serviceFee);
      if (new Prisma.Decimal(serviceFee).lt(0)) {
        throw new DomainException(
          DomainErrorCode.INTERNAL_ERROR,
          'Calculated service fee must not be negative',
          HttpStatus.INTERNAL_SERVER_ERROR,
        );
      }
      return {
        serviceFee,
        promoApplied: Boolean(breakdown.promoApplied),
        source: 'FEES_SERVICE',
      };
    } catch (error) {
      if (error instanceof NotImplementedException) {
        this.logger.warn(
          `FeesService.calculateFeeBreakdown is not yet implemented; recording 0.00 EGP placeholder fee for biller #${billerId.toString()}`,
        );
        return {
          serviceFee: '0.00',
          promoApplied: false,
          source: 'PENDING_FEES_MODULE',
        };
      }
      throw error;
    }
  }

  private toResponseDto(row: BillInquiryRow, now: Date): BillInquiryResponseDto {
    const effectiveStatus =
      row.status === BillInquiryStatus.ACTIVE &&
      row.expiresAt.getTime() <= now.getTime()
        ? BillInquiryStatus.EXPIRED
        : row.status;

    return {
      id: row.id,
      billerId: row.billerId,
      requestedByUserId: row.requestedByUserId,
      inquiryReference: row.inquiryReference,
      billReference: row.billReference,
      inquiryData: isPlainObject(row.inquiryData) ? row.inquiryData : {},
      outstandingAmount: toMoneyString(row.outstandingAmount),
      feeAmount: toMoneyString(row.feeAmount),
      totalDue: toMoneyString(row.totalDue),
      status: effectiveStatus,
      expiresAt: row.expiresAt,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
      biller: {
        id: row.biller.id,
        code: row.biller.code,
        name: row.biller.name,
        category: row.biller.category,
        protocol: row.biller.protocol,
        status: row.biller.status,
      },
    };
  }
}
