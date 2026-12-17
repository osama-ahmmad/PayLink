import { check, group, sleep } from 'k6';
import http from 'k6/http';
import { PERF_CONFIG, loadSeededUsers } from '../../helpers/config.js';
import {
  apiGet,
  apiPost,
  checkSuccessJson,
} from '../../helpers/http-client.js';
import { logPerfStep, logPerfStepDone } from '../../helpers/step-logger.js';
import {
  buildK6HandleSummary,
  PAYLINK_SUMMARY_TREND_STATS,
} from '../../helpers/summary-reporter.js';

const SUITE = 'K6-06-LOAD';
const seededUsers = loadSeededUsers();
const loadCfg = PERF_CONFIG.thresholds.load;

const targetVus = Number(__ENV.VUS || loadCfg.targetVus);
const rampUp = __ENV.RAMP_UP || loadCfg.rampUp;
const steadyDuration = __ENV.DURATION || loadCfg.steadyDuration;
const rampDown = __ENV.RAMP_DOWN || loadCfg.rampDown;

export const options = {
  summaryTrendStats: PAYLINK_SUMMARY_TREND_STATS,
  stages: [
    { duration: rampUp, target: targetVus },
    { duration: steadyDuration, target: targetVus },
    { duration: rampDown, target: 0 },
  ],
  thresholds: {
    http_req_failed: [`rate<${loadCfg.maxErrorRate}`],
    http_req_duration: [
      `med<=${loadCfg.p50Ms}`,
      `p(95)<=${loadCfg.p95Ms}`,
      `p(99)<=${loadCfg.p99Ms}`,
    ],
    checks: ['rate>=0.99'],
  },
};

export const handleSummary = buildK6HandleSummary('load');

export function setup() {
  logPerfStep(SUITE, 1, `Verify /health/db at ${PERF_CONFIG.baseUrl}`);
  const health = apiGet('/health/db', null, 'health_db');
  check(health, { 'setup health/db is 200': (r) => r.status === 200 });
  logPerfStepDone(SUITE, 1, 'Target stack healthy');

  if (seededUsers.length > 0) {
    return { users: seededUsers };
  }

  // Deterministic self-contained fallback pool (5 customers)
  const users = [];
  const password = 'PayLinkPerf!2026';
  for (let i = 0; i < 5; i += 1) {
    const phone = `010${String(Date.now() + i * 17).slice(-8)}`;
    apiPost(
      '/api/v1/users/register',
      { phoneNumber: phone, fullName: `Load Fallback ${i}`, password },
      null,
      'register_load',
    );
    const login = apiPost(
      '/api/v1/auth/login',
      { phoneNumber: phone, password },
      null,
      'login_load',
    );
    const token = login.json('data.accessToken');
    const billers = apiGet('/api/v1/billers?page=1&limit=10', token, 'billers_init');
    const firstBillerId = billers.json('data.0.id') || '1';
    users.push({
      accessToken: token,
      billerId: String(firstBillerId),
      phoneNumber: phone,
    });
  }
  return { users };
}

export default function (data) {
  const user = data.users[(__VU - 1) % data.users.length];

  group('Step 1: Wallet summary read (GET /api/v1/wallets/me)', () => {
    const res = apiGet('/api/v1/wallets/me', user.accessToken, 'wallets_me');
    checkSuccessJson(res, 200, 'wallets_me');
  });

  group('Step 2: Biller catalog read (GET /api/v1/billers)', () => {
    const res = apiGet(
      '/api/v1/billers?page=1&limit=20',
      user.accessToken,
      'billers_list',
    );
    checkSuccessJson(res, 200, 'billers_list');
  });

  group('Step 3: Fee preview calculation (POST /api/v1/fees/preview)', () => {
    const res = apiPost(
      '/api/v1/fees/preview',
      {
        billerId: String(user.billerId || '1'),
        billAmount: '150.00',
        isAgentAssisted: false,
      },
      user.accessToken,
      'fees_preview',
      {},
      { responseCallback: http.expectedStatuses(200, 404) },
    );
    check(res, {
      'fees_preview 200 or 404': (r) => r.status === 200 || r.status === 404,
    });
  });

  group('Step 4: Paginated transactions & payments reads', () => {
    const txRes = apiGet(
      '/api/v1/wallets/me/transactions?page=1&limit=10',
      user.accessToken,
      'wallet_transactions',
    );
    checkSuccessJson(txRes, 200, 'wallet_transactions');

    const payRes = apiGet(
      '/api/v1/payments?page=1&limit=10',
      user.accessToken,
      'payments_list',
    );
    checkSuccessJson(payRes, 200, 'payments_list');
  });

  sleep(0.2);
}
