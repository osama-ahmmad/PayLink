/**
 * Centralized PayLink API endpoint catalog and controller inventory.
 *
 * Mirrors all 17 controllers registered in `backend/src/` and the `/api/v1`
 * prefix contract defined in `src/app.setup.ts`.
 */

export const API_PREFIX = '/api/v1';

export const EXPECTED_CONTROLLER_PREFIXES = [
  '', // AppController -> GET /
  'health', // HealthController -> GET /health/db
  'auth',
  'users',
  'kyc-submissions',
  'limits',
  'billers',
  'bill-inquiries',
  'wallets',
  'fees',
  'ledger',
  'reconciliation',
  'payments',
  'disputes',
  'refunds',
  'promotions',
  'audit-logs',
] as const;

export const API_ROUTES = {
  root: '/',
  healthDb: '/health/db',
  auth: {
    login: `${API_PREFIX}/auth/login`,
    me: `${API_PREFIX}/auth/me`,
  },
  users: {
    register: `${API_PREFIX}/users/register`,
    me: `${API_PREFIX}/users/me`,
    updateMe: `${API_PREFIX}/users/me`,
    list: `${API_PREFIX}/users`,
    create: `${API_PREFIX}/users`,
    byId: (id: string | bigint) => `${API_PREFIX}/users/${id.toString()}`,
    deactivate: (id: string | bigint) => `${API_PREFIX}/users/${id.toString()}`,
    role: (id: string | bigint) => `${API_PREFIX}/users/${id.toString()}/role`,
    block: (id: string | bigint) => `${API_PREFIX}/users/${id.toString()}/block`,
  },
  kyc: {
    submit: `${API_PREFIX}/kyc-submissions`,
    me: `${API_PREFIX}/kyc-submissions/me`,
    list: `${API_PREFIX}/kyc-submissions`,
    byId: (id: string | bigint) =>
      `${API_PREFIX}/kyc-submissions/${id.toString()}`,
    review: (id: string | bigint) =>
      `${API_PREFIX}/kyc-submissions/${id.toString()}/review`,
  },
  limits: {
    list: `${API_PREFIX}/limits`,
    byTier: (tier: string) => `${API_PREFIX}/limits/${tier}`,
    upsert: `${API_PREFIX}/limits`,
  },
  billers: {
    list: `${API_PREFIX}/billers`,
    create: `${API_PREFIX}/billers`,
    byId: (id: string | bigint) => `${API_PREFIX}/billers/${id.toString()}`,
    byCode: (code: string) => `${API_PREFIX}/billers/code/${code}`,
    status: (id: string | bigint) =>
      `${API_PREFIX}/billers/${id.toString()}/status`,
    schemas: (id: string | bigint) =>
      `${API_PREFIX}/billers/${id.toString()}/schemas`,
  },
  billInquiries: {
    create: `${API_PREFIX}/bill-inquiries`,
    me: `${API_PREFIX}/bill-inquiries/me`,
    byId: (id: string | bigint) =>
      `${API_PREFIX}/bill-inquiries/${id.toString()}`,
    byReference: (ref: string) =>
      `${API_PREFIX}/bill-inquiries/reference/${ref}`,
  },
  wallets: {
    me: `${API_PREFIX}/wallets/me`,
    meTransactions: `${API_PREFIX}/wallets/me/transactions`,
    meFundings: `${API_PREFIX}/wallets/me/fundings`,
    cardTopUp: `${API_PREFIX}/wallets/me/top-ups/card`,
    agentCashTopUp: `${API_PREFIX}/wallets/agent/cash-top-up`,
    agentSummary: `${API_PREFIX}/wallets/agent/summary`,
    agentCommissions: `${API_PREFIX}/wallets/agent/commissions`,
    byId: (id: string | bigint) => `${API_PREFIX}/wallets/${id.toString()}`,
    byIdTransactions: (id: string | bigint) =>
      `${API_PREFIX}/wallets/${id.toString()}/transactions`,
  },
  fees: {
    list: `${API_PREFIX}/fees`,
    upsert: `${API_PREFIX}/fees`,
    byBiller: (billerId: string | bigint) =>
      `${API_PREFIX}/fees/billers/${billerId.toString()}`,
    preview: `${API_PREFIX}/fees/preview`,
  },
  promotions: {
    configure: `${API_PREFIX}/promotions`,
    list: `${API_PREFIX}/promotions`,
    byBiller: (billerId: string | bigint) =>
      `${API_PREFIX}/promotions/billers/${billerId.toString()}`,
  },
  ledger: {
    dailyTotals: `${API_PREFIX}/ledger/daily-totals`,
  },
  audit: {
    list: `${API_PREFIX}/audit-logs`,
    byId: (id: string | bigint) => `${API_PREFIX}/audit-logs/${id.toString()}`,
    byEntity: (entityType: string, entityId: string | bigint) =>
      `${API_PREFIX}/audit-logs/entities/${entityType}/${entityId.toString()}`,
  },
  payments: {
    list: `${API_PREFIX}/payments`,
    create: `${API_PREFIX}/payments`,
    byId: (id: string | bigint) => `${API_PREFIX}/payments/${id.toString()}`,
    byReference: (ref: string) => `${API_PREFIX}/payments/reference/${ref}`,
    history: (id: string | bigint) =>
      `${API_PREFIX}/payments/${id.toString()}/history`,
    approveOtp: (id: string | bigint) =>
      `${API_PREFIX}/payments/${id.toString()}/approve-otp`,
    refundCheck: (id: string | bigint) =>
      `${API_PREFIX}/payments/${id.toString()}/refund-check`,
    releaseHold: (id: string | bigint) =>
      `${API_PREFIX}/payments/${id.toString()}/release-hold`,
    callback: (billerCode: string) =>
      `${API_PREFIX}/payments/callbacks/${billerCode}`,
    processRetries: `${API_PREFIX}/payments/retries/process-due`,
  },
  disputes: {
    create: `${API_PREFIX}/disputes`,
    me: `${API_PREFIX}/disputes/me`,
    list: `${API_PREFIX}/disputes`,
    byId: (id: string | bigint) => `${API_PREFIX}/disputes/${id.toString()}`,
    approve: (id: string | bigint) =>
      `${API_PREFIX}/disputes/${id.toString()}/approve`,
    reject: (id: string | bigint) =>
      `${API_PREFIX}/disputes/${id.toString()}/reject`,
  },
  refunds: {
    create: `${API_PREFIX}/refunds`,
    list: `${API_PREFIX}/refunds`,
    byId: (id: string | bigint) => `${API_PREFIX}/refunds/${id.toString()}`,
  },
  reconciliation: {
    ingestSettlement: `${API_PREFIX}/reconciliation/settlement-files`,
    reports: `${API_PREFIX}/reconciliation/reports`,
    reportById: (id: string | bigint) =>
      `${API_PREFIX}/reconciliation/reports/${id.toString()}`,
    reportEntries: (id: string | bigint) =>
      `${API_PREFIX}/reconciliation/reports/${id.toString()}/entries`,
    reportStatus: (id: string | bigint) =>
      `${API_PREFIX}/reconciliation/reports/${id.toString()}/status`,
    discrepancies: `${API_PREFIX}/reconciliation/discrepancies`,
  },
} as const;
