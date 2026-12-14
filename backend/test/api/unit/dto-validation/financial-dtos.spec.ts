import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { FeeType } from '../../../../src/common/enums/domain.enums.js';
import { InitiatePaymentDto } from '../../../../src/modules/payment-processing/payments/dto/payment.dto.js';
import { ConfigurePromotionDto } from '../../../../src/modules/supporting/promotions/dto/promotion.dto.js';
import {
  CalculateFeePreviewDto,
  UpsertFeeConfigurationDto,
} from '../../../../src/modules/wallet-financial/fees/dto/fee-configuration.dto.js';
import {
  AgentCashTopUpDto,
  SimulatedCardTopUpDto,
} from '../../../../src/modules/wallet-financial/wallets/dto/wallet-topup.dto.js';
import { test } from '../../fixtures/test-step.fixture.js';
import { WALLET_FINANCIAL_TEST_DATA } from '../../resources/test-data/api-payloads.data.js';

test.describe('API Unit — 04 DTO Validation / Wallet, Fees, Promotions & Payments Suite', () => {
  test('[TC-API-UNIT-08] Validates SimulatedCardTopUpDto and AgentCashTopUpDto money & card rules', async () => {
    await test.step('Step 1: Accept valid card top-up and agent cash top-up payloads', async () => {
      const cardOk = await validate(
        plainToInstance(
          SimulatedCardTopUpDto,
          WALLET_FINANCIAL_TEST_DATA.validCardTopUp,
        ),
      );
      expect(cardOk).toHaveLength(0);

      const agentOk = await validate(
        plainToInstance(AgentCashTopUpDto, {
          customerPhoneNumber: '01012345678',
          amount: WALLET_FINANCIAL_TEST_DATA.agentCashTransferAmount,
        }),
      );
      expect(agentOk).toHaveLength(0);
    });

    await test.step('Step 2: Reject 3-decimal amounts, invalid expiry month, and malformed CVV', async () => {
      const cardBad = await validate(
        plainToInstance(SimulatedCardTopUpDto, {
          amount: WALLET_FINANCIAL_TEST_DATA.invalidThreeDecimalAmount,
          cardPan: '1234',
          expiryMonth: 13,
          expiryYear: 2020,
          cvv: 'ab',
        }),
      );
      expect(cardBad.map((e) => e.property).sort()).toEqual([
        'amount',
        'cardPan',
        'cvv',
        'expiryMonth',
        'expiryYear',
      ]);
    });
  });

  test('[TC-API-UNIT-09] Validates UpsertFeeConfigurationDto, CalculateFeePreviewDto, and ConfigurePromotionDto', async () => {
    await test.step('Step 1: Accept valid FIXED fee config, preview, and zero-fee promotion DTOs', async () => {
      const feeOk = await validate(
        plainToInstance(UpsertFeeConfigurationDto, {
          billerId: '1',
          feeType: FeeType.FIXED,
          fixedAmount: WALLET_FINANCIAL_TEST_DATA.fixedFeeConfig.fixedAmount,
        }),
      );
      expect(feeOk).toHaveLength(0);

      const previewOk = await validate(
        plainToInstance(CalculateFeePreviewDto, {
          billerId: '1',
          billAmount: '100.00',
          isAgentAssisted: true,
        }),
      );
      expect(previewOk).toHaveLength(0);

      const promoOk = await validate(
        plainToInstance(ConfigurePromotionDto, {
          billerId: '1',
          isPromoActive: true,
          promoFeeOverride: WALLET_FINANCIAL_TEST_DATA.promoZeroFeeOverride,
          promoStartsAt: '2026-12-01T00:00:00.000Z',
          promoEndsAt: '2026-12-31T23:59:59.000Z',
        }),
      );
      expect(promoOk).toHaveLength(0);
    });

    await test.step('Step 2: Reject non-numeric billerId, invalid ISO dates, and negative fee strings', async () => {
      const promoBad = await validate(
        plainToInstance(ConfigurePromotionDto, {
          billerId: 'abc',
          isPromoActive: 'yes',
          promoFeeOverride: '-1.00',
          promoStartsAt: 'not-a-date',
          promoEndsAt: 'not-a-date',
        }),
      );
      expect(promoBad.map((e) => e.property).sort()).toEqual([
        'billerId',
        'isPromoActive',
        'promoEndsAt',
        'promoFeeOverride',
        'promoStartsAt',
      ]);
    });
  });

  test('[TC-API-UNIT-10] Validates InitiatePaymentDto required fields and decimal formatting', async () => {
    await test.step('Step 1: Accept valid payment initiation payload', async () => {
      const ok = await validate(
        plainToInstance(InitiatePaymentDto, {
          billerId: '10',
          billReference: 'MTR-9988',
          billAmount: '150.25',
        }),
      );
      expect(ok).toHaveLength(0);
    });

    await test.step('Step 2: Reject invalid billerId, empty billReference, and 3-decimal billAmount', async () => {
      const bad = await validate(
        plainToInstance(InitiatePaymentDto, {
          billerId: '0',
          billReference: '',
          billAmount: '10.999',
        }),
      );
      expect(bad.map((e) => e.property).sort()).toEqual([
        'billAmount',
        'billReference',
        'billerId',
      ]);
    });
  });
});
