import { pathToFileURL } from 'node:url';
import { deliverSignedCallbackWithRetry } from '../shared/callback-signer.mjs';
import {
  areFailureTogglesEnabled,
  createMockHttpServer,
  readRequestBody,
  resolveEffectiveMode,
  sendJson,
  sendText,
  sleep,
} from '../shared/mock-runtime.mjs';

export function createTopUpNetMockServer(options = {}) {
  const env = options.env ?? process.env;
  const defaultDelayMs = Number(env.MOCK_DEFAULT_DELAY_MS ?? options.delayMs ?? 0);
  const defaultCallbackDelayMs = Number(
    env.TOPUPNET_CALLBACK_DELAY_MS ?? options.callbackDelayMs ?? 100,
  );
  const defaultCallbackUrl = options.callbackUrl ?? env.TOPUPNET_CALLBACK_URL ?? '';
  const callbackSecretProvider = () =>
    options.callbackSecret ??
    env.BILLER_CALLBACK_SECRET_TOPUPNET ??
    env.BILLER_CALLBACK_SECRET ??
    '';

  const pendingTimers = new Set();

  const mock = createMockHttpServer({
    serviceName: 'mock-topupnet',
    protocol: 'REST_ASYNC',
    defaults: {
      delayMs: defaultDelayMs,
      callbackDelayMs: defaultCallbackDelayMs,
      callbackRetryMaxAttempts: Number(options.callbackRetryMaxAttempts ?? 3),
      callbackRetryDelayMs: Number(options.callbackRetryDelayMs ?? 50),
    },
    env,
    async handleRequest({ req, res, url, state }) {
      const mode = resolveEffectiveMode(req, state, env);

      if (mode === 'TIMEOUT') {
        const waitMs = state.delayMs > 0 ? state.delayMs : 11_500;
        await sleep(waitMs);
      } else if (mode === 'DELAY' && state.delayMs > 0) {
        await sleep(state.delayMs);
      } else if (defaultDelayMs > 0 && areFailureTogglesEnabled(env)) {
        await sleep(defaultDelayMs);
      }

      if (mode === 'TRANSIENT_5XX') {
        sendJson(res, state.transientStatus || 503, {
          error: 'TOPUPNET_TEMPORARY_UNAVAILABLE',
          message: 'TopUpNet recharge gateway temporarily unavailable',
        });
        return;
      }

      if (mode === 'MALFORMED') {
        sendText(res, 200, 'application/json', 'not-valid-json<<<');
        return;
      }

      // GET /inquiries?phoneNumber=<phone>
      if (req.method === 'GET' && url.pathname === '/inquiries') {
        const phoneNumber = (url.searchParams.get('phoneNumber') ?? '').trim();
        if (!phoneNumber || mode === 'REJECT' || phoneNumber.toUpperCase().startsWith('INVALID')) {
          sendJson(res, 422, {
            errorCode: state.rejectCode ?? 'TUN_INVALID_SUBSCRIBER',
            reason: state.rejectReason ?? 'Mobile subscriber number is invalid or inactive',
          });
          return;
        }

        sendJson(res, 200, {
          billReference: phoneNumber,
          outstandingAmount: '100.00',
          currency: 'EGP',
          carrier: 'TopUpNet',
        });
        return;
      }

      // POST /recharges
      if (req.method === 'POST' && url.pathname === '/recharges') {
        const raw = await readRequestBody(req);
        let body;
        try {
          body = JSON.parse(raw);
        } catch {
          sendJson(res, 400, { errorCode: 'TUN_BAD_REQUEST', reason: 'Malformed JSON body' });
          return;
        }

        const idempotencyKey = String(req.headers['idempotency-key'] ?? '').trim();
        if (idempotencyKey && state.idempotencyKeys.has(idempotencyKey)) {
          sendJson(res, 202, state.idempotencyKeys.get(idempotencyKey));
          return;
        }

        if (mode === 'REJECT') {
          sendJson(res, 422, {
            status: 'REJECTED',
            errorCode: state.rejectCode ?? 'TUN_RECHARGE_REFUSED',
            reason: state.rejectReason ?? 'TopUpNet refused recharge request',
          });
          return;
        }

        const paymentReference = String(body.paymentReference ?? '').trim();
        const billReference = String(body.billReference ?? '').trim();
        const billAmount = String(body.billAmount ?? '').trim();

        if (!paymentReference || !billReference || !billAmount) {
          sendJson(res, 400, {
            errorCode: 'TUN_MISSING_FIELD',
            reason: 'paymentReference, billReference, and billAmount are required',
          });
          return;
        }

        const externalTransactionReference = `TUN-TX-${paymentReference}`;
        const acceptedResponse = {
          status: 'accepted',
          paymentReference,
          billReference,
          billAmount,
          externalTransactionReference,
        };

        state.payments.set(paymentReference, {
          ...acceptedResponse,
          status: 'ACCEPTED',
        });
        if (idempotencyKey) {
          state.idempotencyKeys.set(idempotencyKey, acceptedResponse);
        }

        // Schedule asynchronous signed callback delivery if callback URL is known
        const targetCallbackUrl =
          typeof body.callbackUrl === 'string' && body.callbackUrl.trim().length > 0
            ? body.callbackUrl.trim()
            : defaultCallbackUrl;

        const targetBillerCode =
          typeof body.billerCode === 'string' && body.billerCode.trim().length > 0
            ? body.billerCode.trim().toUpperCase()
            : (options.billerCode ?? 'TOPUPNET');

        if (targetCallbackUrl) {
          const eventType =
            mode === 'ASYNC_FAIL' ? 'PAYMENT_FAILED' : 'PAYMENT_COMPLETED';
          const externalEventId = `TUN-EVT-${paymentReference}`;
          const delayMs = Math.max(0, Number(state.callbackDelayMs ?? 50));
          const shouldDuplicate = mode === 'DUPLICATE_CALLBACK';
          const secret = callbackSecretProvider();
          const maxAttempts = state.callbackRetryMaxAttempts ?? 3;
          const retryDelayMs = state.callbackRetryDelayMs ?? 50;

          const timer = setTimeout(async () => {
            pendingTimers.delete(timer);
            const finalStatus = eventType === 'PAYMENT_COMPLETED' ? 'PAID' : 'FAILED';
            const current = state.payments.get(paymentReference);
            if (current) {
              state.payments.set(paymentReference, { ...current, status: finalStatus });
            }

            const callbackInput = {
              callbackUrl: targetCallbackUrl,
              billerCode: targetBillerCode,
              externalEventId,
              externalTransactionReference,
              eventType,
              payload: {
                paymentReference,
                billReference,
                billAmount,
                ...(eventType === 'PAYMENT_FAILED'
                  ? { reason: state.rejectReason ?? 'TopUpNet async recharge failed' }
                  : {}),
              },
              secret,
              maxAttempts,
              retryDelayMs,
            };

            const firstResult = await deliverSignedCallbackWithRetry(callbackInput);
            state.callbackDeliveries.push({
              externalEventId,
              externalTransactionReference,
              eventType,
              duplicatePass: 1,
              ...firstResult,
            });

            if (shouldDuplicate) {
              const secondResult = await deliverSignedCallbackWithRetry(callbackInput);
              state.callbackDeliveries.push({
                externalEventId,
                externalTransactionReference,
                eventType,
                duplicatePass: 2,
                ...secondResult,
              });
            }
          }, delayMs);

          pendingTimers.add(timer);
        }

        sendJson(res, 202, acceptedResponse);
        return;
      }

      // POST /recharges/:paymentReference/cancel
      const cancelMatch = /^\/recharges\/([^/]+)\/cancel$/.exec(url.pathname);
      if (req.method === 'POST' && cancelMatch) {
        const paymentRef = decodeURIComponent(cancelMatch[1]);
        if (mode === 'REJECT') {
          sendJson(res, 422, { cancelled: false, reason: 'Cancellation rejected by TopUpNet' });
          return;
        }
        const existing = state.payments.get(paymentRef);
        if (existing) {
          state.payments.set(paymentRef, { ...existing, status: 'CANCELLED' });
        }
        sendJson(res, 200, { cancelled: true, paymentReference: paymentRef });
        return;
      }

      // GET /recharges/:paymentReference
      const statusMatch = /^\/recharges\/([^/]+)$/.exec(url.pathname);
      if (req.method === 'GET' && statusMatch) {
        const paymentRef = decodeURIComponent(statusMatch[1]);
        const existing = state.payments.get(paymentRef);
        if (!existing) {
          sendJson(res, 404, { errorCode: 'TUN_NOT_FOUND', reason: 'Recharge reference not found' });
          return;
        }
        sendJson(res, 200, existing);
        return;
      }

      sendJson(res, 404, { error: 'Not Found' });
    },
  });

  const originalClose = mock.close.bind(mock);
  mock.close = async () => {
    for (const timer of pendingTimers) {
      clearTimeout(timer);
    }
    pendingTimers.clear();
    await originalClose();
  };

  return mock;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const port = Number(process.env.PORT ?? 4003);
  const instance = createTopUpNetMockServer();
  instance.start(port).then(({ port: boundPort }) => {
    console.log(`[mock-topupnet] listening on http://0.0.0.0:${boundPort}`);
  });
}
