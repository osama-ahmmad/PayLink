#!/usr/bin/env node
/**
 * Post-deployment health verification script for the PayLink Docker Compose stack.
 *
 * Exit codes:
 *   0 — All required containers are healthy, `migrate` exited 0 (when present),
 *       and all live HTTP probes succeeded.
 *   1 — Health check timed out or one or more checks failed.
 *   2 — Invalid CLI arguments.
 */

import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  evaluateComposeHealth,
  parseComposePsJson,
  parseEnvContent,
  validateTimeoutSeconds,
} from './lib/deploy-helpers.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');

function printHelp() {
  console.log(`Usage: node scripts/health-check.mjs [options]

Verifies Docker Compose container health, one-shot migration status, and live
HTTP readiness endpoints (/, /health/db, /api/docs-json, and mock billers).

Options:
  --timeout-seconds <n>   Wait timeout in seconds (10-600, default: 90)
  --help, -h              Show this help message
`);
}

function getArg(flag, fallback) {
  const idx = process.argv.indexOf(flag);
  if (idx !== -1 && idx + 1 < process.argv.length) {
    return process.argv[idx + 1];
  }
  return fallback;
}

if (process.argv.includes('--help') || process.argv.includes('-h')) {
  printHelp();
  process.exit(0);
}

let timeoutSeconds;
try {
  timeoutSeconds = validateTimeoutSeconds(getArg('--timeout-seconds', '90'));
} catch (err) {
  console.error(`[health-check] ${err.message}`);
  process.exit(2);
}

const envPath = path.join(repoRoot, '.env');
const envFile = existsSync(envPath)
  ? parseEnvContent(readFileSync(envPath, 'utf8'))
  : {};
const getSetting = (key, fallback) =>
  process.env[key] ?? envFile[key] ?? fallback;

const appPort = getSetting('APP_PORT', '3000');
const electroPort = getSetting('ELECTROCO_MOCK_PORT', '4001');
const aquaPort = getSetting('AQUACO_MOCK_PORT', '4002');
const topupPort = getSetting('TOPUPNET_MOCK_PORT', '4003');
const pollIntervalMs = 3_000;

function getComposeContainers() {
  const output = execFileSync(
    'docker',
    ['compose', 'ps', '-a', '--format', 'json'],
    {
      cwd: repoRoot,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    },
  );
  return parseComposePsJson(output);
}

async function checkHttpEndpoint(label, url, validator) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 4_000);
  try {
    const res = await fetch(url, {
      headers: { Connection: 'close' },
      signal: controller.signal,
    });
    const bodyText = await res.text();
    const ok = validator(res.status, bodyText);
    return {
      label,
      url,
      ok,
      detail: ok
        ? `HTTP ${res.status}`
        : `HTTP ${res.status} (${bodyText.slice(0, 120)})`,
    };
  } catch (err) {
    const causeCode = err?.cause?.code ? ` (cause.code=${err.cause.code})` : '';
    return {
      label,
      url,
      ok: false,
      detail: `${err instanceof Error ? err.message : String(err)}${causeCode}`,
    };
  } finally {
    clearTimeout(timer);
  }
}

async function runSingleCheck() {
  const containers = getComposeContainers();
  const failures = evaluateComposeHealth(containers);

  const httpChecks = await Promise.all([
    checkHttpEndpoint(
      'App root',
      `http://127.0.0.1:${appPort}/`,
      (status) => status === 200,
    ),
    checkHttpEndpoint(
      'App DB health',
      `http://127.0.0.1:${appPort}/health/db`,
      (status, body) => {
        if (status !== 200) return false;
        try {
          const parsed = JSON.parse(body);
          return parsed.status === 'ok' && parsed.database === 'up';
        } catch {
          return false;
        }
      },
    ),
    checkHttpEndpoint(
      'OpenAPI JSON',
      `http://127.0.0.1:${appPort}/api/docs-json`,
      (status, body) => {
        if (status !== 200) return false;
        try {
          const parsed = JSON.parse(body);
          return typeof parsed.openapi === 'string' && parsed.paths != null;
        } catch {
          return false;
        }
      },
    ),
    checkHttpEndpoint(
      'Mock ElectroCo',
      `http://127.0.0.1:${electroPort}/health`,
      (status) => status === 200,
    ),
    checkHttpEndpoint(
      'Mock AquaCo',
      `http://127.0.0.1:${aquaPort}/health`,
      (status) => status === 200,
    ),
    checkHttpEndpoint(
      'Mock TopUpNet',
      `http://127.0.0.1:${topupPort}/health`,
      (status) => status === 200,
    ),
  ]);

  for (const check of httpChecks) {
    if (!check.ok) {
      failures.push(`${check.label} (${check.url}): ${check.detail}`);
    }
  }

  return { failures, httpChecks, containers };
}

async function main() {
  const deadline = Date.now() + timeoutSeconds * 1_000;
  let lastResult = null;

  console.log(
    `[health-check] Verifying PayLink Docker Compose stack (timeout=${timeoutSeconds}s)...`,
  );

  while (Date.now() <= deadline) {
    lastResult = await runSingleCheck();
    if (lastResult.failures.length === 0) {
      console.log(
        '[health-check] PASS — All services and HTTP probes are healthy:',
      );
      for (const c of lastResult.containers) {
        const status =
          c.Service === 'migrate'
            ? `${c.State} (exit=${c.ExitCode})`
            : `${c.State} (${c.Health || 'n/a'})`;
        console.log(`  - ${c.Service}: ${status} [image=${c.Image}]`);
      }
      for (const h of lastResult.httpChecks) {
        console.log(`  - ${h.label}: ${h.url} -> ${h.detail}`);
      }
      process.exit(0);
    }

    await new Promise((resolve) => setTimeout(resolve, pollIntervalMs));
  }

  console.error(
    '[health-check] FAIL — Stack did not become healthy before timeout:',
  );
  for (const failure of lastResult?.failures ?? [
    'No container data collected',
  ]) {
    console.error(`  - ${failure}`);
  }
  process.exit(1);
}

main().catch((err) => {
  console.error('[health-check] Unexpected error:', err);
  process.exit(1);
});
