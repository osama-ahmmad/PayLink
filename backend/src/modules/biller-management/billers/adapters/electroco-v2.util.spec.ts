import {
  BillerIntegrationErrorCode,
  BillerIntegrationException,
} from '../../common/biller-integration.exception.js';
import {
  buildElectroCoCanonicalString,
  computeElectroCoSignature,
  egpToPositivePiasters,
  mapElectroCoPaymentStatus,
  piastersToEgp,
  verifyElectroCoSignature,
} from './electroco-v2.util.js';

describe('ElectroCo API v2 Utilities', () => {
  describe('egpToPositivePiasters (exact BigInt conversion)', () => {
    it('converts valid EGP amounts including IEEE 754 float traps accurately', () => {
      expect(egpToPositivePiasters('0.01')).toBe(1);
      expect(egpToPositivePiasters('0.29')).toBe(29);
      expect(egpToPositivePiasters('19.99')).toBe(1999);
      expect(egpToPositivePiasters('100')).toBe(10000);
      expect(egpToPositivePiasters('100.5')).toBe(10050);
      expect(egpToPositivePiasters('350.00')).toBe(35000);
      expect(egpToPositivePiasters('9999.99')).toBe(999999);
      expect(egpToPositivePiasters('10000.00')).toBe(1000000);
    });

    it('rejects zero, negative, non-numeric, and fractional piaster (>2 decimal) amounts', () => {
      for (const bad of [
        '0',
        '0.00',
        '-5.00',
        '350.125',
        '0.001',
        '1e2',
        '',
        'NaN',
      ]) {
        expect(() => egpToPositivePiasters(bad)).toThrow(
          BillerIntegrationException,
        );
        try {
          egpToPositivePiasters(bad);
        } catch (error) {
          expect((error as BillerIntegrationException).code).toBe(
            BillerIntegrationErrorCode.BILLER_INVALID_RESPONSE,
          );
        }
      }
    });
  });

  describe('piastersToEgp (exact BigInt conversion)', () => {
    it('formats non-negative safe integer piasters to exact 2-decimal EGP strings', () => {
      expect(piastersToEgp(0)).toBe('0.00');
      expect(piastersToEgp(1)).toBe('0.01');
      expect(piastersToEgp(5)).toBe('0.05');
      expect(piastersToEgp(29)).toBe('0.29');
      expect(piastersToEgp(1999)).toBe('19.99');
      expect(piastersToEgp(35050)).toBe('350.50');
      expect(piastersToEgp(1000000)).toBe('10000.00');
    });

    it('rejects floats, negative integers, strings, NaN, and unsafe integers', () => {
      for (const bad of [
        -1,
        350.5,
        '35000',
        NaN,
        Infinity,
        Number.MAX_SAFE_INTEGER + 1,
        null,
        undefined,
      ]) {
        expect(() => piastersToEgp(bad)).toThrow(BillerIntegrationException);
      }
    });
  });

  describe('HMAC-SHA256 canonical signing & constant-time verification', () => {
    const secret = 'electroco_v2_unit_test_secret_2026';

    it('produces deterministic canonical payload and verifies valid signatures in constant time', () => {
      const canonical = buildElectroCoCanonicalString(
        '1766000000',
        'post',
        'http://mock-electroco:4001/v2/payments?source=paylink',
        '{"merchant_tx_id":"PAY-1","meter_number":"MTR-1","amount_piasters":1999}',
      );
      expect(canonical).toBe(
        '1766000000.POST./v2/payments?source=paylink.{"merchant_tx_id":"PAY-1","meter_number":"MTR-1","amount_piasters":1999}',
      );

      const sig = computeElectroCoSignature(canonical, secret);
      expect(sig).toMatch(/^[0-9a-f]{64}$/);
      expect(verifyElectroCoSignature(canonical, sig, secret)).toBe(true);
      expect(
        verifyElectroCoSignature(canonical, sig.toUpperCase(), secret),
      ).toBe(true);
    });

    it('rejects tampered payloads, wrong secrets, and malformed signatures', () => {
      const canonical = buildElectroCoCanonicalString(
        '1766000000',
        'GET',
        'http://mock-electroco:4001/v2/bills/inquire?meter_number=MTR-1',
        '',
      );
      const sig = computeElectroCoSignature(canonical, secret);

      expect(verifyElectroCoSignature(canonical, '0'.repeat(64), secret)).toBe(
        false,
      );
      expect(verifyElectroCoSignature(`${canonical}x`, sig, secret)).toBe(
        false,
      );
      expect(
        verifyElectroCoSignature(canonical, sig, 'different_secret_value_123'),
      ).toBe(false);
      expect(verifyElectroCoSignature(canonical, 'short', secret)).toBe(false);
      expect(verifyElectroCoSignature(canonical, sig, '')).toBe(false);
    });
  });

  describe('mapElectroCoPaymentStatus', () => {
    it('normalizes ElectroCo v2 statuses to PayLink outcomes', () => {
      expect(mapElectroCoPaymentStatus('PAID')).toBe('PAID');
      expect(mapElectroCoPaymentStatus('confirmed_paid')).toBe('PAID');
      expect(mapElectroCoPaymentStatus('REJECTED')).toBe('REJECTED');
      expect(mapElectroCoPaymentStatus('failed')).toBe('REJECTED');
      expect(mapElectroCoPaymentStatus('PENDING', 'TIMEOUT')).toBe('TIMEOUT');
      expect(mapElectroCoPaymentStatus(undefined, 'TIMEOUT')).toBe('TIMEOUT');
    });
  });
});
