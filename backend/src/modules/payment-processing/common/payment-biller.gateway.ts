import { Inject, Injectable, Optional } from '@nestjs/common';
import type {
  BillerProtocol,
  BillerStatus,
  BillInquiryStatus,
} from '../../../common/enums/domain.enums.js';
import type { DecimalAmountString } from '../../../common/types/shared-contracts.interface.js';
import type { PrismaTransactionClient } from '../../../prisma/prisma.types.js';
import { BillInquiriesService } from '../../biller-management/bill-inquiries/bill-inquiries.service.js';
import { BillerAdapterFactory } from '../../biller-management/billers/adapters/biller-adapter.factory.js';
import { BillersService } from '../../biller-management/billers/billers.service.js';
import type {
  BillerAdapter,
  BillerAdapterRequestContext,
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
 * (Biller Management — Ahmed) strictly through exported public contracts
 * (`BillersService`, `BillInquiriesService`, `BillerAdapterFactory`).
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

  validateInquiryForPayment?(
    inquiryId: bigint,
    requesterUserId: bigint,
    expectedBillerId?: bigint,
    tx?: PrismaTransactionClient,
    allowedRequesterUserIds?: readonly bigint[],
  ): Promise<PaymentBillInquiryContext>;

  markInquiryConsumed?(
    inquiryId: bigint,
    tx?: PrismaTransactionClient,
  ): Promise<void>;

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

@Injectable()
export class DefaultPaymentBillerGateway implements PaymentBillerGateway {
  constructor(
    private readonly billersService: BillersService,
    private readonly billInquiriesService: BillInquiriesService,
    private readonly adapterFactory: BillerAdapterFactory,
    @Optional()
    @Inject(PAYMENT_BILLER_ADAPTERS)
    private readonly overrideAdapters: readonly BillerAdapter[] = [],
  ) {}

  async getBillerById(
    billerId: bigint,
    tx?: PrismaTransactionClient,
  ): Promise<PaymentBillerContext | null> {
    const biller = await this.billersService.findById(billerId, tx);
    if (!biller) {
      return null;
    }

    return {
      id: biller.id,
      code: biller.code,
      name: biller.name,
      category: biller.category,
      protocol: biller.protocol,
      status: biller.status,
      endpointConfig: biller.endpointConfig,
    };
  }

  async getBillerByCode(
    billerCode: string,
    tx?: PrismaTransactionClient,
  ): Promise<PaymentBillerContext | null> {
    const biller = await this.billersService.findByCode(billerCode, tx);
    if (!biller) {
      return null;
    }

    return {
      id: biller.id,
      code: biller.code,
      name: biller.name,
      category: biller.category,
      protocol: biller.protocol,
      status: biller.status,
      endpointConfig: biller.endpointConfig,
    };
  }

  async getBillInquiryById(
    billInquiryId: bigint,
    tx?: PrismaTransactionClient,
  ): Promise<PaymentBillInquiryContext | null> {
    const inquiry = await this.billInquiriesService.findById(billInquiryId, tx);
    if (!inquiry) {
      return null;
    }

    return {
      id: inquiry.id,
      billerId: inquiry.billerId,
      requestedByUserId: inquiry.requestedByUserId,
      inquiryReference: inquiry.inquiryReference,
      billReference: inquiry.billReference,
      outstandingAmount: inquiry.outstandingAmount,
      feeAmount: inquiry.feeAmount,
      totalDue: inquiry.totalDue,
      status: inquiry.status,
      expiresAt: inquiry.expiresAt,
    };
  }

  async validateInquiryForPayment(
    inquiryId: bigint,
    requesterUserId: bigint,
    expectedBillerId?: bigint,
    tx?: PrismaTransactionClient,
    allowedRequesterUserIds?: readonly bigint[],
  ): Promise<PaymentBillInquiryContext> {
    const validated =
      await this.billInquiriesService.validateInquiryForPayment(
        inquiryId,
        requesterUserId,
        expectedBillerId,
        tx,
        allowedRequesterUserIds,
      );

    return {
      id: validated.inquiryId,
      billerId: validated.billerId,
      requestedByUserId: validated.requestedByUserId,
      inquiryReference: validated.inquiryReference,
      billReference: validated.billReference,
      outstandingAmount: validated.outstandingAmount,
      feeAmount: validated.feeAmount,
      totalDue: validated.totalDue,
      status: validated.status,
      expiresAt: validated.expiresAt,
    };
  }

  markInquiryConsumed(
    inquiryId: bigint,
    tx?: PrismaTransactionClient,
  ): Promise<void> {
    return this.billInquiriesService.markInquiryConsumed(inquiryId, tx);
  }

  private resolveAdapter(biller: PaymentBillerContext): BillerAdapter {
    const override = this.overrideAdapters.find((candidate) =>
      candidate.supports(biller.code),
    );
    if (override) {
      return override;
    }
    return this.adapterFactory.resolveAdapter({
      code: biller.code,
      protocol: biller.protocol,
    });
  }

  private buildAdapterContext(
    biller: PaymentBillerContext,
  ): BillerAdapterRequestContext {
    return {
      billerCode: biller.code,
      protocol: biller.protocol,
      endpointConfig: biller.endpointConfig,
    };
  }

  executePayment(
    biller: PaymentBillerContext,
    request: BillerPaymentExecutionRequest,
  ): Promise<BillerPaymentResponse> {
    return this.resolveAdapter(biller).executePayment(
      request,
      this.buildAdapterContext(biller),
    );
  }

  queryPaymentStatus(
    biller: PaymentBillerContext,
    paymentReference: string,
  ): Promise<BillerPaymentResponse> {
    return this.resolveAdapter(biller).queryPaymentStatus(
      paymentReference,
      this.buildAdapterContext(biller),
    );
  }

  notifyCancellation(
    biller: PaymentBillerContext,
    paymentReference: string,
  ): Promise<boolean> {
    return this.resolveAdapter(biller).notifyCancellation(
      paymentReference,
      this.buildAdapterContext(biller),
    );
  }
}
