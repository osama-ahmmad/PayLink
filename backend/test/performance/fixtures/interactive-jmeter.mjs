#!/usr/bin/env node
/**
 * Interactive Apache JMeter Launcher (Desktop UI & CLI HTML Dashboard).
 *
 * Prompts for:
 *   - Suite (Smoke / 100 rps Load / Concurrency Stress)
 *   - Mode (1 = JMeter Desktop UI, 2 = JMeter CLI + HTML Dashboard)
 *   - Number of Virtual Users (Threads)
 *   - Ramp-up seconds
 *   - Loop Count or Duration (seconds)
 *   - Target Host & Port
 *   - Optional auto-seeding of the CSV user pool
 *
 * Usage:
 *   npm run perf:jmeter
 */

import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { stdin as input, stdout as output } from 'node:process';

const JMETER_SUITES = [
  {
    key: '1',
    name: '01 - Smoke Suite (Health -> Login -> Wallet -> Billers)',
    jmxPath: 'test/performance/jmeter/suites/01-smoke/paylink-smoke.jmx',
    reportName: 'smoke',
    defaultUsers: 5,
    defaultRampUp: 3,
    usesDuration: false,
    defaultLoops: 2,
  },
  {
    key: '2',
    name: '02 - Load Suite NFR-PERF-01 (100 req/s Sustained Payments)',
    jmxPath:
      'test/performance/jmeter/suites/02-load-nfr-perf-01/paylink-load-100rps.jmx',
    reportName: 'load-100rps',
    defaultUsers: 50,
    defaultRampUp: 10,
    usesDuration: true,
    defaultDuration: 60,
  },
  {
    key: '3',
    name: '03 - Concurrency Stress NFR-CORR-01 (Synchronized Wallet Burst)',
    jmxPath:
      'test/performance/jmeter/suites/03-stress-concurrency/paylink-concurrency-stress.jmx',
    reportName: 'concurrency',
    defaultUsers: 10,
    defaultRampUp: 1,
    usesDuration: false,
    defaultLoops: 1,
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
    console.log('   PayLink Interactive Apache JMeter Launcher');
    console.log('======================================================');
    for (const s of JMETER_SUITES) {
      console.log(`  [${s.key}] ${s.name}`);
    }
    console.log('');

    let selected = null;
    while (!selected) {
      const choice = await askWithDefault(rl, 'Select JMeter suite (1-3)', '1');
      selected = JMETER_SUITES.find((s) => s.key === choice) ?? null;
      if (!selected) {
        console.log('  ! Invalid choice. Enter 1, 2, or 3.');
      }
    }

    console.log('\nRun Mode:');
    console.log('  [1] JMeter Desktop UI (opens graphical interface pre-configured)');
    console.log('  [2] JMeter CLI + Auto HTML Dashboard Report');
    let modeChoice = '';
    while (modeChoice !== '1' && modeChoice !== '2') {
      modeChoice = await askWithDefault(rl, 'Select mode (1-2)', '1');
    }

    const users = await askPositiveInt(
      rl,
      'Number of virtual users (Threads)',
      selected.defaultUsers,
    );
    const rampUp = await askPositiveInt(
      rl,
      'Ramp-up period (seconds)',
      selected.defaultRampUp,
    );

    let loops = selected.defaultLoops ?? 1;
    let duration = selected.defaultDuration ?? 60;
    if (selected.usesDuration) {
      duration = await askPositiveInt(
        rl,
        'Test duration (seconds)',
        selected.defaultDuration,
      );
    } else {
      loops = await askPositiveInt(
        rl,
        'Loops per user',
        selected.defaultLoops,
      );
    }

    const host = await askWithDefault(rl, 'Target server host', '127.0.0.1');
    const port = await askPositiveInt(rl, 'Target server port', 3000);

    const csvExists = existsSync(
      resolve(
        process.cwd(),
        'test/performance/resources/test-data/generated-jmeter-users.csv',
      ),
    );
    const seedDefault = csvExists ? 'n' : 'y';
    const seedAnswer = (
      await askWithDefault(
        rl,
        `Seed ${users} fresh funded PayLink users first? (y/n)`,
        seedDefault,
      )
    ).toLowerCase();

    rl.close();

    if (seedAnswer === 'y' || seedAnswer === 'yes') {
      console.log(`\n▶ Seeding ${users} funded users against http://${host}:${port} ...`);
      const seedCode = await runNodeScript(
        'test/performance/fixtures/seed-perf-pool.mjs',
        [],
        {
          PERF_BASE_URL: `http://${host}:${port}`,
          PERF_USER_COUNT: String(users),
        },
      );
      if (seedCode !== 0) {
        process.exit(seedCode);
      }
    }

    const jmeterProps = [
      `-Jhost=${host}`,
      `-Jport=${port}`,
      `-Jthreads=${users}`,
      `-JrampUp=${rampUp}`,
      `-Jloops=${loops}`,
      `-Jduration=${duration}`,
    ];

    console.log('\n┌─ [JMeter Run Configuration]');
    console.log(`│  Suite     : ${selected.name}`);
    console.log(`│  Mode      : ${modeChoice === '1' ? 'Desktop UI' : 'CLI + HTML Dashboard'}`);
    console.log(`│  Target    : http://${host}:${port}`);
    console.log(`│  Users     : ${users} threads (ramp-up ${rampUp}s)`);
    console.log(
      selected.usesDuration
        ? `│  Duration  : ${duration}s`
        : `│  Loops     : ${loops} per user`,
    );
    console.log('└─────────────────────────────────────────────────────\n');

    if (modeChoice === '1') {
      const code = await runNodeScript(
        'test/performance/fixtures/run-tool.mjs',
        ['jmeter-gui', selected.jmxPath, ...jmeterProps],
      );
      console.log(
        'Tip: In JMeter UI, click "View Results Tree" or "Summary Report" and press the green ▶ Play button (Ctrl+R).',
      );
      process.exit(code);
    }

    const code = await runNodeScript(
      'test/performance/fixtures/run-tool.mjs',
      ['jmeter-cli', selected.jmxPath, selected.reportName, ...jmeterProps],
    );
    process.exit(code);
  } catch (err) {
    rl.close();
    console.error(`✖ Interactive JMeter launcher failed: ${err.message}`);
    process.exit(1);
  }
}

main();
