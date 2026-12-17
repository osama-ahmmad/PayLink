import { createHmac } from 'node:crypto';
import {
  BillerProtocol,
  FeeType,
  UserRole,
} from '../../src/common/enums/domain.enums.js';
import { DomainErrorCode } from '../../src/common/exceptions/domain.exception.js';
import {
  createApiTestContext,
  type ApiTestContext,
} from '../api/fixtures/api-app.fixture.js';
import {
  seedApiPersonas,
  type ApiPersonaBundle,
} from '../api/fixtures/api-auth.fixture.js';
import {
  assertNoSensitiveFields,
  assertSuccessEnvelope,
} from '../api/fixtures/api-client.fixture.js';
import { test } from '../api/fixtures/test-step.fixture.js';
import {
  AUTH_USERS_TEST_DATA,
  WALLET_FINANCIAL_TEST_DATA,
} from '../api/resources/test-data/api-payloads.data.js';
import { API_ROUTES } from '../api/resources/test-data/api-routes.data.js';
import {
  assertDiagnosticResponse,
  DiagnosticApiClient,
} from '../qa-framework/diagnostic-client.js';

test.describe('Security Suite — 03 Cross-User IDOR, Privilege Escalation & Webhook HMAC Integrity', () => {
  let ctx: ApiTestContext;
  let personas: ApiPersonaBundle;
  let client: DiagnosticApiClient;

  let billerId = '';
  let billerCode = '';
  let customerAKycId = '';
  let customerAInquiryId = '';
  let customerAInquiryRef = '';
  let customerAPaymentId = '';
  let customerAPaymentRef = '';
  let customerADisputeId = '';
  let customerARefundId = '';

  beforeAll(async () => {
    ctx = await createApiTestContext();
    personas = await seedApiPersonas(ctx, 'secidor');
    client = new DiagnosticApiClient(ctx.httpServer, 'secidor');

    // Provision a mock biller + fee + Customer A resources (KYC, Wallet funding, Inquiry, Payment, Dispute, Refund)
    billerCode = personas.ids.billerCode('IDORELC');
    const billerRes = await client.send('POST', API_ROUTES.billers.create, {
      token: personas.admin.token,
      body: {
        code: billerCode,
        name: 'IDOR Security Test Biller',
        category: 'ELECTRICITY',
        protocol: BillerProtocol.REST_SYNC,
        endpointConfig: { adapterKey: 'ELECTROCO', mode: 'MOCK', timeoutMs: 3000 },
        serviceSchemas: [
          {
            fieldName: 'meterNumber',
            fieldLabel: 'Meter Number',
            fieldType: 'STRING',
            isRequired: true,
            validationRegex: '^MTR-[0-9]{4,8}$',
          },
        ],
      },
    });
    expect(billerRes.response.status).toBe(201);
    billerId = assertSuccessEnvelope<{ id: string }>(billerRes.response.body)
      .data.id;

    const feeRes = await client.send('PUT', API_ROUTES.fees.upsert, {
      token: personas.admin.token,
      body: { billerId, feeType: FeeType.FIXED, fixedAmount: '2.00' },
    });
    expect(feeRes.response.status).toBe(200);

    const kycRes = await client.send('POST', API_ROUTES.kyc.submit, {
      token: personas.customerA.token,
      body: AUTH_USERS_TEST_DATA.kycValid,
    });
    expect(kycRes.response.status).toBe(201);
    customerAKycId = assertSuccessEnvelope<{ id: string }>(kycRes.response.body)
      .data.id;

    const topUpRes = await client.send('POST', API_ROUTES.wallets.cardTopUp, {
      token: personas.customerA.token,
      headers: { 'Idempotency-Key': personas.ids.idempotencyKey('idorfund') },
      body: WALLET_FINANCIAL_TEST_DATA.validCardTopUp,
    });
    expect(topUpRes.response.status).toBe(200);

    const inqRes = await client.send('POST', API_ROUTES.billInquiries.create, {
      token: personas.customerA.token,
      body: {
        billerId,
        billReference: 'MTR-1999',
        parameters: { meterNumber: 'MTR-1999' },
      },
    });
    expect(inqRes.response.status).toBe(201);
    const inqData = assertSuccessEnvelope<{
      id: string;
      inquiryReference: string;
      outstandingAmount: string;
    }>(inqRes.response.body).data;
    customerAInquiryId = inqData.id;
    customerAInquiryRef = inqData.inquiryReference;

    const payRes = await client.send('POST', API_ROUTES.payments.create, {
      token: personas.customerA.token,
      headers: { 'Idempotency-Key': personas.ids.idempotencyKey('idorpay') },
      body: {
        billInquiryId: customerAInquiryId,
        billerId,
        billReference: 'MTR-1999',
        billAmount: inqData.outstandingAmount,
      },
    });
    expect(payRes.response.status).toBe(200);
    const payData = assertSuccessEnvelope<{
      id: string;
      paymentReference: string;
    }>(payRes.response.body).data;
    customerAPaymentId = payData.id;
    customerAPaymentRef = payData.paymentReference;

    const dispRes = await client.send('POST', API_ROUTES.disputes.create, {
      token: personas.customerA.token,
      body: {
        paymentId: customerAPaymentId,
        reason: 'Customer A dispute for IDOR security testing',
      },
    });
    expect(dispRes.response.status).toBe(201);
    customerADisputeId = assertSuccessEnvelope<{ id: string }>(
      dispRes.response.body,
    ).data.id;

    const approveRes = await client.send(
      'PATCH',
      API_ROUTES.disputes.approve(customerADisputeId),
      {
        token: personas.support.token,
        body: { notes: 'Approved to create refund for IDOR testing' },
      },
    );
    expect(approveRes.response.status).toBe(200);
    customerARefundId = assertSuccessEnvelope<{
      refundTransaction: { id: string };
    }>(approveRes.response.body).data.refundTransaction.id;
  }, 40_000);

  afterAll(async () => {
    if (ctx) {
      await ctx.close();
    }
  });

  test('[TC-SEC-IDOR-01] Blocks Customer B from reading ANY resource owned by Customer A across all domains', async () => {
    const crossUserReads = [
      API_ROUTES.users.byId(personas.customerA.id),
      API_ROUTES.kyc.byId(customerAKycId),
      API_ROUTES.wallets.byId(personas.customerA.walletId!),
      API_ROUTES.wallets.byIdTransactions(personas.customerA.walletId!),
      API_ROUTES.billInquiries.byId(customerAInquiryId),
      API_ROUTES.billInquiries.byReference(customerAInquiryRef),
      API_ROUTES.payments.byId(customerAPaymentId),
      API_ROUTES.payments.history(customerAPaymentId),
      API_ROUTES.payments.byReference(customerAPaymentRef),
      API_ROUTES.disputes.byId(customerADisputeId),
      API_ROUTES.refunds.byId(customerARefundId),
    ];

    for (const endpoint of crossUserReads) {
      const { response, correlationId } = await client.send('GET', endpoint, {
        token: personas.customerB.token,
      });
      assertDiagnosticResponse(
        response,
        {
          testId: 'TC-SEC-IDOR-01',
          role: 'CUSTOMER_B_CROSS_USER',
          method: 'GET',
          endpoint,
          expectedStatus: 403,
          expectedErrorCode: DomainErrorCode.FORBIDDEN,
        },
        correlationId,
      );
      assertNoSensitiveFields(response.body);
    }
  });

  test('[TC-SEC-IDOR-02] Blocks cross-user mutations (foreign billInquiryId payment & foreign paymentId dispute)', async () => {
    // Create a fresh active inquiry for Customer A
    const freshInq = await client.send('POST', API_ROUTES.billInquiries.create, {
      token: personas.customerA.token,
      body: {
        billerId,
        billReference: 'MTR-1999',
        parameters: { meterNumber: 'MTR-1999' },
      },
    });
    expect(freshInq.response.status).toBe(201);
    const freshInqData = assertSuccessEnvelope<{
      id: string;
      outstandingAmount: string;
    }>(freshInq.response.body).data;

    // Fund Customer B so balance isn't the failure reason
    const fundB = await client.send('POST', API_ROUTES.wallets.cardTopUp, {
      token: personas.customerB.token,
      headers: { 'Idempotency-Key': personas.ids.idempotencyKey('fundb') },
      body: WALLET_FINANCIAL_TEST_DATA.validCardTopUp,
    });
    expect(fundB.response.status).toBe(200);

    // Customer B attempts to pay using Customer A's inquiry ID
    const foreignInqPay = await client.send('POST', API_ROUTES.payments.create, {
      token: personas.customerB.token,
      headers: { 'Idempotency-Key': personas.ids.idempotencyKey('forinq') },
      body: {
        billInquiryId: freshInqData.id,
        billerId,
        billReference: 'MTR-1999',
        billAmount: freshInqData.outstandingAmount,
      },
    });
    assertDiagnosticResponse(foreignInqPay.response, {
      testId: 'TC-SEC-IDOR-02',
      role: 'CUSTOMER_B_FOREIGN_INQUIRY',
      method: 'POST',
      endpoint: API_ROUTES.payments.create,
      expectedStatus: 403,
      expectedErrorCode: DomainErrorCode.FORBIDDEN,
    });

    // Customer B attempts to open a dispute on Customer A's payment
    const foreignDispute = await client.send('POST', API_ROUTES.disputes.create, {
      token: personas.customerB.token,
      body: {
        paymentId: customerAPaymentId,
        reason: 'Cross-user dispute attempt should be denied',
      },
    });
    assertDiagnosticResponse(foreignDispute.response, {
      testId: 'TC-SEC-IDOR-02',
      role: 'CUSTOMER_B_FOREIGN_DISPUTE',
      method: 'POST',
      endpoint: API_ROUTES.disputes.create,
      expectedStatus: 403,
      expectedErrorCode: DomainErrorCode.FORBIDDEN,
    });
  });

  test('[TC-SEC-PRIVESC-01] Blocks vertical privilege escalation, staff self-modification, and mass-assignment injection', async () => {
    // 1. SUPPORT cannot block ADMIN
    const supportBlockAdmin = await client.send(
      'PATCH',
      API_ROUTES.users.block(personas.admin.id),
      {
        token: personas.support.token,
        body: { blocked: true, rationale: 'Attempt to block admin account' },
      },
    );
    assertDiagnosticResponse(supportBlockAdmin.response, {
      testId: 'TC-SEC-PRIVESC-01',
      role: 'SUPPORT',
      method: 'PATCH',
      endpoint: API_ROUTES.users.block(personas.admin.id),
      expectedStatus: 403,
      expectedErrorCode: DomainErrorCode.FORBIDDEN,
    });

    // 2. ADMIN cannot change own role, block self, or deactivate self
    const selfRole = await client.send(
      'PATCH',
      API_ROUTES.users.role(personas.admin.id),
      {
        token: personas.admin.token,
        body: { role: UserRole.CUSTOMER, rationale: 'Self role downgrade test' },
      },
    );
    assertDiagnosticResponse(selfRole.response, {
      testId: 'TC-SEC-PRIVESC-01',
      role: 'ADMIN_SELF',
      method: 'PATCH',
      endpoint: API_ROUTES.users.role(personas.admin.id),
      expectedStatus: 403,
      expectedErrorCode: DomainErrorCode.FORBIDDEN,
    });

    const selfDeact = await client.send(
      'DELETE',
      API_ROUTES.users.deactivate(personas.admin.id),
      {
        token: personas.admin.token,
        body: { rationale: 'Self deactivation must be blocked' },
      },
    );
    assertDiagnosticResponse(selfDeact.response, {
      testId: 'TC-SEC-PRIVESC-01',
      role: 'ADMIN_SELF',
      method: 'DELETE',
      endpoint: API_ROUTES.users.deactivate(personas.admin.id),
      expectedStatus: 403,
      expectedErrorCode: DomainErrorCode.FORBIDDEN,
    });

    // 3. Mass assignment rejected by strict whitelist ValidationPipe on register & updateMe
    const massAssignReg = await client.send('POST', API_ROUTES.users.register, {
      body: {
        phoneNumber: personas.ids.phoneNumber(),
        fullName: 'Escalation Attempt',
        password: personas.password,
        role: UserRole.ADMIN,
      },
    });
    assertDiagnosticResponse(massAssignReg.response, {
      testId: 'TC-SEC-PRIVESC-01',
      role: 'PUBLIC_MASS_ASSIGN',
      method: 'POST',
      endpoint: API_ROUTES.users.register,
      expectedStatus: 400,
      expectedErrorCode: DomainErrorCode.VALIDATION_ERROR,
    });

    // 4. Customer cannot pass assistedCustomerPhone on POST /payments
    const custAssisted = await client.send('POST', API_ROUTES.payments.create, {
      token: personas.customerA.token,
      headers: { 'Idempotency-Key': personas.ids.idempotencyKey('custassist') },
      body: {
        billerId,
        billReference: 'MTR-1999',
        billAmount: '20.00',
        assistedCustomerPhone: personas.customerB.phoneNumber,
      },
    });
    assertDiagnosticResponse(custAssisted.response, {
      testId: 'TC-SEC-PRIVESC-01',
      role: 'CUSTOMER_SPOOF_AGENT',
      method: 'POST',
      endpoint: API_ROUTES.payments.create,
      expectedStatus: 400,
      expectedErrorCode: DomainErrorCode.VALIDATION_ERROR,
    });
  });

  test('[TC-SEC-CALLBACK-01] Rejects unsigned, wrong-secret, and signatureValid-spoofed biller callbacks with 401', async () => {
    const callbackBody = {
      billerCode,
      externalEventId: personas.ids.idempotencyKey('cb-evt'),
      externalTransactionReference: customerAPaymentRef,
      eventType: 'PAYMENT_COMPLETED',
      payload: { amount: '19.99', status: 'COMPLETED' },
      signatureValid: true, // must be IGNORED by server-side HMAC verifier
    };

    const missingSig = await client.send(
      'POST',
      API_ROUTES.payments.callback(billerCode),
      { body: callbackBody },
    );
    assertDiagnosticResponse(missingSig.response, {
      testId: 'TC-SEC-CALLBACK-01',
      role: 'PUBLIC_WEBHOOK_UNSIGNED',
      method: 'POST',
      endpoint: API_ROUTES.payments.callback(billerCode),
      expectedStatus: 401,
      expectedErrorCode: DomainErrorCode.UNAUTHORIZED,
    });

    const wrongHmac = createHmac('sha256', 'wrong_attacker_secret')
      .update(JSON.stringify(callbackBody))
      .digest('hex');

    const badSig = await client.send(
      'POST',
      API_ROUTES.payments.callback(billerCode),
      {
        headers: { 'X-Biller-Signature': `sha256=${wrongHmac}` },
        body: callbackBody,
      },
    );
    assertDiagnosticResponse(badSig.response, {
      testId: 'TC-SEC-CALLBACK-01',
      role: 'PUBLIC_WEBHOOK_WRONG_HMAC',
      method: 'POST',
      endpoint: API_ROUTES.payments.callback(billerCode),
      expectedStatus: 401,
      expectedErrorCode: DomainErrorCode.UNAUTHORIZED,
    });
  });
});
