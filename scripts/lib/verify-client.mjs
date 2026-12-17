/**
 * Bounded API readiness, transient-network-only retry, safe diagnostics, and
 * persisted-customer verification helpers for `scripts/verify-upgrade-rollback.mjs`.
 *
 * Key design rules:
 * - Always sends `Connection: close` so Node.js undici never reuses stale
 *   Keep-Alive sockets across Docker container stop/recreate boundaries.
 * - Retries ONLY transient network/transport failures (`ECONNREFUSED`,
 *   `ECONNRESET`, `UND_ERR_SOCKET`, timeouts, etc.) up to a bounded retry count
 *   and overall deadline.
 * - NEVER retries HTTP application errors (4xx/5xx on business endpoints) or
 *   persisted-customer assertion mismatches.
 * - Never includes passwords, Bearer tokens, or URL credentials in error logs.
 */

const TRANSIENT_ERROR_CODES = new Set([
  'ECONNREFUSED',
  'ECONNRESET',
  'EPIPE',
  'ETIMEDOUT',
  'EAI_AGAIN',
  'ENOTFOUND',
  'EHOSTUNREACH',
  'ENETUNREACH',
  'UND_ERR_SOCKET',
  'UND_ERR_CONNECT_TIMEOUT',
  'UND_ERR_HEADERS_TIMEOUT',
  'UND_ERR_BODY_TIMEOUT',
  'UND_ERR_CLOSED',
  'UND_ERR_ABORTED',
  'ABORT_ERR',
]);

const SENSITIVE_QUERY_KEY_RE = /(token|secret|password|passwd|key|auth)/i;

const defaultSleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export function sanitizeUrlForDiagnostics(rawUrl) {
  try {
    const parsed = new URL(rawUrl);
    parsed.username = '';
    parsed.password = '';
    for (const key of [...parsed.searchParams.keys()]) {
      if (SENSITIVE_QUERY_KEY_RE.test(key)) {
        parsed.searchParams.set(key, 'REDACTED');
      }
    }
    return parsed.toString();
  } catch {
    return String(rawUrl).replace(/\/\/[^/@]+@/, '//');
  }
}

export function extractErrorCauseInfo(err) {
  let cursor = err?.cause;
  let code = err?.code ?? null;
  let detail = null;

  for (let depth = 0; depth < 4 && cursor; depth += 1) {
    if (!code && typeof cursor.code === 'string' && cursor.code) {
      code = cursor.code;
    }
    if (!detail && typeof cursor.message === 'string' && cursor.message) {
      detail = cursor.message;
    }
    if (!code && Array.isArray(cursor.errors)) {
      for (const nested of cursor.errors) {
        if (typeof nested?.code === 'string' && nested.code) {
          code = nested.code;
          if (!detail && typeof nested.message === 'string') {
            detail = nested.message;
          }
          break;
        }
      }
    }
    cursor = cursor.cause;
  }

  return { code, detail };
}

export function isTransientNetworkError(err) {
  if (!err || typeof err !== 'object') {
    return false;
  }
  if (err.name === 'AbortError' || err.name === 'TimeoutError') {
    return true;
  }
  const { code } = extractErrorCauseInfo(err);
  if (code && TRANSIENT_ERROR_CODES.has(code)) {
    return true;
  }
  // Node.js undici wraps socket/transport failures in `TypeError('fetch failed', { cause })`
  if (err instanceof TypeError && err.message === 'fetch failed') {
    return true;
  }
  return false;
}

function formatNetworkFailure({
  phase,
  method,
  url,
  attempts,
  maxAttempts,
  error,
}) {
  const safeUrl = sanitizeUrlForDiagnostics(url);
  const origMessage =
    error instanceof Error ? error.message : String(error ?? 'unknown error');
  const { code, detail } = extractErrorCauseInfo(error);
  const parts = [
    `[${phase}] ${method} ${safeUrl} failed after ${attempts}/${maxAttempts} attempt(s): ${origMessage}`,
  ];
  if (code) {
    parts.push(`(cause.code=${code})`);
  }
  if (detail && detail !== origMessage) {
    parts.push(`[${detail}]`);
  }
  return parts.join(' ');
}

/**
 * Executes a single HTTP request with `Connection: close`, per-request timeout,
 * and bounded retries ONLY on transient network/transport errors.
 *
 * Any HTTP response received from the server (including 4xx/5xx) is returned
 * immediately without retry so callers can assert and fail fast.
 */
export async function apiRequestWithRetry(baseUrl, route, options = {}) {
  const {
    method = 'GET',
    headers = {},
    body,
    phase = 'API Request',
    maxRetries = 4,
    retryDelayMs = 1_000,
    requestTimeoutMs = 5_000,
    totalTimeoutMs = 20_000,
    fetchImpl = globalThis.fetch,
    sleepImpl = defaultSleep,
    logger = console,
  } = options;

  const url = `${baseUrl}${route}`;
  const safeUrl = sanitizeUrlForDiagnostics(url);
  const normalizedMethod = String(method).toUpperCase();
  const maxAttempts = Math.max(1, maxRetries + 1);
  const deadline = Date.now() + totalTimeoutMs;

  const requestHeaders = {
    Connection: 'close',
    ...headers,
  };

  let lastError = null;
  let attempts = 0;

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    attempts = attempt;
    const remainingMs = deadline - Date.now();
    if (attempt > 1 && remainingMs <= 0) {
      break;
    }

    const controller = new AbortController();
    const effectiveTimeout = Math.max(
      50,
      Math.min(requestTimeoutMs, remainingMs > 0 ? remainingMs : requestTimeoutMs),
    );
    const timer = setTimeout(() => controller.abort(), effectiveTimeout);

    try {
      const res = await fetchImpl(url, {
        method: normalizedMethod,
        headers: requestHeaders,
        ...(body !== undefined ? { body } : {}),
        signal: controller.signal,
      });
      const text = await res.text();
      let json = null;
      try {
        json = JSON.parse(text);
      } catch {
        json = null;
      }
      return { status: res.status, text, json, attempts };
    } catch (err) {
      lastError = err;
      const transient = isTransientNetworkError(err);
      const { code } = extractErrorCauseInfo(err);
      const timeLeft = deadline - Date.now();

      if (!transient || attempt >= maxAttempts || timeLeft <= 0) {
        throw new Error(
          formatNetworkFailure({
            phase,
            method: normalizedMethod,
            url,
            attempts,
            maxAttempts,
            error: err,
          }),
          { cause: err },
        );
      }

      const waitMs = Math.min(retryDelayMs, timeLeft);
      logger.warn?.(
        `[${phase}] Transient network error on ${normalizedMethod} ${safeUrl} ` +
          `(attempt ${attempt}/${maxAttempts}, cause.code=${code ?? 'unknown'}): ` +
          `${err instanceof Error ? err.message : String(err)} — retrying in ${waitMs}ms...`,
      );
      await sleepImpl(waitMs);
    } finally {
      clearTimeout(timer);
    }
  }

  throw new Error(
    formatNetworkFailure({
      phase,
      method: normalizedMethod,
      url,
      attempts,
      maxAttempts,
      error: lastError ?? new Error('Request deadline exceeded'),
    }),
    { cause: lastError ?? undefined },
  );
}

/**
 * Bounded post-transition readiness probe against `GET /health/db`.
 * Waits until the API responds with HTTP 200 and `{ status: "ok", database: "up" }`.
 */
export async function waitForApiReady(baseUrl, options = {}) {
  const {
    phase = 'API Readiness',
    route = '/health/db',
    maxAttempts = 15,
    retryDelayMs = 1_000,
    requestTimeoutMs = 4_000,
    totalTimeoutMs = 30_000,
    fetchImpl = globalThis.fetch,
    sleepImpl = defaultSleep,
    logger = console,
  } = options;

  const url = `${baseUrl}${route}`;
  const safeUrl = sanitizeUrlForDiagnostics(url);
  const deadline = Date.now() + totalTimeoutMs;
  let lastReason = 'No response received';
  let lastError = null;

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    const remainingMs = deadline - Date.now();
    if (attempt > 1 && remainingMs <= 0) {
      break;
    }

    const controller = new AbortController();
    const effectiveTimeout = Math.max(
      50,
      Math.min(requestTimeoutMs, remainingMs > 0 ? remainingMs : requestTimeoutMs),
    );
    const timer = setTimeout(() => controller.abort(), effectiveTimeout);

    try {
      const res = await fetchImpl(url, {
        method: 'GET',
        headers: { Connection: 'close' },
        signal: controller.signal,
      });
      const text = await res.text();
      let json = null;
      try {
        json = JSON.parse(text);
      } catch {
        json = null;
      }

      if (res.status === 200 && json?.status === 'ok' && json?.database === 'up') {
        logger.log?.(
          `[${phase}] API readiness confirmed at GET ${safeUrl} (attempt ${attempt}/${maxAttempts}).`,
        );
        return { ready: true, status: res.status, attempts: attempt };
      }

      lastReason = `HTTP ${res.status} (${text.slice(0, 160)})`;
      lastError = null;
    } catch (err) {
      lastError = err;
      const { code } = extractErrorCauseInfo(err);
      lastReason =
        `${err instanceof Error ? err.message : String(err)}` +
        (code ? ` (cause.code=${code})` : '');
    } finally {
      clearTimeout(timer);
    }

    const timeLeft = deadline - Date.now();
    if (attempt < maxAttempts && timeLeft > 0) {
      const waitMs = Math.min(retryDelayMs, timeLeft);
      logger.warn?.(
        `[${phase}] GET ${safeUrl} not ready yet (attempt ${attempt}/${maxAttempts}: ${lastReason}) — retrying in ${waitMs}ms...`,
      );
      await sleepImpl(waitMs);
    }
  }

  throw new Error(
    `[${phase}] GET ${safeUrl} did not become ready within ${maxAttempts} attempt(s) / ${totalTimeoutMs}ms: ${lastReason}`,
    lastError ? { cause: lastError } : undefined,
  );
}

/**
 * Logs in as the persisted customer, fetches `/api/v1/wallets/me`, and asserts
 * exact customer identity and wallet persistence against an optional baseline.
 *
 * Retries apply ONLY to transient network errors; HTTP 4xx/5xx responses and
 * identity/wallet mismatches fail immediately with zero retries.
 */
export async function verifyPersistedCustomer(baseUrl, options) {
  const {
    phoneNumber,
    password,
    phase = 'Customer Persistence',
    expected = null,
    maxRetries = 4,
    retryDelayMs = 1_000,
    requestTimeoutMs = 5_000,
    totalTimeoutMs = 20_000,
    fetchImpl = globalThis.fetch,
    sleepImpl = defaultSleep,
    logger = console,
  } = options;

  const loginUrl = sanitizeUrlForDiagnostics(`${baseUrl}/api/v1/auth/login`);
  const login = await apiRequestWithRetry(baseUrl, '/api/v1/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ phoneNumber, password }),
    phase,
    maxRetries,
    retryDelayMs,
    requestTimeoutMs,
    totalTimeoutMs,
    fetchImpl,
    sleepImpl,
    logger,
  });

  if (
    login.status !== 200 ||
    typeof login.json?.data?.accessToken !== 'string' ||
    login.json.data.accessToken.length === 0 ||
    !login.json?.data?.user
  ) {
    throw new Error(
      `[${phase}] POST ${loginUrl} returned unexpected login response (HTTP ${login.status}): ${login.text.slice(0, 200)}`,
    );
  }

  const user = login.json.data.user;
  const accessToken = login.json.data.accessToken;

  const walletUrl = sanitizeUrlForDiagnostics(`${baseUrl}/api/v1/wallets/me`);
  const wallet = await apiRequestWithRetry(baseUrl, '/api/v1/wallets/me', {
    method: 'GET',
    headers: { Authorization: `Bearer ${accessToken}` },
    phase,
    maxRetries,
    retryDelayMs,
    requestTimeoutMs,
    totalTimeoutMs,
    fetchImpl,
    sleepImpl,
    logger,
  });

  if (wallet.status !== 200 || wallet.json?.success !== true || !wallet.json?.data?.id) {
    throw new Error(
      `[${phase}] GET ${walletUrl} returned unexpected wallet response (HTTP ${wallet.status}): ${wallet.text.slice(0, 200)}`,
    );
  }

  const walletData = wallet.json.data;
  const actual = {
    customerId: String(user.id),
    phoneNumber: String(user.phoneNumber),
    email:
      user.email === null || user.email === undefined
        ? null
        : String(user.email),
    fullName: String(user.fullName),
    walletId: String(walletData.id),
    currency: String(walletData.currency),
    availableBalance: String(walletData.availableBalance),
    heldBalance: String(walletData.heldBalance),
  };

  if (walletData.userId !== undefined && String(walletData.userId) !== actual.customerId) {
    throw new Error(
      `[${phase}] Wallet ownership mismatch: wallet.userId=${walletData.userId} does not match user.id=${actual.customerId}`,
    );
  }

  if (expected) {
    for (const field of [
      'customerId',
      'phoneNumber',
      'email',
      'fullName',
      'walletId',
      'currency',
      'availableBalance',
      'heldBalance',
    ]) {
      if (actual[field] !== expected[field]) {
        throw new Error(
          `[${phase}] Persisted customer ${field} mismatch: expected ${expected[field]}, got ${actual[field]}`,
        );
      }
    }
  }

  logger.log?.(
    `[verify] ${phase}: persisted customer & wallet verified (customerId=${actual.customerId}, walletId=${actual.walletId}, currency=${actual.currency}, available=${actual.availableBalance}).`,
  );

  return actual;
}
