#!/usr/bin/env node
/**
 * Reads Vitest's `coverage-summary.json`, prints a concise Markdown summary of
 * overall backend coverage (`src/**`) and domain-logic coverage (`src/modules/**`),
 * appends it to `$GITHUB_STEP_SUMMARY` when running in GitHub Actions, and
 * verifies the official >= 70% line coverage threshold.
 */

import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');
const summaryPath = path.resolve(
  repoRoot,
  process.argv[2] ?? 'backend/coverage/coverage-summary.json',
);
const MIN_LINE_COVERAGE = 70;

if (!existsSync(summaryPath)) {
  console.error(`Coverage summary file not found: ${summaryPath}`);
  process.exit(1);
}

const raw = JSON.parse(readFileSync(summaryPath, 'utf8'));
const total = raw.total;

function aggregateByPrefix(entries, matcher) {
  const acc = {
    lines: { total: 0, covered: 0 },
    statements: { total: 0, covered: 0 },
    functions: { total: 0, covered: 0 },
    branches: { total: 0, covered: 0 },
    files: 0,
  };

  for (const [filePath, metrics] of entries) {
    if (filePath === 'total') {
      continue;
    }
    const normalized = filePath.replace(/\\/g, '/');
    if (!matcher(normalized)) {
      continue;
    }
    acc.files += 1;
    for (const key of ['lines', 'statements', 'functions', 'branches']) {
      acc[key].total += metrics[key]?.total ?? 0;
      acc[key].covered += metrics[key]?.covered ?? 0;
    }
  }

  const pct = (m) =>
    m.total === 0 ? 100 : Number(((m.covered / m.total) * 100).toFixed(2));

  return {
    files: acc.files,
    lines: { ...acc.lines, pct: pct(acc.lines) },
    statements: { ...acc.statements, pct: pct(acc.statements) },
    functions: { ...acc.functions, pct: pct(acc.functions) },
    branches: { ...acc.branches, pct: pct(acc.branches) },
  };
}

const entries = Object.entries(raw);
const domainModules = aggregateByPrefix(entries, (p) =>
  p.includes('/src/modules/'),
);
const formatMetric = (m) => `${m.pct.toFixed(2)}% (${m.covered}/${m.total})`;

const totalPassed = total.lines.pct >= MIN_LINE_COVERAGE;
const domainPassed = domainModules.lines.pct >= MIN_LINE_COVERAGE;

const markdown = [
  '## PayLink Backend Test Coverage Summary',
  '',
  `Official requirement: **>= ${MIN_LINE_COVERAGE}% line coverage** on domain logic (enforced by Vitest v8 across all \`src/**/*.ts\` excluding \`*.spec.ts\` and \`src/generated/**\`).`,
  '',
  '| Scope | Files | Lines | Statements | Functions | Branches | Gate (>= 70% lines) |',
  '|---|---:|---:|---:|---:|---:|---|',
  `| Full Backend (\`src/**/*.ts\`) | ${entries.length - 1} | **${formatMetric(total.lines)}** | ${formatMetric(total.statements)} | ${formatMetric(total.functions)} | ${formatMetric(total.branches)} | ${totalPassed ? 'PASS' : 'FAIL'} |`,
  `| Domain Modules (\`src/modules/**/*.ts\`) | ${domainModules.files} | **${formatMetric(domainModules.lines)}** | ${formatMetric(domainModules.statements)} | ${formatMetric(domainModules.functions)} | ${formatMetric(domainModules.branches)} | ${domainPassed ? 'PASS' : 'FAIL'} |`,
  '',
].join('\n');

console.log(markdown);

if (process.env.GITHUB_STEP_SUMMARY) {
  appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${markdown}\n`, 'utf8');
}

if (!totalPassed || !domainPassed) {
  console.error(
    `Coverage gate failed: required >= ${MIN_LINE_COVERAGE}% lines (full=${total.lines.pct}%, domain=${domainModules.lines.pct}%).`,
  );
  process.exit(1);
}
