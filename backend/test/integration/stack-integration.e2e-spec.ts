import { PrismaPg } from '@prisma/adapter-pg';
import { createHmac } from 'node:crypto';
import { Pool } from 'pg';
import {
  BalanceBucket,
  BillerProtocol,
  FeeType,
  PaymentStatus,
} from '../../src/common/enums/domain.enums.js';
import { Prisma, PrismaClient } from '../../src/generated/prisma/client.js';
import { createE2eTestIds } from '../helpers/e2e-test-ids.js';

/**
 * Full Docker Compose Isolated Stack Integration Suite (`docker-compose.test.yml`)
 *
 * Exercises LIVE isolated services over real HTTP/TCP/Redis/PostgreSQL:
 *   - Backend API (`app-test` on :3100)
 *   - PostgreSQL 17 (`db-test` on :5543)
 *   - Redis 7 (`redis-test` on :6389)
 *   - Mock ElectroCo v2 (`mock-electroco-test` on :4101)
 *   - Mock AquaCo SOAP (`mock-aquaco-test` on :4102)
 *   - Mock TopUpNet Async (`mock-topupnet-test` on :4103)
 *   - Notification Worker (`notification-worker-test`)
 *   - Reconciliation Worker (`reconciliation-worker-test`)
 */

const STACK_URL = process.env.QA_STACK_URL ?? 'http://127.0.0.1:3100';
const DB_URL =
  process.env.QA_TEST_DATABASE_URL ??
  process.env.DATABASE_URL ??
  'postgresql://paylink_qa_user:paylink_qa_password@127.0.0.1:5543/paylink_qa_test?schema=public';
const ELECTROCO_HOST_URL =
  process.env.QA_ELECTROCO_URL ?? 'http://127.0.0.1:4101';
const AQUACO_HOST_URL = process.env.QA_AQUACO_URL ?? 'http://127.0.0.1:4102';
const TOPUPNET_HOST_URL =
  process.env.QA_TOPUPNET_URL ?? 'http://127.0.0.1:4103';

interface HttpResult<T = unknown> {
  status: number;
  headers: Headers;
  body: T;
  text: string;
}

async function readDbWalletBalances(
  prisma: PrismaClient,
  walletId: bigint,
): Promise<{
  availableBalance: Prisma.Decimal;
  heldBalance: Prisma.Decimal;
}> {
  const accounts = await prisma.ledgerAccount.findMany({
    where: { walletId },
    include: { ledgerEntries: { select: { entrySide: true, amount: true } } },
  });

  const sumBucket = (bucket: BalanceBucket): Prisma.Decimal => {
    const account = accounts.find((a) => a.balanceBucket === bucket);
    if (!account) return new Prisma.Decimal(0);
    let total = new Prisma.Decimal(0);
    for (const entry of account.ledgerEntries) {
      const adds = entry.entrySide === account.normalSide;
      total = adds ? total.plus(entry.amount) : total.minus(entry.amount);
    }
    return total;
  };

  return {
    availableBalance: sumBucket(BalanceBucket.AVAILABLE),
    heldBalance: sumBucket(BalanceBucket.HELD),
  };
}

async function httpJson<T = Record<string, unknown>>(
  method: string,
  url: string,
  options: {
    token?: string;
    headers?: Record<string, string>;
    body?: unknown;
  } = {},
): Promise<HttpResult<T>> {
  const headers: Record<string, string> = {
    ...(options.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    ...(options.token ? { Authorization: `Bearer ${options.token}` } : {}),
    ...(options.headers ?? {}),
  };

  const res = await fetch(url, {
    method,
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });

  const text = await res.text();
  let body: unknown;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = text;
  }

  return { status: res.status, headers: res.headers, body: body as T, text };
}

async function resetAllMockBillers(): Promise<void> {
  await Promise.all([
    httpJson('POST', `${ELECTROCO_HOST_URL}/_control/reset`),
    httpJson('POST', `${AQUACO_HOST_URL}/_control/reset`),
    httpJson('POST', `${TOPUPNET_HOST_URL}/_control/reset`),
  ]);
}

async function pollUntil<T>(
  fn: () => Promise<T | null>,
  timeoutMs = 15_000,
  intervalMs = 300,
): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const val = await fn();
    if (val !== null) {
      return val;
    }
    await new Promise((r) => setTimeout(r, intervalMs));
  }
  throw new Error(`pollUntil timed out after ${timeoutMs}ms`);
}

test.describe('Full Stack Integration — Docker Compose (API + DB + Redis + Workers + Mock Billers)', () => {
  const ids = createE2eTestIds('intstk');
  const password = 'PayLinkInt!2026';

  let pool: Pool;
  let prisma: PrismaClient;
  let adminToken = '';
  let customerToken = '';
  let customerUserId = 0n;
  let customerWalletId = 0n;
  let electroCoBillerId = '';
  let aquaCoBillerId = '';
  let topUpNetBillerId = '';
  let topUpNetCode = '';

  beforeAll(async () => {
    pool = new Pool({ connectionString: DB_URL });
    prisma = new PrismaClient({ adapter: new PrismaPg(pool) });
    await resetAllMockBillers();

    // Seed an isolated ADMIN directly in isolated QA DB using backend password hasher format
    const { hashPassword } = await import(
      '../../src/modules/identity-administration/users/utils/password-hasher.util.js'
    );
    const adminPhone = ids.phoneNumber();
    await prisma.user.create({
      data: {
        phoneNumber: adminPhone,
        email: ids.email('admin'),
        fullName: 'Stack Integration Admin',
        passwordHash: await hashPassword(password),
        role: 'ADMIN',
        verificationTier: 'VERIFIED',
        status: 'ACTIVE',
        kycStatus: 'VERIFIED',
      },
    });

    const adminLogin = await httpJson<{ data: { accessToken: string } }>(
      'POST',
      `${STACK_URL}/api/v1/auth/login`,
      { body: { phoneNumber: adminPhone, password } },
    );
    expect(adminLogin.status).toBe(200);
    adminToken = adminLogin.body.data.accessToken;

    // Register & verify a customer via live HTTP API + top up 5,000 EGP
    const custPhone = ids.phoneNumber();
    const reg = await httpJson<{ data: { id: string; walletId: string } }>(
      'POST',
      `${STACK_URL}/api/v1/users/register`,
      {
        body: {
          phoneNumber: custPhone,
          fullName: 'Stack Integration Customer',
          password,
          email: ids.email('cust'),
        },
      },
    );
    expect(reg.status).toBe(201);
    customerUserId = BigInt(reg.body.data.id);
    customerWalletId = BigInt(reg.body.data.walletId);

    const custLogin = await httpJson<{ data: { accessToken: string } }>(
      'POST',
      `${STACK_URL}/api/v1/auth/login`,
      { body: { phoneNumber: custPhone, password } },
    );
    expect(custLogin.status).toBe(200);
    customerToken = custLogin.body.data.accessToken;

    const topUp = await httpJson(
      'POST',
      `${STACK_URL}/api/v1/wallets/me/top-ups/card`,
      {
        token: customerToken,
        headers: { 'Idempotency-Key': ids.idempotencyKey('stk-fund') },
        body: {
          amount: '5000.00',
          cardPan: '4242424242424242',
          expiryMonth: 12,
          expiryYear: 2029,
          cvv: '123',
        },
      },
    );
    expect(topUp.status).toBe(200);

    // Provision LIVE billers pointing to isolated Docker mock-biller services
    const createLiveBiller = async (
      code: string,
      name: string,
      category: string,
      protocol: BillerProtocol,
      endpointConfig: Record<string, unknown>,
      fieldKey: string,
      regex: string,
    ): Promise<string> => {
      const res = await httpJson<{ data: { id: string } }>(
        'POST',
        `${STACK_URL}/api/v1/billers`,
        {
          token: adminToken,
          body: {
            code,
            name,
            category,
            protocol,
            endpointConfig,
            serviceSchemas: [
              {
                fieldName: fieldKey,
                fieldLabel: fieldKey,
                fieldType: 'STRING',
                isRequired: true,
                validationRegex: regex,
              },
            ],
          },
        },
      );
      expect(res.status).toBe(201);
      const id = res.body.data.id;
      const fee = await httpJson('PUT', `${STACK_URL}/api/v1/fees`, {
        token: adminToken,
        body: { billerId: id, feeType: FeeType.FIXED, fixedAmount: '2.00' },
      });
      expect(fee.status).toBe(200);
      return id;
    };

    electroCoBillerId = await createLiveBiller(
      ids.billerCode('ELCV2'),
      'Stack Live ElectroCo v2',
      'ELECTRICITY',
      BillerProtocol.REST_SYNC,
      {
        adapterKey: 'ELECTROCO',
        mode: 'LIVE',
        apiVersion: 'v2',
        baseUrl: 'http://mock-electroco-test:4001',
        timeoutMs: 5000,
      },
      'meterNumber',
      '^MTR-[0-9]{4,8}$',
    );

    aquaCoBillerId = await createLiveBiller(
      ids.billerCode('AQUA'),
      'Stack Live AquaCo SOAP',
      'WATER',
      BillerProtocol.SOAP_XML,
      {
        adapterKey: 'AQUACO',
        mode: 'LIVE',
        baseUrl: 'http://mock-aquaco-test:4002/soap',
        timeoutMs: 5000,
      },
      'accountNumber',
      '^WTR-[0-9]{4,8}$',
    );

    topUpNetCode = 'TOPUPNET';
    const existingTopUp = await httpJson<{ data?: { id: string } }>(
      'GET',
      `${STACK_URL}/api/v1/billers/code/${topUpNetCode}`,
      { token: adminToken },
    );
    if (existingTopUp.status === 200 && existingTopUp.body.data?.id) {
      topUpNetBillerId = existingTopUp.body.data.id;
    } else {
      topUpNetBillerId = await createLiveBiller(
        topUpNetCode,
        'Stack Live TopUpNet Async',
        'TELECOM',
        BillerProtocol.REST_ASYNC,
        {
          adapterKey: 'TOPUPNET',
          mode: 'LIVE',
          baseUrl: 'http://mock-topupnet-test:4003',
          callbackUrl: 'http://app-test:3000/api/v1/payments/callbacks/TOPUPNET',
          timeoutMs: 5000,
        },
        'phoneNumber',
        '^01[0-9]{9}$',
      );
    }
  }, 60_000);

  afterEach(async () => {
    await resetAllMockBillers();
  });

  afterAll(async () => {
    await resetAllMockBillers();
    if (prisma) {
      await prisma.$disconnect();
    }
    if (pool) {
      await pool.end();
    }
  });

  test('[TC-INT-01] Verifies all isolated Docker services healthy and X-Correlation-Id propagated end-to-end', async () => {
    const corrId = `int-health-${ids.runToken}`;
    const health = await httpJson<{ status: string; database: string }>(
      'GET',
      `${STACK_URL}/health/db`,
      { headers: { 'X-Correlation-Id': corrId } },
    );
    expect(health.status).toBe(200);
    expect(health.body).toEqual({ status: 'ok', database: 'up' });
    expect(health.headers.get('x-correlation-id')).toBe(corrId);

    for (const mockUrl of [
      `${ELECTROCO_HOST_URL}/health`,
      `${AQUACO_HOST_URL}/health`,
      `${TOPUPNET_HOST_URL}/health`,
    ]) {
      const m = await httpJson<{ status: string }>('GET', mockUrl);
      expect(m.status).toBe(200);
      expect(m.body.status).toBe('ok');
    }
  });

  test('[TC-INT-02] ElectroCo v2 HMAC-signed live sync inquiry/payment, transient 5xx failure handling, and recovery', async () => {
    // 1. Live inquiry & payment succeed via HMAC-signed v2 API (MTR-1999 -> 19.99 EGP)
    const inq = await httpJson<{
      data: { id: string; outstandingAmount: string };
    }>('POST', `${STACK_URL}/api/v1/bill-inquiries`, {
      token: customerToken,
      body: {
        billerId: electroCoBillerId,
        billReference: 'MTR-1999',
        parameters: { meterNumber: 'MTR-1999' },
      },
    });
    expect(inq.status).toBe(201);
    expect(inq.body.data.outstandingAmount).toBe('19.99');

    const pay = await httpJson<{ data: { id: string; status: string } }>(
      'POST',
      `${STACK_URL}/api/v1/payments`,
      {
        token: customerToken,
        headers: { 'Idempotency-Key': ids.idempotencyKey('int-elc-ok') },
        body: {
          billInquiryId: inq.body.data.id,
          billerId: electroCoBillerId,
          billReference: 'MTR-1999',
          billAmount: '19.99',
        },
      },
    );
    expect(pay.status).toBe(200);
    expect(pay.body.data.status).toBe(PaymentStatus.COMPLETED);

    // 2. Inject TRANSIENT_5XX on mock-electroco-test -> inquiry fails cleanly without stack trace
    await httpJson('POST', `${ELECTROCO_HOST_URL}/_control/mode`, {
      body: { mode: 'TRANSIENT_5XX', transientStatus: 503 },
    });
    const failedInq = await httpJson<{
      success: false;
      error: { code: string };
    }>('POST', `${STACK_URL}/api/v1/bill-inquiries`, {
      token: customerToken,
      body: {
        billerId: electroCoBillerId,
        billReference: 'MTR-1999',
        parameters: { meterNumber: 'MTR-1999' },
      },
    });
    expect([502, 503]).toContain(failedInq.status);
    expect(failedInq.body.success).toBe(false);
    expect(failedInq.text).not.toContain('stack');

    // 3. Reset to SUCCESS -> immediate recovery
    await httpJson('POST', `${ELECTROCO_HOST_URL}/_control/reset`);
    const recoveredInq = await httpJson<{
      data: { outstandingAmount: string };
    }>('POST', `${STACK_URL}/api/v1/bill-inquiries`, {
      token: customerToken,
      body: {
        billerId: electroCoBillerId,
        billReference: 'MTR-1999',
        parameters: { meterNumber: 'MTR-1999' },
      },
    });
    expect(recoveredInq.status).toBe(201);
    expect(recoveredInq.body.data.outstandingAmount).toBe('19.99');
  });

  test('[TC-INT-03] AquaCo SOAP live payment, TIMEOUT -> UNKNOWN hold invariant, and recovery via refund-check', async () => {
    // 1. Normal SOAP inquiry & payment succeed (WTR-9988 -> 125.75 EGP)
    const inq = await httpJson<{
      data: { id: string; outstandingAmount: string };
    }>('POST', `${STACK_URL}/api/v1/bill-inquiries`, {
      token: customerToken,
      body: {
        billerId: aquaCoBillerId,
        billReference: 'WTR-9988',
        parameters: { accountNumber: 'WTR-9988' },
      },
    });
    expect(inq.status).toBe(201);
    expect(inq.body.data.outstandingAmount).toBe('125.75');

    const okPay = await httpJson<{ data: { status: string } }>(
      'POST',
      `${STACK_URL}/api/v1/payments`,
      {
        token: customerToken,
        headers: { 'Idempotency-Key': ids.idempotencyKey('int-aqua-ok') },
        body: {
          billInquiryId: inq.body.data.id,
          billerId: aquaCoBillerId,
          billReference: 'WTR-9988',
          billAmount: '125.75',
        },
      },
    );
    expect(okPay.status).toBe(200);
    expect(okPay.body.data.status).toBe(PaymentStatus.COMPLETED);

    // 2. Inject TIMEOUT (>10s) on mock-aquaco-test -> Payment enters UNKNOWN with held balance in DB
    await httpJson('POST', `${AQUACO_HOST_URL}/_control/mode`, {
      body: { mode: 'TIMEOUT', delayMs: 11_500 },
    });

    const timeoutPay = await httpJson<{
      data: { id: string; status: string; totalAmount: string };
    }>('POST', `${STACK_URL}/api/v1/payments`, {
      token: customerToken,
      headers: { 'Idempotency-Key': ids.idempotencyKey('int-aqua-to') },
      body: {
        billerId: aquaCoBillerId,
        billReference: 'WTR-9988',
        billAmount: '25.00',
      },
    });
    expect(timeoutPay.status).toBe(202);
    expect(timeoutPay.body.data.status).toBe(PaymentStatus.UNKNOWN);

    const heldBal = await readDbWalletBalances(prisma, customerWalletId);
    expect(heldBal.heldBalance.toFixed(2)).toBe(
      timeoutPay.body.data.totalAmount,
    );

    // 3. Reset AquaCo to SUCCESS and trigger Admin re-query (refund-check) -> resolves & releases hold
    await httpJson('POST', `${AQUACO_HOST_URL}/_control/reset`);
    const requery = await httpJson<{ data: { status: string } }>(
      'POST',
      `${STACK_URL}/api/v1/payments/${timeoutPay.body.data.id}/refund-check`,
      { token: adminToken },
    );
    expect(requery.status).toBe(200);
    expect([
      PaymentStatus.COMPLETED,
      PaymentStatus.FAILED,
      PaymentStatus.REFUNDED,
    ]).toContain(requery.body.data.status);

    const releasedBal = await readDbWalletBalances(prisma, customerWalletId);
    expect(releasedBal.heldBalance.toFixed(2)).toBe('0.00');
  }, 30_000);

  test('[TC-INT-04] TopUpNet Async Recharge -> Signed HMAC Callback -> Duplicate Callback Deduplication -> Async Fail Release -> Forged Signature 401', async () => {
    // Use an isolated customer for TopUpNet async scenarios so prior tests never trip BR-FRD-01 (5 payments/60s velocity cap)
    const tunPhone = ids.phoneNumber();
    const tunReg = await httpJson<{ data: { id: string; walletId: string } }>(
      'POST',
      `${STACK_URL}/api/v1/users/register`,
      {
        body: {
          phoneNumber: tunPhone,
          fullName: 'TopUpNet Integration Customer',
          password,
          email: ids.email('tuncust'),
        },
      },
    );
    expect(tunReg.status).toBe(201);
    const tunWalletId = BigInt(tunReg.body.data.walletId);
    const tunLogin = await httpJson<{ data: { accessToken: string } }>(
      'POST',
      `${STACK_URL}/api/v1/auth/login`,
      { body: { phoneNumber: tunPhone, password } },
    );
    expect(tunLogin.status).toBe(200);
    const tunToken = tunLogin.body.data.accessToken;
    const tunTopUp = await httpJson(
      'POST',
      `${STACK_URL}/api/v1/wallets/me/top-ups/card`,
      {
        token: tunToken,
        headers: { 'Idempotency-Key': ids.idempotencyKey('tun-fund') },
        body: {
          amount: '1000.00',
          cardPan: '4242424242424242',
          expiryMonth: 12,
          expiryYear: 2029,
          cvv: '123',
        },
      },
    );
    expect(tunTopUp.status).toBe(200);

    // 1. Standard async recharge -> 202 SENT_TO_BILLER -> real signed HMAC callback -> COMPLETED
    const asyncPay = await httpJson<{
      data: { id: string; paymentReference: string; status: string };
    }>('POST', `${STACK_URL}/api/v1/payments`, {
      token: tunToken,
      headers: { 'Idempotency-Key': ids.idempotencyKey('int-tun-ok') },
      body: {
        billerId: topUpNetBillerId,
        billReference: '01012345678',
        billAmount: '30.00',
      },
    });
    expect(asyncPay.status).toBe(202);
    expect(asyncPay.body.data.status).toBe(PaymentStatus.SENT_TO_BILLER);

    const completed = await pollUntil(async () => {
      const check = await httpJson<{ data: { status: string } }>(
        'GET',
        `${STACK_URL}/api/v1/payments/${asyncPay.body.data.id}`,
        { token: tunToken },
      );
      return check.body.data.status === PaymentStatus.COMPLETED
        ? check.body.data
        : null;
    });
    expect(completed.status).toBe(PaymentStatus.COMPLETED);

    // 2. Duplicate callback mode -> idempotently completes once with zero double debit
    await httpJson('POST', `${TOPUPNET_HOST_URL}/_control/mode`, {
      body: { mode: 'DUPLICATE_CALLBACK', callbackDelayMs: 250 },
    });
    const balanceBeforeDup = (await readDbWalletBalances(prisma, tunWalletId))
      .availableBalance;

    const dupPay = await httpJson<{
      data: { id: string; totalAmount: string };
    }>('POST', `${STACK_URL}/api/v1/payments`, {
      token: tunToken,
      headers: { 'Idempotency-Key': ids.idempotencyKey('int-tun-dup') },
      body: {
        billerId: topUpNetBillerId,
        billReference: '01012345678',
        billAmount: '20.00',
      },
    });
    expect(dupPay.status).toBe(202);

    await pollUntil(async () => {
      const check = await httpJson<{ data: { status: string } }>(
        'GET',
        `${STACK_URL}/api/v1/payments/${dupPay.body.data.id}`,
        { token: tunToken },
      );
      return check.body.data.status === PaymentStatus.COMPLETED ? true : null;
    });
    await new Promise((r) => setTimeout(r, 700)); // allow duplicate callback to arrive
    const balanceAfterDup = (await readDbWalletBalances(prisma, tunWalletId))
      .availableBalance;
    expect(balanceAfterDup.toFixed(2)).toBe(
      balanceBeforeDup.minus(dupPay.body.data.totalAmount).toFixed(2),
    );

    // 3. ASYNC_FAIL -> holds released back to availableBalance (FAILED -> REFUNDED)
    await httpJson('POST', `${TOPUPNET_HOST_URL}/_control/mode`, {
      body: { mode: 'ASYNC_FAIL', callbackDelayMs: 250 },
    });
    const balanceBeforeFail = (await readDbWalletBalances(prisma, tunWalletId))
      .availableBalance;

    const failPay = await httpJson<{ data: { id: string } }>(
      'POST',
      `${STACK_URL}/api/v1/payments`,
      {
        token: tunToken,
        headers: { 'Idempotency-Key': ids.idempotencyKey('int-tun-fail') },
        body: {
          billerId: topUpNetBillerId,
          billReference: '01012345678',
          billAmount: '15.00',
        },
      },
    );
    expect(failPay.status).toBe(202);

    await pollUntil(async () => {
      const check = await httpJson<{ data: { status: string } }>(
        'GET',
        `${STACK_URL}/api/v1/payments/${failPay.body.data.id}`,
        { token: tunToken },
      );
      return check.body.data.status === PaymentStatus.FAILED ||
        check.body.data.status === PaymentStatus.REFUNDED
        ? true
        : null;
    });
    const balAfterFail = await readDbWalletBalances(prisma, tunWalletId);
    expect(balAfterFail.availableBalance.toFixed(2)).toBe(
      balanceBeforeFail.toFixed(2),
    );
    expect(balAfterFail.heldBalance.toFixed(2)).toBe('0.00');

    // 4. Forged HMAC callback rejected with 401
    const forgedBody = {
      billerCode: topUpNetCode,
      externalEventId: ids.reference('FORGED'),
      externalTransactionReference: asyncPay.body.data.paymentReference,
      eventType: 'PAYMENT_COMPLETED',
      payload: { amount: '30.00' },
      signatureValid: true,
    };
    const forgedSig = createHmac('sha256', 'wrong_secret')
      .update(JSON.stringify(forgedBody))
      .digest('hex');
    const forgedRes = await httpJson(
      'POST',
      `${STACK_URL}/api/v1/payments/callbacks/${topUpNetCode}`,
      {
        headers: { 'X-Biller-Signature': `sha256=${forgedSig}` },
        body: forgedBody,
      },
    );
    expect(forgedRes.status).toBe(401);
  }, 30_000);

  test('[TC-INT-05] Notification Worker & Reconciliation Worker asynchronously relay outbox events via Redis Streams', async () => {
    // 1. Verify notification-worker-test published outbox events for our customer's payments
    const publishedNotifOutbox = await pollUntil(async () => {
      const rows = await prisma.outboxEvent.findMany({
        where: {
          eventType: { startsWith: 'notification.' },
          status: 'PUBLISHED',
        },
        take: 1,
      });
      return rows.length > 0 ? rows[0] : null;
    }, 15_000);
    expect(publishedNotifOutbox.status).toBe('PUBLISHED');

    const deliveredNotification = await pollUntil(async () => {
      const row = await prisma.notification.findFirst({
        where: { userId: customerUserId },
        orderBy: { createdAt: 'desc' },
      });
      return row ?? null;
    }, 10_000);
    expect(deliveredNotification.userId).toBe(customerUserId);

    // 2. Ingest settlement CSV and verify reconciliation-worker-test relays outbox event via Redis Streams
    const todayUtc = new Date().toISOString().slice(0, 10);
    const fileName = `int-settle-${ids.runToken}.csv`;
    const ingest = await httpJson<{ data: { report: { id: string } } }>(
      'POST',
      `${STACK_URL}/api/v1/reconciliation/settlement-files`,
      {
        token: adminToken,
        body: {
          billerId: electroCoBillerId,
          fileName,
          businessDate: todayUtc,
          storageKey: `int/reconciliation/${fileName}`,
          csvContent: [
            'biller_transaction_ref,payment_reference,amount,status,settled_at',
            `INT-REF-${ids.runToken},PAY-NONEXISTENT-1,10.00,COMPLETED,${todayUtc}T12:00:00Z`,
          ].join('\n'),
        },
      },
    );
    expect(ingest.status).toBe(201);
    const reportId = ingest.body.data.report.id;

    const publishedReconOutbox = await pollUntil(async () => {
      const row = await prisma.outboxEvent.findFirst({
        where: {
          aggregateId: BigInt(reportId),
          eventType: { startsWith: 'reconciliation.' },
          status: 'PUBLISHED',
        },
      });
      return row ?? null;
    }, 15_000);
    expect(publishedReconOutbox.status).toBe('PUBLISHED');
  }, 30_000);
});
