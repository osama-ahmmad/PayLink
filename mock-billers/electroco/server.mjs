import { pathToFileURL } from 'node:url';
import {
  areFailureTogglesEnabled,
  createMockHttpServer,
  readRequestBody,
  resolveEffectiveMode,
  sendJson,
  sendText,
  sleep,
} from '../shared/mock-runtime.mjs';

function resolveElectroCoBalance(accountRef) {
  const upper = String(accountRef).trim().toUpperCase();
  if (upper.startsWith('MTR-ZERO')) {
    return '0.00';
  }
  if (upper === 'MTR-00123456') {
    return '350.00';
  }
  return '350.00';
}

export function createElectroCoMockServer(options = {}) {
  const env = options.env ?? process.env;
  const defaultDelayMs = Number(env.MOCK_DEFAULT_DELAY_MS ?? options.delayMs ?? 0);

  return createMockHttpServer({
    serviceName: 'mock-electroco',
    protocol: 'REST_SYNC',
    defaults: { delayMs: defaultDelayMs },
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
          error: 'ELECTROCO_TEMPORARY_UNAVAILABLE',
          message: 'ElectroCo upstream service temporarily unavailable',
        });
        return;
      }

      if (mode === 'MALFORMED') {
        sendText(res, 200, 'application/json', '{invalid-json-response');
        return;
      }

      // GET /bills/inquire?accountRef=<meterNumber>
      if (req.method === 'GET' && url.pathname === '/bills/inquire') {
        const accountRef = (url.searchParams.get('accountRef') ?? '').trim();
        if (!accountRef || mode === 'REJECT' || accountRef.toUpperCase().startsWith('MTR-INVALID')) {
          sendJson(res, 422, {
            errorCode: state.rejectCode ?? 'EC_METER_NOT_FOUND',
            reason: state.rejectReason ?? 'Meter number not found or account suspended',
          });
          return;
        }

        sendJson(res, 200, {
          billReference: accountRef,
          outstandingAmount: resolveElectroCoBalance(accountRef),
          currency: 'EGP',
          customerName: 'ElectroCo Subscriber',
          meterStatus: 'ACTIVE',
        });
        return;
      }

      // POST /payments
      if (req.method === 'POST' && url.pathname === '/payments') {
        const raw = await readRequestBody(req);
        let body;
        try {
          body = JSON.parse(raw);
        } catch {
          sendJson(res, 400, { errorCode: 'EC_BAD_REQUEST', reason: 'Malformed JSON body' });
          return;
        }

        const idempotencyKey = String(req.headers['idempotency-key'] ?? '').trim();
        if (idempotencyKey && state.idempotencyKeys.has(idempotencyKey)) {
          sendJson(res, 200, state.idempotencyKeys.get(idempotencyKey));
          return;
        }

        if (mode === 'REJECT') {
          const rejected = {
            status: 'REJECTED',
            errorCode: state.rejectCode ?? 'EC_PAYMENT_REFUSED',
            reason: state.rejectReason ?? 'ElectroCo refused payment for meter account',
          };
          sendJson(res, 422, rejected);
          return;
        }

        const paymentReference = String(body.paymentReference ?? '').trim();
        const billReference = String(body.billReference ?? '').trim();
        const billAmount = String(body.billAmount ?? '').trim();

        if (!paymentReference || !billReference || !billAmount) {
          sendJson(res, 400, {
            errorCode: 'EC_MISSING_FIELD',
            reason: 'paymentReference, billReference, and billAmount are required',
          });
          return;
        }

        const externalTransactionReference = `EC-TX-${paymentReference}`;
        const record = {
          status: 'PAID',
          paymentReference,
          billReference,
          billAmount,
          externalTransactionReference,
        };
        state.payments.set(paymentReference, record);
        if (idempotencyKey) {
          state.idempotencyKeys.set(idempotencyKey, record);
        }

        sendJson(res, 200, record);
        return;
      }

      // POST /payments/:paymentReference/cancel
      const cancelMatch = /^\/payments\/([^/]+)\/cancel$/.exec(url.pathname);
      if (req.method === 'POST' && cancelMatch) {
        const paymentRef = decodeURIComponent(cancelMatch[1]);
        if (mode === 'REJECT') {
          sendJson(res, 422, { cancelled: false, reason: 'Cancellation rejected by ElectroCo' });
          return;
        }
        const existing = state.payments.get(paymentRef);
        if (existing) {
          state.payments.set(paymentRef, { ...existing, status: 'CANCELLED' });
        }
        sendJson(res, 200, { cancelled: true, paymentReference: paymentRef });
        return;
      }

      // GET /payments/:paymentReference
      const statusMatch = /^\/payments\/([^/]+)$/.exec(url.pathname);
      if (req.method === 'GET' && statusMatch) {
        const paymentRef = decodeURIComponent(statusMatch[1]);
        if (mode === 'REJECT') {
          sendJson(res, 200, {
            status: 'REJECTED',
            reason: state.rejectReason ?? 'Payment rejected on ElectroCo ledger',
          });
          return;
        }
        const existing = state.payments.get(paymentRef);
        if (!existing) {
          sendJson(res, 404, { errorCode: 'EC_NOT_FOUND', reason: 'Payment reference not found' });
          return;
        }
        sendJson(res, 200, existing);
        return;
      }

      sendJson(res, 404, { error: 'Not Found' });
    },
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const port = Number(process.env.PORT ?? 4001);
  const instance = createElectroCoMockServer();
  instance.start(port).then(({ port: boundPort }) => {
    console.log(`[mock-electroco] listening on http://0.0.0.0:${boundPort}`);
  });
}
