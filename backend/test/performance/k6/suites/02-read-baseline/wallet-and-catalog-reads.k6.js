import { group, sleep } from 'k6';
import { PERF_CONFIG, loadSeededUsers } from '../../helpers/config.js';
import { apiGet, checkSuccessJson } from '../../helpers/http-client.js';
import { logPerfStep, logPerfStepDone } from '../../helpers/step-logger.js';

const SUITE = 'K6-02-READ-BASELINE';
const seededUsers = loadSeededUsers();
const readCfg = PERF_CONFIG.thresholds.readBaseline;

const readVus = Number(__ENV.VUS || readCfg.vus);
const readDuration = __ENV.DURATION || readCfg.duration;

export const options = {
  scenarios: {
    read_heavy_baseline: {
      executor: 'constant-vus',
      vus: readVus,
      duration: readDuration,
    },
  },
  thresholds: {
    http_req_failed: [`rate<${readCfg.maxErrorRate}`],
    http_req_duration: [
      `p(95)<=${readCfg.p95Ms}`,
      `p(99)<=${readCfg.p99Ms}`,
    ],
  },
};

export function setup() {
  if (seededUsers.length === 0) {
    throw new Error(
      'Run "npm run perf:seed" from backend/ first to generate performance users.',
    );
  }
  logPerfStep(
    SUITE,
    1,
    `Starting read-heavy baseline (${readCfg.vus} VUs for ${readCfg.duration}) across ${seededUsers.length} users`,
  );
  return { users: seededUsers };
}

export default function (data) {
  const user = data.users[(__VU + __ITER) % data.users.length];

  group('Step 1: GET /api/v1/wallets/me (derived ledger balance)', () => {
    const res = apiGet('/api/v1/wallets/me', user.accessToken, 'wallets_me');
    checkSuccessJson(res, 200, 'wallets_me');
  });

  group('Step 2: GET /api/v1/wallets/me/transactions (indexed ledger scan)', () => {
    const res = apiGet(
      '/api/v1/wallets/me/transactions?page=1&limit=20',
      user.accessToken,
      'wallets_me_transactions',
    );
    checkSuccessJson(res, 200, 'wallets_me_transactions');
  });

  group('Step 3: GET /api/v1/payments (indexed payment history)', () => {
    const res = apiGet(
      '/api/v1/payments?page=1&limit=20',
      user.accessToken,
      'payments_list',
    );
    checkSuccessJson(res, 200, 'payments_list');
  });

  group('Step 4: GET /api/v1/billers (catalog read)', () => {
    const res = apiGet(
      '/api/v1/billers?page=1&limit=20',
      user.accessToken,
      'billers_list',
    );
    checkSuccessJson(res, 200, 'billers_list');
  });

  sleep(0.2);
}

export function teardown() {
  logPerfStepDone(SUITE, 2, 'Read-heavy baseline completed');
}
