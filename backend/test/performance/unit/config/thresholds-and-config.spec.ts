import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { test } from '../../fixtures/test-step.fixture.js';
import { PAYLINK_PERF_THRESHOLDS } from '../../resources/test-data/performance-thresholds.data.js';

const TEST_DATA_DIR = resolve(
  process.cwd(),
  'test/performance/resources/test-data',
);

test.describe('Performance Unit — 01 Config / SLA Thresholds & CSV Schema Suite', () => {
  test('[TC-PERF-UNIT-01] Aligns perf-config.json with docs/requirements.md NFR-PERF-01 & NFR-RESI-01 SLAs', async () => {
    const config = await test.step(
      'Step 1: Load and parse resources/test-data/perf-config.json',
      () =>
        JSON.parse(
          readFileSync(resolve(TEST_DATA_DIR, 'perf-config.json'), 'utf8'),
        ) as {
          baseUrl: string;
          apiPrefix: string;
          thresholds: {
            smoke: { vus: number; p95Ms: number; maxErrorRate: number };
            readBaseline: { p95Ms: number; p99Ms: number; maxErrorRate: number };
            nfrPerf01Payments: {
              targetRps: number;
              duration: string;
              p95Ms: number;
              maxErrorRate: number;
            };
            nfrResi01Isolation: { p95Ms: number; maxErrorRate: number };
          };
        },
    );

    await test.step(
      'Step 2: Assert NFR-PERF-01 requires >= 100 req/s for 60s and p95 <= 200ms',
      () => {
        expect(config.apiPrefix).toBe('/api/v1');
        expect(config.thresholds.nfrPerf01Payments.targetRps).toBe(
          PAYLINK_PERF_THRESHOLDS.nfrPerf01.targetThroughputRps,
        );
        expect(config.thresholds.nfrPerf01Payments.duration).toBe(
          `${PAYLINK_PERF_THRESHOLDS.nfrPerf01.sustainedDurationSeconds}s`,
        );
        expect(config.thresholds.nfrPerf01Payments.p95Ms).toBeLessThanOrEqual(
          PAYLINK_PERF_THRESHOLDS.nfrPerf01.p95LatencyMs,
        );
      },
    );

    await test.step(
      'Step 3: Assert Smoke and NFR-RESI-01 enforce 0% error rate',
      () => {
        expect(config.thresholds.smoke.maxErrorRate).toBe(0);
        expect(config.thresholds.nfrResi01Isolation.maxErrorRate).toBe(0);
      },
    );
  });

  test('[TC-PERF-UNIT-02] Validates JMeter CSV template columns match seed-perf-pool.mjs export', async () => {
    const csvLines = await test.step(
      'Step 1: Read resources/test-data/jmeter-users.sample.csv',
      () =>
        readFileSync(
          resolve(TEST_DATA_DIR, 'jmeter-users.sample.csv'),
          'utf8',
        )
          .trim()
          .split(/\r?\n/),
    );

    await test.step(
      'Step 2: Verify header matches all 7 JMeter CSVDataSet variables and rows have 7 columns',
      () => {
        expect(csvLines[0]).toBe(
          'phoneNumber,password,email,accessToken,walletId,billerId,billReference',
        );
        expect(csvLines.length).toBeGreaterThanOrEqual(2);
        for (const row of csvLines.slice(1)) {
          expect(row.split(',')).toHaveLength(7);
        }
      },
    );
  });
});
