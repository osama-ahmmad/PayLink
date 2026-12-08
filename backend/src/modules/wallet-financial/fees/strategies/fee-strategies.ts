import { HttpStatus } from '@nestjs/common';
import {
  DomainErrorCode,
  DomainException,
} from '../../../../common/exceptions/domain.exception.js';
import type {
  DecimalAmountString,
  PercentagePointsString,
} from '../../../../common/types/shared-contracts.interface.js';
import {
  applyPercentagePoints,
  toMoneyString,
} from '../../../../common/utils/serialization.util.js';
import { Prisma } from '../../../../generated/prisma/client.js';
import type { FeeStrategy } from '../interfaces/fee-strategy.interface.js';

function assertValidBillAmount(billAmount: string): Prisma.Decimal {
  const decimal = new Prisma.Decimal(billAmount);
  if (decimal.lte(0)) {
    throw new DomainException(
      DomainErrorCode.VALIDATION_ERROR,
      'billAmount must be strictly greater than 0.00 EGP',
      HttpStatus.BAD_REQUEST,
    );
  }
  return decimal;
}

/**
 * Fixed-amount fee strategy (BR-FEE-01: e.g., Electricity/Water 2.50 EGP).
 */
export class FixedFeeStrategy implements FeeStrategy {
  private readonly fixedAmount: DecimalAmountString;

  constructor(fixedAmount: DecimalAmountString) {
    const parsed = new Prisma.Decimal(fixedAmount);
    if (parsed.lt(0)) {
      throw new DomainException(
        DomainErrorCode.VALIDATION_ERROR,
        'fixedAmount must not be negative',
        HttpStatus.BAD_REQUEST,
      );
    }
    this.fixedAmount = toMoneyString(parsed);
  }

  calculate(billAmount: string): DecimalAmountString {
    assertValidBillAmount(billAmount);
    return this.fixedAmount;
  }
}

/**
 * Percentage fee strategy with optional floor (BR-FEE-02: e.g., Mobile 1.50%, min 1.00 EGP).
 * Follows DEC-01: percentageRate is stored in explicit percentage points (1.50 = 1.5%),
 * divided by 100 using exact Prisma.Decimal arithmetic and rounded ROUND_HALF_UP to 2 dp.
 */
export class PercentageFeeStrategy implements FeeStrategy {
  private readonly percentageRate: PercentagePointsString;
  private readonly minFee: Prisma.Decimal | null;

  constructor(
    percentageRate: PercentagePointsString,
    minFee?: DecimalAmountString | null,
  ) {
    const rateDecimal = new Prisma.Decimal(percentageRate);
    if (rateDecimal.lt(0) || rateDecimal.gt(100)) {
      throw new DomainException(
        DomainErrorCode.VALIDATION_ERROR,
        'percentageRate must be between 0.00 and 100.00 percentage points',
        HttpStatus.BAD_REQUEST,
      );
    }
    this.percentageRate = toMoneyString(rateDecimal);

    if (minFee !== undefined && minFee !== null) {
      const minFeeDecimal = new Prisma.Decimal(minFee);
      if (minFeeDecimal.lt(0)) {
        throw new DomainException(
          DomainErrorCode.VALIDATION_ERROR,
          'minFee must not be negative',
          HttpStatus.BAD_REQUEST,
        );
      }
      this.minFee = minFeeDecimal;
    } else {
      this.minFee = null;
    }
  }

  calculate(billAmount: string): DecimalAmountString {
    const billDecimal = assertValidBillAmount(billAmount);
    const computedStr = applyPercentagePoints(billDecimal, this.percentageRate);
    const computed = new Prisma.Decimal(computedStr);

    if (this.minFee !== null && computed.lt(this.minFee)) {
      return toMoneyString(this.minFee);
    }

    return computedStr;
  }
}

/**
 * Tiered fee strategy (BR-FEE-03: e.g., Internet 2.00 EGP for <= 200.00 EGP, 4.00 EGP for > 200.00 EGP).
 */
export class TieredFeeStrategy implements FeeStrategy {
  private readonly tierThreshold: Prisma.Decimal;
  private readonly tierLowFee: DecimalAmountString;
  private readonly tierHighFee: DecimalAmountString;

  constructor(
    tierThreshold: DecimalAmountString,
    tierLowFee: DecimalAmountString,
    tierHighFee: DecimalAmountString,
  ) {
    const thresholdDecimal = new Prisma.Decimal(tierThreshold);
    const lowDecimal = new Prisma.Decimal(tierLowFee);
    const highDecimal = new Prisma.Decimal(tierHighFee);

    if (thresholdDecimal.lte(0)) {
      throw new DomainException(
        DomainErrorCode.VALIDATION_ERROR,
        'tierThreshold must be strictly greater than 0.00 EGP',
        HttpStatus.BAD_REQUEST,
      );
    }
    if (lowDecimal.lt(0) || highDecimal.lt(0)) {
      throw new DomainException(
        DomainErrorCode.VALIDATION_ERROR,
        'tierLowFee and tierHighFee must not be negative',
        HttpStatus.BAD_REQUEST,
      );
    }

    this.tierThreshold = thresholdDecimal;
    this.tierLowFee = toMoneyString(lowDecimal);
    this.tierHighFee = toMoneyString(highDecimal);
  }

  calculate(billAmount: string): DecimalAmountString {
    const billDecimal = assertValidBillAmount(billAmount);
    return billDecimal.lte(this.tierThreshold)
      ? this.tierLowFee
      : this.tierHighFee;
  }
}

/**
 * Promotional override fee strategy (BR-FEE-04, US-31, APR-08: defaults to 0.00 EGP).
 */
export class PromoZeroFeeStrategy implements FeeStrategy {
  private readonly promoFeeOverride: DecimalAmountString;

  constructor(promoFeeOverride: DecimalAmountString = '0.00') {
    const parsed = new Prisma.Decimal(promoFeeOverride);
    if (parsed.lt(0)) {
      throw new DomainException(
        DomainErrorCode.VALIDATION_ERROR,
        'promoFeeOverride must not be negative',
        HttpStatus.BAD_REQUEST,
      );
    }
    this.promoFeeOverride = toMoneyString(parsed);
  }

  calculate(billAmount: string): DecimalAmountString {
    assertValidBillAmount(billAmount);
    return this.promoFeeOverride;
  }
}
