/**
 * Centralized API test data for authentication, users, KYC, and limits suites.
 */

export const AUTH_USERS_TEST_DATA = {
  validPassword: 'PayLinkApi!2026',
  wrongPassword: 'WrongPassword!999',
  shortPassword: '123',
  invalidPhoneTooShort: '01012',
  invalidEmail: 'not-an-email',
  updatedFullName: 'Updated API Customer Name',
  kycValid: {
    documentType: 'NATIONAL_ID',
    documentReference: 'NAT-ID-29801011234567',
  },
  kycApproveDecision: {
    decision: 'APPROVED' as const,
    reviewNote: 'Verified national ID document cleanly via API E2E',
  },
  adminLimitsUpdate: {
    basicDaily: '5000.00',
    minSingle: '5.00',
    maxSingle: '10000.00',
  },
} as const;

export const WALLET_FINANCIAL_TEST_DATA = {
  validCardTopUp: {
    amount: '500.00',
    cardPan: '4242424242424242',
    expiryMonth: 12,
    expiryYear: 2029,
    cvv: '123',
  },
  agentSeedCardTopUp: {
    amount: '1500.00',
    cardPan: '4242424242424242',
    expiryMonth: 12,
    expiryYear: 2029,
    cvv: '456',
  },
  agentCashTransferAmount: '250.00',
  belowMinTopUpAmount: '1.00',
  aboveMaxTopUpAmount: '15000.00',
  invalidThreeDecimalAmount: '10.123',
  fixedFeeConfig: {
    fixedAmount: '2.50',
    billAmount: '100.00',
    expectedServiceFee: '2.50',
    expectedAgentCommission: '1.00',
    expectedTotalAmount: '102.50',
  },
  percentageFeeConfig: {
    percentageRate: '2.00',
    minFee: '1.50',
    billAmount: '200.00',
    expectedServiceFee: '4.00',
    expectedAgentCommission: '1.60',
  },
  promoZeroFeeOverride: '0.00',
} as const;

export const SECURITY_TEST_DATA = {
  malformedBearerHeaders: [
    'Basic dXNlcjpwYXNz',
    'Bearer',
    'Bearer not-a-valid-jwt-token',
    'Token abcdef123456',
  ] as const,
  sqlInjectionProbeStrings: [
    "' OR '1'='1' --",
    "1; DROP TABLE users; --",
    "admin' UNION SELECT NULL--",
  ] as const,
  invalidBigIntPathIds: ['0', '-1', 'abc', '12.34', '1 OR 1=1'] as const,
  excessivePaginationLimits: ['101', '500', '99999'] as const,
  invalidPaginationParams: ['0', '-5', 'abc'] as const,
  sensitiveResponseFields: [
    'passwordHash',
    'password',
    'salt',
    'stack',
  ] as const,
} as const;
