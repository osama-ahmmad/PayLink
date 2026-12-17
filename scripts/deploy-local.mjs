#!/usr/bin/env node
/**
 * Local Docker Compose deployment script for PayLink.
 *
 * - Validates `.env` secrets, image tag, and timeout inputs before calling Docker.
 * - Builds and tags images with `PAYLINK_IMAGE_TAG` (defaults to current git short SHA).
 * - Clears any stale exited `migrate` container and runs `docker compose up -d` so
 *   `prisma migrate deploy` executes safely before `app` and workers start.
 * - Verifies full stack health via `scripts/health-check.mjs`.
 * - Tracks `currentTag` and `previousTag` in `.deploy-state.json` (gitignored).
 * - Optionally triggers automatic rollback (`--auto-rollback`) if post-deploy health
 *   verification fails, preserving PostgreSQL data and applied migrations untouched.
 *
 * Exit codes:
 *   0 — Deployment and health verification succeeded.
 *   1 — Deployment or health verification failed (auto-rollback may have restored previous version).
 *   2 — Invalid CLI arguments or missing/invalid `.env`.
 */

import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  computeNextDeployState,
  parseEnvContent,
  validateDeployEnv,
  validateImageTag,
  validateTimeoutSeconds,
} from './lib/deploy-helpers.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');
const envPath = path.join(repoRoot, '.env');

function printHelp() {
  console.log(`Usage: node scripts/deploy-local.mjs [options]

Builds, migrates, deploys, and health-checks the local PayLink Docker Compose stack.

Options:
  --tag <tag>                 Docker image tag (default: git short SHA)
  --timeout-seconds <n>       Health-check timeout in seconds (10-600, default: 90)
  --no-build                  Skip image build and deploy pre-built tag
  --auto-rollback             Automatically roll back to previousTag if health check fails
  --simulate-health-failure   Force health-check failure (for automated recovery testing)
  --state-file <path>         Override deploy state file (default: .deploy-state.json)
  --help, -h                  Show this help message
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

function resolveDefaultTag() {
  try {
    return execFileSync('git', ['rev-parse', '--short', 'HEAD'], {
      cwd: repoRoot,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
  } catch {
    return 'local';
  }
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

function runOrThrow(cmd, args, env) {
  const result = spawnSync(cmd, args, {
    cwd: repoRoot,
    env,
    stdio: 'inherit',
  });
  if (result.status !== 0) {
    throw new Error(
      `Command failed (${result.status}): ${cmd} ${args.join(' ')}`,
    );
  }
}

function main() {
  if (hasFlag('--help') || hasFlag('-h')) {
    printHelp();
    process.exit(0);
  }

  if (!existsSync(envPath)) {
    console.error(
      '[deploy-local] Missing .env file at repository root. Run `cp .env.example .env` (or `Copy-Item .env.example .env`) and configure secrets before deploying.',
    );
    process.exit(2);
  }

  const parsedEnv = {
    ...parseEnvContent(readFileSync(envPath, 'utf8')),
    ...process.env,
  };
  const envValidation = validateDeployEnv(parsedEnv);
  if (!envValidation.ok) {
    console.error('[deploy-local] Invalid .env configuration:');
    for (const err of envValidation.errors) {
      console.error(`  - ${err}`);
    }
    console.error(
      '[deploy-local] Tip: Compare your .env against .env.example to ensure all Phase 2 variables are set.',
    );
    process.exit(2);
  }

  let targetTag;
  let timeoutSeconds;
  try {
    targetTag = validateImageTag(
      getArg('--tag') || process.env.PAYLINK_IMAGE_TAG || resolveDefaultTag(),
    );
    timeoutSeconds = validateTimeoutSeconds(getArg('--timeout-seconds', '90'));
  } catch (err) {
    console.error(`[deploy-local] ${err.message}`);
    process.exit(2);
  }

  const autoRollback = hasFlag('--auto-rollback');
  const noBuild = hasFlag('--no-build');
  const simulateHealthFailure = hasFlag('--simulate-health-failure');
  const statePath = path.resolve(
    repoRoot,
    getArg('--state-file', '.deploy-state.json'),
  );

  const previousState = readState(statePath);
  const nextStateCandidate = computeNextDeployState(
    previousState,
    targetTag,
    new Date().toISOString(),
  );
  const previousTag = nextStateCandidate.previousTag;

  const deployEnv = {
    ...process.env,
    PAYLINK_IMAGE_TAG: targetTag,
  };

  console.log(
    `[deploy-local] Deploying PayLink stack with PAYLINK_IMAGE_TAG=${targetTag}`,
  );
  if (previousTag) {
    console.log(
      `[deploy-local] Last known good tag recorded for rollback: ${previousTag}`,
    );
  }

  try {
    if (!noBuild) {
      runOrThrow('docker', ['compose', 'build'], deployEnv);
    }
    // Remove any previously exited one-shot migrate container so Compose runs
    // the new migrator image cleanly without in-place recreate conflicts.
    spawnSync('docker', ['compose', 'rm', '-f', 'migrate'], {
      cwd: repoRoot,
      env: deployEnv,
      stdio: 'ignore',
    });
    runOrThrow(
      'docker',
      ['compose', 'up', '-d', '--no-build', '--remove-orphans'],
      deployEnv,
    );
  } catch (err) {
    console.error(
      `[deploy-local] Docker Compose startup failed: ${err.message}`,
    );
    process.exit(1);
  }

  let healthFailed = false;
  if (simulateHealthFailure) {
    console.error(
      '[deploy-local] Simulated post-deployment health failure (--simulate-health-failure).',
    );
    healthFailed = true;
  } else {
    const healthResult = spawnSync(
      process.execPath,
      [
        path.join(__dirname, 'health-check.mjs'),
        '--timeout-seconds',
        String(timeoutSeconds),
      ],
      {
        cwd: repoRoot,
        env: deployEnv,
        stdio: 'inherit',
      },
    );
    healthFailed = healthResult.status !== 0;
  }

  if (healthFailed) {
    console.error('[deploy-local] Post-deployment health verification FAILED.');
    if (autoRollback && previousTag) {
      console.error(
        `[deploy-local] --auto-rollback enabled; rolling back to ${previousTag}...`,
      );
      const rb = spawnSync(
        process.execPath,
        [
          path.join(__dirname, 'rollback-local.mjs'),
          '--tag',
          previousTag,
          '--timeout-seconds',
          String(timeoutSeconds),
          '--state-file',
          statePath,
        ],
        {
          cwd: repoRoot,
          env: process.env,
          stdio: 'inherit',
        },
      );
      if (rb.status === 0) {
        console.error(
          `[deploy-local] Automatic rollback to ${previousTag} SUCCEEDED. Failing deployment command (exit 1) so CI/operator sees the release failure.`,
        );
      } else {
        console.error(
          `[deploy-local] CRITICAL: Automatic rollback to ${previousTag} also FAILED.`,
        );
      }
      process.exit(1);
    }

    if (previousTag) {
      console.error(
        `[deploy-local] To roll back to the previous healthy version, run:\n  node scripts/rollback-local.mjs --tag ${previousTag}`,
      );
    } else {
      console.error(
        '[deploy-local] Inspect container logs with `docker compose logs --tail=100` before retrying.',
      );
    }
    process.exit(1);
  }

  writeFileSync(
    statePath,
    `${JSON.stringify(nextStateCandidate, null, 2)}\n`,
    'utf8',
  );

  console.log(
    `[deploy-local] Deployment SUCCEEDED (PAYLINK_IMAGE_TAG=${targetTag}). State saved to ${path.relative(repoRoot, statePath)}.`,
  );
}

main();
