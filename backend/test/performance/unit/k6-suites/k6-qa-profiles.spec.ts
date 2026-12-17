import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { test } from '../../fixtures/test-step.fixture.js';

const K6_ROOT = resolve(process.cwd(), 'test/performance/k6');

const QA_PROFILES = [
  {
    name: 'smoke',
    path: 'suites/01-smoke/health-auth-wallet-smoke.k6.js',
    requiresSafetyGuard: false,
  },
  {
    name: 'load',
    path: 'suites/06-load/paylink-mixed-load.k6.js',
    requiresSafetyGuard: false,
  },
  {
    name: 'stress',
    path: 'suites/07-stress/paylink-ramping-stress.k6.js',
    requiresSafetyGuard: true,
    guardEnv: 'ALLOW_STRESS_TEST',
  },
  {
    name: 'spike',
    path: 'suites/08-spike/paylink-burst-spike.k6.js',
    requiresSafetyGuard: false,
  },
  {
    name: 'soak',
    path: 'suites/09-soak/paylink-endurance-soak.k6.js',
    requiresSafetyGuard: true,
    guardEnv: 'ALLOW_SOAK_TEST',
  },
] as const;

test.describe('Performance Unit — 04 Approved QA k6 Profile Suite Audit', () => {
  test('[TC-PERF-UNIT-07] Provides reusable k6 scripts for Smoke, Load, Stress, Spike, and Soak with unified summary reporting & safety guards', async () => {
    await test.step('Step 1: Verify shared summary-reporter helper exists', () => {
      expect(existsSync(resolve(K6_ROOT, 'helpers/summary-reporter.js'))).toBe(
        true,
      );
    });

    await test.step('Step 2: Verify every profile exports options, summaryTrendStats, thresholds, and handleSummary', () => {
      for (const profile of QA_PROFILES) {
        const abs = resolve(K6_ROOT, profile.path);
        expect(existsSync(abs)).toBe(true);
        const content = readFileSync(abs, 'utf8');
        expect(content).toContain('export const options');
        expect(content).toContain('summaryTrendStats');
        expect(content).toContain('thresholds:');
        expect(content).toContain('export const handleSummary');
        expect(content).toContain(`buildK6HandleSummary('${profile.name}')`);
        if (profile.requiresSafetyGuard) {
          expect(content).toContain(profile.guardEnv);
        }
      }
    });
  });
});
