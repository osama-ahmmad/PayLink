/**
 * Official PayLink Performance, Concurrency & Resilience SLA contracts
 * derived directly from docs/requirements.md (NFR-PERF-01, NFR-CORR-01, NFR-RESI-01).
 */

export const PAYLINK_PERF_THRESHOLDS = {
  nfrPerf01: {
    targetThroughputRps: 100,
    sustainedDurationSeconds: 60,
    p95LatencyMs: 200,
    maxErrorRate: 0.01,
  },
  readBaseline: {
    p95LatencyMs: 150,
    p99LatencyMs: 300,
    maxErrorRate: 0.01,
  },
  smoke: {
    vus: 3,
    durationSeconds: 20,
    p95LatencyMs: 500,
    maxErrorRate: 0.0,
  },
  nfrResi01: {
    electroCoP95LatencyMs: 250,
    electroCoMaxErrorRate: 0.0,
  },
  nfrCorr01: {
    concurrentHoldBurstVus: 10,
    duplicateIdempotencyVus: 8,
  },
} as const;

export const EXPECTED_K6_SUITES = [
  '01-smoke/health-auth-wallet-smoke.k6.js',
  '02-read-baseline/wallet-and-catalog-reads.k6.js',
  '03-payments-throughput/nfr-perf-01-100rps-payments.k6.js',
  '04-concurrency-stress/nfr-corr-01-wallet-and-idempotency.k6.js',
  '05-resilience-chaos/nfr-resi-01-biller-isolation.k6.js',
] as const;

export const EXPECTED_JMETER_PLANS = [
  '01-smoke/paylink-smoke.jmx',
  '02-load-nfr-perf-01/paylink-load-100rps.jmx',
  '03-stress-concurrency/paylink-concurrency-stress.jmx',
] as const;
