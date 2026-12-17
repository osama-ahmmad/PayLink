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
 * Controlled Endurance / Soak Test.
 *
 * SAFETY GUARD: Soak tests require explicit opt-in via `ALLOW_SOAK_TEST=true`
 * and must only execute against an isolated test environment.
 */
const SUITE = 'K6-09-SOAK';
const seededUsers = loadSeededUsers();
const soakCfg = PERF_CONFIG.thresholds.soak;

export const options = {
  summaryTrendStats: PAYLINK_SUMMARY_TREND_STATS,
  vus: Number(__ENV.VUS || soakCfg.vus),
  duration: __ENV.DURATION || soakCfg.duration,
  thresholds: {
    http_req_failed: [`rate<${soakCfg.maxErrorRate}`],
    http_req_duration: [
      `med<=${soakCfg.p50Ms}`,
      `p(95)<=${soakCfg.p95Ms}`,
      `p(99)<=${soakCfg.p99Ms}`,
    ],
    checks: ['rate>=0.99'],
  },
};

export const handleSummary = buildK6HandleSummary('soak');

export function setup() {
  if (__ENV.ALLOW_SOAK_TEST !== 'true') {
    throw new Error(
      'SAFETY GUARD: Soak tests require explicit opt-in (ALLOW_SOAK_TEST=true) against an isolated test environment.',
    );
  }

  logPerfStep(SUITE, 1, `Verify isolated target health at ${PERF_CONFIG.baseUrl}`);
  const health = apiGet('/health/db', null, 'health_db');
  check(health, { 'setup health/db is 200': (r) => r.status === 200 });
  logPerfStepDone(SUITE, 1, 'Target stack healthy for soak endurance run');

  if (seededUsers.length > 0) {
    return { users: seededUsers };
  }

  const phone = `010${String(Date.now()).slice(-8)}`;
  const password = 'PayLinkPerf!2026';
  apiPost(
    '/api/v1/users/register',
    { phoneNumber: phone, fullName: 'Soak Fallback User', password },
    null,
    'register_soak',
  );
  const login = apiPost(
    '/api/v1/auth/login',
    { phoneNumber: phone, password },
    null,
    'login_soak',
  );
  return {
    users: [{ accessToken: login.json('data.accessToken'), billerId: '1' }],
  };
}

export default function (data) {
  const user = data.users[(__VU - 1) % data.users.length];

  group('Step 1: Sustained wallet & profile reads', () => {
    const me = apiGet('/api/v1/auth/me', user.accessToken, 'soak_auth_me');
    checkSuccessJson(me, 200, 'soak_auth_me');

    const wallet = apiGet('/api/v1/wallets/me', user.accessToken, 'soak_wallet');
    checkSuccessJson(wallet, 200, 'soak_wallet');
  });

  group('Step 2: Sustained catalog & paginated history reads', () => {
    const billers = apiGet('/api/v1/billers?page=1&limit=20', user.accessToken, 'soak_billers');
    checkSuccessJson(billers, 200, 'soak_billers');

    const tx = apiGet(
      '/api/v1/wallets/me/transactions?page=1&limit=10',
      user.accessToken,
      'soak_wallet_tx',
    );
    checkSuccessJson(tx, 200, 'soak_wallet_tx');
  });

  sleep(0.5);
}
