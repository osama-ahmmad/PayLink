import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  computeNextDeployState,
  computeRollbackState,
  evaluateComposeHealth,
  parseComposePsJson,
  parseEnvContent,
  validateDeployEnv,
  validateImageTag,
  validateTimeoutSeconds,
} from './lib/deploy-helpers.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');

describe('deploy-helpers — input & environment validation', () => {
  it('accepts valid Docker image tags and rejects empty or shell-unsafe tags', () => {
    assert.equal(validateImageTag('v1-smoke'), 'v1-smoke');
    assert.equal(validateImageTag('92c3221'), '92c3221');
    assert.equal(validateImageTag('release_2026.12.17'), 'release_2026.12.17');

    assert.throws(() => validateImageTag(''), /Invalid image tag/);
    assert.throws(() => validateImageTag('   '), /Invalid image tag/);
    assert.throws(() => validateImageTag('-bad-leading-dash'), /Invalid image tag/);
    assert.throws(() => validateImageTag('bad;rm -rf /'), /Invalid image tag/);
    assert.throws(() => validateImageTag('bad tag with spaces'), /Invalid image tag/);
  });

  it('validates timeout seconds within safe integer bounds', () => {
    assert.equal(validateTimeoutSeconds('90'), 90);
    assert.equal(validateTimeoutSeconds(120), 120);

    assert.throws(() => validateTimeoutSeconds('0'), /Invalid timeout/);
    assert.throws(() => validateTimeoutSeconds('-5'), /Invalid timeout/);
    assert.throws(() => validateTimeoutSeconds('abc'), /Invalid timeout/);
    assert.throws(() => validateTimeoutSeconds('9999'), /Invalid timeout/);
  });

  it('parses .env files and validates required deployment secrets without leaking values', () => {
    const parsed = parseEnvContent([
      '# comment',
      'POSTGRES_PASSWORD=local_dev_password_123',
      'JWT_SECRET="a_very_strong_local_jwt_secret_at_least_32_chars"',
      'BILLER_CALLBACK_SECRET=callback_secret_16chars',
      'ELECTROCO_SIGNING_SECRET=electroco_secret_16chars',
    ].join('\n'));

    assert.equal(parsed.POSTGRES_PASSWORD, 'local_dev_password_123');
    assert.equal(
      parsed.JWT_SECRET,
      'a_very_strong_local_jwt_secret_at_least_32_chars',
    );

    const valid = validateDeployEnv(parsed);
    assert.equal(valid.ok, true);
    assert.deepEqual(valid.errors, []);

    const invalid = validateDeployEnv({
      POSTGRES_PASSWORD: '',
      JWT_SECRET: 'too_short_secret_value',
      BILLER_CALLBACK_SECRET: 'short',
    });
    assert.equal(invalid.ok, false);
    assert.equal(invalid.errors.length, 4);
    // Must never echo secret values in error messages
    assert.equal(invalid.errors.join(' ').includes('too_short_secret_value'), false);
  });
});

describe('deploy-helpers — Compose ps parsing & health evaluation', () => {
  it('parses both NDJSON and JSON-array outputs from docker compose ps', () => {
    const ndjson = [
      JSON.stringify({ Service: 'db', State: 'running', Health: 'healthy', ExitCode: 0 }),
      JSON.stringify({ Service: 'migrate', State: 'exited', Health: '', ExitCode: 0 }),
    ].join('\n');

    const arrJson = JSON.stringify([
      { Service: 'db', State: 'running', Health: 'healthy', ExitCode: 0 },
    ]);

    assert.equal(parseComposePsJson(ndjson).length, 2);
    assert.equal(parseComposePsJson(arrJson).length, 1);
    assert.deepEqual(parseComposePsJson('   '), []);
  });

  it('passes when migrate exited 0 and all 8 runtime services are running+healthy', () => {
    const containers = [
      { Service: 'migrate', State: 'exited', ExitCode: 0, Health: '' },
      { Service: 'db', State: 'running', ExitCode: 0, Health: 'healthy' },
      { Service: 'redis', State: 'running', ExitCode: 0, Health: 'healthy' },
      { Service: 'mock-electroco', State: 'running', ExitCode: 0, Health: 'healthy' },
      { Service: 'mock-aquaco', State: 'running', ExitCode: 0, Health: 'healthy' },
      { Service: 'mock-topupnet', State: 'running', ExitCode: 0, Health: 'healthy' },
      { Service: 'app', State: 'running', ExitCode: 0, Health: 'healthy' },
      { Service: 'notification-worker', State: 'running', ExitCode: 0, Health: 'healthy' },
      { Service: 'reconciliation-worker', State: 'running', ExitCode: 0, Health: 'healthy' },
    ];

    assert.deepEqual(evaluateComposeHealth(containers), []);
  });

  it('reports non-zero migrate exit and unhealthy/missing services accurately', () => {
    const containers = [
      { Service: 'migrate', State: 'exited', ExitCode: 1, Health: '' },
      { Service: 'db', State: 'running', ExitCode: 0, Health: 'healthy' },
      { Service: 'app', State: 'running', ExitCode: 0, Health: 'unhealthy' },
    ];

    const failures = evaluateComposeHealth(containers);
    assert.ok(failures.some((f) => f.includes('migrate') && f.includes('exitCode=1')));
    assert.ok(failures.some((f) => f.includes('app') && f.includes('unhealthy')));
    assert.ok(failures.some((f) => f.includes('reconciliation-worker') && f.includes('not found')));
  });
});

describe('deploy-helpers — deployment & rollback state transitions', () => {
  it('tracks previousTag cleanly across v1 -> v2 -> rollback to v1', () => {
    const afterV1 = computeNextDeployState({}, 'v1-smoke', '2026-12-17T10:00:00.000Z');
    assert.equal(afterV1.currentTag, 'v1-smoke');
    assert.equal(afterV1.previousTag, null);

    // Redeploying same tag keeps previousTag intact
    const afterV1Again = computeNextDeployState(afterV1, 'v1-smoke', '2026-12-17T10:05:00.000Z');
    assert.equal(afterV1Again.currentTag, 'v1-smoke');
    assert.equal(afterV1Again.previousTag, null);

    const afterV2 = computeNextDeployState(afterV1Again, 'v2-smoke', '2026-12-17T10:10:00.000Z');
    assert.equal(afterV2.currentTag, 'v2-smoke');
    assert.equal(afterV2.previousTag, 'v1-smoke');

    const afterRollback = computeRollbackState(afterV2, 'v1-smoke', '2026-12-17T10:15:00.000Z');
    assert.equal(afterRollback.currentTag, 'v1-smoke');
    assert.equal(afterRollback.previousTag, 'v2-smoke');
    assert.equal(afterRollback.rolledBackFrom, 'v2-smoke');
  });
});

describe('static infrastructure & CI/CD safety invariants', () => {
  it('docker-compose.yml enforces safe migration ordering, health checks, persistent volumes, and zero destructive commands', () => {
    const compose = readFileSync(path.join(repoRoot, 'docker-compose.yml'), 'utf8');

    for (const service of [
      'migrate:',
      'app:',
      'db:',
      'redis:',
      'mock-electroco:',
      'mock-aquaco:',
      'mock-topupnet:',
      'notification-worker:',
      'reconciliation-worker:',
    ]) {
      assert.ok(compose.includes(service), `Missing service ${service} in docker-compose.yml`);
    }

    assert.ok(compose.includes('condition: service_completed_successfully'));
    assert.ok(compose.includes('http://127.0.0.1:3000/health/db'));
    assert.ok(compose.includes('postgres_data:'));
    assert.ok(compose.includes('redis_data:'));
    assert.ok(compose.includes('PAYLINK_IMAGE_TAG'));
    assert.equal(compose.includes('migrate reset'), false);
  });

  it('backend/Dockerfile defines builder, migrator, and production targets without prisma migrate reset', () => {
    const dockerfile = readFileSync(path.join(repoRoot, 'backend/Dockerfile'), 'utf8');

    assert.ok(dockerfile.includes('AS builder'));
    assert.ok(dockerfile.includes('AS migrator'));
    assert.ok(dockerfile.includes('AS production'));
    assert.ok(dockerfile.includes('"migrate", "deploy"'));
    assert.equal(dockerfile.includes('migrate reset'), false);
  });

  it('CI and deploy workflows enforce coverage >= 70%, Redis + Postgres E2E, all 4 Docker builds, and zero down -v', () => {
    const ci = readFileSync(path.join(repoRoot, '.github/workflows/ci.yml'), 'utf8');
    const deploy = readFileSync(
      path.join(repoRoot, '.github/workflows/deploy-local.yml'),
      'utf8',
    );
    const vitestCfg = readFileSync(
      path.join(repoRoot, 'backend/vitest.config.ts'),
      'utf8',
    );

    assert.ok(ci.includes('postgres:17-alpine'));
    assert.ok(ci.includes('redis:7-alpine'));
    assert.ok(ci.includes('REQUIRE_LIVE_REDIS: "true"'));
    assert.ok(ci.includes('npm run test:cov'));
    assert.ok(ci.includes('coverage-summary.mjs'));
    assert.ok(ci.includes('paylink-backend:ci'));
    assert.ok(ci.includes('paylink-migrator:ci'));
    assert.ok(ci.includes('paylink-mock-electroco:ci'));
    assert.ok(ci.includes('paylink-mock-aquaco:ci'));
    assert.ok(ci.includes('paylink-mock-topupnet:ci'));
    assert.ok(ci.includes('verify-client.test.mjs'));

    assert.ok(vitestCfg.includes('lines: 70'));

    assert.ok(deploy.includes('verify-compose-deployment'));
    assert.ok(deploy.includes('verify-client.test.mjs'));
    assert.ok(deploy.includes('deploy-self-hosted'));
    assert.ok(deploy.includes('ENABLE_SELF_HOSTED_DEPLOY'));
    assert.equal(deploy.includes('down -v'), false, 'Workflow must not use destructive docker compose down -v');
    assert.equal(ci.includes('migrate reset'), false);
    assert.equal(deploy.includes('migrate reset'), false);
  });

  it('.env.example satisfies validateDeployEnv out of the box for two-command quickstart', () => {
    const envExample = readFileSync(path.join(repoRoot, '.env.example'), 'utf8');
    const parsed = parseEnvContent(envExample);
    const validation = validateDeployEnv(parsed);
    assert.equal(
      validation.ok,
      true,
      `.env.example failed validation: ${validation.errors.join('; ')}`,
    );
  });
});
