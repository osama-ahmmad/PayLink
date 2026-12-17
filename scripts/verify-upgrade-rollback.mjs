#!/usr/bin/env node
/**
 * End-to-end automated verification suite for PayLink Docker deployment,
 * migrations, health checks, upgrade, rollback, database persistence, and
 * failed-deployment recovery.
 *
 * Scenarios verified:
 *   1. Clean deployment (`v1-smoke`) in an isolated Compose project.
 *   2. Application & worker startup (`app`, `notification-worker`, `reconciliation-worker`, 3 mock billers).
 *   3. Database migration execution (`migrate` exited 0 via `prisma migrate deploy`).
 *   4. Service & HTTP health checks (`scripts/health-check.mjs`).
 *   5. Database persistence seed (register customer + verify login/wallet via live API).
 *   6. Upgrade from `v1-smoke` to `v2-smoke` (`scripts/deploy-local.mjs --tag v2-smoke`) + data check.
 *   7. Rollback from `v2-smoke` to `v1-smoke` (`scripts/rollback-local.mjs`) + container image & DB persistence check.
 *   8. Service recovery after a failed deployment (`deploy-local.mjs --tag v2-smoke --no-build --auto-rollback --simulate-health-failure`).
 *
 * Safety:
 *   - Uses an isolated `COMPOSE_PROJECT_NAME` (`paylink-verify` by default) and alternate
 *     localhost ports (`13000`, `15433`, `16379`, `14001-14003`) so it never interferes with
 *     the developer's default `paylink` stack or volumes.
 *   - NEVER runs `docker compose down -v` or `prisma migrate reset`.
 */

import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, readFileSync, rmSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  parseComposePsJson,
  parseEnvContent,
  validateDeployEnv,
  validateImageTag,
  validateTimeoutSeconds,
} from './lib/deploy-helpers.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');

function printHelp() {
  console.log(`Usage: node scripts/verify-upgrade-rollback.mjs [options]

Runs the 8-scenario PayLink Docker deployment, migration, health-check, upgrade,
rollback, database persistence, and failed-deployment recovery test suite.

Options:
  --project <name>          Isolated Compose project name (default: paylink-verify)
  --v1-tag <tag>            Initial release tag (default: v1-smoke)
  --v2-tag <tag>            Upgrade release tag (default: v2-smoke)
  --timeout-seconds <n>     Health-check timeout per step (10-600, default: 120)
  --keep-running            Do not stop the isolated verification containers on exit
  --dry-run                 Validate inputs and print planned steps without calling Docker
  --help, -h                Show this help message
`);
}

function getArg(flag, fallback = null) {
  const idx = process.argv.indexOf(flag);
  if (idx !== -1 && idx + 1 < process.argv.length) {
    return process.argv[idx + 1];
  }
  return fallback;
}

function hasFlag(flag) {
  return process.argv.includes(flag);
}

function runNodeScript(scriptName, args, env, expectFailure = false) {
  const result = spawnSync(
    process.execPath,
    [path.join(__dirname, scriptName), ...args],
    {
      cwd: repoRoot,
      env,
      stdio: 'inherit',
    },
  );
  if (expectFailure) {
    if (result.status === 0) {
      throw new Error(
        `Expected ${scriptName} ${args.join(' ')} to exit non-zero, but got 0`,
      );
    }
    return;
  }
  if (result.status !== 0) {
    throw new Error(
      `Script failed (exit=${result.status}): node scripts/${scriptName} ${args.join(' ')}`,
    );
  }
}

function assertBackendImageTag(expectedTag, env) {
  const out = execFileSync(
    'docker',
    ['compose', 'ps', '-a', '--format', 'json'],
    {
      cwd: repoRoot,
      env,
      encoding: 'utf8',
    },
  );
  const containers = parseComposePsJson(out);
  const expectedImage = `paylink-backend:${expectedTag}`;
  for (const svc of ['app', 'notification-worker', 'reconciliation-worker']) {
    const found = containers.find((c) => c.Service === svc);
    if (!found) {
      throw new Error(`Expected container "${svc}" not found`);
    }
    if (found.Image !== expectedImage) {
      throw new Error(
        `Expected ${svc} to run image "${expectedImage}", got "${found.Image}"`,
      );
    }
  }
  console.log(
    `[verify] Verified app + workers are running image ${expectedImage}.`,
  );
}

async function apiRequest(baseUrl, route, options = {}) {
  const res = await fetch(`${baseUrl}${route}`, options);
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    json = null;
  }
  return { status: res.status, text, json };
}

async function verifyCustomerLoginAndWallet(baseUrl, phoneNumber, password, label) {
  const login = await apiRequest(baseUrl, '/api/v1/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ phoneNumber, password }),
  });
  if (login.status !== 200 || !login.json?.data?.accessToken) {
    throw new Error(
      `[${label}] Login failed (HTTP ${login.status}): ${login.text}`,
    );
  }

  const wallet = await apiRequest(baseUrl, '/api/v1/wallets/me', {
    headers: { Authorization: `Bearer ${login.json.data.accessToken}` },
  });
  if (wallet.status !== 200 || wallet.json?.success !== true) {
    throw new Error(
      `[${label}] Wallet lookup failed (HTTP ${wallet.status}): ${wallet.text}`,
    );
  }
  console.log(
    `[verify] ${label}: login & wallet persistence verified (walletId=${wallet.json.data.id}).`,
  );
}

async function main() {
  if (hasFlag('--help') || hasFlag('-h')) {
    printHelp();
    process.exit(0);
  }

  const dryRun = hasFlag('--dry-run');
  const keepRunning = hasFlag('--keep-running');
  const projectName = getArg('--project', 'paylink-verify');

  let v1Tag;
  let v2Tag;
  let timeoutSeconds;
  try {
    v1Tag = validateImageTag(getArg('--v1-tag', 'v1-smoke'));
    v2Tag = validateImageTag(getArg('--v2-tag', 'v2-smoke'));
    timeoutSeconds = validateTimeoutSeconds(getArg('--timeout-seconds', '120'));
  } catch (err) {
    console.error(`[verify] ${err.message}`);
    process.exit(2);
  }

  const envPath = path.join(repoRoot, '.env');
  const explicitEnvFile = getArg('--env-file');
  const envSourcePath = explicitEnvFile
    ? path.resolve(repoRoot, explicitEnvFile)
    : dryRun
      ? path.join(repoRoot, '.env.example')
      : envPath;
  if (!existsSync(envSourcePath)) {
    console.error(
      `[verify] Environment file not found: ${path.relative(repoRoot, envSourcePath)}. Run \`cp .env.example .env\` first.`,
    );
    process.exit(2);
  }
  const envValidation = validateDeployEnv({
    ...parseEnvContent(readFileSync(envSourcePath, 'utf8')),
    ...process.env,
  });
  if (!envValidation.ok) {
    console.error(
      `[verify] Environment validation failed (${path.basename(envSourcePath)}):`,
    );
    for (const err of envValidation.errors) {
      console.error(`  - ${err}`);
    }
    console.error(
      '[verify] Tip: Compare your .env against .env.example to ensure all Phase 2 variables are set.',
    );
    process.exit(2);
  }

  const stateFile = `.deploy-state.${projectName}.json`;
  const appPort = process.env.VERIFY_APP_PORT ?? '13000';
  const verifyEnv = {
    ...process.env,
    COMPOSE_PROJECT_NAME: projectName,
    APP_PORT: appPort,
    POSTGRES_HOST_PORT: process.env.VERIFY_POSTGRES_PORT ?? '15433',
    REDIS_HOST_PORT: process.env.VERIFY_REDIS_PORT ?? '16379',
    ELECTROCO_MOCK_PORT: process.env.VERIFY_ELECTROCO_PORT ?? '14001',
    AQUACO_MOCK_PORT: process.env.VERIFY_AQUACO_PORT ?? '14002',
    TOPUPNET_MOCK_PORT: process.env.VERIFY_TOPUPNET_PORT ?? '14003',
  };

  const baseUrl = `http://127.0.0.1:${appPort}`;
  const uniqueSuffix = String(Date.now()).slice(-7);
  const testPhone = `0109${uniqueSuffix}`;
  const testEmail = `verify.${uniqueSuffix}@paylink.test`;
  const testPassword = 'VerifyPassword!2026';

  const plan = [
    `1. Clean deploy ${v1Tag} (project=${projectName}, port=${appPort})`,
    `2. Verify startup of app, workers, db, redis, and 3 mock billers`,
    `3. Verify one-shot migrate exited 0 (prisma migrate deploy)`,
    `4. Verify HTTP /health/db, /, /api/docs-json, and mock biller /health`,
    `5. Register customer (${testPhone}) & verify login + wallet in PostgreSQL`,
    `6. Upgrade stack to ${v2Tag} & confirm image tag + persisted customer data`,
    `7. Roll back stack from ${v2Tag} to ${v1Tag} & confirm image tag + persisted customer data`,
    `8. Simulate failed deployment of ${v2Tag} with --auto-rollback & confirm recovery to ${v1Tag}`,
  ];

  if (dryRun) {
    console.log('[verify] DRY RUN — Configuration valid. Planned 8 scenarios:');
    for (const step of plan) {
      console.log(`  ${step}`);
    }
    process.exit(0);
  }

  if (!existsSync(envPath)) {
    console.error(
      '[verify] Missing .env at repository root. Run `cp .env.example .env` before executing live Docker verification.',
    );
    process.exit(2);
  }

  try {
    // Clean any stale isolated verification state file
    const stateFullPath = path.join(repoRoot, stateFile);
    if (existsSync(stateFullPath)) {
      rmSync(stateFullPath);
    }

    console.log(`\n=== Scenarios 1-4: Clean Deploy (${v1Tag}), Migrations & Health Checks ===`);
    runNodeScript(
      'deploy-local.mjs',
      ['--tag', v1Tag, '--timeout-seconds', String(timeoutSeconds), '--state-file', stateFile],
      verifyEnv,
    );
    assertBackendImageTag(v1Tag, verifyEnv);

    console.log('\n=== Scenario 5: Seed Persistent Customer Record via Live API ===');
    const reg = await apiRequest(baseUrl, '/api/v1/users/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        phoneNumber: testPhone,
        email: testEmail,
        fullName: 'Upgrade Rollback Verifier',
        password: testPassword,
      }),
    });
    if (reg.status !== 201) {
      throw new Error(`Customer registration failed (HTTP ${reg.status}): ${reg.text}`);
    }
    console.log(`[verify] Registered customer id=${reg.json.data.id} (${testPhone}).`);
    await verifyCustomerLoginAndWallet(baseUrl, testPhone, testPassword, 'Baseline v1');

    console.log(`\n=== Scenario 6: Upgrade (${v1Tag} -> ${v2Tag}) ===`);
    runNodeScript(
      'deploy-local.mjs',
      ['--tag', v2Tag, '--timeout-seconds', String(timeoutSeconds), '--state-file', stateFile],
      verifyEnv,
    );
    assertBackendImageTag(v2Tag, verifyEnv);
    await verifyCustomerLoginAndWallet(baseUrl, testPhone, testPassword, 'Post-Upgrade v2');

    console.log(`\n=== Scenario 7: Rollback (${v2Tag} -> ${v1Tag}) & Persistence Check ===`);
    runNodeScript(
      'rollback-local.mjs',
      ['--timeout-seconds', String(timeoutSeconds), '--state-file', stateFile],
      verifyEnv,
    );
    assertBackendImageTag(v1Tag, verifyEnv);
    await verifyCustomerLoginAndWallet(baseUrl, testPhone, testPassword, 'Post-Rollback v1');

    console.log('\n=== Scenario 8: Failed Deployment Detection & Automatic Recovery ===');
    // Set state back to v1Tag cleanly (already currentTag=v1Tag) then simulate a failing v2Tag deploy
    runNodeScript(
      'deploy-local.mjs',
      [
        '--tag',
        v2Tag,
        '--no-build',
        '--auto-rollback',
        '--simulate-health-failure',
        '--timeout-seconds',
        String(timeoutSeconds),
        '--state-file',
        stateFile,
      ],
      verifyEnv,
      true, // deploy-local must exit non-zero on failure even after auto-rollback succeeds
    );
    assertBackendImageTag(v1Tag, verifyEnv);
    await verifyCustomerLoginAndWallet(baseUrl, testPhone, testPassword, 'Post-AutoRecovery v1');

    console.log('\n[verify] ALL 8 DEPLOYMENT, UPGRADE, ROLLBACK & RECOVERY SCENARIOS PASSED.');
  } finally {
    const stateFullPath = path.join(repoRoot, stateFile);
    if (existsSync(stateFullPath)) {
      rmSync(stateFullPath);
    }
    if (!keepRunning) {
      // Non-destructive teardown: stop containers without `-v` (never deletes volumes)
      console.log(`\n[verify] Stopping isolated verification containers (${projectName}) without removing volumes...`);
      spawnSync('docker', ['compose', 'down'], {
        cwd: repoRoot,
        env: verifyEnv,
        stdio: 'inherit',
      });
    }
  }
}

main().catch((err) => {
  console.error(`\n[verify] FAILED: ${err.message}`);
  process.exit(1);
});
