#!/usr/bin/env node
/**
 * Collects sanitized Docker Compose logs for the isolated PayLink QA test stack
 * (`docker-compose.test.yml`, project `paylink-qa-test`) into `reports/qa/docker-logs/`.
 *
 * Never writes raw JWTs, passwords, DSNs, or HMAC secrets into log artifacts.
 */

import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const PROJECT_NAME = process.env.QA_COMPOSE_PROJECT ?? 'paylink-qa-test';
const COMPOSE_FILE = resolve(process.cwd(), '..', 'docker-compose.test.yml');

const SERVICES = [
  'db-test',
  'redis-test',
  'mock-electroco-test',
  'mock-aquaco-test',
  'mock-topupnet-test',
  'app-test',
  'notification-worker-test',
  'reconciliation-worker-test',
];

const REDACT_RULES = [
  { pattern: /\bBearer\s+[A-Za-z0-9\-._~+/]+=*/gi, replacement: 'Bearer [REDACTED]' },
  { pattern: /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]*\b/g, replacement: '[REDACTED_JWT]' },
  { pattern: /\b(postgres(?:ql)?|redis(?:s)?):\/\/[^\s'"`]+/gi, replacement: '$1://[REDACTED_DSN]' },
  { pattern: /\bsha256=[a-f0-9]{32,128}\b/gi, replacement: 'sha256=[REDACTED_HMAC]' },
  { pattern: /("password"\s*:\s*")[^"]+(")/gi, replacement: '$1[REDACTED]$2' },
];

function sanitizeLog(raw) {
  let out = String(raw ?? '');
  for (const { pattern, replacement } of REDACT_RULES) {
    out = out.replace(pattern, replacement);
  }
  return out;
}

function main() {
  const outDir = resolve(process.cwd(), 'reports', 'qa', 'docker-logs');
  mkdirSync(outDir, { recursive: true });

  for (const service of SERVICES) {
    const result = spawnSync(
      'docker',
      [
        'compose',
        '-p',
        PROJECT_NAME,
        '-f',
        COMPOSE_FILE,
        'logs',
        '--no-color',
        '--tail=500',
        service,
      ],
      { encoding: 'utf8', shell: false },
    );

    const combined = [result.stdout, result.stderr].filter(Boolean).join('\n');
    const sanitized = sanitizeLog(
      combined || `[no logs available for ${service}]`,
    );
    writeFileSync(join(outDir, `${service}.log`), sanitized, 'utf8');
  }

  console.log(`[qa-docker-logs] Collected sanitized logs for ${SERVICES.length} services into ${outDir}`);
}

main();
