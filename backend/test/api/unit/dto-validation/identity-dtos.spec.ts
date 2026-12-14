import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { VerificationTier } from '../../../../src/common/enums/domain.enums.js';
import {
  ReviewKycSubmissionDto,
  SubmitKycDto,
} from '../../../../src/modules/identity-administration/kyc/dto/kyc-submission.dto.js';
import { UpdateLimitConfigurationDto } from '../../../../src/modules/identity-administration/limits/dto/limit-configuration.dto.js';
import {
  RegisterCustomerDto,
  UpdateOwnProfileDto,
} from '../../../../src/modules/identity-administration/users/dto/user-account.dto.js';
import { test } from '../../fixtures/test-step.fixture.js';
import { AUTH_USERS_TEST_DATA } from '../../resources/test-data/api-payloads.data.js';

test.describe('API Unit — 03 DTO Validation / Identity, KYC & Limits Suite', () => {
  test('[TC-API-UNIT-05] Validates RegisterCustomerDto positive and negative boundaries', async () => {
    await test.step('Step 1: Accept valid customer registration payload', async () => {
      const dto = plainToInstance(RegisterCustomerDto, {
        phoneNumber: '01012345678',
        fullName: 'Mohammed QA',
        password: AUTH_USERS_TEST_DATA.validPassword,
        email: 'qa@paylink.test',
      });
      const errors = await validate(dto);
      expect(errors).toHaveLength(0);
    });

    await test.step('Step 2: Reject short phoneNumber, weak password (<8), and malformed email', async () => {
      const invalidDto = plainToInstance(RegisterCustomerDto, {
        phoneNumber: AUTH_USERS_TEST_DATA.invalidPhoneTooShort,
        fullName: 'A',
        password: AUTH_USERS_TEST_DATA.shortPassword,
        email: AUTH_USERS_TEST_DATA.invalidEmail,
      });
      const errors = await validate(invalidDto);
      const invalidFields = errors.map((e) => e.property).sort();
      expect(invalidFields).toEqual([
        'email',
        'fullName',
        'password',
        'phoneNumber',
      ]);
    });
  });

  test('[TC-API-UNIT-06] Validates UpdateOwnProfileDto, SubmitKycDto, and ReviewKycSubmissionDto', async () => {
    await test.step('Step 1: Validate valid profile update and reject invalid email', async () => {
      const ok = await validate(
        plainToInstance(UpdateOwnProfileDto, {
          fullName: AUTH_USERS_TEST_DATA.updatedFullName,
        }),
      );
      expect(ok).toHaveLength(0);

      const bad = await validate(
        plainToInstance(UpdateOwnProfileDto, {
          email: AUTH_USERS_TEST_DATA.invalidEmail,
        }),
      );
      expect(bad.map((e) => e.property)).toContain('email');
    });

    await test.step('Step 2: Validate KYC submission and reject invalid review decision enum', async () => {
      const okKyc = await validate(
        plainToInstance(SubmitKycDto, AUTH_USERS_TEST_DATA.kycValid),
      );
      expect(okKyc).toHaveLength(0);

      const badDecision = await validate(
        plainToInstance(ReviewKycSubmissionDto, { decision: 'PENDING' }),
      );
      expect(badDecision.map((e) => e.property)).toContain('decision');
    });
  });

  test('[TC-API-UNIT-07] Validates UpdateLimitConfigurationDto decimal strings and tier enum', async () => {
    await test.step('Step 1: Accept valid BASIC tier decimal limits', async () => {
      const ok = await validate(
        plainToInstance(UpdateLimitConfigurationDto, {
          verificationTier: VerificationTier.BASIC,
          dailyPaymentLimit: AUTH_USERS_TEST_DATA.adminLimitsUpdate.basicDaily,
          minSinglePayment: AUTH_USERS_TEST_DATA.adminLimitsUpdate.minSingle,
          maxSinglePayment: AUTH_USERS_TEST_DATA.adminLimitsUpdate.maxSingle,
        }),
      );
      expect(ok).toHaveLength(0);
    });

    await test.step('Step 2: Reject unknown tier enum and 3-decimal amount strings', async () => {
      const bad = await validate(
        plainToInstance(UpdateLimitConfigurationDto, {
          verificationTier: 'GOLD',
          dailyPaymentLimit: '100.123',
        }),
      );
      expect(bad.map((e) => e.property).sort()).toEqual([
        'dailyPaymentLimit',
        'verificationTier',
      ]);
    });
  });
});
