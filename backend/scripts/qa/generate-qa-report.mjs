#!/usr/bin/env node
/**
 * PayLink Unified QA Report Generator
 *
 * Aggregates Vitest JSON reports, failure diagnostic records, k6 performance
 * summaries, and Docker log references into:
 *   - reports/qa/summary.json   (machine-readable unified summary)
 *   - reports/qa/index.html     (human-readable QA dashboard)
 */

import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';

function safeReadJson(filePath) {
  try {
    return JSON.parse(readFileSync(filePath, 'utf8'));
  } catch {
    return null;
  }
}

function escapeHtml(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

function collectVitestSuites(jsonDir) {
  if (!existsSync(jsonDir)) {
    return [];
  }
  const files = readdirSync(jsonDir)
    .filter((f) => f.endsWith('.json'))
    .sort();

  return files.map((file) => {
    const data = safeReadJson(join(jsonDir, file));
    const suiteName = basename(file, '.json');
    if (!data) {
      return {
        suite: suiteName,
        status: 'ERROR',
        testFiles: 0,
        totalTests: 0,
        passed: 0,
        failed: 0,
        skipped: 0,
        durationMs: 0,
      };
    }

    const totalTests = Number(data.numTotalTests ?? 0);
    const passed = Number(data.numPassedTests ?? 0);
    const failed = Number(data.numFailedTests ?? 0);
    const skipped = Number(data.numPendingTests ?? 0) + Number(data.numTodoTests ?? 0);
    const testFiles = Array.isArray(data.testResults)
      ? data.testResults.length
      : Number(data.numTotalTestSuites ?? 0);
    const durationMs = (data.testResults ?? []).reduce(
      (sum, item) => sum + Math.max(0, Number((item.endTime ?? 0) - (item.startTime ?? 0))),
      0,
    );

    return {
      suite: suiteName,
      status: data.success ? 'PASSED' : 'FAILED',
      testFiles,
      totalTests,
      passed,
      failed,
      skipped,
      durationMs,
    };
  });
}

function collectDiagnostics(diagDir) {
  if (!existsSync(diagDir)) {
    return [];
  }
  const all = [];
  for (const file of readdirSync(diagDir).filter((f) => f.endsWith('.json')).sort()) {
    const data = safeReadJson(join(diagDir, file));
    if (data?.failures && Array.isArray(data.failures)) {
      all.push(...data.failures);
    }
  }
  return all;
}

function collectK6Summaries(k6Dir) {
  if (!existsSync(k6Dir)) {
    return [];
  }
  const summaries = [];
  for (const file of readdirSync(k6Dir).filter((f) => f.endsWith('.json')).sort()) {
    const data = safeReadJson(join(k6Dir, file));
    if (!data) continue;
    summaries.push({
      profile: data.profile ?? basename(file, '.json'),
      generatedAt: data.generatedAt ?? null,
      passedThresholds: data.passedThresholds ?? null,
      metrics: data.metrics ?? {},
      thresholds: data.thresholds ?? {},
      file,
    });
  }
  return summaries;
}

function collectDockerLogs(logsDir) {
  if (!existsSync(logsDir)) {
    return [];
  }
  return readdirSync(logsDir)
    .filter((f) => f.endsWith('.log'))
    .sort()
    .map((f) => ({
      service: basename(f, '.log'),
      relativePath: `docker-logs/${f}`,
    }));
}

function renderHtml(summary) {
  const overallBadge =
    summary.totals.failed === 0
      ? '<span class="badge pass">PASS</span>'
      : '<span class="badge fail">FAIL</span>';

  const suiteRows = summary.suites
    .map(
      (s) => `
      <tr>
        <td><code>${escapeHtml(s.suite)}</code></td>
        <td><span class="badge ${s.status === 'PASSED' ? 'pass' : 'fail'}">${escapeHtml(s.status)}</span></td>
        <td>${s.testFiles}</td>
        <td>${s.totalTests}</td>
        <td>${s.passed}</td>
        <td>${s.failed}</td>
        <td>${s.skipped}</td>
        <td>${s.durationMs} ms</td>
      </tr>`,
    )
    .join('');

  const diagRows =
    summary.failures.length === 0
      ? '<p class="muted">Zero failed tests recorded across executed suites.</p>'
      : `<table>
          <thead>
            <tr>
              <th>Suite</th><th>Test ID</th><th>Endpoint</th><th>Role</th>
              <th>Correlation ID</th><th>Confidence</th><th>Root Cause Analysis</th>
            </tr>
          </thead>
          <tbody>
            ${summary.failures
              .map(
                (f) => `
              <tr>
                <td><code>${escapeHtml(f.suite)}</code></td>
                <td><code>${escapeHtml(f.testId)}</code></td>
                <td><code>${escapeHtml(f.method)} ${escapeHtml(f.endpoint)}</code></td>
                <td>${escapeHtml(f.role)}</td>
                <td><code>${escapeHtml(f.correlationId)}</code></td>
                <td><span class="badge ${f.rootCauseConfidence === 'CONFIRMED' ? 'fail' : 'warn'}">${escapeHtml(f.rootCauseConfidence)}</span></td>
                <td>${escapeHtml(f.rootCauseAnalysis)}</td>
              </tr>`,
              )
              .join('')}
          </tbody>
        </table>`;

  const k6Rows =
    summary.k6Summaries.length === 0
      ? '<p class="muted">No k6 performance summary JSON artifacts recorded in this run.</p>'
      : `<table>
          <thead>
            <tr>
              <th>Profile</th><th>Thresholds</th><th>RPS</th><th>p50 (ms)</th>
              <th>p95 (ms)</th><th>p99 (ms)</th><th>HTTP Error Rate</th><th>Checks Pass Rate</th>
            </tr>
          </thead>
          <tbody>
            ${summary.k6Summaries
              .map((k) => {
                const m = k.metrics ?? {};
                return `
                <tr>
                  <td><code>${escapeHtml(k.profile)}</code></td>
                  <td><span class="badge ${k.passedThresholds ? 'pass' : 'fail'}">${k.passedThresholds ? 'PASS' : 'FAIL'}</span></td>
                  <td>${escapeHtml(m.rps ?? 'N/A')}</td>
                  <td>${escapeHtml(m.p50Ms ?? 'N/A')}</td>
                  <td>${escapeHtml(m.p95Ms ?? 'N/A')}</td>
                  <td>${escapeHtml(m.p99Ms ?? 'N/A')}</td>
                  <td>${escapeHtml(m.httpErrorRatePct ?? 'N/A')}%</td>
                  <td>${escapeHtml(m.checksPassRatePct ?? 'N/A')}%</td>
                </tr>`;
              })
              .join('')}
          </tbody>
        </table>`;

  const dockerRows =
    summary.dockerLogs.length === 0
      ? '<p class="muted">No Docker container logs collected for this run.</p>'
      : `<ul>${summary.dockerLogs
          .map(
            (d) =>
              `<li><a href="${escapeHtml(d.relativePath)}">${escapeHtml(d.service)}</a></li>`,
          )
          .join('')}</ul>`;

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <title>PayLink QA Automation Unified Report</title>
  <style>
    body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; margin: 24px; color: #1f2937; background: #f9fafb; }
    h1, h2 { color: #111827; }
    .cards { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 12px; margin: 16px 0 24px; }
    .card { background: #fff; border: 1px solid #e5e7eb; border-radius: 8px; padding: 14px; }
    .card .label { font-size: 12px; color: #6b7280; text-transform: uppercase; }
    .card .val { font-size: 24px; font-weight: 700; margin-top: 4px; }
    table { width: 100%; border-collapse: collapse; background: #fff; border: 1px solid #e5e7eb; margin-bottom: 24px; }
    th, td { padding: 10px 12px; border-bottom: 1px solid #e5e7eb; text-align: left; font-size: 14px; }
    th { background: #f3f4f6; font-weight: 600; }
    .badge { display: inline-block; padding: 2px 8px; border-radius: 999px; font-size: 12px; font-weight: 600; }
    .badge.pass { background: #dcfce7; color: #166534; }
    .badge.fail { background: #fee2e2; color: #991b1b; }
    .badge.warn { background: #fef3c7; color: #92400e; }
    .muted { color: #6b7280; }
    code { background: #f3f4f6; padding: 2px 5px; border-radius: 4px; font-size: 13px; }
  </style>
</head>
<body>
  <h1>PayLink QA Automation Unified Report ${overallBadge}</h1>
  <p class="muted">Generated at: ${escapeHtml(summary.generatedAt)}</p>

  <div class="cards">
    <div class="card"><div class="label">Suites Executed</div><div class="val">${summary.suites.length}</div></div>
    <div class="card"><div class="label">Total Tests</div><div class="val">${summary.totals.totalTests}</div></div>
    <div class="card"><div class="label">Passed</div><div class="val">${summary.totals.passed}</div></div>
    <div class="card"><div class="label">Failed</div><div class="val">${summary.totals.failed}</div></div>
    <div class="card"><div class="label">Skipped</div><div class="val">${summary.totals.skipped}</div></div>
  </div>

  <h2>1. Automated Test Suites (Vitest + Supertest)</h2>
  <table>
    <thead>
      <tr>
        <th>Suite</th><th>Status</th><th>Files</th><th>Total</th>
        <th>Passed</th><th>Failed</th><th>Skipped</th><th>Duration</th>
      </tr>
    </thead>
    <tbody>${suiteRows || '<tr><td colspan="8" class="muted">No Vitest JSON reports found.</td></tr>'}</tbody>
  </table>

  <h2>2. Failure Diagnostics (Sanitized Evidence)</h2>
  ${diagRows}

  <h2>3. Performance Summaries (k6)</h2>
  ${k6Rows}

  <h2>4. Collected Docker Container Logs</h2>
  ${dockerRows}
</body>
</html>`;
}

function main() {
  const reportsRoot = resolve(process.cwd(), 'reports', 'qa');
  mkdirSync(reportsRoot, { recursive: true });

  const suites = collectVitestSuites(join(reportsRoot, 'json'));
  const failures = collectDiagnostics(join(reportsRoot, 'diagnostics'));
  const k6Summaries = collectK6Summaries(join(reportsRoot, 'k6'));
  const dockerLogs = collectDockerLogs(join(reportsRoot, 'docker-logs'));

  const totals = suites.reduce(
    (acc, s) => ({
      testFiles: acc.testFiles + s.testFiles,
      totalTests: acc.totalTests + s.totalTests,
      passed: acc.passed + s.passed,
      failed: acc.failed + s.failed,
      skipped: acc.skipped + s.skipped,
      durationMs: acc.durationMs + s.durationMs,
    }),
    { testFiles: 0, totalTests: 0, passed: 0, failed: 0, skipped: 0, durationMs: 0 },
  );

  const summary = {
    generatedAt: new Date().toISOString(),
    overallStatus: totals.failed === 0 ? 'PASSED' : 'FAILED',
    totals,
    suites,
    failures,
    k6Summaries,
    dockerLogs,
  };

  const jsonOut = join(reportsRoot, 'summary.json');
  const htmlOut = join(reportsRoot, 'index.html');
  writeFileSync(jsonOut, JSON.stringify(summary, null, 2), 'utf8');
  writeFileSync(htmlOut, renderHtml(summary), 'utf8');

  console.log(`[qa-report] Unified QA report written to:`);
  console.log(`  JSON: ${jsonOut}`);
  console.log(`  HTML: ${htmlOut}`);
}

main();
