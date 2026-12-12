import { HttpStatus } from '@nestjs/common';
import { vi } from 'vitest';
import { BillerProtocol } from '../../../../common/enums/domain.enums.js';
import {
  BillerIntegrationErrorCode,
  BillerIntegrationException,
} from '../../common/biller-integration.exception.js';
import type { BillerHttpTransport } from '../interfaces/biller-adapter.interface.js';
import { AquaCoAdapter } from './aquaco.adapter.js';
import { BillerAdapterFactory } from './biller-adapter.factory.js';
import { ElectroCoAdapter } from './electroco.adapter.js';
import { NetCoAdapter } from './netco.adapter.js';
import { TopUpNetAdapter } from './topupnet.adapter.js';

describe('External Biller Adapters & Factory', () => {
  describe('BillerAdapterFactory', () => {
    const electro = new ElectroCoAdapter();
    const aqua = new AquaCoAdapter();
    const topup = new TopUpNetAdapter();
    const netco = new NetCoAdapter();
    const factory = new BillerAdapterFactory(electro, aqua, topup, netco);

    it('resolves all four documented providers by biller code', () => {
      expect(
        factory.resolveAdapter({
          code: 'ELECTROCO',
          protocol: BillerProtocol.REST_SYNC,
        }),
      ).toBe(electro);
      expect(
        factory.resolveAdapter({
          code: 'aquaco',
          protocol: BillerProtocol.SOAP_XML,
        }),
      ).toBe(aqua);
      expect(
        factory.resolveAdapter({
          code: 'TOPUPNET',
          protocol: BillerProtocol.REST_ASYNC,
        }),
      ).toBe(topup);
      expect(
        factory.resolveAdapter({
          code: 'NETCO',
          protocol: BillerProtocol.BATCH_CSV,
        }),
      ).toBe(netco);
    });

    it('falls back to matching documented protocol for new admin-configured billers (NFR-MOD-01)', () => {
      expect(
        factory.resolveAdapter({
          code: 'DELTA_POWER',
          protocol: BillerProtocol.REST_SYNC,
        }),
      ).toBe(electro);
      expect(
        factory.resolveAdapter({
          code: 'CAIRO_WATER',
          protocol: BillerProtocol.SOAP_XML,
        }),
      ).toBe(aqua);
    });
  });

  describe('ElectroCoAdapter (REST_SYNC)', () => {
    it('parses valid JSON inquiry response and enforces exact Decimal formatting', async () => {
      const transport: BillerHttpTransport = {
        fetch: vi.fn().mockResolvedValue({
          ok: true,
          status: 200,
          text: async () =>
            JSON.stringify({
              billReference: 'MTR-00123456',
              outstandingAmount: '350.5',
              customerName: 'Test Account',
            }),
        }),
      };

      const adapter = new ElectroCoAdapter(transport);
      const result = await adapter.inquireBill('MTR-00123456', {
        endpointConfig: { baseUrl: 'http://electroco.local', timeoutMs: 5000 },
      });

      expect(result.billReference).toBe('MTR-00123456');
      expect(result.outstandingAmount).toBe('350.50');
      expect(transport.fetch).toHaveBeenCalledWith(
        'http://electroco.local/bills/inquire?accountRef=MTR-00123456',
        expect.objectContaining({ method: 'GET' }),
      );
    });

    it('maps timeouts to 504 BILLER_TIMEOUT on inquiry and TIMEOUT outcome on payment (BR-BIL-01)', async () => {
      const abortError = new Error('The operation was aborted');
      abortError.name = 'AbortError';
      const transport: BillerHttpTransport = {
        fetch: vi.fn().mockRejectedValue(abortError),
      };

      const adapter = new ElectroCoAdapter(transport);

      await expect(
        adapter.inquireBill('MTR-00123456', {
          endpointConfig: { baseUrl: 'http://electroco.local', timeoutMs: 1000 },
        }),
      ).rejects.toMatchObject({
        code: BillerIntegrationErrorCode.BILLER_TIMEOUT,
      });

      const payRes = await adapter.executePayment(
        {
          paymentReference: 'PAY-1',
          billReference: 'MTR-00123456',
          billAmount: '350.00',
          idempotencyKey: 'idem-1',
        },
        {
          endpointConfig: { baseUrl: 'http://electroco.local', timeoutMs: 1000 },
        },
      );
      expect(payRes.outcome).toBe('TIMEOUT');
    });

    it('rejects unconfigured live endpoint instead of inventing URLs or success responses', async () => {
      const adapter = new ElectroCoAdapter();
      try {
        await adapter.inquireBill('MTR-00123456', { endpointConfig: {} });
        expect.unreachable('Expected unconfigured endpoint to throw');
      } catch (error) {
        expect(error).toBeInstanceOf(BillerIntegrationException);
        expect((error as BillerIntegrationException).code).toBe(
          BillerIntegrationErrorCode.BILLER_UNAVAILABLE,
        );
        expect((error as BillerIntegrationException).getStatus()).toBe(
          HttpStatus.SERVICE_UNAVAILABLE,
        );
      }
    });

    it('validates provider response payload and rejects invalid monetary strings', async () => {
      const transport: BillerHttpTransport = {
        fetch: vi.fn().mockResolvedValue({
          ok: true,
          status: 200,
          text: async () =>
            JSON.stringify({
              billReference: 'MTR-1',
              outstandingAmount: 'invalid-money',
            }),
        }),
      };

      const adapter = new ElectroCoAdapter(transport);
      await expect(
        adapter.inquireBill('MTR-1', {
          endpointConfig: { baseUrl: 'http://electroco.local' },
        }),
      ).rejects.toMatchObject({
        code: BillerIntegrationErrorCode.BILLER_INVALID_RESPONSE,
      });
    });
  });

  describe('AquaCoAdapter (SOAP_XML)', () => {
    it('sends SOAP/XML envelope and parses XML inquiry response safely', async () => {
      const transport: BillerHttpTransport = {
        fetch: vi.fn().mockResolvedValue({
          ok: true,
          status: 200,
          text: async () =>
            `<soapenv:Envelope><soapenv:Body><InquireBillResponse><BillReference>WTR-9988</BillReference><OutstandingAmount>125.75</OutstandingAmount></InquireBillResponse></soapenv:Body></soapenv:Envelope>`,
        }),
      };

      const adapter = new AquaCoAdapter(transport);
      const result = await adapter.inquireBill('WTR-9988', {
        endpointConfig: { baseUrl: 'http://aquaco.local/soap' },
      });

      expect(result.billReference).toBe('WTR-9988');
      expect(result.outstandingAmount).toBe('125.75');
      expect(transport.fetch).toHaveBeenCalledWith(
        'http://aquaco.local/soap',
        expect.objectContaining({
          method: 'POST',
          headers: expect.objectContaining({
            'Content-Type': 'text/xml; charset=utf-8',
            SOAPAction: 'InquireBill',
          }),
        }),
      );
    });

    it('enforces BR-BIL-03 strict bill amount validation', () => {
      const adapter = new AquaCoAdapter();
      expect(adapter.validateStrictBillAmount('125.75', '125.75')).toBe(true);
      expect(adapter.validateStrictBillAmount('100.00', '125.75')).toBe(true);
      expect(adapter.validateStrictBillAmount('125.76', '125.75')).toBe(false);
      expect(adapter.validateStrictBillAmount('0.00', '125.75')).toBe(false);
    });

    it('maps SOAP Fault responses to 422 BILLER_REJECTED', async () => {
      const transport: BillerHttpTransport = {
        fetch: vi.fn().mockResolvedValue({
          ok: false,
          status: 500,
          text: async () =>
            `<soapenv:Envelope><soapenv:Body><soapenv:Fault><faultstring>Account not found</faultstring></soapenv:Fault></soapenv:Body></soapenv:Envelope>`,
        }),
      };

      const adapter = new AquaCoAdapter(transport);
      await expect(
        adapter.inquireBill('WTR-UNKNOWN', {
          endpointConfig: { baseUrl: 'http://aquaco.local/soap' },
        }),
      ).rejects.toMatchObject({
        code: BillerIntegrationErrorCode.BILLER_REJECTED,
      });
    });
  });

  describe('TopUpNetAdapter (REST_ASYNC)', () => {
    it('maps HTTP 202 async acceptance to ACCEPTED_ASYNC outcome', async () => {
      const transport: BillerHttpTransport = {
        fetch: vi.fn().mockResolvedValue({
          ok: true,
          status: 202,
          text: async () =>
            JSON.stringify({
              status: 'accepted',
              externalTransactionReference: 'TUN-TX-77',
            }),
        }),
      };

      const adapter = new TopUpNetAdapter(transport);
      const response = await adapter.executePayment(
        {
          paymentReference: 'PAY-TOPUP-1',
          billReference: '01012345678',
          billAmount: '100.00',
          idempotencyKey: 'idem-topup-1',
        },
        { endpointConfig: { baseUrl: 'http://topupnet.local' } },
      );

      expect(response).toEqual({
        outcome: 'ACCEPTED_ASYNC',
        externalTransactionReference: 'TUN-TX-77',
      });
    });

    it('DEF-08: maps transient HTTP 502/503/504 responses to TIMEOUT across ElectroCo, AquaCo, and TopUpNet while preserving 4xx/Fault as REJECTED', async () => {
      const makeTransport = (status: number, body: string): BillerHttpTransport => ({
        fetch: vi.fn().mockResolvedValue({
          ok: false,
          status,
          text: async () => body,
        }),
      });
      const req = {
        paymentReference: 'PAY-503-1',
        billReference: 'REF-1',
        billAmount: '100.00',
        idempotencyKey: 'idem-503-1',
      };
      const ctx = { endpointConfig: { baseUrl: 'http://biller.local' } };

      const electro503 = await new ElectroCoAdapter(
        makeTransport(503, 'Service Unavailable'),
      ).executePayment(req, ctx);
      expect(electro503.outcome).toBe('TIMEOUT');

      const electro422 = await new ElectroCoAdapter(
        makeTransport(422, 'Rejected'),
      ).executePayment(req, ctx);
      expect(electro422.outcome).toBe('REJECTED');

      const aqua502 = await new AquaCoAdapter(
        makeTransport(502, 'Bad Gateway'),
      ).executePayment(req, ctx);
      expect(aqua502.outcome).toBe('TIMEOUT');

      const aquaFault = await new AquaCoAdapter(
        makeTransport(
          500,
          '<soapenv:Envelope><soapenv:Body><soapenv:Fault><faultstring>Overpayment</faultstring></soapenv:Fault></soapenv:Body></soapenv:Envelope>',
        ),
      ).executePayment(req, ctx);
      expect(aquaFault.outcome).toBe('REJECTED');

      const topup504 = await new TopUpNetAdapter(
        makeTransport(504, 'Gateway Timeout'),
      ).executePayment(req, ctx);
      expect(topup504.outcome).toBe('TIMEOUT');
    });

    it('normalizes transient HTTP 500 (non-Fault) and network failures (ECONNREFUSED) to TIMEOUT across ElectroCo, AquaCo, and TopUpNet', async () => {
      const makeStatusTransport = (
        status: number,
        body: string,
      ): BillerHttpTransport => ({
        fetch: vi.fn().mockResolvedValue({
          ok: false,
          status,
          text: async () => body,
        }),
      });
      const networkErrorTransport: BillerHttpTransport = {
        fetch: vi.fn().mockRejectedValue(new Error('connect ECONNREFUSED 127.0.0.1:4001')),
      };
      const req = {
        paymentReference: 'PAY-TRANSIENT-500',
        billReference: 'REF-500',
        billAmount: '150.00',
        idempotencyKey: 'idem-transient-500',
      };
      const ctx = { endpointConfig: { baseUrl: 'http://biller.local' } };

      const electro500 = await new ElectroCoAdapter(
        makeStatusTransport(500, 'Internal Server Error'),
      ).executePayment(req, ctx);
      expect(electro500.outcome).toBe('TIMEOUT');

      const aqua500NoFault = await new AquaCoAdapter(
        makeStatusTransport(500, '<html>500 Upstream Proxy Failure</html>'),
      ).executePayment(req, ctx);
      expect(aqua500NoFault.outcome).toBe('TIMEOUT');

      const topup500 = await new TopUpNetAdapter(
        makeStatusTransport(500, '{"error":"temporary outage"}'),
      ).executePayment(req, ctx);
      expect(topup500.outcome).toBe('TIMEOUT');

      const electroNetErr = await new ElectroCoAdapter(
        networkErrorTransport,
      ).executePayment(req, ctx);
      expect(electroNetErr.outcome).toBe('TIMEOUT');

      const aquaNetErr = await new AquaCoAdapter(
        networkErrorTransport,
      ).executePayment(req, ctx);
      expect(aquaNetErr.outcome).toBe('TIMEOUT');

      const topupNetErr = await new TopUpNetAdapter(
        networkErrorTransport,
      ).executePayment(req, ctx);
      expect(topupNetErr.outcome).toBe('TIMEOUT');
    });

    it('parses AquaCo provider-specific SOAP/XML field names and preserves provider error codes on Fault rejection', async () => {
      const inquiryTransport: BillerHttpTransport = {
        fetch: vi.fn().mockResolvedValue({
          ok: true,
          status: 200,
          text: async () =>
            `<soapenv:Envelope><soapenv:Body><WaterBillInquiryResponse><SubscriberNumber>WTR-SUB-77</SubscriberNumber><BalanceDue>210.25</BalanceDue><CycleCode>2026-12</CycleCode></WaterBillInquiryResponse></soapenv:Body></soapenv:Envelope>`,
        }),
      };

      const inquiry = await new AquaCoAdapter(inquiryTransport).inquireBill(
        'WTR-SUB-77',
        { endpointConfig: { baseUrl: 'http://aquaco.local/soap' } },
      );
      expect(inquiry.billReference).toBe('WTR-SUB-77');
      expect(inquiry.outstandingAmount).toBe('210.25');

      const paymentTransport: BillerHttpTransport = {
        fetch: vi.fn().mockResolvedValue({
          ok: true,
          status: 200,
          text: async () =>
            `<soapenv:Envelope><soapenv:Body><WaterPaymentResponse><PaymentStatus>CONFIRMED_PAID</PaymentStatus><ReceiptNumber>AQ-RCPT-881</ReceiptNumber></WaterPaymentResponse></soapenv:Body></soapenv:Envelope>`,
        }),
      };

      const payment = await new AquaCoAdapter(paymentTransport).executePayment(
        {
          paymentReference: 'PAY-AQ-1',
          billReference: 'WTR-SUB-77',
          billAmount: '210.25',
          idempotencyKey: 'idem-aq-1',
        },
        { endpointConfig: { baseUrl: 'http://aquaco.local/soap' } },
      );
      expect(payment).toEqual({
        outcome: 'PAID',
        externalTransactionReference: 'AQ-RCPT-881',
      });

      const faultTransport: BillerHttpTransport = {
        fetch: vi.fn().mockResolvedValue({
          ok: false,
          status: 500,
          text: async () =>
            `<soapenv:Envelope><soapenv:Body><soapenv:Fault><faultcode>AQ_ERR_OVERPAYMENT</faultcode><faultstring>Amount exceeds current water bill</faultstring></soapenv:Fault></soapenv:Body></soapenv:Envelope>`,
        }),
      };

      const rejected = await new AquaCoAdapter(faultTransport).executePayment(
        {
          paymentReference: 'PAY-AQ-OVER',
          billReference: 'WTR-SUB-77',
          billAmount: '500.00',
          idempotencyKey: 'idem-aq-over',
        },
        { endpointConfig: { baseUrl: 'http://aquaco.local/soap' } },
      );
      expect(rejected.outcome).toBe('REJECTED');
      expect(rejected.reason).toContain('AQ_ERR_OVERPAYMENT');
      expect(rejected.reason).toContain('Amount exceeds current water bill');
    });

    it('maps TopUpNet HTTP 200 pending response to ACCEPTED_ASYNC and forwards configured callbackUrl', async () => {
      const fetchMock = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        text: async () =>
          JSON.stringify({
            status: 'pending',
            externalTransactionReference: 'TUN-PEND-99',
          }),
      });
      const transport: BillerHttpTransport = { fetch: fetchMock };

      const adapter = new TopUpNetAdapter(transport);
      const response = await adapter.executePayment(
        {
          paymentReference: 'PAY-TOPUP-PEND',
          billReference: '01099887766',
          billAmount: '50.00',
          idempotencyKey: 'idem-topup-pend',
        },
        {
          endpointConfig: {
            baseUrl: 'http://topupnet.local',
            callbackUrl: 'http://app:3000/api/v1/payments/callbacks/TOPUPNET',
          },
        },
      );

      expect(response).toEqual({
        outcome: 'ACCEPTED_ASYNC',
        externalTransactionReference: 'TUN-PEND-99',
      });
      expect(fetchMock).toHaveBeenCalledWith(
        'http://topupnet.local/recharges',
        expect.objectContaining({
          method: 'POST',
          body: JSON.stringify({
            paymentReference: 'PAY-TOPUP-PEND',
            billReference: '01099887766',
            billAmount: '50.00',
            callbackUrl: 'http://app:3000/api/v1/payments/callbacks/TOPUPNET',
          }),
        }),
      );
    });
  });

  describe('NetCoAdapter (BATCH_CSV)', () => {
    const adapter = new NetCoAdapter();

    it('formats daily batch CSV and parses valid morning result CSV', () => {
      const csv = adapter.formatBatchCsv([
        {
          paymentReference: 'PAY-NET-1',
          billReference: '0223456789',
          billAmount: '250',
          idempotencyKey: 'idem-net-1',
        },
      ]);
      expect(csv).toBe(
        'payment_reference,bill_reference,bill_amount,idempotency_key\nPAY-NET-1,0223456789,250.00,idem-net-1',
      );

      const parsed = adapter.parseBatchResultCsv(
        'payment_reference,bill_reference,amount,status,external_ref\nPAY-NET-1,0223456789,250.00,PAID,NC-9001',
      );
      expect(parsed).toEqual([
        {
          paymentReference: 'PAY-NET-1',
          billReference: '0223456789',
          amount: '250.00',
          status: 'PAID',
          externalTransactionReference: 'NC-9001',
        },
      ]);
    });

    it('rejects malformed NetCo batch result CSV rows', () => {
      expect(() =>
        adapter.parseBatchResultCsv(
          'payment_reference,bill_reference,amount,status\nPAY-NET-1,0223456789,bad,PAID',
        ),
      ).toThrow(BillerIntegrationException);
    });
  });
});
