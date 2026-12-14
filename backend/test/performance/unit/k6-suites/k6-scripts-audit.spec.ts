import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { test } from '../../fixtures/test-step.fixture.js';
import { EXPECTED_K6_SUITES } from '../../resources/test-data/performance-thresholds.data.js';

const K6_ROOT = resolve(process.cwd(), 'test/performance/k6');

test.describe('Performance Unit — 02 k6 Suites / Script Structure & Contract Audit Suite', () => {
  test('[TC-PERF-UNIT-03] Contains all 3 k6 helper modules and all 5 modular k6 suites', async () => {
    await test.step('Step 1: Verify shared k6 helpers exist (config, http-client, step-logger)', () => {
      for (const helper of ['config.js', 'http-client.js', 'step-logger.js']) {
        expect(existsSync(resolve(K6_ROOT, 'helpers', helper))).toBe(true);
      }
    });

    await test.step('Step 2: Verify all 5 modular k6 suite files exist', () => {
      for (const suitePath of EXPECTED_K6_SUITES) {
        expect(existsSync(resolve(K6_ROOT, 'suites', suitePath))).toBe(true);
      }
    });
  });

  test('[TC-PERF-UNIT-04] Enforces options/thresholds, group steps, and Idempotency-Key across k6 suites', async () => {
    await test.step(
      'Step 1: Assert every k6 suite exports options with thresholds and uses group() steps',
      () => {
        for (const suitePath of EXPECTED_K6_SUITES) {
          const content = readFileSync(
            resolve(K6_ROOT, 'suites', suitePath),
            'utf8',
          );
          expect(content).toContain('export const options');
          expect(content).toContain('thresholds:');
          expect(content).toContain("group('Step ");
        }
      },
    );

    await test.step(
      'Step 2: Assert payment & concurrency stress suites attach Idempotency-Key headers',
      () => {
        const paymentSuite = readFileSync(
          resolve(
            K6_ROOT,
            'suites/03-payments-throughput/nfr-perf-01-100rps-payments.k6.js',
          ),
          'utf8',
        );
        const concurrencySuite = readFileSync(
          resolve(
            K6_ROOT,
            'suites/04-concurrency-stress/nfr-corr-01-wallet-and-idempotency.k6.js',
          ),
          'utf8',
        );

        expect(paymentSuite).toContain("'Idempotency-Key'");
        expect(paymentSuite).toContain('constant-arrival-rate');
        expect(concurrencySuite).toContain("'Idempotency-Key'");
        expect(concurrencySuite).toContain('duplicate_idempotency_storm');
      },
    );
  });
});
