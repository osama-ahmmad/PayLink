#!/usr/bin/env node
/**
 * PayLink Unified QA Suite Runner
 *
 * Executes a named Vitest suite with deterministic JUnit XML + machine-readable
 * JSON reporting and extracts sanitized structured failure diagnostics.
 *
 * Usage:
 *   node scripts/qa/run-suite.mjs <suiteName> [--e2e] [-- <vitest args...>]
 */

import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const REDACT_PATTERNS = [
  { pattern: /\bBearer\s+[A-Za-z0-9\-._~+/]+=*/gi, replacement: 'Bearer [REDACTED]' },
  { pattern: /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]*\b/g, replacement: '[REDACTED_JWT]' },
  { pattern: /\b(postgres(?:ql)?|redis(?:s)?):\/\/[^\s'"`]+/gi, replacement: '$1://[REDACTED_DSN]' },
  { pattern: /\bsha256=[a-f0-9]{32,128}\b/gi, replacement: 'sha256=[REDACTED_HMAC]' },
];

function sanitizeText(text) {
  let out = String(text ?? '');
  for (const { pattern, replacement } of REDACT_PATTERNS) {
    out = out.replace(pattern, replacement);
  }
  return out;
}

function extractFailureDiagnostics(suiteName, jsonReportPath) {
  if (!existsSync(jsonReportPath)) {
    return [];
  }
  const report = JSON.parse(readFileSync(jsonReportPath, 'utf8'));
  const diagnostics = [];

  for (const fileResult of report.testResults ?? []) {
    for (const assertion of fileResult.assertionResults ?? []) {
      if (assertion.status !== 'failed') {
        continue;
      }
      const rawMessages = (assertion.failureMessages ?? []).join('\n');
      const sanitizedMessage = sanitizeText(rawMessages);
      const testIdMatch = assertion.title?.match(/\[(TC-[A-Z0-9-]+)\]/);
      const testId = testIdMatch ? testIdMatch[1] : 'UNASSIGNED';

      let structured = null;
      const diagMarkerIdx = sanitizedMessage.indexOf('[QA_DIAGNOSTIC]');
      if (diagMarkerIdx >= 0) {
        const jsonStart = sanitizedMessage.indexOf('{', diagMarkerIdx);
        if (jsonStart >= 0) {
          let depth = 0;
          let jsonEnd = -1;
          for (let i = jsonStart; i < sanitizedMessage.length; i += 1) {
            const ch = sanitizedMessage[i];
            if (ch === '{') depth += 1;
            else if (ch === '}') {
              depth -= 1;
              if (depth === 0) {
                jsonEnd = i + 1;
                break;
              }
            }
          }
          if (jsonEnd > jsonStart) {
            try {
              structured = JSON.parse(sanitizedMessage.slice(jsonStart, jsonEnd));
            } catch {
              structured = null;
            }
          }
        }
      }

      const isEnvError =
        /ECONNREFUSED|EACCES|ETIMEDOUT|Can't reach database/i.test(
          sanitizedMessage,
        );

      diagnostics.push({
        suite: suiteName,
        testFile: fileResult.name,
        testId,
        fullName: assertion.fullName ?? assertion.title,
        endpoint: structured?.endpoint ?? 'N/A',
        method: structured?.method ?? 'N/A',
        role: structured?.role ?? 'N/A',
        correlationId: structured?.correlationId ?? 'N/A',
        expected: structured?.expected ?? 'See assertion diff',
        actual: structured?.actual ?? 'See failure message',
        rootCauseConfidence:
          structured?.rootCauseConfidence ??
          (isEnvError ? 'CONFIRMED' : 'SUSPECTED'),
        rootCauseAnalysis:
          structured?.rootCauseAnalysis ??
          (isEnvError
            ? 'Infrastructure connectivity or permission failure (database/redis/socket unreachable).'
            : sanitizedMessage.split('\n')[0].slice(0, 300)),
        sanitizedExcerpt: sanitizedMessage.split('\n').slice(0, 12).join('\n'),
        timestamp: new Date().toISOString(),
      });
    }
  }

  return diagnostics;
}

async function main() {
  const args = process.argv.slice(2);
  const suiteName = args[0];
  if (!suiteName) {
    console.error('Usage: node scripts/qa/run-suite.mjs <suiteName> [--e2e] [vitest args...]');
    process.exit(1);
  }

  const rest = args.slice(1);
  const useE2eConfig = rest.includes('--e2e');
  const vitestArgs = rest.filter((a) => a !== '--e2e' && a !== '--');

  const reportsRoot = resolve(process.cwd(), 'reports', 'qa');
  const junitDir = join(reportsRoot, 'junit');
  const jsonDir = join(reportsRoot, 'json');
  const diagDir = join(reportsRoot, 'diagnostics');
  mkdirSync(junitDir, { recursive: true });
  mkdirSync(jsonDir, { recursive: true });
  mkdirSync(diagDir, { recursive: true });

  const junitPath = join(junitDir, `${suiteName}.xml`);
  const jsonPath = join(jsonDir, `${suiteName}.json`);
  const diagPath = join(diagDir, `${suiteName}-failures.json`);

  const vitestBin = resolve(process.cwd(), 'node_modules', 'vitest', 'vitest.mjs');
  const cmdArgs = [
    vitestBin,
    'run',
    ...(useE2eConfig ? ['--config', './vitest.config.e2e.ts'] : []),
    '--reporter=default',
    '--reporter=junit',
    '--reporter=json',
    `--outputFile.junit=${junitPath}`,
    `--outputFile.json=${jsonPath}`,
    ...vitestArgs,
  ];

  const env = { ...process.env };
  if (!env.SWC_NATIVE_BINDING_CACHE) {
    const swcCacheDir = join(tmpdir(), 'plk-swc');
    mkdirSync(swcCacheDir, { recursive: true });
    env.SWC_NATIVE_BINDING_CACHE = swcCacheDir;
  }

  const exitCode = await new Promise((resolvePromise, rejectPromise) => {
    const child = spawn(process.execPath, cmdArgs, {
      stdio: 'inherit',
      env,
      shell: false,
    });
    child.on('error', rejectPromise);
    child.on('exit', (code) => resolvePromise(code ?? 1));
  });

  const failures = extractFailureDiagnostics(suiteName, jsonPath);
  writeFileSync(
    diagPath,
    JSON.stringify(
      {
        suite: suiteName,
        generatedAt: new Date().toISOString(),
        failureCount: failures.length,
        failures,
      },
      null,
      2,
    ),
    'utf8',
  );

  console.log(
    `[qa-runner] Suite "${suiteName}" finished (exit=${exitCode}). Reports: junit=${junitPath}, json=${jsonPath}, diagnostics=${diagPath}`,
  );
  process.exit(exitCode);
}

main().catch((err) => {
  console.error(`[qa-runner] Fatal error: ${err.message}`);
  process.exit(1);
});
