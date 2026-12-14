import { check, group } from 'k6';
import { Counter, Trend } from 'k6/metrics';
import { PERF_CONFIG, loadSeededUsers } from '../../helpers/config.js';
import { apiPost, uniqueKey } from '../../helpers/http-client.js';
import { logPerfStep, logPerfStepDone } from '../../helpers/step-logger.js';

/**
 * NFR-PERF-01 Sustained Throughput Suite:
 * - Target: 100 payments/sec sustained for 60s against responsive mock billers
 * - Latency SLA: p(95) <= 200ms
 *
 * IMPORTANT: Seed >= 100 VERIFIED funded users via `PERF_USER_COUNT=100 npm run perf:seed`
 * so per-user FraudModule velocity caps (5 payments / 60s) do not throttle the benchmark.
 */

const SUITE = 'K6-03-NFR-PERF-01';
const seededUsers = loadSeededUsers();
const perfCfg = PERF_CONFIG.thresholds.nfrPerf01Payments;

const paymentLatency = new Trend('paylink_payment_duration_ms', true);
const paymentsCompleted = new Counter('paylink_payments_completed_total');

export const options = {
  scenarios: {
    nfr_perf_01_100rps: {
      executor: 'constant-arrival-rate',
      rate: Number(__ENV.TARGET_RPS || perfCfg.targetRps),
      timeUnit: '1s',
      duration: __ENV.DURATION || perfCfg.duration,
      preAllocatedVUs: perfCfg.preAllocatedVUs,
      maxVUs: perfCfg.maxVUs,
    },
  },
  thresholds: {
    http_req_failed: [`rate<${perfCfg.maxErrorRate}`],
    paylink_payment_duration_ms: [`p(95)<=${perfCfg.p95Ms}`],
  },
};

export function setup() {
  if (seededUsers.length === 0) {
    throw new Error(
      'Run "PERF_USER_COUNT=100 npm run perf:seed" from backend/ before executing NFR-PERF-01.',
    );
  }
  logPerfStep(
    SUITE,
    1,
    `Starting NFR-PERF-01 benchmark (${__ENV.TARGET_RPS || perfCfg.targetRps} req/s for ${__ENV.DURATION || perfCfg.duration}, p95 <= ${perfCfg.p95Ms}ms)`,
  );
  return { users: seededUsers };
}

export default function (data) {
  const user = data.users[(__VU + __ITER) % data.users.length];
  const idempotencyKey = uniqueKey('perf-pay', __VU, __ITER);

  group('Step 1: Submit POST /api/v1/payments with unique Idempotency-Key', () => {
    const res = apiPost(
      '/api/v1/payments',
      {
        billerId: String(user.billerId || '1'),
        billReference: user.billReference || `MTR-PERF-${__VU}`,
        billAmount: '25.00',
      },
      user.accessToken,
      'payments_create',
      { 'Idempotency-Key': idempotencyKey },
    );

    paymentLatency.add(res.timings.duration);

    const ok = check(res, {
      'payment HTTP 200 or 201 or 202': (r) =>
        r.status === 200 || r.status === 201 || r.status === 202,
      'no HTTP 5xx server error': (r) => r.status < 500,
    });

    if (ok) {
      paymentsCompleted.add(1);
    }
  });
}

export function teardown() {
  logPerfStepDone(
    SUITE,
    2,
    'NFR-PERF-01 run complete — verify p95 <= 200ms and run DB solvency checks',
  );
}
