import { check, group } from 'k6';
import { Trend } from 'k6/metrics';
import { PERF_CONFIG, loadSeededUsers } from '../../helpers/config.js';
import { apiGet, checkSuccessJson } from '../../helpers/http-client.js';
import { logPerfStep, logPerfStepDone } from '../../helpers/step-logger.js';

/**
 * NFR-RESI-01 Fault Isolation / Chaos Load Suite:
 * Run `docker compose stop mock-aquaco` in another terminal before/during this
 * suite and confirm operational ElectroCo & Wallet endpoints sustain 0% errors
 * and p(95) <= 250ms with zero cascading degradation.
 */

const SUITE = 'K6-05-NFR-RESI-01';
const seededUsers = loadSeededUsers();
const resiCfg = PERF_CONFIG.thresholds.nfrResi01Isolation;

const operationalLatency = new Trend('paylink_operational_biller_ms', true);

const targetRps = Number(__ENV.TARGET_RPS || resiCfg.electroCoRps);
const targetDuration = __ENV.DURATION || resiCfg.duration;

export const options = {
  scenarios: {
    operational_biller_traffic: {
      executor: 'constant-arrival-rate',
      rate: targetRps,
      timeUnit: '1s',
      duration: targetDuration,
      preAllocatedVUs: Math.max(10, targetRps),
      maxVUs: Math.max(30, targetRps * 2),
    },
  },
  thresholds: {
    http_req_failed: [`rate<=${resiCfg.maxErrorRate}`],
    paylink_operational_biller_ms: [`p(95)<=${resiCfg.p95Ms}`],
  },
};

export function setup() {
  if (seededUsers.length === 0) {
    throw new Error(
      'Run "npm run perf:seed" from backend/ before executing NFR-RESI-01.',
    );
  }
  logPerfStep(
    SUITE,
    1,
    `Testing operational biller isolation (${resiCfg.electroCoRps} req/s for ${resiCfg.duration}; stop mock-aquaco to simulate outage)`,
  );
  return { users: seededUsers };
}

export default function (data) {
  const user = data.users[(__VU + __ITER) % data.users.length];

  group('Step 1: Verify operational ElectroCo catalog & wallet endpoints stay unaffected', () => {
    const res = apiGet(
      '/api/v1/billers?page=1&limit=10',
      user.accessToken,
      'electroco_isolation_catalog',
    );
    operationalLatency.add(res.timings.duration);
    checkSuccessJson(res, 200, 'electroco_isolation_catalog');

    const wal = apiGet(
      '/api/v1/wallets/me',
      user.accessToken,
      'electroco_isolation_wallet',
    );
    check(wal, { 'wallet remains 200 during biller outage': (r) => r.status === 200 });
  });
}

export function teardown() {
  logPerfStepDone(
    SUITE,
    2,
    'NFR-RESI-01 fault-isolation run complete (remember to run `docker compose start mock-aquaco`)',
  );
}
