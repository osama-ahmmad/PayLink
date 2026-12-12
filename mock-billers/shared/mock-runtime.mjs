import { createServer } from 'node:http';

export function isProductionEnv(env = process.env) {
  return String(env.NODE_ENV ?? 'development').trim().toLowerCase() === 'production';
}

export function areFailureTogglesEnabled(env = process.env) {
  return !isProductionEnv(env);
}

export function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function readRequestBody(req) {
  const chunks = [];
  for await (const chunk of req) {
    chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}

export function sendJson(res, statusCode, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
  });
  res.end(body);
}

export function sendText(res, statusCode, contentType, text) {
  res.writeHead(statusCode, {
    'Content-Type': contentType,
    'Content-Length': Buffer.byteLength(text),
  });
  res.end(text);
}

/**
 * Converts a decimal amount string (e.g. "350.25") into integer piasters
 * without floating-point arithmetic.
 */
export function parseMoneyToPiasters(raw) {
  const normalized = String(raw ?? '').trim();
  if (!/^\d+(?:\.\d{1,2})?$/.test(normalized)) {
    return null;
  }
  const [whole, frac = ''] = normalized.split('.');
  const paddedFrac = frac.padEnd(2, '0');
  return BigInt(whole) * 100n + BigInt(paddedFrac);
}

export function createMockControlState(defaults = {}) {
  const initial = {
    mode: 'SUCCESS',
    delayMs: Number(defaults.delayMs ?? 0),
    transientStatus: Number(defaults.transientStatus ?? 503),
    rejectCode: defaults.rejectCode ?? null,
    rejectReason: defaults.rejectReason ?? null,
    callbackDelayMs: Number(defaults.callbackDelayMs ?? 50),
    callbackRetryMaxAttempts: Number(defaults.callbackRetryMaxAttempts ?? 3),
    callbackRetryDelayMs: Number(defaults.callbackRetryDelayMs ?? 50),
  };

  const state = {
    ...initial,
    requests: 0,
    payments: new Map(),
    idempotencyKeys: new Map(),
    callbackDeliveries: [],
  };

  return {
    state,
    reset() {
      Object.assign(state, initial);
      state.requests = 0;
      state.payments.clear();
      state.idempotencyKeys.clear();
      state.callbackDeliveries.length = 0;
    },
  };
}

export function resolveEffectiveMode(req, state, env = process.env) {
  if (!areFailureTogglesEnabled(env)) {
    return 'SUCCESS';
  }
  const headerMode = req.headers['x-mock-mode'];
  if (typeof headerMode === 'string' && headerMode.trim().length > 0) {
    return headerMode.trim().toUpperCase();
  }
  return String(state.mode ?? 'SUCCESS').trim().toUpperCase();
}

export function createMockHttpServer({
  serviceName,
  protocol,
  defaults = {},
  env = process.env,
  handleRequest,
}) {
  const { state, reset } = createMockControlState(defaults);

  const server = createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');

    if (req.method === 'GET' && url.pathname === '/health') {
      sendJson(res, 200, {
        status: 'ok',
        service: serviceName,
        protocol,
        nodeEnv: env.NODE_ENV ?? 'development',
        failureTogglesEnabled: areFailureTogglesEnabled(env),
      });
      return;
    }

    if (url.pathname.startsWith('/_control/')) {
      if (!areFailureTogglesEnabled(env)) {
        sendJson(res, 403, {
          error: 'Mock failure toggles are disabled in production mode',
        });
        return;
      }

      if (req.method === 'POST' && url.pathname === '/_control/mode') {
        try {
          const raw = await readRequestBody(req);
          const body = raw.trim().length > 0 ? JSON.parse(raw) : {};
          if (typeof body.mode === 'string' && body.mode.trim().length > 0) {
            state.mode = body.mode.trim().toUpperCase();
          }
          if (typeof body.delayMs === 'number' && Number.isFinite(body.delayMs) && body.delayMs >= 0) {
            state.delayMs = body.delayMs;
          }
          if (typeof body.transientStatus === 'number' && body.transientStatus >= 500 && body.transientStatus <= 599) {
            state.transientStatus = body.transientStatus;
          }
          if (typeof body.rejectCode === 'string' || body.rejectCode === null) {
            state.rejectCode = body.rejectCode;
          }
          if (typeof body.rejectReason === 'string' || body.rejectReason === null) {
            state.rejectReason = body.rejectReason;
          }
          if (typeof body.callbackDelayMs === 'number' && body.callbackDelayMs >= 0) {
            state.callbackDelayMs = body.callbackDelayMs;
          }
          if (typeof body.callbackRetryMaxAttempts === 'number' && body.callbackRetryMaxAttempts >= 1) {
            state.callbackRetryMaxAttempts = body.callbackRetryMaxAttempts;
          }
          if (typeof body.callbackRetryDelayMs === 'number' && body.callbackRetryDelayMs >= 0) {
            state.callbackRetryDelayMs = body.callbackRetryDelayMs;
          }
          sendJson(res, 200, {
            mode: state.mode,
            delayMs: state.delayMs,
            transientStatus: state.transientStatus,
            callbackDelayMs: state.callbackDelayMs,
            callbackRetryMaxAttempts: state.callbackRetryMaxAttempts,
          });
        } catch {
          sendJson(res, 400, { error: 'Invalid JSON body for /_control/mode' });
        }
        return;
      }

      if (req.method === 'POST' && url.pathname === '/_control/reset') {
        reset();
        sendJson(res, 200, { reset: true, mode: state.mode });
        return;
      }

      if (req.method === 'GET' && url.pathname === '/_control/stats') {
        sendJson(res, 200, {
          service: serviceName,
          mode: state.mode,
          requests: state.requests,
          paymentCount: state.payments.size,
          callbackDeliveries: state.callbackDeliveries,
        });
        return;
      }

      sendJson(res, 404, { error: 'Unknown control endpoint' });
      return;
    }

    state.requests += 1;

    try {
      await handleRequest({ req, res, url, state, env });
    } catch (error) {
      sendJson(res, 500, {
        error: error instanceof Error ? error.message : 'Internal mock server error',
      });
    }
  });

  return {
    server,
    state,
    reset,
    async start(port = 0, host = '0.0.0.0') {
      await new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(port, host, () => {
          server.off('error', reject);
          resolve();
        });
      });
      const address = server.address();
      const boundPort = typeof address === 'object' && address ? address.port : port;
      return {
        port: boundPort,
        baseUrl: `http://127.0.0.1:${boundPort}`,
      };
    },
    async close() {
      await new Promise((resolve) => {
        server.close(() => resolve());
      });
    },
  };
}
