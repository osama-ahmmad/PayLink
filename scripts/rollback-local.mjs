#!/usr/bin/env node
/**
 * Safe application image rollback script for PayLink Docker Compose.
 *
 * - Validates inputs and confirms the target local image `paylink-backend:<tag>` exists.
 * - Restores `app`, `notification-worker`, and `reconciliation-worker` using
 *   `--no-build --no-deps --force-recreate`.
 * - NEVER resets PostgreSQL, NEVER drops tables, NEVER removes volumes, and NEVER
 *   mutates financial records.
 * - Verifies post-rollback health via `scripts/health-check.mjs`.
 *
 * Exit codes:
 *   0 — Rollback and post-rollback health check succeeded.
 *   1 — Rollback or health verification failed.
 *   2 — Invalid CLI arguments or missing target tag/image.
 */

import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  computeRollbackState,
  validateImageTag,
  validateTimeoutSeconds,
} from './lib/deploy-helpers.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');

function printHelp() {
  console.log(`Usage: node scripts/rollback-local.mjs [options]

Rolls back PayLink application and worker containers to a previous local image tag
without modifying PostgreSQL data volumes or applied schema migrations.

Options:
  --tag <tag>             Target previous image tag (default: previousTag in state file)
  --timeout-seconds <n>   Health-check timeout in seconds (10-600, default: 90)
  --state-file <path>     Override deploy state file (default: .deploy-state.json)
  --help, -h              Show this help message
`);
}

function getArg(flag, fallback = null) {
  const idx = process.argv.indexOf(flag);
  if (idx !== -1 && idx + 1 < process.argv.length) {
    return process.argv[idx + 1];
  }
  return fallback;
}

function readState(statePath) {
  if (!existsSync(statePath)) {
    return {};
  }
  try {
    return JSON.parse(readFileSync(statePath, 'utf8'));
  } catch {
    return {};
  }
}

function main() {
  if (process.argv.includes('--help') || process.argv.includes('-h')) {
    printHelp();
    process.exit(0);
  }

  const statePath = path.resolve(
    repoRoot,
    getArg('--state-file', '.deploy-state.json'),
  );
  const state = readState(statePath);
  const rawTag = getArg('--tag') || state.previousTag;

  if (!rawTag) {
    console.error(
      '[rollback-local] No target tag specified and no previousTag found in deploy state.\n' +
        'Usage: node scripts/rollback-local.mjs --tag <previous-image-tag>',
    );
    process.exit(2);
  }

  let targetTag;
  let timeoutSeconds;
  try {
    targetTag = validateImageTag(rawTag);
    timeoutSeconds = validateTimeoutSeconds(getArg('--timeout-seconds', '90'));
  } catch (err) {
    console.error(`[rollback-local] ${err.message}`);
    process.exit(2);
  }

  const imageName = `paylink-backend:${targetTag}`;
  const inspect = spawnSync('docker', ['image', 'inspect', imageName], {
    cwd: repoRoot,
    stdio: 'ignore',
  });
  if (inspect.status !== 0) {
    console.error(
      `[rollback-local] Local Docker image "${imageName}" was not found.\n` +
        'List available local images with: docker images paylink-backend',
    );
    process.exit(2);
  }

  console.log(
    `[rollback-local] Rolling back application services to ${imageName}...`,
  );
  console.log(
    '[rollback-local] PostgreSQL data volume and applied schema migrations are preserved untouched.',
  );

  const rollbackEnv = {
    ...process.env,
    PAYLINK_IMAGE_TAG: targetTag,
  };

  // Recreate only the backend application and worker containers using the pre-built target tag.
  // --no-build ensures we use the exact immutable previous image.
  // --no-deps prevents restarting db/redis or re-running migrate.
  const upResult = spawnSync(
    'docker',
    [
      'compose',
      'up',
      '-d',
      '--no-build',
      '--no-deps',
      '--force-recreate',
      'app',
      'notification-worker',
      'reconciliation-worker',
    ],
    {
      cwd: repoRoot,
      env: rollbackEnv,
      stdio: 'inherit',
    },
  );

  if (upResult.status !== 0) {
    console.error('[rollback-local] Failed to recreate application containers.');
    process.exit(upResult.status ?? 1);
  }

  const healthResult = spawnSync(
    process.execPath,
    [
      path.join(__dirname, 'health-check.mjs'),
      '--timeout-seconds',
      String(timeoutSeconds),
    ],
    {
      cwd: repoRoot,
      env: rollbackEnv,
      stdio: 'inherit',
    },
  );

  if (healthResult.status !== 0) {
    console.error(
      '[rollback-local] Post-rollback health check FAILED. Inspect logs with `docker compose logs --tail=100 app notification-worker reconciliation-worker`.',
    );
    process.exit(1);
  }

  const nextState = computeRollbackState(
    state,
    targetTag,
    new Date().toISOString(),
  );
  writeFileSync(statePath, `${JSON.stringify(nextState, null, 2)}\n`, 'utf8');

  console.log(
    `[rollback-local] Rollback SUCCEEDED — stack is healthy on ${imageName}.`,
  );
}

main();
