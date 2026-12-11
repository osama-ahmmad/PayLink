import { HttpStatus } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import { vi } from 'vitest';
import {
  BillerProtocol,
  BillerStatus,
  BillInquiryStatus,
} from '../../../common/enums/domain.enums.js';
import type { PrismaTransactionClient } from '../../../prisma/prisma.types.js';
import type { BillInquiriesService } from '../../biller-management/bill-inquiries/bill-inquiries.service.js';
import { AquaCoAdapter } from '../../biller-management/billers/adapters/aquaco.adapter.js';
import { BillerAdapterFactory } from '../../biller-management/billers/adapters/biller-adapter.factory.js';
import { ElectroCoAdapter } from '../../biller-management/billers/adapters/electroco.adapter.js';
import { NetCoAdapter } from '../../biller-management/billers/adapters/netco.adapter.js';
import { TopUpNetAdapter } from '../../biller-management/billers/adapters/topupnet.adapter.js';
import type { BillersService } from '../../biller-management/billers/billers.service.js';
import type { FeesService } from '../../wallet-financial/fees/fees.service.js';
import type { LedgerService } from '../../wallet-financial/ledger/ledger.service.js';
import {
  DefaultPaymentBillerGateway,
  type PaymentBillerContext,
} from './payment-biller.gateway.js';
import {
  BILLER_CALLBACK_SIGNATURE_HEADER,
  computeBillerCallbackSignature,
  DefaultPaymentCallbackSignatureVerifier,
} from './payment-callback-signature.verifier.js';
import { DefaultPaymentFinancialGateway } from './payment-financial.gateway.js';

describe('Core Integration Gateways & Callback Verifier (DEF-01, DEF-02, DEF-07)', () => {
  describe('DEF-01 — DefaultPaymentFinancialGateway delegates to LedgerService & FeesService', () => {
    const fakeTx = {} as PrismaTransactionClient;

    function createGateway() {
      const feesService = {
        calculateFeeBreakdown: vi.fn().mockResolvedValue({
          billAmount: '350.00',
          serviceFee: '2.50',
          agentCommission: '1.00',
          totalAmount: '352.50',
          promoApplied: false,
        }),
      };

      const ledgerService = {
        computeWalletBalance: vi.fn().mockResolvedValue({
          walletId: 10n,
          currency: 'EGP',
          availableBalance: '1000.00',
          heldBalance: '0.00',
        }),
        lockWalletsForUpdate: vi.fn().mockResolvedValue(undefined),
        holdFundsForPayment: vi.fn().mockResolvedValue({
          journal: { referenceNumber: 'HOLD-PAY-100' },
          walletBalance: {
            walletId: 10n,
            currency: 'EGP',
            availableBalance: '647.50',
            heldBalance: '352.50',
          },
          idempotentReplay: false,
        }),
        settlePaymentHold: vi.fn().mockResolvedValue({
          settlementJournal: { referenceNumber: 'SETTLE-PAY-100' },
          commissionJournal: { referenceNumber: 'COMM-PAY-100' },
          payerWalletBalance: {
            walletId: 10n,
            currency: 'EGP',
            availableBalance: '647.50',
            heldBalance: '0.00',
          },
          agentWalletBalance: null,
          idempotentReplay: false,
        }),
        releasePaymentHold: vi.fn().mockResolvedValue({
          journal: { referenceNumber: 'RELEASE-PAY-100' },
          walletBalance: {
            walletId: 10n,
            currency: 'EGP',
            availableBalance: '1000.00',
            heldBalance: '0.00',
          },
          idempotentReplay: false,
        }),
        postCompletedPaymentRefund: vi.fn().mockResolvedValue({
          journal: { referenceNumber: 'REFUND-PAY-100' },
          walletBalance: {
            walletId: 10n,
            currency: 'EGP',
            availableBalance: '997.50',
            heldBalance: '0.00',
          },
          idempotentReplay: false,
        }),
      };

      const gateway = new DefaultPaymentFinancialGateway(
        feesService as unknown as FeesService,
        ledgerService as unknown as LedgerService,
      );

      return { gateway, feesService, ledgerService };
    }

    it('delegates lockWalletsForUpdate, holdFunds, settleHold, releaseHold, and postCompletedPaymentRefund with caller tx', async () => {
      const { gateway, ledgerService } = createGateway();

      await gateway.lockWalletsForUpdate([10n], fakeTx);
      expect(ledgerService.lockWalletsForUpdate).toHaveBeenCalledWith(
        [10n],
        fakeTx,
      );

      const holdRes = await gateway.holdFunds(
        {
          paymentId: 100n,
          paymentReference: 'PAY-100',
          idempotencyKey: 'idem-100',
          payerWalletId: 10n,
          totalAmount: '352.50',
        },
        fakeTx,
      );
      expect(holdRes).toEqual({ journalReference: 'HOLD-PAY-100' });
      expect(ledgerService.holdFundsForPayment).toHaveBeenCalledWith(
        expect.objectContaining({
          paymentId: 100n,
          payerWalletId: 10n,
          totalAmount: '352.50',
          referenceNumber: 'HOLD-PAY-100',
        }),
        fakeTx,
      );

      const settleRes = await gateway.settleHold(
        {
          paymentId: 100n,
          paymentReference: 'PAY-100',
          payerWalletId: 10n,
          agentWalletId: 20n,
          billerId: 1n,
          billAmount: '350.00',
          serviceFee: '2.50',
          agentCommission: '1.00',
          totalAmount: '352.50',
        },
        fakeTx,
      );
      expect(settleRes).toEqual({ journalReference: 'SETTLE-PAY-100' });
      expect(ledgerService.settlePaymentHold).toHaveBeenCalledWith(
        expect.objectContaining({
          paymentId: 100n,
          payerWalletId: 10n,
          agentWalletId: 20n,
          billAmount: '350.00',
          serviceFee: '2.50',
          agentCommission: '1.00',
          referenceNumber: 'SETTLE-PAY-100',
          commissionReferenceNumber: 'COMM-PAY-100',
        }),
        fakeTx,
      );

      const releaseRes = await gateway.releaseHold(
        {
          paymentId: 100n,
          paymentReference: 'PAY-100',
          payerWalletId: 10n,
          totalAmount: '352.50',
          reason: 'Biller refused',
        },
        fakeTx,
      );
      expect(releaseRes).toEqual({ journalReference: 'RELEASE-PAY-100' });
      expect(ledgerService.releasePaymentHold).toHaveBeenCalledWith(
        expect.objectContaining({
          paymentId: 100n,
          payerWalletId: 10n,
          totalAmount: '352.50',
          referenceNumber: 'RELEASE-PAY-100',
          reason: 'Biller refused',
        }),
        fakeTx,
      );

      const refundRes = await gateway.postCompletedPaymentRefund(
        {
          refundTransactionId: 55n,
          paymentId: 100n,
          paymentReference: 'PAY-100',
          payerWalletId: 10n,
          refundAmount: '350.00',
          retainedServiceFee: '2.50',
          retainedAgentCommission: '1.00',
          reason: 'Approved dispute',
        },
        fakeTx,
      );
      expect(refundRes).toEqual({ journalReference: 'REFUND-PAY-100' });
      expect(ledgerService.postCompletedPaymentRefund).toHaveBeenCalledWith(
        expect.objectContaining({
          refundTransactionId: 55n,
          recipientWalletId: 10n,
          refundAmount: '350.00',
          referenceNumber: 'REFUND-PAY-100',
          reason: 'Approved dispute',
        }),
        fakeTx,
      );
    });
  });

  describe('DEF-02 — DefaultPaymentBillerGateway resolves via BillerAdapterFactory and passes BillerAdapterRequestContext', () => {
    it('delegates lookups to BillersService/BillInquiriesService and passes endpointConfig context to resolved adapters', async () => {
      const now = new Date();
      const billerContext: PaymentBillerContext = {
        id: 1n,
        code: 'CUSTOM_POWER',
        name: 'Custom Power Utility',
        category: 'ELECTRICITY',
        protocol: BillerProtocol.REST_SYNC,
        status: BillerStatus.ACTIVE,
        endpointConfig: { mode: 'MOCK', mockBehavior: 'SUCCESS' },
      };

      const billersService = {
        findById: vi.fn().mockResolvedValue({
          ...billerContext,
          serviceSchemas: [],
        }),
        findByCode: vi.fn().mockResolvedValue({
          ...billerContext,
          serviceSchemas: [],
        }),
      };

      const billInquiriesService = {
        findById: vi.fn().mockResolvedValue({
          id: 42n,
          billerId: 1n,
          requestedByUserId: 10n,
          inquiryReference: 'INQ-42',
          billReference: 'MTR-42',
          outstandingAmount: '350.00',
          feeAmount: '2.50',
          totalDue: '352.50',
          status: BillInquiryStatus.ACTIVE,
          expiresAt: new Date(now.getTime() + 60_000),
        }),
        validateInquiryForPayment: vi.fn().mockResolvedValue({
          inquiryId: 42n,
          billerId: 1n,
          requestedByUserId: 10n,
          inquiryReference: 'INQ-42',
          billReference: 'MTR-42',
          outstandingAmount: '350.00',
          feeAmount: '2.50',
          totalDue: '352.50',
          status: BillInquiryStatus.ACTIVE,
          expiresAt: new Date(now.getTime() + 60_000),
        }),
        markInquiryConsumed: vi.fn().mockResolvedValue(undefined),
      };

      const factory = new BillerAdapterFactory(
        new ElectroCoAdapter(),
        new AquaCoAdapter(),
        new TopUpNetAdapter(),
        new NetCoAdapter(),
      );

      const gateway = new DefaultPaymentBillerGateway(
        billersService as unknown as BillersService,
        billInquiriesService as unknown as BillInquiriesService,
        factory,
      );

      // Resolves protocol-matched ElectroCoAdapter even for a newly configured biller code
      // and passes endpointConfig ({ mode: 'MOCK' }) so executePayment succeeds without HTTP.
      const payRes = await gateway.executePayment(billerContext, {
        paymentReference: 'PAY-CUSTOM-1',
        billReference: 'MTR-42',
        billAmount: '350.00',
        idempotencyKey: 'idem-custom-1',
      });
      expect(payRes.outcome).toBe('PAID');
      expect(payRes.externalTransactionReference).toContain('PAY-CUSTOM-1');

      const queryRes = await gateway.queryPaymentStatus(
        billerContext,
        'PAY-CUSTOM-1',
      );
      expect(queryRes.outcome).toBe('PAID');

      const cancelRes = await gateway.notifyCancellation(
        billerContext,
        'PAY-CUSTOM-1',
      );
      expect(cancelRes).toBe(true);

      const fakeTx = {} as PrismaTransactionClient;
      await gateway.markInquiryConsumed(42n, fakeTx);
      expect(billInquiriesService.markInquiryConsumed).toHaveBeenCalledWith(
        42n,
        fakeTx,
      );
    });
  });

  describe('DEF-07 — DefaultPaymentCallbackSignatureVerifier enforces server-side HMAC-SHA256', () => {
    const topupBiller: PaymentBillerContext = {
      id: 3n,
      code: 'TOPUPNET',
      name: 'TopUpNet',
      category: 'MOBILE',
      protocol: BillerProtocol.REST_ASYNC,
      status: BillerStatus.ACTIVE,
      endpointConfig: {},
    };

    const dto = {
      billerCode: 'TOPUPNET',
      externalEventId: 'evt-hmac-001',
      externalTransactionReference: 'TOPUP-TX-1',
      eventType: 'success',
      payload: { billAmount: '100.00', nested: { b: 2, a: 1 } },
      signatureValid: true, // Client-supplied boolean must NEVER be trusted
    };

    function createVerifier(envMap: Record<string, string | undefined>) {
      const configService = {
        get: vi.fn((key: string) => envMap[key]),
      };
      return new DefaultPaymentCallbackSignatureVerifier(
        configService as unknown as ConfigService,
      );
    }

    it('accepts valid HMAC-SHA256 hex digest (raw or sha256= prefixed) and is independent of JSON key order', () => {
      const secret = 'topupnet_super_secret_key_2026';
      const verifier = createVerifier({
        BILLER_CALLBACK_SECRET_TOPUPNET: secret,
      });

      const sig = computeBillerCallbackSignature(
        {
          billerCode: 'TOPUPNET',
          externalEventId: dto.externalEventId,
          externalTransactionReference: dto.externalTransactionReference,
          eventType: dto.eventType,
          // Keys in reverse order to verify canonicalization
          payload: { nested: { a: 1, b: 2 }, billAmount: '100.00' },
        },
        secret,
      );

      expect(
        verifier.verify({
          biller: topupBiller,
          dto,
          headers: { [BILLER_CALLBACK_SIGNATURE_HEADER]: sig },
        }),
      ).toBe(true);

      expect(
        verifier.verify({
          biller: topupBiller,
          dto,
          headers: { 'X-Biller-Signature': `sha256=${sig.toUpperCase()}` },
        }),
      ).toBe(true);
    });

    it('rejects missing/malformed/wrong signatures, altered payloads, wrong provider secret, and missing server secret even if body has signatureValid: true', () => {
      const secret = 'topupnet_super_secret_key_2026';
      const verifier = createVerifier({
        BILLER_CALLBACK_SECRET_TOPUPNET: secret,
      });

      const validSig = computeBillerCallbackSignature(dto, secret);

      // Missing header with signatureValid: true in body -> REJECTED
      expect(verifier.verify({ biller: topupBiller, dto, headers: {} })).toBe(
        false,
      );

      // Malformed header -> REJECTED
      expect(
        verifier.verify({
          biller: topupBiller,
          dto,
          headers: { 'x-biller-signature': 'not-a-hex-digest' },
        }),
      ).toBe(false);

      // Altered payload -> REJECTED
      expect(
        verifier.verify({
          biller: topupBiller,
          dto: { ...dto, payload: { billAmount: '999.00' } },
          headers: { 'x-biller-signature': validSig },
        }),
      ).toBe(false);

      // Signed with wrong secret -> REJECTED
      const wrongSig = computeBillerCallbackSignature(
        dto,
        'wrong_provider_secret_2026',
      );
      expect(
        verifier.verify({
          biller: topupBiller,
          dto,
          headers: { 'x-biller-signature': wrongSig },
        }),
      ).toBe(false);

      // Missing configured secret -> FAILS CLOSED
      const prevFallback = process.env.BILLER_CALLBACK_SECRET;
      const prevPerBiller = process.env.BILLER_CALLBACK_SECRET_TOPUPNET;
      delete process.env.BILLER_CALLBACK_SECRET;
      delete process.env.BILLER_CALLBACK_SECRET_TOPUPNET;
      try {
        const unconfiguredVerifier = createVerifier({});
        expect(
          unconfiguredVerifier.verify({
            biller: topupBiller,
            dto,
            headers: { 'x-biller-signature': validSig },
          }),
        ).toBe(false);
      } finally {
        if (prevFallback !== undefined) {
          process.env.BILLER_CALLBACK_SECRET = prevFallback;
        }
        if (prevPerBiller !== undefined) {
          process.env.BILLER_CALLBACK_SECRET_TOPUPNET = prevPerBiller;
        }
      }
    });

    it('uses HttpStatus enum cleanly for integration context', () => {
      expect(HttpStatus.UNAUTHORIZED).toBe(401);
    });
  });
});
