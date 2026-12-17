import { createHmac } from 'node:crypto';
import { createServer } from 'node:http';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../../../src/app.module.js';
import { configureApp } from '../../../src/app.setup.js';
import {
  AccountStatus,
  BillerProtocol,
  BillerStatus,
  BillInquiryStatus,
  FeeType,
  KycStatus,
  PaymentStatus,
  UserRole,
  VerificationTier,
} from '../../../src/common/enums/domain.enums.js';
import { DomainErrorCode } from '../../../src/common/exceptions/domain.exception.js';
import { BillerIntegrationErrorCode } from '../../../src/modules/biller-management/common/biller-integration.exception.js';
import { hashPassword } from '../../../src/modules/identity-administration/users/utils/password-hasher.util.js';
import { PrismaService } from '../../../src/prisma/prisma.service.js';
import { createE2eTestIds } from '../../helpers/e2e-test-ids.js';

interface RunningMockServer {
  start(port?: number, host?: string): Promise<{ port: number; baseUrl: string }>;
  close(): Promise<void>;
  reset(): void;
  state: {
    requests: number;
    callbackDeliveries: Array<{
      externalEventId: string;
      duplicatePass: number;
      delivered: boolean;
      finalStatus: number | null;
      attempts: Array<{ attempt: number; status: number | null; ok: boolean }>;
    }>;
  };
}

interface ElectroCoModule {
  createElectroCoMockServer(options?: Record<string, unknown>): RunningMockServer;
}

interface AquaCoModule {
  createAquaCoMockServer(options?: Record<string, unknown>): RunningMockServer;
}

interface TopUpNetModule {
  createTopUpNetMockServer(options?: Record<string, unknown>): RunningMockServer;
}

interface CallbackSignerModule {
  deliverSignedCallbackWithRetry(input: {
    callbackUrl: string;
    billerCode: string;
    externalEventId: string;
    externalTransactionReference: string;
    eventType: string;
    payload: Record<string, unknown>;
    secret: string;
    maxAttempts?: number;
    retryDelayMs?: number;
  }): Promise<{
    delivered: boolean;
    finalStatus: number | null;
    attempts: Array<{ attempt: number; status: number | null; ok: boolean }>;
  }>;
}

async function waitForCondition(
  predicate: () => Promise<boolean>,
  timeoutMs = 5_000,
  intervalMs = 50,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await predicate()) {
      return;
    }
    await new Promise((r) => setTimeout(r, intervalMs));
  }
  throw new Error(`Condition not satisfied within ${timeoutMs}ms`);
}

async function setMockMode(
  baseUrl: string,
  payload: Record<string, unknown>,
): Promise<Response> {
  return fetch(`${baseUrl}/_control/mode`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
}

async function resetMockServer(baseUrl: string): Promise<void> {
  const res = await fetch(`${baseUrl}/_control/reset`, { method: 'POST' });
  if (!res.ok) {
    throw new Error(`Failed to reset mock server at ${baseUrl}: HTTP ${res.status}`);
  }
}

/**
 * Real Mock-Server & Cross-Module Integration E2E Suite (FR-08..15, BR-BIL-01..04).
 *
 * ZERO gateway/adapter mocks: runs unmocked `AppModule` against PostgreSQL 17
 * and real HTTP/SOAP mock biller servers (`mock-billers/electroco`, `aquaco`, `topupnet`).
 */
describe('Biller Runtime & Mock-Server Integration (Unmocked AppModule + Real HTTP/SOAP Mock Billers + PostgreSQL e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let appBaseUrl: string;

  let electroMock: RunningMockServer;
  let aquaMock: RunningMockServer;
  let topupMock: RunningMockServer;
  let electroBaseUrl: string;
  let aquaBaseUrl: string;
  let topupBaseUrl: string;

  let callbackSignerMod: CallbackSignerModule;
  let electroMod: ElectroCoModule;

  const previousJwtSecret = process.env.JWT_SECRET;
  const previousCallbackSecret = process.env.BILLER_CALLBACK_SECRET;
  const previousElectroCoSigningSecret = process.env.ELECTROCO_SIGNING_SECRET;
  const callbackSecret =
    process.env.BILLER_CALLBACK_SECRET?.trim() ||
    'paylink_mock_billers_e2e_hmac_secret_2026';
  const electroCoSigningSecret =
    process.env.ELECTROCO_SIGNING_SECRET?.trim() ||
    'paylink_electroco_v2_e2e_hmac_secret_2026';
  const ids = createE2eTestIds('bmock');
  const password = 'PayLinkMock!2026';

  const adminPhone = ids.phoneNumber();
  const supportPhone = ids.phoneNumber();
  const customerPhone = ids.phoneNumber();
  const electroV2CustomerPhone = ids.phoneNumber();
  const asyncCustomerPhone = ids.phoneNumber();

  let adminToken: string;
  let supportToken: string;
  let customerToken: string;
  let electroV2CustomerToken: string;
  let asyncCustomerToken: string;

  let electroBillerId: bigint;
  let electroFastTimeoutBillerId: bigint;
  let aquaBillerId: bigint;
  let topupBillerId: bigint;
  let disabledBillerId: bigint;
  let topupCode: string;

  beforeAll(async () => {
    process.env.JWT_SECRET =
      'paylink_mock_biller_e2e_jwt_secret_minimum_32_chars';
    process.env.BILLER_CALLBACK_SECRET = callbackSecret;
    process.env.ELECTROCO_SIGNING_SECRET = electroCoSigningSecret;

    const mockRoot = resolve(process.cwd(), '..', 'mock-billers');
    electroMod = (await import(
      pathToFileURL(resolve(mockRoot, 'electroco', 'server.mjs')).href
    )) as ElectroCoModule;
    const aquaMod = (await import(
      pathToFileURL(resolve(mockRoot, 'aquaco', 'server.mjs')).href
    )) as AquaCoModule;
    const topupMod = (await import(
      pathToFileURL(resolve(mockRoot, 'topupnet', 'server.mjs')).href
    )) as TopUpNetModule;
    callbackSignerMod = (await import(
      pathToFileURL(resolve(mockRoot, 'shared', 'callback-signer.mjs')).href
    )) as CallbackSignerModule;

    electroMock = electroMod.createElectroCoMockServer({
      env: { NODE_ENV: 'test' },
      signingSecret: electroCoSigningSecret,
    });
    aquaMock = aquaMod.createAquaCoMockServer({
      env: { NODE_ENV: 'test' },
    });

    const electroStarted = await electroMock.start(0, '127.0.0.1');
    electroBaseUrl = electroStarted.baseUrl;

    const aquaStarted = await aquaMock.start(0, '127.0.0.1');
    aquaBaseUrl = `${aquaStarted.baseUrl}/soap`;

    const moduleFixture = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleFixture.createNestApplication();
    configureApp(app);
    prisma = app.get(PrismaService);
    await app.listen(0, '127.0.0.1');
    appBaseUrl = (await app.getUrl()).replace('[::1]', '127.0.0.1');

    topupCode = ids.billerCode('TOPUP');
    topupMock = topupMod.createTopUpNetMockServer({
      env: { NODE_ENV: 'test' },
      billerCode: topupCode,
      callbackSecret,
      callbackDelayMs: 40,
      callbackRetryMaxAttempts: 3,
      callbackRetryDelayMs: 30,
    });
    const topupStarted = await topupMock.start(0, '127.0.0.1');
    topupBaseUrl = topupStarted.baseUrl;

    const passwordHash = await hashPassword(password);
    await prisma.user.create({
      data: {
        phoneNumber: adminPhone,
        email: ids.email('admin'),
        fullName: 'Mock E2E Admin',
        passwordHash,
        role: UserRole.ADMIN,
        verificationTier: VerificationTier.VERIFIED,
        status: AccountStatus.ACTIVE,
        kycStatus: KycStatus.VERIFIED,
      },
    });
    await prisma.user.create({
      data: {
        phoneNumber: supportPhone,
        email: ids.email('support'),
        fullName: 'Mock E2E Support',
        passwordHash,
        role: UserRole.SUPPORT,
        verificationTier: VerificationTier.BASIC,
        status: AccountStatus.ACTIVE,
        kycStatus: KycStatus.UNVERIFIED,
      },
    });

    const login = async (phoneNumber: string): Promise<string> => {
      const res = await request(app.getHttpServer())
        .post('/api/v1/auth/login')
        .send({ phoneNumber, password })
        .expect(200);
      return res.body.data.accessToken as string;
    };

    adminToken = await login(adminPhone);
    supportToken = await login(supportPhone);

    await request(app.getHttpServer())
      .post('/api/v1/users/register')
      .send({
        phoneNumber: customerPhone,
        fullName: 'Mock E2E Customer',
        password,
      })
      .expect(201);
    customerToken = await login(customerPhone);

    // Fund customer wallet with 4,000.00 EGP
    const fundCustomer = async (token: string, keyPrefix: string) => {
      await request(app.getHttpServer())
        .post('/api/v1/wallets/me/top-ups/card')
        .set('Authorization', `Bearer ${token}`)
        .set('Idempotency-Key', ids.idempotencyKey(keyPrefix))
        .send({
          amount: '4000.00',
          cardPan: '4111111111111111',
          expiryMonth: 12,
          expiryYear: 2029,
          cvv: '123',
        })
        .expect(200);
    };

    await fundCustomer(customerToken, 'fund-1');

    await request(app.getHttpServer())
      .post('/api/v1/users/register')
      .send({
        phoneNumber: electroV2CustomerPhone,
        fullName: 'Mock E2E ElectroCo V2 Customer',
        password,
      })
      .expect(201);
    electroV2CustomerToken = await login(electroV2CustomerPhone);
    await fundCustomer(electroV2CustomerToken, 'fund-v2');

    await request(app.getHttpServer())
      .post('/api/v1/users/register')
      .send({
        phoneNumber: asyncCustomerPhone,
        fullName: 'Mock E2E Async Customer',
        password,
      })
      .expect(201);
    asyncCustomerToken = await login(asyncCustomerPhone);
    await fundCustomer(asyncCustomerToken, 'fund-2');

    const createBiller = async (
      code: string,
      name: string,
      category: string,
      protocol: BillerProtocol,
      endpointConfig: Record<string, unknown>,
      feeType: FeeType,
      feeBody: Record<string, unknown>,
      schemaFieldName = 'account_ref',
    ): Promise<bigint> => {
      const res = await request(app.getHttpServer())
        .post('/api/v1/billers')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          code,
          name,
          category,
          protocol,
          endpointConfig,
          serviceSchemas: [
            {
              fieldName: schemaFieldName,
              fieldLabel: 'Account Reference',
              fieldType: 'string',
              isRequired: true,
            },
          ],
        })
        .expect(201);
      const id = BigInt(res.body.data.id);
      await request(app.getHttpServer())
        .put('/api/v1/fees')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ billerId: id.toString(), feeType, ...feeBody })
        .expect(200);
      return id;
    };

    electroBillerId = await createBiller(
      ids.billerCode('ELC'),
      'ElectroCo Live Mock',
      'ELECTRICITY',
      BillerProtocol.REST_SYNC,
      { baseUrl: electroBaseUrl, timeoutMs: 5_000 },
      FeeType.FIXED,
      { fixedAmount: '2.50' },
      'meter_number',
    );

    electroFastTimeoutBillerId = await createBiller(
      ids.billerCode('ELCTO'),
      'ElectroCo Short Timeout Mock',
      'ELECTRICITY',
      BillerProtocol.REST_SYNC,
      { baseUrl: electroBaseUrl, timeoutMs: 150 },
      FeeType.FIXED,
      { fixedAmount: '2.50' },
      'meter_number',
    );

    aquaBillerId = await createBiller(
      ids.billerCode('AQC'),
      'AquaCo SOAP Mock',
      'WATER',
      BillerProtocol.SOAP_XML,
      { baseUrl: aquaBaseUrl, timeoutMs: 5_000 },
      FeeType.FIXED,
      { fixedAmount: '2.50' },
      'subscriber_number',
    );

    topupBillerId = await createBiller(
      topupCode,
      'TopUpNet Async Mock',
      'MOBILE_TOPUP',
      BillerProtocol.REST_ASYNC,
      {
        baseUrl: topupBaseUrl,
        callbackUrl: `${appBaseUrl}/api/v1/payments/callbacks/${topupCode}`,
        timeoutMs: 5_000,
      },
      FeeType.PERCENTAGE,
      { percentageRate: '1.50', minFee: '1.00' },
      'phone_number',
    );

    disabledBillerId = await createBiller(
      ids.billerCode('DIS'),
      'Disabled Biller',
      'ELECTRICITY',
      BillerProtocol.REST_SYNC,
      { baseUrl: electroBaseUrl, timeoutMs: 5_000 },
      FeeType.FIXED,
      { fixedAmount: '2.50' },
      'meter_number',
    );
    await request(app.getHttpServer())
      .patch(`/api/v1/billers/${disabledBillerId.toString()}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        status: BillerStatus.DISABLED,
        rationale: 'Disabled for integration verification',
      })
      .expect(200);
  });

  afterEach(async () => {
    await resetMockServer(electroBaseUrl);
    await resetMockServer(aquaBaseUrl.replace(/\/soap$/, ''));
    await resetMockServer(topupBaseUrl);
  });

  afterAll(async () => {
    await electroMock?.close();
    await aquaMock?.close();
    await topupMock?.close();
    await app?.close();

    if (previousJwtSecret === undefined) {
      delete process.env.JWT_SECRET;
    } else {
      process.env.JWT_SECRET = previousJwtSecret;
    }
    if (previousCallbackSecret === undefined) {
      delete process.env.BILLER_CALLBACK_SECRET;
    } else {
      process.env.BILLER_CALLBACK_SECRET = previousCallbackSecret;
    }
    if (previousElectroCoSigningSecret === undefined) {
      delete process.env.ELECTROCO_SIGNING_SECRET;
    } else {
      process.env.ELECTROCO_SIGNING_SECRET = previousElectroCoSigningSecret;
    }
  });

  it('ElectroCo REST/JSON: runs live inquiry, completes payment synchronously, consumes inquiry atomically, and blocks reuse', async () => {
    const inquiryRes = await request(app.getHttpServer())
      .post('/api/v1/bill-inquiries')
      .set('Authorization', `Bearer ${customerToken}`)
      .send({
        billerId: electroBillerId.toString(),
        billReference: 'MTR-00123456',
        parameters: { meter_number: 'MTR-00123456' },
      })
      .expect(201);

    expect(inquiryRes.body.data.billReference).toBe('MTR-00123456');
    expect(inquiryRes.body.data.outstandingAmount).toBe('350.00');
    expect(inquiryRes.body.data.feeAmount).toBe('2.50');
    expect(inquiryRes.body.data.totalDue).toBe('352.50');
    const inquiryId = inquiryRes.body.data.id as string;

    const payRes = await request(app.getHttpServer())
      .post('/api/v1/payments')
      .set('Authorization', `Bearer ${customerToken}`)
      .set('Idempotency-Key', ids.idempotencyKey('elc-ok'))
      .send({
        billerId: electroBillerId.toString(),
        billInquiryId: inquiryId,
        billReference: 'MTR-00123456',
        billAmount: '350.00',
      })
      .expect(200);

    expect(payRes.body.data.status).toBe(PaymentStatus.COMPLETED);
    expect(payRes.body.data.externalTransactionReference).toContain('EC-V2-TX-');
    expect(payRes.body.data.billAmount).toBe('350.00');
    expect(payRes.body.data.serviceFee).toBe('2.50');
    expect(payRes.body.data.totalAmount).toBe('352.50');

    const dbPayment = await prisma.payment.findUniqueOrThrow({
      where: { id: BigInt(payRes.body.data.id as string) },
      include: {
        journalTransactions: {
          include: { ledgerEntries: true },
        },
      },
    });
    expect(dbPayment.billAmount.toFixed(2)).toBe('350.00');
    expect(dbPayment.serviceFee.toFixed(2)).toBe('2.50');
    expect(dbPayment.totalAmount.toFixed(2)).toBe('352.50');
    expect(dbPayment.journalTransactions.length).toBeGreaterThanOrEqual(2);
    for (const journal of dbPayment.journalTransactions) {
      const debits = journal.ledgerEntries
        .filter((entry) => entry.entrySide === 'DEBIT')
        .reduce(
          (acc, entry) =>
            acc + BigInt(entry.amount.toFixed(2).replace('.', '')),
          0n,
        );
      const credits = journal.ledgerEntries
        .filter((entry) => entry.entrySide === 'CREDIT')
        .reduce(
          (acc, entry) =>
            acc + BigInt(entry.amount.toFixed(2).replace('.', '')),
          0n,
        );
      expect(debits).toBe(credits);
    }

    const dbInquiry = await prisma.billInquiry.findUniqueOrThrow({
      where: { id: BigInt(inquiryId) },
    });
    expect(dbInquiry.status).toBe(BillInquiryStatus.CONSUMED);

    // Reusing consumed inquiry must be rejected (409)
    await request(app.getHttpServer())
      .post('/api/v1/payments')
      .set('Authorization', `Bearer ${customerToken}`)
      .set('Idempotency-Key', ids.idempotencyKey('elc-reuse'))
      .send({
        billerId: electroBillerId.toString(),
        billInquiryId: inquiryId,
        billReference: 'MTR-00123456',
        billAmount: '350.00',
      })
      .expect(409);
  });

  it('ElectroCo API v2: preserves exact piaster-to-EGP precision (1999 piasters -> 19.99 EGP) in payment/ledger and enforces HMAC-SHA256 signatures', async () => {
    // 1. Live fractional-EGP inquiry & payment (1999 piasters <-> 19.99 EGP, classic IEEE 754 float trap)
    const walletBeforeRes = await request(app.getHttpServer())
      .get('/api/v1/wallets/me')
      .set('Authorization', `Bearer ${electroV2CustomerToken}`)
      .expect(200);
    const availableBefore = walletBeforeRes.body.data.availableBalance as string;

    const inquiryRes = await request(app.getHttpServer())
      .post('/api/v1/bill-inquiries')
      .set('Authorization', `Bearer ${electroV2CustomerToken}`)
      .send({
        billerId: electroBillerId.toString(),
        billReference: 'MTR-1999',
        parameters: { meter_number: 'MTR-1999' },
      })
      .expect(201);

    expect(inquiryRes.body.data.billReference).toBe('MTR-1999');
    expect(inquiryRes.body.data.outstandingAmount).toBe('19.99');
    expect(inquiryRes.body.data.feeAmount).toBe('2.50');
    expect(inquiryRes.body.data.totalDue).toBe('22.49');

    const payRes = await request(app.getHttpServer())
      .post('/api/v1/payments')
      .set('Authorization', `Bearer ${electroV2CustomerToken}`)
      .set('Idempotency-Key', ids.idempotencyKey('elc-v2-1999'))
      .send({
        billerId: electroBillerId.toString(),
        billInquiryId: inquiryRes.body.data.id as string,
        billReference: 'MTR-1999',
        billAmount: '19.99',
      })
      .expect(200);

    expect(payRes.body.data.status).toBe(PaymentStatus.COMPLETED);
    expect(payRes.body.data.billAmount).toBe('19.99');
    expect(payRes.body.data.serviceFee).toBe('2.50');
    expect(payRes.body.data.totalAmount).toBe('22.49');
    expect(payRes.body.data.externalTransactionReference).toContain('EC-V2-TX-');

    const walletAfterRes = await request(app.getHttpServer())
      .get('/api/v1/wallets/me')
      .set('Authorization', `Bearer ${electroV2CustomerToken}`)
      .expect(200);
    const beforePiasters = BigInt(availableBefore.replace('.', ''));
    const afterPiasters = BigInt(
      (walletAfterRes.body.data.availableBalance as string).replace('.', ''),
    );
    expect(beforePiasters - afterPiasters).toBe(2249n);
    expect(walletAfterRes.body.data.heldBalance).toBe('0.00');

    // 2. Direct mock-electroco v2 signature & timestamp enforcement
    const unsignedRes = await fetch(
      `${electroBaseUrl}/v2/bills/inquire?meter_number=MTR-00123456`,
    );
    expect(unsignedRes.status).toBe(401);

    const nowTs = Math.floor(Date.now() / 1000).toString();
    const tamperedSigRes = await fetch(
      `${electroBaseUrl}/v2/bills/inquire?meter_number=MTR-00123456`,
      {
        headers: {
          'X-ElectroCo-Timestamp': nowTs,
          'X-ElectroCo-Signature': '0'.repeat(64),
        },
      },
    );
    expect(tamperedSigRes.status).toBe(401);

    const expiredTs = (Math.floor(Date.now() / 1000) - 600).toString();
    const expiredSig = createHmac('sha256', electroCoSigningSecret)
      .update(
        `${expiredTs}.GET./v2/bills/inquire?meter_number=MTR-00123456.`,
        'utf8',
      )
      .digest('hex');
    const expiredRes = await fetch(
      `${electroBaseUrl}/v2/bills/inquire?meter_number=MTR-00123456`,
      {
        headers: {
          'X-ElectroCo-Timestamp': expiredTs,
          'X-ElectroCo-Signature': expiredSig,
        },
      },
    );
    expect(expiredRes.status).toBe(401);

    // Signed request with non-integer piasters is rejected with 400
    const badPiastersBody = JSON.stringify({
      merchant_tx_id: 'PAY-BAD-PIASTERS',
      meter_number: 'MTR-1999',
      amount_piasters: 19.99,
    });
    const badPiastersSig = createHmac('sha256', electroCoSigningSecret)
      .update(`${nowTs}.POST./v2/payments.${badPiastersBody}`, 'utf8')
      .digest('hex');
    const badPiastersRes = await fetch(`${electroBaseUrl}/v2/payments`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-ElectroCo-Timestamp': nowTs,
        'X-ElectroCo-Signature': badPiastersSig,
      },
      body: badPiastersBody,
    });
    expect(badPiastersRes.status).toBe(400);

    // 3. Mismatched secret on PayLink side: inquiry fails (502) and payment cleanly releases held funds (REFUNDED)
    const savedSecret = process.env.ELECTROCO_SIGNING_SECRET;
    process.env.ELECTROCO_SIGNING_SECRET = 'wrong_electroco_v2_secret_mismatch';
    try {
      const badInquiry = await request(app.getHttpServer())
        .post('/api/v1/bill-inquiries')
        .set('Authorization', `Bearer ${electroV2CustomerToken}`)
        .send({
          billerId: electroBillerId.toString(),
          billReference: 'MTR-00123456',
          parameters: { meter_number: 'MTR-00123456' },
        })
        .expect(502);
      expect(badInquiry.body.error.code).toBe(
        BillerIntegrationErrorCode.BILLER_UNAVAILABLE,
      );
      expect(JSON.stringify(badInquiry.body)).not.toContain(
        'wrong_electroco_v2_secret_mismatch',
      );

      const badPay = await request(app.getHttpServer())
        .post('/api/v1/payments')
        .set('Authorization', `Bearer ${electroV2CustomerToken}`)
        .set('Idempotency-Key', ids.idempotencyKey('elc-v2-badsig'))
        .send({
          billerId: electroBillerId.toString(),
          billReference: 'MTR-00123456',
          billAmount: '50.00',
        })
        .expect(200);
      expect(badPay.body.data.status).toBe(PaymentStatus.REFUNDED);

      const walletPostReject = await request(app.getHttpServer())
        .get('/api/v1/wallets/me')
        .set('Authorization', `Bearer ${electroV2CustomerToken}`)
        .expect(200);
      expect(walletPostReject.body.data.availableBalance).toBe(
        walletAfterRes.body.data.availableBalance,
      );
      expect(walletPostReject.body.data.heldBalance).toBe('0.00');
    } finally {
      process.env.ELECTROCO_SIGNING_SECRET = savedSecret;
    }
  });

  it('ElectroCo timeout and transient HTTP 500 map to UNKNOWN with held funds, then retry resolves cleanly', async () => {
    // 1. Timeout (>150ms configured on electroFastTimeoutBillerId)
    await setMockMode(electroBaseUrl, { mode: 'DELAY', delayMs: 400 });

    const timedOut = await request(app.getHttpServer())
      .post('/api/v1/payments')
      .set('Authorization', `Bearer ${customerToken}`)
      .set('Idempotency-Key', ids.idempotencyKey('elc-to'))
      .send({
        billerId: electroFastTimeoutBillerId.toString(),
        billReference: 'MTR-TIMEOUT-1',
        billAmount: '100.00',
      })
      .expect(202);

    expect(timedOut.body.data.status).toBe(PaymentStatus.UNKNOWN);
    expect(timedOut.body.data.nextRetryAt).not.toBeNull();

    // 2. Transient HTTP 500 -> UNKNOWN (funds remain held, NOT prematurely released)
    await setMockMode(electroBaseUrl, { mode: 'TRANSIENT_5XX', transientStatus: 500 });

    const err500 = await request(app.getHttpServer())
      .post('/api/v1/payments')
      .set('Authorization', `Bearer ${customerToken}`)
      .set('Idempotency-Key', ids.idempotencyKey('elc-500'))
      .send({
        billerId: electroBillerId.toString(),
        billReference: 'MTR-500-1',
        billAmount: '50.00',
      })
      .expect(202);

    expect(err500.body.data.status).toBe(PaymentStatus.UNKNOWN);
    const unknown500Id = err500.body.data.id as string;

    // 3. Reset ElectroCo -> re-query unknown500Id (ElectroCo returns 404 => never received) -> FAILED -> REFUNDED
    await resetMockServer(electroBaseUrl);

    const resolved = await request(app.getHttpServer())
      .post(`/api/v1/payments/${unknown500Id}/refund-check`)
      .set('Authorization', `Bearer ${supportToken}`)
      .expect(200);

    expect(resolved.body.data.status).toBe(PaymentStatus.REFUNDED);
  });

  it('AquaCo SOAP/XML: parses provider XML fields, rejects overpayment (BR-BIL-03), and completes valid payment', async () => {
    const inquiry = await request(app.getHttpServer())
      .post('/api/v1/bill-inquiries')
      .set('Authorization', `Bearer ${customerToken}`)
      .send({
        billerId: aquaBillerId.toString(),
        billReference: 'WTR-9988',
        parameters: { subscriber_number: 'WTR-9988' },
      })
      .expect(201);

    expect(inquiry.body.data.billReference).toBe('WTR-9988');
    expect(inquiry.body.data.outstandingAmount).toBe('125.75');

    // Overpayment (150.00 > 125.75) -> AquaCo returns SOAP Fault AQ_ERR_OVERPAYMENT -> FAILED -> REFUNDED
    const overpay = await request(app.getHttpServer())
      .post('/api/v1/payments')
      .set('Authorization', `Bearer ${customerToken}`)
      .set('Idempotency-Key', ids.idempotencyKey('aq-over'))
      .send({
        billerId: aquaBillerId.toString(),
        billReference: 'WTR-9988',
        billAmount: '150.00',
      })
      .expect(200);

    expect(overpay.body.data.status).toBe(PaymentStatus.REFUNDED);

    // Valid payment (125.75 <= 125.75) -> COMPLETED with AquaCo ReceiptNumber
    const validPay = await request(app.getHttpServer())
      .post('/api/v1/payments')
      .set('Authorization', `Bearer ${customerToken}`)
      .set('Idempotency-Key', ids.idempotencyKey('aq-ok'))
      .send({
        billerId: aquaBillerId.toString(),
        billReference: 'WTR-9988',
        billAmount: '125.75',
      })
      .expect(200);

    expect(validPay.body.data.status).toBe(PaymentStatus.COMPLETED);
    expect(validPay.body.data.externalTransactionReference).toContain('AQ-RCPT-');
  });

  it('Malformed responses from ElectroCo and AquaCo return 502 BILLER_INVALID_RESPONSE on inquiry', async () => {
    await setMockMode(electroBaseUrl, { mode: 'MALFORMED' });
    const badElectro = await request(app.getHttpServer())
      .post('/api/v1/bill-inquiries')
      .set('Authorization', `Bearer ${customerToken}`)
      .send({
        billerId: electroBillerId.toString(),
        billReference: 'MTR-BAD-1',
        parameters: { meter_number: 'MTR-BAD-1' },
      })
      .expect(502);
    expect(badElectro.body.error.code).toBe(
      BillerIntegrationErrorCode.BILLER_INVALID_RESPONSE,
    );

    await setMockMode(aquaBaseUrl.replace(/\/soap$/, ''), { mode: 'MALFORMED' });
    const badAqua = await request(app.getHttpServer())
      .post('/api/v1/bill-inquiries')
      .set('Authorization', `Bearer ${customerToken}`)
      .send({
        billerId: aquaBillerId.toString(),
        billReference: 'WTR-BAD-1',
        parameters: { subscriber_number: 'WTR-BAD-1' },
      })
      .expect(502);
    expect(badAqua.body.error.code).toBe(
      BillerIntegrationErrorCode.BILLER_INVALID_RESPONSE,
    );
  });

  it('TopUpNet REST/JSON async: returns 202 SENT_TO_BILLER, completes via signed callback, deduplicates duplicate callback, and handles async failure', async () => {
    // 1. DUPLICATE_CALLBACK mode: mock server sends identical signed callback twice
    await setMockMode(topupBaseUrl, {
      mode: 'DUPLICATE_CALLBACK',
      callbackDelayMs: 30,
    });

    const walletBefore = await request(app.getHttpServer())
      .get('/api/v1/wallets/me')
      .set('Authorization', `Bearer ${asyncCustomerToken}`)
      .expect(200);
    const balanceBefore = Number(walletBefore.body.data.availableBalance);

    const accepted = await request(app.getHttpServer())
      .post('/api/v1/payments')
      .set('Authorization', `Bearer ${asyncCustomerToken}`)
      .set('Idempotency-Key', ids.idempotencyKey('tun-dup'))
      .send({
        billerId: topupBillerId.toString(),
        billReference: '01012345678',
        billAmount: '100.00',
      })
      .expect(202);

    // Must NOT falsely mark as COMPLETED on HTTP 202
    expect(accepted.body.data.status).toBe(PaymentStatus.SENT_TO_BILLER);
    const paymentId = accepted.body.data.id as string;

    // Wait for both callback passes from mock-topupnet
    await waitForCondition(
      async () => topupMock.state.callbackDeliveries.length >= 2,
    );

    expect(topupMock.state.callbackDeliveries[0]?.delivered).toBe(true);
    expect(topupMock.state.callbackDeliveries[1]?.delivered).toBe(true);

    const afterDup = await request(app.getHttpServer())
      .get(`/api/v1/payments/${paymentId}`)
      .set('Authorization', `Bearer ${asyncCustomerToken}`)
      .expect(200);
    expect(afterDup.body.data.status).toBe(PaymentStatus.COMPLETED);
    expect(afterDup.body.data.callbacks).toHaveLength(1);

    // Wallet debited exactly once: 100.00 + 1.50 fee = 101.50
    const walletAfter = await request(app.getHttpServer())
      .get('/api/v1/wallets/me')
      .set('Authorization', `Bearer ${asyncCustomerToken}`)
      .expect(200);
    expect(Number(walletAfter.body.data.availableBalance)).toBeCloseTo(
      balanceBefore - 101.5,
      2,
    );

    // 2. ASYNC_FAIL mode: mock server delivers signed PAYMENT_FAILED -> FAILED -> REFUNDED
    await setMockMode(topupBaseUrl, {
      mode: 'ASYNC_FAIL',
      callbackDelayMs: 30,
    });

    const failPay = await request(app.getHttpServer())
      .post('/api/v1/payments')
      .set('Authorization', `Bearer ${asyncCustomerToken}`)
      .set('Idempotency-Key', ids.idempotencyKey('tun-fail'))
      .send({
        billerId: topupBillerId.toString(),
        billReference: '01099998888',
        billAmount: '50.00',
      })
      .expect(202);

    const failPaymentId = failPay.body.data.id as string;
    await waitForCondition(async () => {
      const row = await prisma.payment.findUnique({
        where: { id: BigInt(failPaymentId) },
        select: { status: true },
      });
      return row?.status === PaymentStatus.REFUNDED;
    });
  });

  it('TopUpNet callback delivery retries on transient 5xx and succeeds on retry', async () => {
    let attemptsSeen = 0;
    const flakyReceiver = createServer((_req, res) => {
      attemptsSeen += 1;
      if (attemptsSeen === 1) {
        res.writeHead(503, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'temporary receiver outage' }));
        return;
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ acknowledged: true }));
    });

    await new Promise<void>((r) => flakyReceiver.listen(0, '127.0.0.1', () => r()));
    const addr = flakyReceiver.address();
    const port = typeof addr === 'object' && addr ? addr.port : 0;

    try {
      const result = await callbackSignerMod.deliverSignedCallbackWithRetry({
        callbackUrl: `http://127.0.0.1:${port}/callback`,
        billerCode: topupCode,
        externalEventId: ids.reference('EVT-RETRY'),
        externalTransactionReference: 'TUN-TX-RETRY',
        eventType: 'PAYMENT_COMPLETED',
        payload: { billAmount: '50.00' },
        secret: callbackSecret,
        maxAttempts: 3,
        retryDelayMs: 20,
      });

      expect(result.delivered).toBe(true);
      expect(result.finalStatus).toBe(200);
      expect(result.attempts).toHaveLength(2);
      expect(result.attempts[0]?.status).toBe(503);
      expect(result.attempts[1]?.status).toBe(200);
    } finally {
      await new Promise<void>((r) => flakyReceiver.close(() => r()));
    }
  });

  it('Cross-module invariants: rejects disabled biller, onboards new biller without editing PaymentsModule (Hard Case #8), and blocks failure toggles in production', async () => {
    // 1. Disabled biller rejected
    const disabledRes = await request(app.getHttpServer())
      .post('/api/v1/payments')
      .set('Authorization', `Bearer ${customerToken}`)
      .set('Idempotency-Key', ids.idempotencyKey('dis-pay'))
      .send({
        billerId: disabledBillerId.toString(),
        billReference: 'MTR-DIS-1',
        billAmount: '50.00',
      })
      .expect(422);
    expect(disabledRes.body.error.code).toBe(DomainErrorCode.BILLER_DISABLED);

    // 2. Hard Case #8: onboard a brand-new REST_SYNC biller via Admin API -> works with zero PaymentsModule edits
    const newBillerRes = await request(app.getHttpServer())
      .post('/api/v1/billers')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        code: ids.billerCode('DELTA'),
        name: 'Delta Power Co',
        category: 'ELECTRICITY',
        protocol: BillerProtocol.REST_SYNC,
        endpointConfig: { baseUrl: electroBaseUrl, timeoutMs: 5_000 },
        serviceSchemas: [
          {
            fieldName: 'meter_number',
            fieldLabel: 'Meter Number',
            fieldType: 'string',
            isRequired: true,
          },
        ],
      })
      .expect(201);
    const newBillerId = newBillerRes.body.data.id as string;

    await request(app.getHttpServer())
      .put('/api/v1/fees')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        billerId: newBillerId,
        feeType: FeeType.FIXED,
        fixedAmount: '2.50',
      })
      .expect(200);

    const newPay = await request(app.getHttpServer())
      .post('/api/v1/payments')
      .set('Authorization', `Bearer ${asyncCustomerToken}`)
      .set('Idempotency-Key', ids.idempotencyKey('hc8-pay'))
      .send({
        billerId: newBillerId,
        billReference: 'MTR-DELTA-1',
        billAmount: '60.00',
      })
      .expect(200);
    expect(newPay.body.data.status).toBe(PaymentStatus.COMPLETED);

    // 3. Production safety: failure toggles return 403 in NODE_ENV=production
    const prodMock = electroMod.createElectroCoMockServer({
      env: { NODE_ENV: 'production' },
    });
    const prodStarted = await prodMock.start(0, '127.0.0.1');
    try {
      const toggleRes = await setMockMode(prodStarted.baseUrl, {
        mode: 'REJECT',
      });
      expect(toggleRes.status).toBe(403);

      const healthRes = await fetch(`${prodStarted.baseUrl}/health`);
      expect(healthRes.status).toBe(200);
      const healthBody = (await healthRes.json()) as {
        failureTogglesEnabled: boolean;
      };
      expect(healthBody.failureTogglesEnabled).toBe(false);
    } finally {
      await prodMock.close();
    }
  });
});
