#!/usr/bin/env node
/**
 * Interactive Grafana k6 Launcher.
 *
 * Prompts for:
 *   - Suite (Smoke / Read Baseline / 100 rps Payments / Concurrency Stress / Resilience)
 *   - Virtual Users (VUs) or Target Requests/sec (RPS)
 *   - Duration (e.g., 20s, 30s, 60s)
 *   - Target Base URL
 *   - Optional auto-seeding of the JSON user pool
 *
 * Usage:
 *   npm run perf:k6
 */

import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { stdin as input, stdout as output } from 'node:process';

const K6_SUITES = [
  {
    key: '1',
    name: '01 - Smoke Suite (Health, Wallet, Billers, Fee Preview)',
    scriptPath:
      'test/performance/k6/suites/01-smoke/health-auth-wallet-smoke.k6.js',
    metricType: 'vus',
    defaultVus: 3,
    defaultDuration: '20s',
    recommendedSeedUsers: 10,
  },
  {
    key: '2',
    name: '02 - Read Baseline (Indexed Wallet, Transactions, Payments, Billers)',
    scriptPath:
      'test/performance/k6/suites/02-read-baseline/wallet-and-catalog-reads.k6.js',
    metricType: 'vus',
    defaultVus: 25,
    defaultDuration: '30s',
    recommendedSeedUsers: 25,
  },
  {
    key: '3',
    name: '03 - Payments Throughput NFR-PERF-01 (Sustained req/s)',
    scriptPath:
      'test/performance/k6/suites/03-payments-throughput/nfr-perf-01-100rps-payments.k6.js',
    metricType: 'rps',
    defaultRps: 100,
    defaultDuration: '60s',
    recommendedSeedUsers: 100,
  },
  {
    key: '4',
    name: '04 - Concurrency Stress NFR-CORR-01 (Idempotency & Shared Wallet)',
    scriptPath:
      'test/performance/k6/suites/04-concurrency-stress/nfr-corr-01-wallet-and-idempotency.k6.js',
    metricType: 'burst',
    defaultVus: 10,
    defaultDuration: null,
    recommendedSeedUsers: 5,
  },
  {
    key: '5',
    name: '05 - Resilience / Chaos NFR-RESI-01 (Biller Fault Isolation)',
    scriptPath:
      'test/performance/k6/suites/05-resilience-chaos/nfr-resi-01-biller-isolation.k6.js',
    metricType: 'rps',
    defaultRps: 20,
    defaultDuration: '30s',
    recommendedSeedUsers: 20,
  },
];

function runNodeScript(scriptPath, args, envOverrides = {}) {
  return new Promise((resolvePromise, rejectPromise) => {
    const child = spawn(process.execPath, [scriptPath, ...args], {
      stdio: 'inherit',
      env: { ...process.env, ...envOverrides },
    });
    child.on('error', rejectPromise);
    child.on('exit', (code) => resolvePromise(code ?? 1));
  });
}

async function askWithDefault(rl, promptText, defaultValue) {
  const answer = (await rl.question(`${promptText} [${defaultValue}]: `)).trim();
  return answer.length > 0 ? answer : String(defaultValue);
}

async function askPositiveInt(rl, promptText, defaultValue) {
  while (true) {
    const raw = await askWithDefault(rl, promptText, defaultValue);
    const num = Number.parseInt(raw, 10);
    if (Number.isInteger(num) && num > 0) {
      return num;
    }
    console.log('  ! Please enter a positive whole number.');
  }
}

async function main() {
  const rl = createInterface({ input, output });

  try {
    console.log('\n======================================================');
    console.log('   PayLink Interactive Grafana k6 Launcher');
    console.log('======================================================');
    for (const s of K6_SUITES) {
      console.log(`  [${s.key}] ${s.name}`);
    }
    console.log('');

    let selected = null;
    while (!selected) {
      const choice = await askWithDefault(rl, 'Select k6 suite (1-5)', '1');
      selected = K6_SUITES.find((s) => s.key === choice) ?? null;
      if (!selected) {
        console.log('  ! Invalid choice. Enter 1, 2, 3, 4, or 5.');
      }
    }

    const baseUrl = await askWithDefault(
      rl,
      'Target Base URL',
      'http://127.0.0.1:3000',
    );

    const k6Env = { BASE_URL: baseUrl };
    let seedSuggested = selected.recommendedSeedUsers;
    let loadSummary = '';

    if (selected.metricType === 'rps') {
      const rps = await askPositiveInt(
        rl,
        'Target requests per second (RPS)',
        selected.defaultRps,
      );
      const duration = await askWithDefault(
        rl,
        'Test duration (e.g. 15s, 30s, 60s)',
        selected.defaultDuration,
      );
      k6Env.TARGET_RPS = String(rps);
      k6Env.DURATION = duration;
      seedSuggested = Math.max(10, Math.min(rps, 100));
      loadSummary = `${rps} req/s for ${duration}`;
    } else if (selected.metricType === 'burst') {
      const vus = await askPositiveInt(
        rl,
        'Concurrent virtual users (VUs) hitting same wallet',
        selected.defaultVus,
      );
      k6Env.VUS = String(vus);
      seedSuggested = 5;
      loadSummary = `${vus} simultaneous VUs (burst)`;
    } else {
      const vus = await askPositiveInt(
        rl,
        'Number of virtual users (VUs)',
        selected.defaultVus,
      );
      const duration = await askWithDefault(
        rl,
        'Test duration (e.g. 10s, 20s, 60s)',
        selected.defaultDuration,
      );
      k6Env.VUS = String(vus);
      k6Env.DURATION = duration;
      seedSuggested = Math.max(vus, 5);
      loadSummary = `${vus} VUs for ${duration}`;
    }

    const poolExists = existsSync(
      resolve(
        process.cwd(),
        'test/performance/resources/test-data/generated-perf-users.json',
      ),
    );
    const seedAnswer = (
      await askWithDefault(
        rl,
        `Seed fresh funded PayLink users first? (y/n)`,
        poolExists ? 'n' : 'y',
      )
    ).toLowerCase();

    let seedCount = seedSuggested;
    if (seedAnswer === 'y' || seedAnswer === 'yes') {
      seedCount = await askPositiveInt(
        rl,
        'How many funded users to seed?',
        seedSuggested,
      );
    }

    rl.close();

    if (seedAnswer === 'y' || seedAnswer === 'yes') {
      console.log(`\n▶ Seeding ${seedCount} funded users against ${baseUrl} ...`);
      const seedCode = await runNodeScript(
        'test/performance/fixtures/seed-perf-pool.mjs',
        [],
        {
          PERF_BASE_URL: baseUrl,
          PERF_USER_COUNT: String(seedCount),
        },
      );
      if (seedCode !== 0) {
        process.exit(seedCode);
      }
    }

    console.log('\n┌─ [k6 Run Configuration]');
    console.log(`│  Suite  : ${selected.name}`);
    console.log(`│  Target : ${baseUrl}`);
    console.log(`│  Load   : ${loadSummary}`);
    console.log('└─────────────────────────────────────────────────────\n');

    const code = await runNodeScript(
      'test/performance/fixtures/run-tool.mjs',
      ['k6', selected.scriptPath],
      k6Env,
    );
    process.exit(code);
  } catch (err) {
    rl.close();
    console.error(`✖ Interactive k6 launcher failed: ${err.message}`);
    process.exit(1);
  }
}

main();
