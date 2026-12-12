import { createHash } from 'node:crypto';
import { HttpStatus } from '@nestjs/common';
import { BillerProtocol } from '../../../../common/enums/domain.enums.js';
import { DomainErrorCode } from '../../../../common/exceptions/domain.exception.js';
import { AquaCoAdapter } from '../../../biller-management/billers/adapters/aquaco.adapter.js';
import { BillerAdapterFactory } from '../../../biller-management/billers/adapters/biller-adapter.factory.js';
import { ElectroCoAdapter } from '../../../biller-management/billers/adapters/electroco.adapter.js';
import { NetCoAdapter } from '../../../biller-management/billers/adapters/netco.adapter.js';
import { TopUpNetAdapter } from '../../../biller-management/billers/adapters/topupnet.adapter.js';
import {
  mapProviderSettlementStatus,
  NetCoSettlementParser,
  parseCsvLine,
  parseStrictUtcCalendarDate,
  resolveAndVerifyFileChecksum,
  SettlementParserRegistry,
  StandardBillerSettlementCsvParser,
  validateSafeSettlementMetadata,
} from './settlement-csv.parser.js';

describe('Settlement CSV Parsers & Metadata Validators', () => {
  const standardParser = new StandardBillerSettlementCsvParser();
  const factory = new BillerAdapterFactory(
    new ElectroCoAdapter(),
    new AquaCoAdapter(),
    new TopUpNetAdapter(),
    new NetCoAdapter(),
  );
  const netCoParser = new NetCoSettlementParser(factory);
  const registry = new SettlementParserRegistry(netCoParser, standardParser);

  describe('SettlementParserRegistry', () => {
    it('routes NETCO / BATCH_CSV billers to NetCoSettlementParser and other billers to StandardBillerSettlementCsvParser', () => {
      expect(
        registry.resolveParser({
          billerCode: 'NETCO',
          protocol: BillerProtocol.BATCH_CSV,
        }),
      ).toBe(netCoParser);

      expect(
        registry.resolveParser({
          billerCode: 'ELECTROCO',
          protocol: BillerProtocol.REST_SYNC,
        }),
      ).toBe(standardParser);

      expect(
        registry.resolveParser({
          billerCode: 'AQUACO',
          protocol: BillerProtocol.SOAP_XML,
        }),
      ).toBe(standardParser);
    });
  });

  describe('StandardBillerSettlementCsvParser', () => {
    it('parses valid canonical CSV with UTF-8 BOM, CRLF endings, quoted cells, and exact 2-decimal amounts', () => {
      const csv =
        '\uFEFFsettlement_record_id,payment_reference,external_transaction_reference,bill_reference,amount,currency,status,settled_at\r\n' +
        'REC-1,PAY-100,"EC-TX-100",MTR-001,350.5,EGP,PAID,2026-12-12T01:00:00Z\r\n' +
        'REC-2,PAY-101,"EC-TX-101",MTR-002,125.75,egp,CONFIRMED_PAID,2026-12-12T01:05:00Z';

      const rows = standardParser.parse(csv);
      expect(rows).toEqual([
        {
          rowNumber: 2,
          settlementRecordId: 'REC-1',
          paymentReference: 'PAY-100',
          billerTransactionRef: 'EC-TX-100',
          billReference: 'MTR-001',
          amount: '350.50',
          currency: 'EGP',
          rawBillerStatus: 'PAID',
          normalizedStatus: 'PAID',
          settledAt: '2026-12-12T01:00:00Z',
        },
        {
          rowNumber: 3,
          settlementRecordId: 'REC-2',
          paymentReference: 'PAY-101',
          billerTransactionRef: 'EC-TX-101',
          billReference: 'MTR-002',
          amount: '125.75',
          currency: 'EGP',
          rawBillerStatus: 'CONFIRMED_PAID',
          normalizedStatus: 'PAID',
          settledAt: '2026-12-12T01:05:00Z',
        },
      ]);
    });

    it('preserves unrecognized provider statuses as UNKNOWN_STATUS rather than guessing PAID or FAILED', () => {
      const csv = [
        'payment_reference,amount,status',
        'PAY-200,50.00,MANUAL_HOLD_REVIEW',
      ].join('\n');

      const rows = standardParser.parse(csv);
      expect(rows).toHaveLength(1);
      expect(rows[0].rawBillerStatus).toBe('MANUAL_HOLD_REVIEW');
      expect(rows[0].normalizedStatus).toBe('UNKNOWN_STATUS');
    });

    it('rejects empty files, header-only files, missing required columns, and mismatched column counts', () => {
      expect(() => standardParser.parse('')).toThrowError(
        /between 1 byte and/i,
      );
      expect(() =>
        standardParser.parse('payment_reference,amount,status'),
      ).toThrowError(/at least one data row/i);
      expect(() =>
        standardParser.parse('bill_reference,amount\nMTR-1,100.00'),
      ).toThrowError(/header must contain/i);
      expect(() =>
        standardParser.parse('payment_reference,amount,status\nPAY-1,100.00'),
      ).toThrowError(/expected 3 columns/i);
    });

    it('rejects missing references, invalid/zero amounts, non-EGP currency, missing status, bad settled_at, and unterminated quotes', () => {
      expect(() =>
        standardParser.parse(
          'payment_reference,external_transaction_reference,amount,status\n,,100.00,PAID',
        ),
      ).toThrowError(/Missing payment\/biller transaction reference/i);

      expect(() =>
        standardParser.parse('payment_reference,amount,status\nPAY-1,12.345,PAID'),
      ).toThrowError(/Invalid decimal amount/i);

      expect(() =>
        standardParser.parse('payment_reference,amount,status\nPAY-1,0.00,PAID'),
      ).toThrowError(/greater than 0\.00 EGP/i);

      expect(() =>
        standardParser.parse(
          'payment_reference,amount,currency,status\nPAY-1,100.00,USD,PAID',
        ),
      ).toThrowError(/Unsupported settlement currency/i);

      expect(() =>
        standardParser.parse('payment_reference,amount,status\nPAY-1,100.00,'),
      ).toThrowError(/Missing biller status/i);

      expect(() =>
        standardParser.parse(
          'payment_reference,amount,status,settled_at\nPAY-1,100.00,PAID,not-a-date',
        ),
      ).toThrowError(/Invalid settled_at timestamp/i);

      expect(() => parseCsvLine('"unterminated,cell', 2)).toThrowError(
        /unterminated quoted field/i,
      );
    });
  });

  describe('NetCoSettlementParser (reuses NetCoAdapter.parseBatchResultCsv)', () => {
    it('parses NetCo morning batch result CSV through NetCoAdapter without duplicating NetCo parsing rules', () => {
      const csv = [
        'payment_reference,bill_reference,amount,status,external_ref',
        'PAY-NET-1,0223456789,250.00,PAID,NC-9001',
        'PAY-NET-2,0223456790,150.00,FAILED,NC-9002',
      ].join('\n');

      const records = netCoParser.parse(csv);
      expect(records).toHaveLength(2);
      expect(records[0]).toMatchObject({
        paymentReference: 'PAY-NET-1',
        billerTransactionRef: 'NC-9001',
        billReference: '0223456789',
        amount: '250.00',
        currency: 'EGP',
        rawBillerStatus: 'PAID',
        normalizedStatus: 'PAID',
      });
      expect(records[1]).toMatchObject({
        paymentReference: 'PAY-NET-2',
        billerTransactionRef: 'NC-9002',
        amount: '150.00',
        rawBillerStatus: 'FAILED',
        normalizedStatus: 'FAILED',
      });
    });

    it('maps NetCoAdapter validation errors to DomainException VALIDATION_ERROR (400)', () => {
      expect(() =>
        netCoParser.parse(
          'payment_reference,bill_reference,amount,status\nPAY-1,0223,bad,PAID',
        ),
      ).toThrowError(
        expect.objectContaining({
          code: DomainErrorCode.VALIDATION_ERROR,
          status: HttpStatus.BAD_REQUEST,
        }),
      );
    });
  });

  describe('Status mapping, checksum verification, metadata safety, and UTC calendar dates', () => {
    it('maps known PAID, FAILED, REVERSED, and unknown provider statuses accurately', () => {
      expect(mapProviderSettlementStatus('paid')).toBe('PAID');
      expect(mapProviderSettlementStatus('CONFIRMED_PAID')).toBe('PAID');
      expect(mapProviderSettlementStatus('SETTLED')).toBe('PAID');
      expect(mapProviderSettlementStatus('FAILED')).toBe('FAILED');
      expect(mapProviderSettlementStatus('REFUSED')).toBe('FAILED');
      expect(mapProviderSettlementStatus('VOIDED')).toBe('FAILED');
      expect(mapProviderSettlementStatus('REVERSED')).toBe('REVERSED');
      expect(mapProviderSettlementStatus('CHARGEBACK')).toBe('REVERSED');
      expect(mapProviderSettlementStatus('IN_CLEARING')).toBe('UNKNOWN_STATUS');
    });

    it('computes SHA-256 checksum when omitted and rejects tampered SHA-256 digests', () => {
      const content = 'payment_reference,amount,status\nPAY-1,10.00,PAID';
      const expected = createHash('sha256').update(content, 'utf8').digest('hex');

      expect(resolveAndVerifyFileChecksum(content)).toBe(expected);
      expect(resolveAndVerifyFileChecksum(content, expected.toUpperCase())).toBe(
        expected.toUpperCase(),
      );
      expect(() =>
        resolveAndVerifyFileChecksum(content, '0'.repeat(64)),
      ).toThrowError(/does not match SHA-256 digest/i);
    });

    it('rejects path traversal and unsafe extensions in fileName and storageKey', () => {
      expect(
        validateSafeSettlementMetadata(
          'electroco-2026-12-12.csv',
          'settlements/electroco/2026-12-12.csv',
        ),
      ).toEqual({
        fileName: 'electroco-2026-12-12.csv',
        storageKey: 'settlements/electroco/2026-12-12.csv',
      });

      expect(() =>
        validateSafeSettlementMetadata('../etc/passwd.csv', 'safe/key.csv'),
      ).toThrowError(/safe \.csv or \.txt filename/i);

      expect(() =>
        validateSafeSettlementMetadata('payload.exe', 'safe/key.csv'),
      ).toThrowError(/safe \.csv or \.txt filename/i);

      expect(() =>
        validateSafeSettlementMetadata(
          'valid.csv',
          'settlements/../../secret.csv',
        ),
      ).toThrowError(/unsafe path traversal/i);

      expect(() =>
        validateSafeSettlementMetadata('valid.csv', '/etc/passwd'),
      ).toThrowError(/unsafe path traversal/i);
    });

    it('parses strict UTC YYYY-MM-DD dates and rejects impossible calendar dates', () => {
      expect(
        parseStrictUtcCalendarDate('2026-12-12', 'businessDate').toISOString(),
      ).toBe('2026-12-12T00:00:00.000Z');

      expect(() =>
        parseStrictUtcCalendarDate('2026-02-30', 'businessDate'),
      ).toThrowError(/not a valid calendar date/i);

      expect(() =>
        parseStrictUtcCalendarDate('12/12/2026', 'businessDate'),
      ).toThrowError(/YYYY-MM-DD/i);
    });
  });
});
