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

const SUITE = 'K6-08-SPIKE';
const seededUsers = loadSeededUsers();
const spikeCfg = PERF_CONFIG.thresholds.spike;

const baselineVus = Number(__ENV.BASELINE_VUS || spikeCfg.baselineVus);
const peakVus = Number(__ENV.PEAK_VUS || spikeCfg.peakVus);

export const options = {
  summaryTrendStats: PAYLINK_SUMMARY_TREND_STATS,
  stages: [
    { duration: __ENV.WARMUP_DURATION || '5s', target: baselineVus },
    { duration: __ENV.SURGE_DURATION || '5s', target: peakVus },
    { duration: __ENV.HOLD_DURATION || '10s', target: peakVus },
    { duration: __ENV.DROP_DURATION || '5s', target: baselineVus },
    { duration: __ENV.COOLDOWN_DURATION || '5s', target: 0 },
  ],
  thresholds: {
    http_req_failed: [`rate<${spikeCfg.maxErrorRate}`],
    http_req_duration: [
      `p(95)<=${spikeCfg.p95Ms}`,
      `p(99)<=${spikeCfg.p99Ms}`,
    ],
    checks: ['rate>=0.95'],
  },
};

export const handleSummary = buildK6HandleSummary('spike');

export function setup() {
  logPerfStep(SUITE, 1, `Verify /health/db at ${PERF_CONFIG.baseUrl}`);
  const health = apiGet('/health/db', null, 'health_db');
  check(health, { 'setup health/db is 200': (r) => r.status === 200 });
  logPerfStepDone(SUITE, 1, 'Target stack healthy for spike test');

  if (seededUsers.length > 0) {
    return { users: seededUsers };
  }

  const phone = `010${String(Date.now()).slice(-8)}`;
  const password = 'PayLinkPerf!2026';
  apiPost(
    '/api/v1/users/register',
    { phoneNumber: phone, fullName: 'Spike Fallback User', password },
    null,
    'register_spike',
  );
  const login = apiPost(
    '/api/v1/auth/login',
    { phoneNumber: phone, password },
    null,
    'login_spike',
  );
  return {
    users: [{ accessToken: login.json('data.accessToken'), billerId: '1' }],
  };
}

export default function (data) {
  const user = data.users[(__VU - 1) % data.users.length];

  group('Step 1: Burst health & authenticated wallet probe', () => {
    const h = apiGet('/health/db', null, 'spike_health');
    check(h, { 'spike health 200': (r) => r.status === 200 });

    const w = apiGet('/api/v1/wallets/me', user.accessToken, 'spike_wallet');
    checkSuccessJson(w, 200, 'spike_wallet');
  });

  group('Step 2: Burst biller catalog & payments history read', () => {
    const b = apiGet('/api/v1/billers?page=1&limit=20', user.accessToken, 'spike_billers');
    checkSuccessJson(b, 200, 'spike_billers');

    const p = apiGet('/api/v1/payments?page=1&limit=10', user.accessToken, 'spike_payments');
    checkSuccessJson(p, 200, 'spike_payments');
  });

  sleep(0.1);
}
