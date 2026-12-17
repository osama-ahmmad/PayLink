import { check, group, sleep } from 'k6';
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

/**
 * Controlled Progressive Ramping Stress Test.
 *
 * SAFETY GUARD: Stress tests must NEVER run uncontrolled against shared or
 * production environments. Explicit opt-in via `ALLOW_STRESS_TEST=true` is required.
 */
const SUITE = 'K6-07-STRESS';
const seededUsers = loadSeededUsers();
const stressCfg = PERF_CONFIG.thresholds.stress;

export const options = {
  summaryTrendStats: PAYLINK_SUMMARY_TREND_STATS,
  stages: [
    { duration: __ENV.STAGE1_DURATION || '15s', target: Number(__ENV.STAGE1_VUS || stressCfg.stage1Vus) },
    { duration: __ENV.STAGE2_DURATION || '20s', target: Number(__ENV.STAGE2_VUS || stressCfg.stage2Vus) },
    { duration: __ENV.STAGE3_DURATION || '20s', target: Number(__ENV.STAGE3_VUS || stressCfg.stage3Vus) },
    { duration: __ENV.RECOVERY_DURATION || '15s', target: 5 },
    { duration: '5s', target: 0 },
  ],
  thresholds: {
    http_req_failed: [`rate<${stressCfg.maxErrorRate}`],
    http_req_duration: [
      `p(95)<=${stressCfg.p95Ms}`,
      `p(99)<=${stressCfg.p99Ms}`,
    ],
    checks: ['rate>=0.95'],
  },
};

export const handleSummary = buildK6HandleSummary('stress');

export function setup() {
  if (__ENV.ALLOW_STRESS_TEST !== 'true') {
    throw new Error(
      'SAFETY GUARD: Stress tests require explicit opt-in (ALLOW_STRESS_TEST=true) against an isolated test environment.',
    );
  }

  logPerfStep(SUITE, 1, `Verify isolated target health at ${PERF_CONFIG.baseUrl}`);
  const health = apiGet('/health/db', null, 'health_db');
  check(health, { 'setup health/db is 200': (r) => r.status === 200 });
  logPerfStepDone(SUITE, 1, 'Target stack healthy for controlled stress run');

  if (seededUsers.length > 0) {
    return { users: seededUsers };
  }

  const phone = `010${String(Date.now()).slice(-8)}`;
  const password = 'PayLinkPerf!2026';
  apiPost(
    '/api/v1/users/register',
    { phoneNumber: phone, fullName: 'Stress Fallback User', password },
    null,
    'register_stress',
  );
  const login = apiPost(
    '/api/v1/auth/login',
    { phoneNumber: phone, password },
    null,
    'login_stress',
  );
  return {
    users: [{ accessToken: login.json('data.accessToken'), billerId: '1' }],
  };
}

export default function (data) {
  const user = data.users[(__VU - 1) % data.users.length];

  group('Step 1: Stress wallet balance read', () => {
    const res = apiGet('/api/v1/wallets/me', user.accessToken, 'stress_wallets_me');
    checkSuccessJson(res, 200, 'stress_wallets_me');
  });

  group('Step 2: Stress biller catalog & transactions', () => {
    const catalog = apiGet(
      '/api/v1/billers?page=1&limit=20',
      user.accessToken,
      'stress_billers',
    );
    checkSuccessJson(catalog, 200, 'stress_billers');

    const tx = apiGet(
      '/api/v1/wallets/me/transactions?page=1&limit=10',
      user.accessToken,
      'stress_wallet_tx',
    );
    checkSuccessJson(tx, 200, 'stress_wallet_tx');
  });

  sleep(0.1);
}
