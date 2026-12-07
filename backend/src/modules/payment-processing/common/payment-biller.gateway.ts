import { HttpStatus, Inject, Injectable, Optional } from '@nestjs/common';
import type {
  BillerProtocol,
  BillerStatus,
  BillInquiryStatus,
} from '../../../common/enums/domain.enums.js';
import {
  DomainErrorCode,
  DomainException,
} from '../../../common/exceptions/domain.exception.js';
import type { DecimalAmountString } from '../../../common/types/shared-contracts.interface.js';
import { toMoneyString } from '../../../common/utils/serialization.util.js';
import { PrismaService } from '../../../prisma/prisma.service.js';
import type { PrismaTransactionClient } from '../../../prisma/prisma.types.js';
import type {
  BillerAdapter,
  BillerPaymentExecutionRequest,
  BillerPaymentResponse,
} from '../../biller-management/billers/interfaces/biller-adapter.interface.js';

export const PAYMENT_BILLER_GATEWAY = Symbol('PAYMENT_BILLER_GATEWAY');
export const PAYMENT_BILLER_ADAPTERS = Symbol('PAYMENT_BILLER_ADAPTERS');

export interface PaymentBillerContext {
  readonly id: bigint;
  readonly code: string;
  readonly name: string;
  readonly category: string;
  readonly protocol: BillerProtocol;
  readonly status: BillerStatus;
  readonly endpointConfig: Record<string, unknown>;
}

export interface PaymentBillInquiryContext {
  readonly id: bigint;
  readonly billerId: bigint;
  readonly requestedByUserId: bigint;
  readonly inquiryReference: string;
  readonly billReference: string;
  readonly outstandingAmount: DecimalAmountString;
  readonly feeAmount: DecimalAmountString;
  readonly totalDue: DecimalAmountString;
  readonly status: BillInquiryStatus;
  readonly expiresAt: Date;
}

/**
 * Hexagonal port consumed by Group 4 (Payment Processing) to access Group 2
 * (Biller Management — Ahmed) without importing private files or mutating
 * Biller-owned tables.
 *
 * Missing cross-module contracts tracked for team alignment:
 * - `BillersService.findById(billerId)` / `BillersService.resolveAdapter(code)`
 * - `BillInquiriesService.findById(billInquiryId)`
 */
export interface PaymentBillerGateway {
  getBillerById(
    billerId: bigint,
    tx?: PrismaTransactionClient,
  ): Promise<PaymentBillerContext | null>;

  getBillerByCode(
    billerCode: string,
    tx?: PrismaTransactionClient,
  ): Promise<PaymentBillerContext | null>;

  getBillInquiryById(
    billInquiryId: bigint,
    tx?: PrismaTransactionClient,
  ): Promise<PaymentBillInquiryContext | null>;

  executePayment(
    biller: PaymentBillerContext,
    request: BillerPaymentExecutionRequest,
  ): Promise<BillerPaymentResponse>;

  queryPaymentStatus(
    biller: PaymentBillerContext,
    paymentReference: string,
  ): Promise<BillerPaymentResponse>;

  notifyCancellation(
    biller: PaymentBillerContext,
    paymentReference: string,
  ): Promise<boolean>;
}

function asConfigRecord(value: unknown): Record<string, unknown> {
  if (typeof value === 'object' && value !== null && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  return {};
}

@Injectable()
export class DefaultPaymentBillerGateway implements PaymentBillerGateway {
  constructor(
    private readonly prisma: PrismaService,
    @Optional()
    @Inject(PAYMENT_BILLER_ADAPTERS)
    private readonly adapters: readonly BillerAdapter[] = [],
  ) {}

  async getBillerById(
    billerId: bigint,
    tx?: PrismaTransactionClient,
  ): Promise<PaymentBillerContext | null> {
    const db = tx ?? this.prisma;
    const row = await db.biller.findUnique({
      where: { id: billerId },
      select: {
        id: true,
        code: true,
        name: true,
        category: true,
        protocol: true,
        status: true,
        endpointConfig: true,
      },
    });
    if (!row) {
      return null;
    }

    return {
      id: row.id,
      code: row.code,
      name: row.name,
      category: row.category,
      protocol: row.protocol,
      status: row.status,
      endpointConfig: asConfigRecord(row.endpointConfig),
    };
  }

  async getBillerByCode(
    billerCode: string,
    tx?: PrismaTransactionClient,
  ): Promise<PaymentBillerContext | null> {
    const db = tx ?? this.prisma;
    const row = await db.biller.findUnique({
      where: { code: billerCode.trim() },
      select: {
        id: true,
        code: true,
        name: true,
        category: true,
        protocol: true,
        status: true,
        endpointConfig: true,
      },
    });
    if (!row) {
      return null;
    }

    return {
      id: row.id,
      code: row.code,
      name: row.name,
      category: row.category,
      protocol: row.protocol,
      status: row.status,
      endpointConfig: asConfigRecord(row.endpointConfig),
    };
  }

  async getBillInquiryById(
    billInquiryId: bigint,
    tx?: PrismaTransactionClient,
  ): Promise<PaymentBillInquiryContext | null> {
    const db = tx ?? this.prisma;
    const row = await db.billInquiry.findUnique({
      where: { id: billInquiryId },
      select: {
        id: true,
        billerId: true,
        requestedByUserId: true,
        inquiryReference: true,
        billReference: true,
        outstandingAmount: true,
        feeAmount: true,
        totalDue: true,
        status: true,
        expiresAt: true,
      },
    });
    if (!row) {
      return null;
    }

    return {
      id: row.id,
      billerId: row.billerId,
      requestedByUserId: row.requestedByUserId,
      inquiryReference: row.inquiryReference,
      billReference: row.billReference,
      outstandingAmount: toMoneyString(row.outstandingAmount),
      feeAmount: toMoneyString(row.feeAmount),
      totalDue: toMoneyString(row.totalDue),
      status: row.status,
      expiresAt: row.expiresAt,
    };
  }

  private resolveAdapter(billerCode: string): BillerAdapter {
    const adapter = this.adapters.find((candidate) =>
      candidate.supports(billerCode),
    );
    if (!adapter) {
      throw new DomainException(
        DomainErrorCode.INTERNAL_ERROR,
        `No BillerAdapter implementation is registered for biller "${billerCode}"`,
        HttpStatus.SERVICE_UNAVAILABLE,
      );
    }
    return adapter;
  }

  executePayment(
    biller: PaymentBillerContext,
    request: BillerPaymentExecutionRequest,
  ): Promise<BillerPaymentResponse> {
    return this.resolveAdapter(biller.code).executePayment(request);
  }

  queryPaymentStatus(
    biller: PaymentBillerContext,
    paymentReference: string,
  ): Promise<BillerPaymentResponse> {
    return this.resolveAdapter(biller.code).queryPaymentStatus(
      paymentReference,
    );
  }

  notifyCancellation(
    biller: PaymentBillerContext,
    paymentReference: string,
  ): Promise<boolean> {
    return this.resolveAdapter(biller.code).notifyCancellation(
      paymentReference,
    );
  }
}
