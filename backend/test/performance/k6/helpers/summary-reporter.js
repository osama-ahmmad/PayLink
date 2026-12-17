/**
 * Shared k6 summary & metrics exporter for PayLink Unified QA Reporting.
 *
 * Emits:
 *   - Machine-readable JSON to `reports/qa/k6/<profile>-summary.json`
 *     (ingested automatically by `scripts/qa/generate-qa-report.mjs`)
 *   - Clean stdout table showing RPS, p50, p95, p99, error rate, and checks.
 */

export const PAYLINK_SUMMARY_TREND_STATS = [
  'avg',
  'min',
  'med',
  'p(90)',
  'p(95)',
  'p(99)',
  'max',
];

function round2(val) {
  if (typeof val !== 'number' || Number.isNaN(val)) {
    return null;
  }
  return Math.round(val * 100) / 100;
}

export function buildK6HandleSummary(profileName) {
  return function handleSummary(data) {
    const reqDuration = data.metrics?.http_req_duration?.values ?? {};
    const httpReqs = data.metrics?.http_reqs?.values ?? {};
    const httpFailed = data.metrics?.http_req_failed?.values ?? {};
    const checksMetric = data.metrics?.checks?.values ?? {};

    const thresholds = {};
    let allPassed = true;
    for (const [metricName, metricObj] of Object.entries(data.metrics ?? {})) {
      if (!metricObj || !metricObj.thresholds) continue;
      thresholds[metricName] = {};
      for (const [expr, result] of Object.entries(metricObj.thresholds)) {
        const ok = Boolean(result.ok);
        thresholds[metricName][expr] = ok;
        if (!ok) {
          allPassed = false;
        }
      }
    }

    const checksPasses = Number(checksMetric.passes ?? 0);
    const checksFails = Number(checksMetric.fails ?? 0);
    const totalChecks = checksPasses + checksFails;
    const checksPassRatePct =
      totalChecks > 0 ? round2((checksPasses / totalChecks) * 100) : 100;

    const summaryPayload = {
      profile: profileName,
      generatedAt: new Date().toISOString(),
      passedThresholds: allPassed,
      metrics: {
        totalRequests: Number(httpReqs.count ?? 0),
        rps: round2(httpReqs.rate ?? 0),
        avgMs: round2(reqDuration.avg),
        p50Ms: round2(reqDuration.med),
        p95Ms: round2(reqDuration['p(95)']),
        p99Ms: round2(reqDuration['p(99)']),
        maxMs: round2(reqDuration.max),
        httpErrorRatePct: round2((httpFailed.rate ?? 0) * 100),
        checksPassed: checksPasses,
        failedChecks: checksFails,
        checksPassRatePct,
      },
      thresholds,
    };

    const outputPath =
      __ENV.K6_SUMMARY_OUT || `reports/qa/k6/${profileName}-summary.json`;

    const lines = [
      '',
      `=== PayLink k6 Summary [${profileName}] ===`,
      `  Thresholds : ${allPassed ? 'PASS' : 'FAIL'}`,
      `  Requests   : ${summaryPayload.metrics.totalRequests} (${summaryPayload.metrics.rps} req/s)`,
      `  Latency    : p50=${summaryPayload.metrics.p50Ms}ms | p95=${summaryPayload.metrics.p95Ms}ms | p99=${summaryPayload.metrics.p99Ms}ms | max=${summaryPayload.metrics.maxMs}ms`,
      `  HTTP Errors: ${summaryPayload.metrics.httpErrorRatePct}%`,
      `  Checks     : ${checksPasses}/${totalChecks} passed (${checksPassRatePct}%, failed=${checksFails})`,
      `  JSON Report: ${outputPath}`,
      '',
    ];

    return {
      stdout: lines.join('\n'),
      [outputPath]: JSON.stringify(summaryPayload, null, 2),
    };
  };
}
