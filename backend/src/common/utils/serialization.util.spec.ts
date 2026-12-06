import { Prisma } from '../../generated/prisma/client.js';
import {
  applyPercentagePoints,
  serializeApiValue,
  sumMoneyAmounts,
  toMoneyString,
} from './serialization.util.js';

describe('serializeApiValue & exact Decimal financial helpers', () => {
  it('serializes BigInt, Prisma.Decimal, Date, and nested structures without losing precision', () => {
    const timestamp = new Date('2026-12-06T21:00:00.000Z');
    const payload = {
      id: 9007199254740993n,
      billAmount: new Prisma.Decimal('350.00'),
      serviceFee: new Prisma.Decimal('2.50'),
      createdAt: timestamp,
      nested: {
        walletId: 42n,
        items: [1n, new Prisma.Decimal('5000.00')],
      },
      omitted: undefined,
    };

    const serialized = serializeApiValue(payload);
    expect(() => JSON.stringify(serialized)).not.toThrow();
    expect(serialized).toEqual({
      id: '9007199254740993',
      billAmount: '350',
      serviceFee: '2.5',
      createdAt: '2026-12-06T21:00:00.000Z',
      nested: {
        walletId: '42',
        items: ['1', '5000'],
      },
    });
  });

  it('formats monetary values with exact 2-decimal EGP precision and zero float drift', () => {
    expect(toMoneyString('5000')).toBe('5000.00');
    expect(toMoneyString(new Prisma.Decimal('352.5'))).toBe('352.50');
    expect(sumMoneyAmounts('0.10', '0.20')).toBe('0.30');
    expect(sumMoneyAmounts('350.00', '2.50')).toBe('352.50');
  });

  it('applies percentage points with ROUND_HALF_UP accurately (DEC-01)', () => {
    // TopUpNet 1.50% of 350.00 = 5.25 EGP
    expect(applyPercentagePoints('350.00', '1.50')).toBe('5.25');
    // Agent commission 40.00% of 2.50 = 1.00 EGP
    expect(applyPercentagePoints('2.50', '40.00')).toBe('1.00');
    // Team example 2.20% of 5000.00 = 110.00 EGP
    expect(applyPercentagePoints('5000.00', '2.20')).toBe('110.00');
    // Fractional piaster rounding: 1.50% of 333.33 = 4.99995 -> 5.00
    expect(applyPercentagePoints('333.33', '1.50')).toBe('5.00');
  });
});
