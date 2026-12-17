#!/usr/bin/env node
/**
 * Smart cross-platform launcher for Grafana k6 and Apache JMeter (GUI & CLI).
 *
 * Launches Apache JMeter directly via `java -jar ApacheJMeter.jar` (shell: false)
 * so paths containing spaces (e.g., "Advanced SW") never split and jmeter.bat
 * never hangs on "Press any key to continue".
 *
 * Usage:
 *   node test/performance/fixtures/run-tool.mjs k6 <suite-relative-path> [k6 args...]
 *   node test/performance/fixtures/run-tool.mjs jmeter-gui [jmx-relative-path]
 *   node test/performance/fixtures/run-tool.mjs jmeter-cli <jmx-relative-path> <report-name> [jmeter args...]
 */

import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, rmSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';

const isWindows = process.platform === 'win32';

function findFirstExisting(candidates) {
  for (const candidate of candidates) {
    if (candidate && existsSync(candidate)) {
      return candidate;
    }
  }
  return null;
}

function resolveK6Binary() {
  if (process.env.K6_BIN && existsSync(process.env.K6_BIN)) {
    return process.env.K6_BIN;
  }
  const found = findFirstExisting(
    isWindows
      ? [
          'C:\\Program Files\\k6\\k6.exe',
          join(homedir(), 'AppData\\Local\\Programs\\k6\\k6.exe'),
          join(homedir(), 'scoop\\shims\\k6.exe'),
        ]
      : ['/usr/local/bin/k6', '/usr/bin/k6', '/opt/homebrew/bin/k6'],
  );
  if (found) {
    return found;
  }
  const probe = spawnSync(isWindows ? 'k6.exe' : 'k6', ['version'], {
    stdio: 'ignore',
    shell: false,
  });
  return probe.status === 0 ? (isWindows ? 'k6.exe' : 'k6') : null;
}

function resolveJMeterHome() {
  const candidates = [
    process.env.JMETER_HOME,
    join(homedir(), 'tools', 'apache-jmeter-5.6.3'),
    'C:\\tools\\apache-jmeter-5.6.3',
    'C:\\Program Files\\apache-jmeter-5.6.3',
    '/opt/homebrew/opt/jmeter/libexec',
    '/usr/share/jmeter',
  ];

  for (const dir of candidates) {
    if (dir && existsSync(join(dir, 'bin', 'ApacheJMeter.jar'))) {
      return dir;
    }
  }
  return null;
}

function runCommand(cmd, args, { detached = false } = {}) {
  return new Promise((resolvePromise, rejectPromise) => {
    const child = spawn(cmd, args, {
      stdio: detached ? 'ignore' : 'inherit',
      shell: false,
      detached,
    });

    if (detached) {
      child.unref();
      resolvePromise(0);
      return;
    }

    child.on('error', (err) => rejectPromise(err));
    child.on('exit', (code) => resolvePromise(code ?? 1));
  });
}

function buildJMeterInvocation(jmeterArgs, { gui = false } = {}) {
  const jmeterHome = resolveJMeterHome();
  if (jmeterHome) {
    const jarPath = join(jmeterHome, 'bin', 'ApacheJMeter.jar');
    const jvmArgs = ['-Xms256m', '-Xmx1024m'];
    if (gui && isWindows) {
      // Prevents Java 21 + Windows Direct3D Swing ghosting/overlap artifacts
      jvmArgs.push('-Dsun.java2d.d3d=false');
    }
    return {
      cmd: 'java',
      args: [...jvmArgs, '-jar', jarPath, ...jmeterArgs],
      display: `java -jar ${jarPath}`,
    };
  }
  return {
    cmd: isWindows ? 'jmeter.bat' : 'jmeter',
    args: jmeterArgs,
    display: isWindows ? 'jmeter.bat' : 'jmeter',
  };
}

async function main() {
  const [mode, targetPath, reportName, ...extraArgs] = process.argv.slice(2);

  if (mode === 'k6') {
    if (!targetPath) {
      throw new Error('Missing k6 suite path');
    }
    const k6ReportsDir = resolve(process.cwd(), 'reports', 'qa', 'k6');
    mkdirSync(k6ReportsDir, { recursive: true });

    const k6Bin = resolveK6Binary();
    const k6Extra = [reportName, ...extraArgs].filter(Boolean);

    if (k6Bin) {
      const absScript = resolve(process.cwd(), targetPath);
      console.log(`[perf] Running local k6 (${k6Bin}) -> ${targetPath}`);
      const code = await runCommand(k6Bin, ['run', ...k6Extra, absScript]);
      process.exit(code);
    }

    // Zero-install Docker fallback using official grafana/k6 image
    const posixScript = targetPath.replaceAll('\\', '/');
    const rawBaseUrl = process.env.BASE_URL ?? 'http://127.0.0.1:3100';
    const dockerBaseUrl = rawBaseUrl
      .replace('://127.0.0.1', '://host.docker.internal')
      .replace('://localhost', '://host.docker.internal');

    const forwardedKeys = [
      'VUS',
      'DURATION',
      'RAMP_UP',
      'RAMP_DOWN',
      'TARGET_RPS',
      'BASELINE_VUS',
      'PEAK_VUS',
      'WARMUP_DURATION',
      'SURGE_DURATION',
      'HOLD_DURATION',
      'DROP_DURATION',
      'COOLDOWN_DURATION',
      'STAGE1_VUS',
      'STAGE2_VUS',
      'STAGE3_VUS',
      'STAGE1_DURATION',
      'STAGE2_DURATION',
      'STAGE3_DURATION',
      'RECOVERY_DURATION',
      'ALLOW_STRESS_TEST',
      'ALLOW_SOAK_TEST',
      'K6_SUMMARY_OUT',
      'PERF_USERS_FILE',
    ];
    const dockerEnvArgs = ['-e', `BASE_URL=${dockerBaseUrl}`];
    for (const key of forwardedKeys) {
      if (process.env[key] !== undefined) {
        dockerEnvArgs.push('-e', `${key}=${process.env[key]}`);
      }
    }

    console.log(
      `[perf] Local k6 binary not found; running grafana/k6 via Docker -> ${posixScript} (BASE_URL=${dockerBaseUrl})`,
    );
    const code = await runCommand('docker', [
      'run',
      '--rm',
      '--add-host=host.docker.internal:host-gateway',
      '-v',
      `${process.cwd()}:/work`,
      '-w',
      '/work',
      ...dockerEnvArgs,
      'grafana/k6',
      'run',
      ...k6Extra,
      posixScript,
    ]);
    process.exit(code);
  }

  if (mode === 'jmeter-gui') {
    const guiExtra = [reportName, ...extraArgs].filter(Boolean);
    const jmeterArgs = [
      ...(targetPath ? ['-t', resolve(process.cwd(), targetPath)] : []),
      ...guiExtra,
    ];
    const { cmd, args, display } = buildJMeterInvocation(jmeterArgs, {
      gui: true,
    });
    console.log(
      `[perf] Launching Apache JMeter GUI (${display})${targetPath ? ` with ${targetPath}` : ''}...`,
    );
    await runCommand(cmd, args, { detached: true });
    console.log('[perf] Apache JMeter GUI launched.');
    process.exit(0);
  }

  if (mode === 'jmeter-cli') {
    if (!targetPath || !reportName) {
      throw new Error('Usage: run-tool.mjs jmeter-cli <jmx-path> <report-name>');
    }
    const absPlan = resolve(process.cwd(), targetPath);
    const reportsRoot = resolve(
      process.cwd(),
      'test/performance/jmeter/reports',
    );
    mkdirSync(reportsRoot, { recursive: true });

    const jtlFile = join(reportsRoot, `${reportName}.jtl`);
    const htmlDir = join(reportsRoot, `${reportName}-html`);
    rmSync(jtlFile, { force: true });
    rmSync(htmlDir, { recursive: true, force: true });

    const { cmd, args, display } = buildJMeterInvocation([
      '-n',
      '-t',
      absPlan,
      '-l',
      jtlFile,
      '-e',
      '-o',
      htmlDir,
      ...extraArgs,
    ]);
    console.log(`[perf] Running JMeter CLI (${display}) -> ${targetPath}`);
    const code = await runCommand(cmd, args);
    if (code === 0) {
      console.log(
        `[perf] JMeter HTML Dashboard ready: ${join(htmlDir, 'index.html')}`,
      );
    }
    process.exit(code);
  }

  throw new Error(
    `Unknown mode "${mode}". Use "k6", "jmeter-gui", or "jmeter-cli".`,
  );
}

main().catch((err) => {
  console.error(`[perf] FAILED: ${err.message}`);
  process.exit(1);
});
