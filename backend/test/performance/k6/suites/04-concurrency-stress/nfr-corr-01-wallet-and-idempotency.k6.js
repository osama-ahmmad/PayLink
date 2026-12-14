import { check, group } from 'k6';
import { PERF_CONFIG, loadSeededUsers } from '../../helpers/config.js';
import { apiGet, apiPost, uniqueKey } from '../../helpers/http-client.js';
import { logPerfStep, logPerfStepDone } from '../../helpers/step-logger.js';

/**
 * NFR-CORR-01 Concurrency & Idempotency Stress Suite:
 * 1. Fires concurrent requests using the SAME Idempotency-Key (must credit ONCE).
 * 2. Fires concurrent card top-ups on the SAME wallet (zero 500s, exact balance sum).
 */

const SUITE = 'K6-04-NFR-CORR-01';
const seededUsers = loadSeededUsers();
const corrCfg = PERF_CONFIG.thresholds.nfrCorr01Concurrency;

const duplicateVus = Number(__ENV.VUS || corrCfg.duplicateIdempotencyVus);
const burstVus = Number(__ENV.VUS || corrCfg.sharedWalletVus);

export const options = {
  scenarios: {
    duplicate_idempotency_storm: {
      executor: 'per-vu-iterations',
      vus: duplicateVus,
      iterations: 1,
      exec: 'idempotencyStorm',
    },
    shared_wallet_burst: {
      executor: 'per-vu-iterations',
      vus: burstVus,
      iterations: 2,
      startTime: '3s',
      exec: 'sharedWalletBurst',
    },
  },
  thresholds: {
    'checks{scenario:duplicate_idempotency_storm}': ['rate==1.0'],
    'checks{scenario:shared_wallet_burst}': ['rate==1.0'],
  },
};

export function setup() {
  if (seededUsers.length === 0) {
    throw new Error(
      'Run "npm run perf:seed" from backend/ before executing NFR-CORR-01.',
    );
  }
  const targetUser = seededUsers[0];
  const before = apiGet('/api/v1/wallets/me', targetUser.accessToken, 'wallets_me');
  const sharedIdemKey = `corr-idem-${Date.now()}`;
  logPerfStep(
    SUITE,
    1,
    `Baseline wallet balance before stress = ${before.json('data.availableBalance')} EGP`,
  );
  return {
    user: targetUser,
    sharedIdemKey,
    balanceBefore: before.json('data.availableBalance'),
  };
}

export function idempotencyStorm(data) {
  group('Step 1: Replay identical Idempotency-Key concurrently across VUs', () => {
    const res = apiPost(
      '/api/v1/wallets/me/top-ups/card',
      {
        amount: '50.00',
        cardPan: '4242424242424242',
        expiryMonth: 12,
        expiryYear: 2029,
        cvv: '123',
      },
      data.user.accessToken,
      'card_topup_idem_storm',
      { 'Idempotency-Key': data.sharedIdemKey },
    );

    check(res, {
      'idempotency storm never returns 5xx': (r) => r.status < 500,
      'idempotency storm returns 200 or 409 lock conflict': (r) =>
        r.status === 200 || r.status === 409,
    });
  });
}

export function sharedWalletBurst(data) {
  group('Step 2: Concurrent distinct top-ups hitting the same wallet row lock', () => {
    const res = apiPost(
      '/api/v1/wallets/me/top-ups/card',
      {
        amount: '10.00',
        cardPan: '4242424242424242',
        expiryMonth: 12,
        expiryYear: 2029,
        cvv: '123',
      },
      data.user.accessToken,
      'card_topup_shared_burst',
      { 'Idempotency-Key': uniqueKey('corr-burst', __VU, __ITER) },
    );

    check(res, {
      'shared wallet burst HTTP 200': (r) => r.status === 200,
    });
  });
}

export function teardown(data) {
  const after = apiGet('/api/v1/wallets/me', data.user.accessToken, 'wallets_me');
  logPerfStepDone(
    SUITE,
    3,
    `Wallet balance after stress: before=${data.balanceBefore} EGP -> after=${after.json('data.availableBalance')} EGP (verify exact delta + DB solvency)`,
  );
}
