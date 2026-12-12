import { pathToFileURL } from 'node:url';
import {
  areFailureTogglesEnabled,
  createMockHttpServer,
  parseMoneyToPiasters,
  readRequestBody,
  resolveEffectiveMode,
  sendText,
  sleep,
} from '../shared/mock-runtime.mjs';

function escapeXml(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;');
}

function extractXmlTag(xml, tagName) {
  const pattern = new RegExp(
    `<(?:[A-Za-z0-9_-]+:)?${tagName}(?:\\s[^>]*)?>([^<]*)</(?:[A-Za-z0-9_-]+:)?${tagName}>`,
    'i',
  );
  const match = pattern.exec(xml);
  return match ? match[1].trim() : null;
}

function wrapSoapEnvelope(innerXml) {
  return (
    `<?xml version="1.0" encoding="UTF-8"?>` +
    `<soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/" xmlns:aq="http://aquaco.paylink.local/water">` +
    `<soapenv:Body>${innerXml}</soapenv:Body>` +
    `</soapenv:Envelope>`
  );
}

function soapFault(faultCode, faultString) {
  return wrapSoapEnvelope(
    `<soapenv:Fault>` +
      `<faultcode>${escapeXml(faultCode)}</faultcode>` +
      `<faultstring>${escapeXml(faultString)}</faultstring>` +
      `</soapenv:Fault>`,
  );
}

function resolveAquaCoBillAmount(accountRef) {
  const upper = String(accountRef).trim().toUpperCase();
  if (upper.startsWith('WTR-ZERO')) {
    return '0.00';
  }
  if (upper === 'WTR-9988') {
    return '125.75';
  }
  return '200.00';
}

export function createAquaCoMockServer(options = {}) {
  const env = options.env ?? process.env;
  const defaultDelayMs = Number(env.MOCK_DEFAULT_DELAY_MS ?? options.delayMs ?? 0);

  return createMockHttpServer({
    serviceName: 'mock-aquaco',
    protocol: 'SOAP_XML',
    defaults: { delayMs: defaultDelayMs },
    env,
    async handleRequest({ req, res, url, state }) {
      if (req.method !== 'POST' || (url.pathname !== '/' && url.pathname !== '/soap')) {
        sendText(res, 404, 'text/plain; charset=utf-8', 'Not Found');
        return;
      }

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
        sendText(
          res,
          state.transientStatus || 503,
          'text/plain; charset=utf-8',
          'AquaCo SOAP gateway temporarily unavailable',
        );
        return;
      }

      if (mode === 'MALFORMED') {
        sendText(res, 200, 'text/xml; charset=utf-8', '<broken><xml-unclosed');
        return;
      }

      const xml = await readRequestBody(req);
      const soapAction = String(req.headers['soapaction'] ?? '')
        .replaceAll('"', '')
        .trim();

      if (soapAction === 'InquireBill' || xml.includes('InquireBillRequest')) {
        const accountRef =
          extractXmlTag(xml, 'AccountReference') ??
          extractXmlTag(xml, 'SubscriberNumber') ??
          '';

        if (!accountRef || mode === 'REJECT' || accountRef.toUpperCase().startsWith('WTR-INVALID')) {
          sendText(
            res,
            500,
            'text/xml; charset=utf-8',
            soapFault(
              state.rejectCode ?? 'AQ_ERR_ACCOUNT_NOT_FOUND',
              state.rejectReason ?? 'Water subscriber account not found',
            ),
          );
          return;
        }

        const due = resolveAquaCoBillAmount(accountRef);
        sendText(
          res,
          200,
          'text/xml; charset=utf-8',
          wrapSoapEnvelope(
            `<aq:WaterBillInquiryResponse>` +
              `<aq:SubscriberNumber>${escapeXml(accountRef)}</aq:SubscriberNumber>` +
              `<aq:BalanceDue>${escapeXml(due)}</aq:BalanceDue>` +
              `<aq:Currency>EGP</aq:Currency>` +
              `</aq:WaterBillInquiryResponse>`,
          ),
        );
        return;
      }

      if (soapAction === 'ExecutePayment' || xml.includes('ExecutePaymentRequest')) {
        const paymentReference = extractXmlTag(xml, 'PaymentReference') ?? '';
        const billReference = extractXmlTag(xml, 'BillReference') ?? '';
        const billAmount = extractXmlTag(xml, 'BillAmount') ?? '';
        const idempotencyKey = extractXmlTag(xml, 'IdempotencyKey') ?? '';

        if (idempotencyKey && state.idempotencyKeys.has(idempotencyKey)) {
          const cached = state.idempotencyKeys.get(idempotencyKey);
          sendText(
            res,
            200,
            'text/xml; charset=utf-8',
            wrapSoapEnvelope(
              `<aq:WaterPaymentResponse>` +
                `<aq:PaymentStatus>${escapeXml(cached.status)}</aq:PaymentStatus>` +
                `<aq:ReceiptNumber>${escapeXml(cached.externalTransactionReference)}</aq:ReceiptNumber>` +
                `</aq:WaterPaymentResponse>`,
            ),
          );
          return;
        }

        if (mode === 'REJECT') {
          sendText(
            res,
            500,
            'text/xml; charset=utf-8',
            soapFault(
              state.rejectCode ?? 'AQ_ERR_PAYMENT_REJECTED',
              state.rejectReason ?? 'AquaCo refused water bill payment',
            ),
          );
          return;
        }

        const paidPiasters = parseMoneyToPiasters(billAmount);
        const dueAmount = resolveAquaCoBillAmount(billReference);
        const duePiasters = parseMoneyToPiasters(dueAmount);

        if (paidPiasters === null || duePiasters === null || paidPiasters <= 0n) {
          sendText(
            res,
            500,
            'text/xml; charset=utf-8',
            soapFault('AQ_ERR_INVALID_AMOUNT', 'Submitted water bill amount is invalid'),
          );
          return;
        }

        // Strict AquaCo overpayment rule (BR-BIL-03)
        if (paidPiasters > duePiasters) {
          sendText(
            res,
            500,
            'text/xml; charset=utf-8',
            soapFault(
              'AQ_ERR_OVERPAYMENT',
              `Submitted amount ${billAmount} EGP exceeds current water bill balance ${dueAmount} EGP`,
            ),
          );
          return;
        }

        const receiptNumber = `AQ-RCPT-${paymentReference}`;
        const record = {
          status: 'CONFIRMED_PAID',
          paymentReference,
          billReference,
          billAmount,
          externalTransactionReference: receiptNumber,
        };
        state.payments.set(paymentReference, record);
        if (idempotencyKey) {
          state.idempotencyKeys.set(idempotencyKey, record);
        }

        sendText(
          res,
          200,
          'text/xml; charset=utf-8',
          wrapSoapEnvelope(
            `<aq:WaterPaymentResponse>` +
              `<aq:PaymentStatus>CONFIRMED_PAID</aq:PaymentStatus>` +
              `<aq:ReceiptNumber>${escapeXml(receiptNumber)}</aq:ReceiptNumber>` +
              `</aq:WaterPaymentResponse>`,
          ),
        );
        return;
      }

      if (soapAction === 'QueryPaymentStatus' || xml.includes('QueryPaymentStatusRequest')) {
        const paymentReference = extractXmlTag(xml, 'PaymentReference') ?? '';
        const existing = state.payments.get(paymentReference);
        if (!existing) {
          sendText(
            res,
            200,
            'text/xml; charset=utf-8',
            wrapSoapEnvelope(
              `<aq:QueryPaymentStatusResponse>` +
                `<aq:PaymentStatus>REJECTED</aq:PaymentStatus>` +
                `<aq:Reason>Payment reference not found in AquaCo</aq:Reason>` +
                `</aq:QueryPaymentStatusResponse>`,
            ),
          );
          return;
        }

        sendText(
          res,
          200,
          'text/xml; charset=utf-8',
          wrapSoapEnvelope(
            `<aq:QueryPaymentStatusResponse>` +
              `<aq:PaymentStatus>${escapeXml(existing.status)}</aq:PaymentStatus>` +
              `<aq:ReceiptNumber>${escapeXml(existing.externalTransactionReference)}</aq:ReceiptNumber>` +
              `</aq:QueryPaymentStatusResponse>`,
          ),
        );
        return;
      }

      if (soapAction === 'CancelPayment' || xml.includes('CancelPaymentRequest')) {
        const paymentReference = extractXmlTag(xml, 'PaymentReference') ?? '';
        if (mode === 'REJECT') {
          sendText(
            res,
            500,
            'text/xml; charset=utf-8',
            soapFault('AQ_ERR_CANCEL_REJECTED', 'Cancellation rejected by AquaCo'),
          );
          return;
        }
        const existing = state.payments.get(paymentReference);
        if (existing) {
          state.payments.set(paymentReference, { ...existing, status: 'CANCELLED' });
        }
        sendText(
          res,
          200,
          'text/xml; charset=utf-8',
          wrapSoapEnvelope(`<aq:CancelPaymentResponse><aq:Cancelled>true</aq:Cancelled></aq:CancelPaymentResponse>`),
        );
        return;
      }

      sendText(
        res,
        400,
        'text/xml; charset=utf-8',
        soapFault('AQ_ERR_UNKNOWN_ACTION', `Unsupported SOAPAction "${soapAction}"`),
      );
    },
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const port = Number(process.env.PORT ?? 4002);
  const instance = createAquaCoMockServer();
  instance.start(port).then(({ port: boundPort }) => {
    console.log(`[mock-aquaco] listening on http://0.0.0.0:${boundPort}/soap`);
  });
}
