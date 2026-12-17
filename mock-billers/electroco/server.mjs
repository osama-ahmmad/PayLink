import { createHmac, timingSafeEqual } from 'node:crypto';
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

const SIGNATURE_HEADER = 'x-electroco-signature';
const TIMESTAMP_HEADER = 'x-electroco-timestamp';
const HEX_64_PATTERN = /^[0-9a-f]{64}$/i;
const INTEGER_STRING_PATTERN = /^\d+$/;
const DEFAULT_MAX_TIMESTAMP_SKEW_SECONDS = 300;

function resolveElectroCoBalancePiasters(meterNumber) {
  const upper = String(meterNumber).trim().toUpperCase();
  if (upper.startsWith('MTR-ZERO')) {
    return 0;
  }
  if (upper === 'MTR-1999') {
    return 1999;
  }
  if (upper === 'MTR-00123456') {
    return 35000;
  }
  return 35000;
}

function verifyElectroCoV2Signature({
  req,
  url,
  rawBody,
  signingSecret,
  maxSkewSeconds,
}) {
  if (!signingSecret) {
    return {
      ok: false,
      reason: 'ElectroCo v2 signing secret is not configured on mock server',
    };
  }

  const rawTimestamp = String(req.headers[TIMESTAMP_HEADER] ?? '').trim();
  const rawSignature = String(req.headers[SIGNATURE_HEADER] ?? '').trim();

  if (!rawTimestamp || !rawSignature) {
    return {
      ok: false,
      reason: 'Missing X-ElectroCo-Timestamp or X-ElectroCo-Signature header',
    };
  }

  if (!INTEGER_STRING_PATTERN.test(rawTimestamp)) {
    return {
      ok: false,
      reason: 'Invalid X-ElectroCo-Timestamp format',
    };
  }

  const parsedTimestamp = Number(rawTimestamp);
  const nowSeconds = Math.floor(Date.now() / 1000);
  if (
    !Number.isSafeInteger(parsedTimestamp) ||
    Math.abs(nowSeconds - parsedTimestamp) > maxSkewSeconds
  ) {
    return {
      ok: false,
      reason: 'Expired or out-of-window X-ElectroCo-Timestamp',
    };
  }

  if (!HEX_64_PATTERN.test(rawSignature)) {
    return {
      ok: false,
      reason: 'Malformed X-ElectroCo-Signature digest',
    };
  }

  const pathAndQuery = `${url.pathname}${url.search}`;
  const canonical = `${rawTimestamp}.${String(req.method ?? 'GET').toUpperCase()}.${pathAndQuery}.${rawBody}`;
  const expectedHex = createHmac('sha256', signingSecret)
    .update(canonical, 'utf8')
    .digest('hex');

  const expectedBuf = Buffer.from(expectedHex, 'hex');
  const providedBuf = Buffer.from(rawSignature.toLowerCase(), 'hex');
  if (
    expectedBuf.length !== providedBuf.length ||
    !timingSafeEqual(expectedBuf, providedBuf)
  ) {
    return {
      ok: false,
      reason: 'Invalid X-ElectroCo-Signature',
    };
  }

  return { ok: true };
}

export function createElectroCoMockServer(options = {}) {
  const env = options.env ?? process.env;
  const defaultDelayMs = Number(env.MOCK_DEFAULT_DELAY_MS ?? options.delayMs ?? 0);
  const signingSecret = String(
    options.signingSecret ?? env.ELECTROCO_SIGNING_SECRET ?? '',
  ).trim();
  const maxSkewSeconds = Number(
    options.maxTimestampSkewSeconds ??
      env.ELECTROCO_MAX_TIMESTAMP_SKEW_SECONDS ??
      DEFAULT_MAX_TIMESTAMP_SKEW_SECONDS,
  );

  return createMockHttpServer({
    serviceName: 'mock-electroco',
    protocol: 'REST_SYNC_V2',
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
          error_code: 'ELECTROCO_TEMPORARY_UNAVAILABLE',
          failure_reason: 'ElectroCo upstream service temporarily unavailable',
        });
        return;
      }

      if (mode === 'MALFORMED') {
        sendText(res, 200, 'application/json', '{invalid-json-response');
        return;
      }

      if (!url.pathname.startsWith('/v2/')) {
        sendJson(res, 404, {
          error_code: 'EC_ENDPOINT_NOT_FOUND',
          failure_reason: 'ElectroCo API v2 endpoint not found',
        });
        return;
      }

      const rawBody =
        req.method === 'POST' || req.method === 'PUT' || req.method === 'PATCH'
          ? await readRequestBody(req)
          : '';

      const verification = verifyElectroCoV2Signature({
        req,
        url,
        rawBody,
        signingSecret,
        maxSkewSeconds,
      });
      if (!verification.ok) {
        sendJson(res, 401, {
          error_code: 'EC_INVALID_SIGNATURE',
          failure_reason: verification.reason,
        });
        return;
      }

      // GET /v2/bills/inquire?meter_number=<meterNumber>
      if (req.method === 'GET' && url.pathname === '/v2/bills/inquire') {
        const meterNumber = (url.searchParams.get('meter_number') ?? '').trim();
        if (
          !meterNumber ||
          mode === 'REJECT' ||
          meterNumber.toUpperCase().startsWith('MTR-INVALID')
        ) {
          sendJson(res, 422, {
            error_code: state.rejectCode ?? 'EC_METER_NOT_FOUND',
            failure_reason:
              state.rejectReason ?? 'Meter number not found or account suspended',
          });
          return;
        }

        sendJson(res, 200, {
          meter_number: meterNumber,
          amount_due_piasters: resolveElectroCoBalancePiasters(meterNumber),
          currency: 'EGP',
          subscriber_name: 'ElectroCo Subscriber',
          meter_status: 'ACTIVE',
        });
        return;
      }

      // POST /v2/payments
      if (req.method === 'POST' && url.pathname === '/v2/payments') {
        let body;
        try {
          body = JSON.parse(rawBody);
        } catch {
          sendJson(res, 400, {
            error_code: 'EC_BAD_REQUEST',
            failure_reason: 'Malformed JSON body',
          });
          return;
        }

        const idempotencyKey = String(req.headers['idempotency-key'] ?? '').trim();
        if (idempotencyKey && state.idempotencyKeys.has(idempotencyKey)) {
          sendJson(res, 200, state.idempotencyKeys.get(idempotencyKey));
          return;
        }

        if (mode === 'REJECT') {
          const rejected = {
            payment_status: 'REJECTED',
            error_code: state.rejectCode ?? 'EC_PAYMENT_REFUSED',
            failure_reason:
              state.rejectReason ?? 'ElectroCo refused payment for meter account',
          };
          sendJson(res, 422, rejected);
          return;
        }

        const merchantTxId = String(body.merchant_tx_id ?? '').trim();
        const meterNumber = String(body.meter_number ?? '').trim();
        const amountPiasters = body.amount_piasters;

        if (
          !merchantTxId ||
          !meterNumber ||
          typeof amountPiasters !== 'number' ||
          !Number.isSafeInteger(amountPiasters) ||
          amountPiasters <= 0
        ) {
          sendJson(res, 400, {
            error_code: 'EC_INVALID_FIELD',
            failure_reason:
              'merchant_tx_id, meter_number, and positive integer amount_piasters are required',
          });
          return;
        }

        const providerTxId = `EC-V2-TX-${merchantTxId}`;
        const record = {
          payment_status: 'PAID',
          merchant_tx_id: merchantTxId,
          meter_number: meterNumber,
          amount_piasters: amountPiasters,
          provider_tx_id: providerTxId,
        };
        state.payments.set(merchantTxId, record);
        if (idempotencyKey) {
          state.idempotencyKeys.set(idempotencyKey, record);
        }

        sendJson(res, 200, record);
        return;
      }

      // POST /v2/payments/:merchant_tx_id/cancel
      const cancelMatch = /^\/v2\/payments\/([^/]+)\/cancel$/.exec(url.pathname);
      if (req.method === 'POST' && cancelMatch) {
        const merchantTxId = decodeURIComponent(cancelMatch[1]);
        if (mode === 'REJECT') {
          sendJson(res, 422, {
            cancellation_status: 'REJECTED',
            cancelled: false,
            merchant_tx_id: merchantTxId,
            failure_reason: 'Cancellation rejected by ElectroCo',
          });
          return;
        }
        const existing = state.payments.get(merchantTxId);
        if (existing) {
          state.payments.set(merchantTxId, {
            ...existing,
            payment_status: 'CANCELLED',
          });
        }
        sendJson(res, 200, {
          cancellation_status: 'CANCELLED',
          cancelled: true,
          merchant_tx_id: merchantTxId,
        });
        return;
      }

      // GET /v2/payments/:merchant_tx_id
      const statusMatch = /^\/v2\/payments\/([^/]+)$/.exec(url.pathname);
      if (req.method === 'GET' && statusMatch) {
        const merchantTxId = decodeURIComponent(statusMatch[1]);
        if (mode === 'REJECT') {
          sendJson(res, 200, {
            payment_status: 'REJECTED',
            merchant_tx_id: merchantTxId,
            failure_reason:
              state.rejectReason ?? 'Payment rejected on ElectroCo ledger',
          });
          return;
        }
        const existing = state.payments.get(merchantTxId);
        if (!existing) {
          sendJson(res, 404, {
            error_code: 'EC_NOT_FOUND',
            failure_reason: 'Payment reference not found',
          });
          return;
        }
        sendJson(res, 200, existing);
        return;
      }

      sendJson(res, 404, {
        error_code: 'EC_ENDPOINT_NOT_FOUND',
        failure_reason: 'Not Found',
      });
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
