#!/usr/bin/env node
/**
 * Runs the full PayLink QA automation pipeline in deterministic sequence,
 * always generating the unified JUnit/JSON/HTML report even if a suite fails.
 */

import { spawn } from 'node:child_process';
import { resolve } from 'node:path';

function runNodeScript(scriptRelPath, args = [], extraEnv = {}) {
  return new Promise((resolvePromise, rejectPromise) => {
    const absScript = resolve(process.cwd(), scriptRelPath);
    const mergedEnv = { ...process.env, ...extraEnv };
    for (const [key, val] of Object.entries(mergedEnv)) {
      if (val === undefined) {
        delete mergedEnv[key];
      }
    }
    const child = spawn(process.execPath, [absScript, ...args], {
      stdio: 'inherit',
      env: mergedEnv,
      shell: false,
    });
    child.on('error', rejectPromise);
    child.on('exit', (code) => resolvePromise(code ?? 1));
  });
}

async function main() {
  const suites = [
    ['unit', []],
    ['api-e2e', ['--e2e', 'test/api/e2e', '--no-file-parallelism']],
    ['security', ['--e2e', 'test/security', '--no-file-parallelism']],
    ['e2e-workflows', ['--e2e', 'test/e2e-workflows', '--no-file-parallelism']],
    [
      'e2e-core',
      [
        '--e2e',
        '--no-file-parallelism',
        '--exclude',
        'test/api/**',
        '--exclude',
        'test/security/**',
        '--exclude',
        'test/e2e-workflows/**',
        '--exclude',
        'test/integration/**',
      ],
    ],
  ];

  if (process.env.QA_STACK_URL || process.env.RUN_INTEGRATION === 'true') {
    suites.push([
      'integration',
      ['--e2e', 'test/integration', '--no-file-parallelism'],
    ]);
  }

  let overallExit = 0;
  for (const [name, args] of suites) {
    console.log(`\n========== [QA ALL] Running suite: ${name} ==========`);
    // Unit suites must run strictly offline without an external DATABASE_URL in process.env
    const envOverrides = name === 'unit' ? { DATABASE_URL: undefined } : {};
    const code = await runNodeScript(
      'scripts/qa/run-suite.mjs',
      [name, ...args],
      envOverrides,
    );
    if (code !== 0) {
      overallExit = 1;
    }
  }

  console.log('\n========== [QA ALL] Generating Unified QA Report ==========');
  await runNodeScript('scripts/qa/generate-qa-report.mjs');
  process.exit(overallExit);
}

main().catch((err) => {
  console.error(`[qa-all] Fatal error: ${err.message}`);
  process.exit(1);
});
