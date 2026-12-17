/**
 * Shared validation, parsing, health-evaluation, and deployment-state helpers
 * used by `health-check.mjs`, `deploy-local.mjs`, `rollback-local.mjs`, and
 * `verify-upgrade-rollback.mjs`.
 */

const SAFE_DOCKER_TAG_RE = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$/;

export const REQUIRED_HEALTHY_SERVICES = [
  'db',
  'redis',
  'mock-electroco',
  'mock-aquaco',
  'mock-topupnet',
  'app',
  'notification-worker',
  'reconciliation-worker',
];

export function validateImageTag(rawTag) {
  const tag = typeof rawTag === 'string' ? rawTag.trim() : '';
  if (!tag || !SAFE_DOCKER_TAG_RE.test(tag)) {
    throw new Error(
      `Invalid image tag "${rawTag}". Expected 1-128 characters matching ${SAFE_DOCKER_TAG_RE}.`,
    );
  }
  return tag;
}

export function validateTimeoutSeconds(rawTimeout) {
  const parsed = Number(rawTimeout);
  if (!Number.isInteger(parsed) || parsed < 10 || parsed > 600) {
    throw new Error(
      `Invalid timeout "${rawTimeout}". Expected an integer between 10 and 600 seconds.`,
    );
  }
  return parsed;
}

export function parseEnvContent(content) {
  const result = {};
  for (const rawLine of String(content).split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) {
      continue;
    }
    const eqIndex = line.indexOf('=');
    if (eqIndex <= 0) {
      continue;
    }
    const key = line.slice(0, eqIndex).trim();
    const val = line
      .slice(eqIndex + 1)
      .trim()
      .replace(/^["']|["']$/g, '');
    result[key] = val;
  }
  return result;
}

/**
 * Validates required deployment secrets/variables without echoing raw secret
 * values into error messages.
 */
export function validateDeployEnv(envMap) {
  const errors = [];

  const pgPass = (envMap.POSTGRES_PASSWORD ?? '').trim();
  if (!pgPass) {
    errors.push('Missing required variable: POSTGRES_PASSWORD');
  }

  const jwtSecret = (envMap.JWT_SECRET ?? '').trim();
  if (jwtSecret.length < 32) {
    errors.push('JWT_SECRET must be set and at least 32 characters long');
  }

  const callbackSecret = (envMap.BILLER_CALLBACK_SECRET ?? '').trim();
  if (callbackSecret.length < 16) {
    errors.push(
      'BILLER_CALLBACK_SECRET must be set and at least 16 characters long',
    );
  }

  const electroSecret = (envMap.ELECTROCO_SIGNING_SECRET ?? '').trim();
  if (electroSecret.length < 16) {
    errors.push(
      'ELECTROCO_SIGNING_SECRET must be set and at least 16 characters long',
    );
  }

  return {
    ok: errors.length === 0,
    errors,
  };
}

export function parseComposePsJson(rawOutput) {
  const trimmed = String(rawOutput ?? '').trim();
  if (!trimmed) {
    return [];
  }
  if (trimmed.startsWith('[')) {
    return JSON.parse(trimmed);
  }
  return trimmed
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => JSON.parse(line));
}

export function evaluateComposeHealth(containers) {
  const failures = [];
  const byService = new Map(containers.map((c) => [c.Service, c]));

  const migrate = byService.get('migrate');
  if (migrate) {
    if (migrate.State !== 'exited' || Number(migrate.ExitCode) !== 0) {
      failures.push(
        `migrate: expected exited(0), got state=${migrate.State} exitCode=${migrate.ExitCode}`,
      );
    }
  }

  for (const service of REQUIRED_HEALTHY_SERVICES) {
    const c = byService.get(service);
    if (!c) {
      failures.push(`${service}: container not found`);
      continue;
    }
    if (c.State !== 'running') {
      failures.push(`${service}: expected state=running, got ${c.State}`);
      continue;
    }
    if (c.Health !== 'healthy') {
      failures.push(
        `${service}: expected health=healthy, got ${c.Health || 'none'}`,
      );
    }
  }

  return failures;
}

export function computeNextDeployState(previousState, targetTag, timestampIso) {
  const prev = previousState ?? {};
  const previousTag =
    prev.currentTag && prev.currentTag !== targetTag
      ? prev.currentTag
      : prev.previousTag ?? null;

  return {
    currentTag: targetTag,
    previousTag,
    deployedAt: timestampIso,
  };
}

export function computeRollbackState(previousState, targetTag, timestampIso) {
  const prev = previousState ?? {};
  const rolledBackFrom = prev.currentTag ?? null;
  const nextPreviousTag =
    prev.currentTag && prev.currentTag !== targetTag
      ? prev.currentTag
      : prev.previousTag ?? null;

  return {
    currentTag: targetTag,
    previousTag: nextPreviousTag,
    rolledBackAt: timestampIso,
    rolledBackFrom,
  };
}
