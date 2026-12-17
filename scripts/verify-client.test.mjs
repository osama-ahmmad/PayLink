import assert from 'node:assert/strict';
import http from 'node:http';
import { describe, it } from 'node:test';

import {
  apiRequestWithRetry,
  isTransientNetworkError,
  sanitizeUrlForDiagnostics,
  verifyPersistedCustomer,
  waitForApiReady,
} from './lib/verify-client.mjs';

function makeFetchNetworkError(code, causeMessage = `connect ${code}`) {
  const cause = new Error(causeMessage);
  cause.code = code;
  return new TypeError('fetch failed', { cause });
}

function makeJsonResponse(status, body) {
  const text = typeof body === 'string' ? body : JSON.stringify(body);
  return {
    status,
    ok: status >= 200 && status < 300,
    text: async () => text,
  };
}

const noOpSleep = async () => {};

describe('verify-client — URL sanitization & transient error classification', () => {
  it('strips embedded URL credentials and sensitive query parameters from diagnostic URLs', () => {
    assert.equal(
      sanitizeUrlForDiagnostics('http://user:supersecret@127.0.0.1:13000/api/v1/auth/login?token=abc&foo=1'),
      'http://127.0.0.1:13000/api/v1/auth/login?token=REDACTED&foo=1',
    );
    assert.equal(
      sanitizeUrlForDiagnostics('http://127.0.0.1:13000/api/v1/wallets/me'),
      'http://127.0.0.1:13000/api/v1/wallets/me',
    );
  });

  it('classifies transient socket/connection errors separately from application/assertion errors', () => {
    assert.equal(isTransientNetworkError(makeFetchNetworkError('ECONNREFUSED')), true);
    assert.equal(isTransientNetworkError(makeFetchNetworkError('ECONNRESET')), true);
    assert.equal(isTransientNetworkError(makeFetchNetworkError('UND_ERR_SOCKET')), true);
    assert.equal(isTransientNetworkError(makeFetchNetworkError('ETIMEDOUT')), true);
    assert.equal(isTransientNetworkError(new Error('HTTP 401 Unauthorized')), false);
    assert.equal(isTransientNetworkError(new Error('Persisted wallet ID mismatch')), false);
  });
});

describe('verify-client — Regression 1: temporary connection refusal', () => {
  it('retries transient ECONNREFUSED and UND_ERR_SOCKET failures and succeeds once API responds', async () => {
    let calls = 0;
    const observedHeaders = [];

    const mockFetch = async (_url, options) => {
      calls += 1;
      observedHeaders.push(options?.headers);
      if (calls === 1) {
        throw makeFetchNetworkError('UND_ERR_SOCKET', 'other side closed');
      }
      if (calls === 2) {
        throw makeFetchNetworkError('ECONNREFUSED', 'connect ECONNREFUSED 127.0.0.1:13000');
      }
      return makeJsonResponse(200, { success: true, data: { ok: true } });
    };

    const res = await apiRequestWithRetry('http://127.0.0.1:13000', '/api/v1/wallets/me', {
      method: 'GET',
      phase: 'Post-Upgrade v2',
      maxRetries: 4,
      retryDelayMs: 5,
      requestTimeoutMs: 1_000,
      totalTimeoutMs: 5_000,
      fetchImpl: mockFetch,
      sleepImpl: noOpSleep,
    });

    assert.equal(calls, 3);
    assert.equal(res.status, 200);
    assert.deepEqual(res.json, { success: true, data: { ok: true } });
    // Every verification request must disable keep-alive reuse across container restarts
    assert.equal(observedHeaders[0]?.Connection, 'close');
  });
});

describe('verify-client — Regression 2: successful recovery after readiness delay', () => {
  it('waits through connection refusal and 503 DB-down responses until /health/db returns 200 ok/up', async () => {
    let calls = 0;
    const mockFetch = async () => {
      calls += 1;
      if (calls === 1) {
        throw makeFetchNetworkError('ECONNREFUSED');
      }
      if (calls === 2) {
        return makeJsonResponse(503, { status: 'error', database: 'down' });
      }
      return makeJsonResponse(200, { status: 'ok', database: 'up' });
    };

    const result = await waitForApiReady('http://127.0.0.1:13000', {
      phase: 'Post-Upgrade v2 Readiness',
      maxAttempts: 5,
      retryDelayMs: 5,
      requestTimeoutMs: 1_000,
      totalTimeoutMs: 5_000,
      fetchImpl: mockFetch,
      sleepImpl: noOpSleep,
    });

    assert.equal(calls, 3);
    assert.equal(result.attempts, 3);
    assert.equal(result.status, 200);
  });
});

describe('verify-client — Regression 3: permanent connection failure diagnostics', () => {
  it('fails after exhausting maxRetries with phase, method, sanitized URL, original message, and cause.code', async () => {
    let calls = 0;
    const mockFetch = async () => {
      calls += 1;
      throw makeFetchNetworkError('ECONNREFUSED', 'connect ECONNREFUSED 127.0.0.1:13000');
    };

    await assert.rejects(
      () =>
        apiRequestWithRetry('http://admin:topsecret@127.0.0.1:13000', '/api/v1/auth/login', {
          method: 'POST',
          phase: 'Post-Upgrade v2',
          body: JSON.stringify({ phoneNumber: '01091234567', password: 'SecretPassword!2026' }),
          maxRetries: 2,
          retryDelayMs: 5,
          requestTimeoutMs: 1_000,
          totalTimeoutMs: 5_000,
          fetchImpl: mockFetch,
          sleepImpl: noOpSleep,
        }),
      (err) => {
        assert.match(err.message, /Post-Upgrade v2/);
        assert.match(err.message, /POST/);
        assert.match(err.message, /http:\/\/127\.0\.0\.1:13000\/api\/v1\/auth\/login/);
        assert.match(err.message, /fetch failed/);
        assert.match(err.message, /ECONNREFUSED/);
        assert.match(err.message, /3\/3 attempt/);
        // Must never leak URL credentials or passwords
        assert.equal(err.message.includes('topsecret'), false);
        assert.equal(err.message.includes('SecretPassword!2026'), false);
        return true;
      },
    );

    assert.equal(calls, 3); // 1 initial + 2 retries
  });
});

describe('verify-client — Regression 4: incorrect customer response is NEVER retried', () => {
  const baseline = {
    customerId: '42',
    phoneNumber: '01091234567',
    email: 'verify.123@paylink.test',
    fullName: 'Upgrade Rollback Verifier',
    walletId: '99',
    currency: 'EGP',
    availableBalance: '0.00',
    heldBalance: '0.00',
  };

  it('does not retry HTTP 401 login failures and fails immediately on attempt 1', async () => {
    let calls = 0;
    const mockFetch = async () => {
      calls += 1;
      return makeJsonResponse(401, {
        success: false,
        error: { code: 'UNAUTHORIZED', message: 'Invalid phone number or password' },
      });
    };

    await assert.rejects(
      () =>
        verifyPersistedCustomer('http://127.0.0.1:13000', {
          phoneNumber: baseline.phoneNumber,
          password: 'VerifyPassword!2026',
          phase: 'Post-Upgrade v2',
          expected: baseline,
          maxRetries: 4,
          retryDelayMs: 5,
          fetchImpl: mockFetch,
          sleepImpl: noOpSleep,
        }),
      (err) => {
        assert.match(err.message, /Post-Upgrade v2/);
        assert.match(err.message, /HTTP 401/);
        assert.equal(err.message.includes('VerifyPassword!2026'), false);
        return true;
      },
    );

    assert.equal(calls, 1);
  });

  it('fails immediately without retries when returned customer identity or wallet ID does not match baseline', async () => {
    let loginCalls = 0;
    let walletCalls = 0;

    const mockFetch = async (url) => {
      if (String(url).endsWith('/api/v1/auth/login')) {
        loginCalls += 1;
        return makeJsonResponse(200, {
          success: true,
          data: {
            accessToken: 'jwt-token-do-not-leak',
            user: {
              id: baseline.customerId,
              phoneNumber: baseline.phoneNumber,
              email: baseline.email,
              fullName: baseline.fullName,
            },
          },
        });
      }
      walletCalls += 1;
      return makeJsonResponse(200, {
        success: true,
        data: {
          id: '9999', // WRONG wallet ID!
          userId: baseline.customerId,
          currency: 'EGP',
          availableBalance: '0.00',
          heldBalance: '0.00',
        },
      });
    };

    await assert.rejects(
      () =>
        verifyPersistedCustomer('http://127.0.0.1:13000', {
          phoneNumber: baseline.phoneNumber,
          password: 'VerifyPassword!2026',
          phase: 'Post-Upgrade v2',
          expected: baseline,
          maxRetries: 4,
          retryDelayMs: 5,
          fetchImpl: mockFetch,
          sleepImpl: noOpSleep,
        }),
      (err) => {
        assert.match(err.message, /walletId mismatch/i);
        assert.match(err.message, /expected 99.*got 9999/i);
        assert.equal(err.message.includes('jwt-token-do-not-leak'), false);
        return true;
      },
    );

    assert.equal(loginCalls, 1);
    assert.equal(walletCalls, 1);
  });
});

describe('verify-client — Regression 5: actual data persistence across live HTTP server restart', () => {
  it('persists customer identity and wallet across server shutdown/restart and readiness delay', async () => {
    // Persistent store surviving server restarts (models PostgreSQL volume)
    const dbStore = {
      customer: {
        id: '7',
        phoneNumber: '01097778888',
        email: 'persist.777@paylink.test',
        fullName: 'Upgrade Rollback Verifier',
        password: 'VerifyPassword!2026',
      },
      wallet: {
        id: '17',
        userId: '7',
        currency: 'EGP',
        availableBalance: '250.00',
        heldBalance: '0.00',
      },
    };

    function createMockPayLinkServer(readyAfterMs = 0) {
      const readyAt = Date.now() + readyAfterMs;
      return http.createServer((req, res) => {
        let body = '';
        req.on('data', (chunk) => {
          body += chunk;
        });
        req.on('end', () => {
          res.setHeader('Content-Type', 'application/json');

          if (req.method === 'GET' && req.url === '/health/db') {
            if (Date.now() < readyAt) {
              res.statusCode = 503;
              res.end(JSON.stringify({ status: 'error', database: 'down' }));
              return;
            }
            res.statusCode = 200;
            res.end(JSON.stringify({ status: 'ok', database: 'up' }));
            return;
          }

          if (req.method === 'POST' && req.url === '/api/v1/auth/login') {
            const parsed = JSON.parse(body || '{}');
            if (
              parsed.phoneNumber === dbStore.customer.phoneNumber &&
              parsed.password === dbStore.customer.password
            ) {
              res.statusCode = 200;
              res.end(
                JSON.stringify({
                  success: true,
                  data: {
                    accessToken: 'live-test-token-123',
                    user: {
                      id: dbStore.customer.id,
                      phoneNumber: dbStore.customer.phoneNumber,
                      email: dbStore.customer.email,
                      fullName: dbStore.customer.fullName,
                    },
                  },
                }),
              );
              return;
            }
            res.statusCode = 401;
            res.end(JSON.stringify({ success: false }));
            return;
          }

          if (
            req.method === 'GET' &&
            req.url === '/api/v1/wallets/me' &&
            req.headers.authorization === 'Bearer live-test-token-123'
          ) {
            res.statusCode = 200;
            res.end(JSON.stringify({ success: true, data: dbStore.wallet }));
            return;
          }

          res.statusCode = 404;
          res.end(JSON.stringify({ success: false }));
        });
      });
    }

    // 1. Start v1 server on an ephemeral port
    const serverV1 = createMockPayLinkServer(0);
    await new Promise((resolve) => serverV1.listen(0, '127.0.0.1', resolve));
    const { port } = serverV1.address();
    const baseUrl = `http://127.0.0.1:${port}`;

    try {
      // Baseline check on v1
      const baseline = await verifyPersistedCustomer(baseUrl, {
        phoneNumber: dbStore.customer.phoneNumber,
        password: dbStore.customer.password,
        phase: 'Baseline v1',
      });
      assert.equal(baseline.customerId, '7');
      assert.equal(baseline.walletId, '17');

      // 2. Shut down v1 server (simulates container stop & socket teardown)
      await new Promise((resolve) => serverV1.close(resolve));

      // 3. Start v2 server on the same port after a short delay + brief 503 warmup
      const serverV2 = createMockPayLinkServer(80);
      setTimeout(() => {
        serverV2.listen(port, '127.0.0.1');
      }, 60);

      try {
        await waitForApiReady(baseUrl, {
          phase: 'Post-Upgrade v2 Readiness',
          maxAttempts: 25,
          retryDelayMs: 30,
          requestTimeoutMs: 1_000,
          totalTimeoutMs: 5_000,
        });

        const postUpgrade = await verifyPersistedCustomer(baseUrl, {
          phoneNumber: dbStore.customer.phoneNumber,
          password: dbStore.customer.password,
          phase: 'Post-Upgrade v2',
          expected: baseline,
          maxRetries: 3,
          retryDelayMs: 30,
        });

        assert.deepEqual(postUpgrade, baseline);
      } finally {
        await new Promise((resolve) => serverV2.close(resolve));
      }
    } finally {
      if (serverV1.listening) {
        await new Promise((resolve) => serverV1.close(resolve));
      }
    }
  });
});
