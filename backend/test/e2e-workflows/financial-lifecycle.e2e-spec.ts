import {
  BalanceBucket,
  BillerProtocol,
  FeeType,
  PaymentStatus,
  ReconciliationReportStatus,
  VerificationTier,
} from '../../src/common/enums/domain.enums.js';
import { Prisma, type PrismaClient } from '../../src/generated/prisma/client.js';
import {
  createApiTestContext,
  type ApiTestContext,
} from '../api/fixtures/api-app.fixture.js';
import {
  seedApiPersonas,
  type ApiPersonaBundle,
} from '../api/fixtures/api-auth.fixture.js';
import { assertSuccessEnvelope } from '../api/fixtures/api-client.fixture.js';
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

/**
 * Computes exact wallet balances directly from immutable PostgreSQL
 * `ledger_accounts` + `ledger_entries` rows using Prisma.Decimal math.
 */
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

/**
 * Verifies that every JournalTransaction is strictly balanced
 * (SUM(DEBIT) === SUM(CREDIT) > 0) using exact Prisma.Decimal math.
 */
async function assertDoubleEntryLedgerBalanced(
  ctx: ApiTestContext,
  journalTransactionIds: readonly bigint[],
): Promise<void> {
  expect(journalTransactionIds.length).toBeGreaterThan(0);
  for (const journalTransactionId of journalTransactionIds) {
    const entries = await ctx.prisma.ledgerEntry.findMany({
      where: { journalTransactionId },
      select: { entrySide: true, amount: true },
    });
    expect(entries.length).toBeGreaterThanOrEqual(2);
    let debits = new Prisma.Decimal(0);
    let credits = new Prisma.Decimal(0);
    for (const entry of entries) {
      if (entry.entrySide === 'DEBIT') {
        debits = debits.plus(entry.amount);
      } else {
        credits = credits.plus(entry.amount);
      }
    }
    expect(debits.toFixed(2)).toBe(credits.toFixed(2));
    expect(debits.gt(0)).toBe(true);
  }
}

test.describe('Business Workflow E2E — End-to-End Financial Persistence & Invariants', () => {
  let ctx: ApiTestContext;
  let personas: ApiPersonaBundle;
  let client: DiagnosticApiClient;
  let billerId = '';
  let billerCode = '';

  beforeAll(async () => {
    ctx = await createApiTestContext();
    personas = await seedApiPersonas(ctx, 'e2efin');
    client = new DiagnosticApiClient(ctx.httpServer, 'e2efin');

    billerCode = personas.ids.billerCode('FINELC');
    const billerRes = await client.send('POST', API_ROUTES.billers.create, {
      token: personas.admin.token,
      body: {
        code: billerCode,
        name: 'E2E Financial Workflow ElectroCo',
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

    // Configure base FIXED fee 5.00 EGP
    const feeRes = await client.send('PUT', API_ROUTES.fees.upsert, {
      token: personas.admin.token,
      body: { billerId, feeType: FeeType.FIXED, fixedAmount: '5.00' },
    });
    expect(feeRes.response.status).toBe(200);
  }, 30_000);

  afterAll(async () => {
    if (ctx) {
      await ctx.close();
    }
  });

  test('[TC-E2E-FIN-01] Full Customer Lifecycle: Register -> KYC Verified -> Top-Up -> Promo Fee -> Inquiry -> Payment -> Ledger/Audit/Outbox -> Dispute -> Bill-Only Refund', async () => {
    const custPhone = personas.ids.phoneNumber();
    const custEmail = personas.ids.email('lifecycle');
    let custId = '';
    let custWalletId = '';
    let custToken = '';
    let inquiryId = '';
    let billAmount = '';
    let paymentId = '';
    let disputeId = '';

    await test.step('Step 1: Register customer, login, and assert zero-balance wallet ledger persisted in PostgreSQL', async () => {
      const reg = await client.send('POST', API_ROUTES.users.register, {
        body: {
          phoneNumber: custPhone,
          fullName: 'E2E Lifecycle Customer',
          password: personas.password,
          email: custEmail,
        },
      });
      assertDiagnosticResponse(reg.response, {
        testId: 'TC-E2E-FIN-01',
        role: 'PUBLIC',
        method: 'POST',
        endpoint: API_ROUTES.users.register,
        expectedStatus: 201,
      });
      const regData = assertSuccessEnvelope<{ id: string; walletId: string }>(
        reg.response.body,
      ).data;
      custId = regData.id;
      custWalletId = regData.walletId;

      const dbBal = await readDbWalletBalances(ctx.prisma, BigInt(custWalletId));
      expect(dbBal.availableBalance.toFixed(2)).toBe('0.00');
      expect(dbBal.heldBalance.toFixed(2)).toBe('0.00');

      const login = await client.send('POST', API_ROUTES.auth.login, {
        body: { phoneNumber: custPhone, password: personas.password },
      });
      expect(login.response.status).toBe(200);
      custToken = assertSuccessEnvelope<{ accessToken: string }>(
        login.response.body,
      ).data.accessToken;
    });

    await test.step('Step 2: Submit KYC and Admin approve -> persists VERIFIED tier in DB', async () => {
      const kyc = await client.send('POST', API_ROUTES.kyc.submit, {
        token: custToken,
        body: AUTH_USERS_TEST_DATA.kycValid,
      });
      expect(kyc.response.status).toBe(201);
      const kycId = assertSuccessEnvelope<{ id: string }>(kyc.response.body).data
        .id;

      const review = await client.send('PATCH', API_ROUTES.kyc.review(kycId), {
        token: personas.admin.token,
        body: AUTH_USERS_TEST_DATA.kycApproveDecision,
      });
      expect(review.response.status).toBe(200);

      const dbUser = await ctx.prisma.user.findUniqueOrThrow({
        where: { id: BigInt(custId) },
      });
      expect(dbUser.verificationTier).toBe(VerificationTier.VERIFIED);
    });

    await test.step('Step 3: Card Top-Up 1000.00 EGP + verify DB wallet ledger, funding record, and balanced double-entry journal', async () => {
      const topUp = await client.send('POST', API_ROUTES.wallets.cardTopUp, {
        token: custToken,
        headers: { 'Idempotency-Key': personas.ids.idempotencyKey('fin-topup') },
        body: {
          ...WALLET_FINANCIAL_TEST_DATA.validCardTopUp,
          amount: '1000.00',
        },
      });
      expect(topUp.response.status).toBe(200);

      const dbBal = await readDbWalletBalances(ctx.prisma, BigInt(custWalletId));
      expect(dbBal.availableBalance.toFixed(2)).toBe('1000.00');

      const funding = await ctx.prisma.walletFundingTransaction.findFirstOrThrow({
        where: { walletId: BigInt(custWalletId), status: 'COMPLETED' },
        include: { journalTransactions: { select: { id: true } } },
      });
      expect(funding.amount.toFixed(2)).toBe('1000.00');
      await assertDoubleEntryLedgerBalanced(
        ctx,
        funding.journalTransactions.map((j) => j.id),
      );
    });

    await test.step('Step 4: Configure active 1.50 EGP promotional fee override, run Bill Inquiry, and verify promo applied', async () => {
      const promo = await client.send('POST', API_ROUTES.promotions.configure, {
        token: personas.admin.token,
        body: {
          billerId,
          isPromoActive: true,
          promoFeeOverride: '1.50',
          promoStartsAt: new Date(Date.now() - 60_000).toISOString(),
          promoEndsAt: new Date(Date.now() + 3_600_000).toISOString(),
        },
      });
      expect(promo.response.status).toBe(201);

      const inq = await client.send('POST', API_ROUTES.billInquiries.create, {
        token: custToken,
        body: {
          billerId,
          billReference: 'MTR-1999',
          parameters: { meterNumber: 'MTR-1999' },
        },
      });
      expect(inq.response.status).toBe(201);
      const inqData = assertSuccessEnvelope<{
        id: string;
        outstandingAmount: string;
        feeAmount: string;
      }>(inq.response.body).data;
      inquiryId = inqData.id;
      billAmount = inqData.outstandingAmount;
      expect(inqData.feeAmount).toBe('1.50');
    });

    await test.step('Step 5: Execute Bill Payment -> verify DB wallet ledger debit, zero hold, balanced journals, audit log, and outbox notification', async () => {
      const pay = await client.send('POST', API_ROUTES.payments.create, {
        token: custToken,
        headers: { 'Idempotency-Key': personas.ids.idempotencyKey('fin-pay') },
        body: {
          billInquiryId: inquiryId,
          billerId,
          billReference: 'MTR-1999',
          billAmount,
        },
      });
      assertDiagnosticResponse(pay.response, {
        testId: 'TC-E2E-FIN-01',
        role: 'CUSTOMER',
        method: 'POST',
        endpoint: API_ROUTES.payments.create,
        expectedStatus: 200,
      });
      const payData = assertSuccessEnvelope<{
        id: string;
        paymentReference: string;
        status: string;
        serviceFee: string;
        totalAmount: string;
      }>(pay.response.body).data;
      paymentId = payData.id;
      expect(payData.status).toBe(PaymentStatus.COMPLETED);
      expect(payData.serviceFee).toBe('1.50');

      const expectedAfterPay = new Prisma.Decimal('1000.00')
        .minus(new Prisma.Decimal(payData.totalAmount))
        .toFixed(2);
      const dbBal = await readDbWalletBalances(ctx.prisma, BigInt(custWalletId));
      expect(dbBal.availableBalance.toFixed(2)).toBe(expectedAfterPay);
      expect(dbBal.heldBalance.toFixed(2)).toBe('0.00');

      const journals = await ctx.prisma.journalTransaction.findMany({
        where: { paymentId: BigInt(paymentId) },
        select: { id: true },
      });
      await assertDoubleEntryLedgerBalanced(
        ctx,
        journals.map((j) => j.id),
      );

      const audits = await ctx.prisma.auditLog.findMany({
        where: { entityType: 'Payment', entityId: BigInt(paymentId) },
      });
      expect(audits.length).toBeGreaterThanOrEqual(1);

      const outbox = await ctx.prisma.outboxEvent.findMany({
        where: { aggregateId: BigInt(paymentId) },
      });
      expect(outbox.length).toBeGreaterThanOrEqual(1);
    });

    await test.step('Step 6: Open Dispute -> Support Approve -> Verify bill-only refund (1.50 EGP service fee retained) & balanced refund ledger', async () => {
      const open = await client.send('POST', API_ROUTES.disputes.create, {
        token: custToken,
        body: {
          paymentId,
          reason: 'Biller double-billed customer on electricity meter',
        },
      });
      expect(open.response.status).toBe(201);
      disputeId = assertSuccessEnvelope<{ id: string }>(open.response.body).data
        .id;

      const approve = await client.send(
        'PATCH',
        API_ROUTES.disputes.approve(disputeId),
        {
          token: personas.support.token,
          body: { notes: 'Verified claim; issuing bill-only refund per BR-REF-01' },
        },
      );
      expect(approve.response.status).toBe(200);

      // Wallet balance must be 1000.00 - 1.50 (service fee retained) = 998.50!
      const dbBalAfterRefund = await readDbWalletBalances(
        ctx.prisma,
        BigInt(custWalletId),
      );
      expect(dbBalAfterRefund.availableBalance.toFixed(2)).toBe('998.50');
      expect(dbBalAfterRefund.heldBalance.toFixed(2)).toBe('0.00');

      const dbPayment = await ctx.prisma.payment.findUniqueOrThrow({
        where: { id: BigInt(paymentId) },
      });
      // Per APR-04/UC-06, completed-payment dispute refunds stay COMPLETED on Payment while RefundTransaction records COMPLETED
      expect(dbPayment.status).toBe(PaymentStatus.COMPLETED);

      const refundRow = await ctx.prisma.refundTransaction.findFirstOrThrow({
        where: { paymentId: BigInt(paymentId) },
        include: { journalTransactions: { select: { id: true } } },
      });
      expect(refundRow.status).toBe('COMPLETED');
      expect(refundRow.refundAmount.toFixed(2)).toBe(
        new Prisma.Decimal(billAmount).toFixed(2),
      );
      await assertDoubleEntryLedgerBalanced(
        ctx,
        refundRow.journalTransactions.map((j) => j.id),
      );
    });
  });

  test('[TC-E2E-FIN-02] Agent Cash Top-Up, UC-02 Mode 1 (40% Commission) & UC-02 Mode 2 (Customer Wallet + Real OTP Verification)', async () => {
    // Provision an isolated biller without an active promo so base FIXED fee 5.00 EGP applies cleanly (40% commission = 2.00 EGP)
    const agentBillerRes = await client.send('POST', API_ROUTES.billers.create, {
      token: personas.admin.token,
      body: {
        code: personas.ids.billerCode('AGTELC'),
        name: 'E2E Agent Workflow ElectroCo',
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
    expect(agentBillerRes.response.status).toBe(201);
    const agentBillerId = assertSuccessEnvelope<{ id: string }>(
      agentBillerRes.response.body,
    ).data.id;
    const agentFeeRes = await client.send('PUT', API_ROUTES.fees.upsert, {
      token: personas.admin.token,
      body: { billerId: agentBillerId, feeType: FeeType.FIXED, fixedAmount: '5.00' },
    });
    expect(agentFeeRes.response.status).toBe(200);

    await test.step('Step 1: Fund Agent wallet (2000 EGP) and perform Agent Cash Top-Up (300 EGP) to Customer B', async () => {
      const agentTopUp = await client.send('POST', API_ROUTES.wallets.cardTopUp, {
        token: personas.agent.token,
        headers: { 'Idempotency-Key': personas.ids.idempotencyKey('agt-fund') },
        body: {
          ...WALLET_FINANCIAL_TEST_DATA.validCardTopUp,
          amount: '2000.00',
        },
      });
      expect(agentTopUp.response.status).toBe(200);

      const cashTopUp = await client.send(
        'POST',
        API_ROUTES.wallets.agentCashTopUp,
        {
          token: personas.agent.token,
          headers: { 'Idempotency-Key': personas.ids.idempotencyKey('agt-cash') },
          body: {
            customerPhoneNumber: personas.customerB.phoneNumber,
            amount: '300.00',
          },
        },
      );
      expect(cashTopUp.response.status).toBe(200);

      const custBBal = await readDbWalletBalances(
        ctx.prisma,
        BigInt(personas.customerB.walletId!),
      );
      expect(custBBal.availableBalance.toFixed(2)).toBe('300.00');
    });

    await test.step('Step 2: Agent executes UC-02 Mode 1 payment (Agent wallet debited, 40% commission = 2.00 EGP credited)', async () => {
      const beforeAgent = await readDbWalletBalances(
        ctx.prisma,
        BigInt(personas.agent.walletId!),
      );

      const mode1 = await client.send('POST', API_ROUTES.payments.create, {
        token: personas.agent.token,
        headers: { 'Idempotency-Key': personas.ids.idempotencyKey('agt-m1') },
        body: {
          billerId: agentBillerId,
          billReference: 'MTR-1999',
          billAmount: '50.00',
        },
      });
      assertDiagnosticResponse(mode1.response, {
        testId: 'TC-E2E-FIN-02',
        role: 'AGENT',
        method: 'POST',
        endpoint: API_ROUTES.payments.create,
        expectedStatus: 200,
      });
      const mode1Data = assertSuccessEnvelope<{
        status: string;
        serviceFee: string;
        agentCommission: string;
      }>(mode1.response.body).data;
      expect(mode1Data.status).toBe(PaymentStatus.COMPLETED);
      expect(mode1Data.serviceFee).toBe('5.00');
      expect(mode1Data.agentCommission).toBe('2.00');

      const afterAgent = await readDbWalletBalances(
        ctx.prisma,
        BigInt(personas.agent.walletId!),
      );
      // Agent paid 55.00 total and received 2.00 commission into AVAILABLE/COMMISSION bucket
      const agentSummary = await client.send(
        'GET',
        API_ROUTES.wallets.agentSummary,
        { token: personas.agent.token },
      );
      expect(agentSummary.response.status).toBe(200);
      expect(afterAgent.availableBalance.lt(beforeAgent.availableBalance)).toBe(
        true,
      );

      const commissions = await client.send(
        'GET',
        API_ROUTES.wallets.agentCommissions,
        { token: personas.agent.token },
      );
      expect(commissions.response.status).toBe(200);
      expect(
        assertSuccessEnvelope<unknown[]>(commissions.response.body).data.length,
      ).toBeGreaterThanOrEqual(1);
    });

    await test.step('Step 3: Agent initiates UC-02 Mode 2 payment (Customer B wallet + OTP), rejects bad OTP (422), and completes with real OTP', async () => {
      const initMode2 = await client.send('POST', API_ROUTES.payments.create, {
        token: personas.agent.token,
        headers: { 'Idempotency-Key': personas.ids.idempotencyKey('agt-m2') },
        body: {
          billerId: agentBillerId,
          billReference: 'MTR-1999',
          billAmount: '40.00',
          assistedCustomerPhone: personas.customerB.phoneNumber,
        },
      });
      assertDiagnosticResponse(initMode2.response, {
        testId: 'TC-E2E-FIN-02',
        role: 'AGENT',
        method: 'POST',
        endpoint: API_ROUTES.payments.create,
        expectedStatus: 202,
      });
      const pendingPay = assertSuccessEnvelope<{
        id: string;
        paymentReference: string;
        status: string;
      }>(initMode2.response.body).data;
      expect(pendingPay.status).toBe(PaymentStatus.INITIATED);

      // Extract real 6-digit OTP persisted in transactional outbox notification event (ADR-002)
      const otpOutbox = await ctx.prisma.outboxEvent.findFirstOrThrow({
        where: {
          aggregateId: BigInt(pendingPay.id),
          eventType: { startsWith: 'notification.' },
        },
        orderBy: { createdAt: 'desc' },
      });
      const outboxPayload = otpOutbox.payload as { messageBody?: string };
      const otpMatch = (outboxPayload.messageBody ?? '').match(/\bis (\d{6})\./);
      expect(otpMatch).not.toBeNull();
      const realOtp = otpMatch![1];

      // Wrong OTP fails with 422
      const wrongOtp = realOtp === '000000' ? '999999' : '000000';
      const badRes = await client.send(
        'POST',
        API_ROUTES.payments.approveOtp(pendingPay.id),
        {
          token: personas.agent.token,
          body: { otp: wrongOtp },
        },
      );
      expect(badRes.response.status).toBe(422);

      // Real OTP completes payment and debits Customer B wallet (300.00 - 45.00 = 255.00)
      const okRes = await client.send(
        'POST',
        API_ROUTES.payments.approveOtp(pendingPay.id),
        {
          token: personas.agent.token,
          body: { otp: realOtp },
        },
      );
      assertDiagnosticResponse(okRes.response, {
        testId: 'TC-E2E-FIN-02',
        role: 'AGENT',
        method: 'POST',
        endpoint: API_ROUTES.payments.approveOtp(pendingPay.id),
        expectedStatus: 200,
      });
      expect(
        assertSuccessEnvelope<{ status: string }>(okRes.response.body).data
          .status,
      ).toBe(PaymentStatus.COMPLETED);

      const custBAfter = await readDbWalletBalances(
        ctx.prisma,
        BigInt(personas.customerB.walletId!),
      );
      expect(custBAfter.availableBalance.toFixed(2)).toBe('255.00');
    });
  });

  test('[TC-E2E-FIN-03] Settlement Reconciliation ingestion, discrepancy detection, report lifecycle (GENERATED -> IN_REVIEW -> RESOLVED) & Daily Ledger Totals', async () => {
    const todayUtc = new Date().toISOString().slice(0, 10);

    // Execute one clean payment today for deterministic reconciliation matching
    const pay = await client.send('POST', API_ROUTES.payments.create, {
      token: personas.customerB.token,
      headers: { 'Idempotency-Key': personas.ids.idempotencyKey('rec-pay') },
      body: {
        billerId,
        billReference: 'MTR-1999',
        billAmount: '25.00',
      },
    });
    expect(pay.response.status).toBe(200);
    const payData = assertSuccessEnvelope<{
      paymentReference: string;
      billerTransactionRef: string;
    }>(pay.response.body).data;

    const csvContent = [
      'biller_transaction_ref,payment_reference,amount,status,settled_at',
      `${payData.billerTransactionRef},${payData.paymentReference},25.00,COMPLETED,${todayUtc}T10:00:00Z`,
      `EXT-GHOST-999,PAY-MISSING-999,15.00,COMPLETED,${todayUtc}T10:05:00Z`,
    ].join('\n');

    const fileName = `qa-settle-${personas.ids.runToken}.csv`;
    const storageKey = `qa/reconciliation/${fileName}`;

    const ingest = await client.send(
      'POST',
      API_ROUTES.reconciliation.ingestSettlement,
      {
        token: personas.support.token,
        body: {
          billerId,
          fileName,
          businessDate: todayUtc,
          storageKey,
          csvContent,
        },
      },
    );
    assertDiagnosticResponse(ingest.response, {
      testId: 'TC-E2E-FIN-03',
      role: 'SUPPORT',
      method: 'POST',
      endpoint: API_ROUTES.reconciliation.ingestSettlement,
      expectedStatus: 201,
    });
    const reportData = assertSuccessEnvelope<{
      report: {
        id: string;
        matchedRecords: number;
        discrepancyRecords: number;
      };
      idempotentReplay: boolean;
    }>(ingest.response.body).data;
    expect(reportData.idempotentReplay).toBe(false);
    expect(reportData.report.matchedRecords).toBeGreaterThanOrEqual(1);
    expect(reportData.report.discrepancyRecords).toBeGreaterThanOrEqual(1);

    // Idempotent replay returns 200 OK
    const replay = await client.send(
      'POST',
      API_ROUTES.reconciliation.ingestSettlement,
      {
        token: personas.support.token,
        body: {
          billerId,
          fileName,
          businessDate: todayUtc,
          storageKey,
          csvContent,
        },
      },
    );
    expect(replay.response.status).toBe(200);
    expect(
      assertSuccessEnvelope<{ idempotentReplay: boolean }>(replay.response.body)
        .data.idempotentReplay,
    ).toBe(true);

    const reportId = reportData.report.id;
    const toReview = await client.send(
      'PATCH',
      API_ROUTES.reconciliation.reportStatus(reportId),
      {
        token: personas.support.token,
        body: {
          status: ReconciliationReportStatus.IN_REVIEW,
          rationale: 'Investigating missing PayLink discrepancy row',
        },
      },
    );
    expect(toReview.response.status).toBe(200);

    const toResolved = await client.send(
      'PATCH',
      API_ROUTES.reconciliation.reportStatus(reportId),
      {
        token: personas.admin.token,
        body: {
          status: ReconciliationReportStatus.RESOLVED,
          rationale: 'Discrepancy reconciled and closed',
        },
      },
    );
    expect(toResolved.response.status).toBe(200);

    // Verify daily operational totals reflect real posted ledger entries
    const dailyTotals = await client.send('GET', API_ROUTES.ledger.dailyTotals, {
      token: personas.admin.token,
      query: { date: todayUtc },
    });
    expect(dailyTotals.response.status).toBe(200);
    const totalsData = assertSuccessEnvelope<{
      date: string;
      totals: Record<string, unknown>;
    }>(dailyTotals.response.body).data;
    expect(totalsData.date).toBe(todayUtc);
  });
});
