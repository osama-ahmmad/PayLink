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

const SUITE = 'K6-01-SMOKE';
const seededUsers = loadSeededUsers();
const smokeCfg = PERF_CONFIG.thresholds.smoke;

export const options = {
  summaryTrendStats: PAYLINK_SUMMARY_TREND_STATS,
  vus: Number(__ENV.VUS || smokeCfg.vus),
  duration: __ENV.DURATION || smokeCfg.duration,
  thresholds: {
    http_req_failed: [`rate<=${smokeCfg.maxErrorRate}`],
    http_req_duration: [
      `med<=${smokeCfg.p50Ms || 150}`,
      `p(95)<=${smokeCfg.p95Ms}`,
      `p(99)<=${smokeCfg.p99Ms || 750}`,
    ],
    checks: ['rate>=0.99'],
  },
};

export const handleSummary = buildK6HandleSummary('smoke');

export function setup() {
  logPerfStep(SUITE, 1, `Verify /health/db at ${PERF_CONFIG.baseUrl}`);
  const health = apiGet('/health/db', null, 'health_db');
  check(health, { 'setup health/db is 200': (r) => r.status === 200 });
  logPerfStepDone(SUITE, 1, 'Database health check passed');

  if (seededUsers.length > 0) {
    logPerfStepDone(SUITE, 2, `Loaded ${seededUsers.length} seeded users`);
    return { users: seededUsers };
  }

  logPerfStep(SUITE, 2, 'No generated pool found; registering fallback smoke user');
  const phone = `010${String(Date.now()).slice(-8)}`;
  const password = 'PayLinkPerf!2026';
  apiPost(
    '/api/v1/users/register',
    { phoneNumber: phone, fullName: 'K6 Smoke User', password },
    null,
    'register_smoke',
  );
  const login = apiPost(
    '/api/v1/auth/login',
    { phoneNumber: phone, password },
    null,
    'login_smoke',
  );
  const token = login.json('data.accessToken');
  logPerfStepDone(SUITE, 2, 'Authenticated fallback smoke user');
  return {
    users: [{ accessToken: token, billerId: '1', phoneNumber: phone }],
  };
}

export default function (data) {
  const user = data.users[(__VU - 1) % data.users.length];

  group('Step 1: Verify GET /health/db', () => {
    const res = apiGet('/health/db', null, 'health_db');
    check(res, { 'health/db 200': (r) => r.status === 200 });
  });

  group('Step 2: Fetch authenticated wallet summary (GET /api/v1/wallets/me)', () => {
    const res = apiGet('/api/v1/wallets/me', user.accessToken, 'wallets_me');
    checkSuccessJson(res, 200, 'wallets_me');
  });

  group('Step 3: List active billers (GET /api/v1/billers)', () => {
    const res = apiGet(
      '/api/v1/billers?page=1&limit=20',
      user.accessToken,
      'billers_list',
    );
    checkSuccessJson(res, 200, 'billers_list');
  });

  group('Step 4: Preview service fee (POST /api/v1/fees/preview)', () => {
    const res = apiPost(
      '/api/v1/fees/preview',
      {
        billerId: String(user.billerId || '1'),
        billAmount: '100.00',
        isAgentAssisted: false,
      },
      user.accessToken,
      'fees_preview',
      {},
      { responseCallback: http.expectedStatuses(200, 404) },
    );
    check(res, {
      'fees_preview status is 200 or 404 (if no fee config seeded)': (r) =>
        r.status === 200 || r.status === 404,
    });
  });

  sleep(0.5);
}

export function teardown() {
  logPerfStepDone(SUITE, 3, 'Smoke suite finished cleanly');
}
