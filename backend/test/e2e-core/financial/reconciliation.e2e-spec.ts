import { createHash } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../../../src/app.module.js';
import { configureApp } from '../../../src/app.setup.js';
import {
  AccountStatus,
  BillerProtocol,
  FeeType,
  KycStatus,
  PaymentStatus,
  ReconciliationMatchResult,
  ReconciliationReportStatus,
  SettlementFileStatus,
  UserRole,
  VerificationTier,
} from '../../../src/common/enums/domain.enums.js';
import { DomainErrorCode } from '../../../src/common/exceptions/domain.exception.js';
import { Prisma } from '../../../src/generated/prisma/client.js';
import { hashPassword } from '../../../src/modules/identity-administration/users/utils/password-hasher.util.js';
import { AuditService } from '../../../src/modules/supporting/audit/audit.service.js';
import { ReconciliationEventConsumer } from '../../../src/modules/wallet-financial/reconciliation/events/reconciliation-event.consumer.js';
import { RECONCILIATION_EVENT_TYPES } from '../../../src/modules/wallet-financial/reconciliation/interfaces/reconciliation-events.interface.js';
import { PrismaService } from '../../../src/prisma/prisma.service.js';
import { createE2eTestIds } from '../../helpers/e2e-test-ids.js';

function sha256(content: string): string {
  return createHash('sha256').update(content, 'utf8').digest('hex');
}

function utcTodayDateString(): string {
  return new Date().toISOString().slice(0, 10);
}

describe('ReconciliationModule (PostgreSQL Integration, RBAC & Hard Case #7 E2E)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let auditService: AuditService;
  let eventConsumer: ReconciliationEventConsumer;

  const previousJwtSecret = process.env.JWT_SECRET;
  const ids = createE2eTestIds('rec');
  const password = 'PayLinkRecon!2026';

  const adminPhone = ids.phoneNumber();
  const supportPhone = ids.phoneNumber();
  const agentPhone = ids.phoneNumber();
  const customer1Phone = ids.phoneNumber();
  const customer2Phone = ids.phoneNumber();
  const customer3Phone = ids.phoneNumber();

  let adminToken: string;
  let supportToken: string;
  let agentToken: string;
  let customer1Token: string;
  let customer2Token: string;
  let customer3Token: string;

  let electroOkBillerId: bigint;
  let electroRejectBillerId: bigint;
  let electroTimeoutBillerId: bigint;
  let netCoBillerId: bigint;
  let secondBillerId: bigint;

  let hc7ReportId: string;
  let hc7Checksum: string;
  let hc7Csv: string;
  const todayUtc = utcTodayDateString();

  beforeAll(async () => {
    process.env.JWT_SECRET =
      'paylink_reconciliation_e2e_secret_minimum_32_chars';

    const moduleFixture = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleFixture.createNestApplication();
    configureApp(app);
    prisma = app.get(PrismaService);
    auditService = app.get(AuditService);
    eventConsumer = app.get(ReconciliationEventConsumer);
    await app.init();

    const passwordHash = await hashPassword(password);

    await prisma.user.create({
      data: {
        phoneNumber: adminPhone,
        email: ids.email('admin'),
        fullName: 'Recon E2E Admin',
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
        fullName: 'Recon E2E Support',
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

    // Provision Agent via Admin API
    await request(app.getHttpServer())
      .post('/api/v1/users')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        phoneNumber: agentPhone,
        fullName: 'Recon E2E Agent',
        password,
        role: UserRole.AGENT,
        email: ids.email('agent'),
      })
      .expect(201);
    agentToken = await login(agentPhone);

    const createFundedCustomer = async (
      phoneNumber: string,
      label: string,
    ): Promise<string> => {
      await request(app.getHttpServer())
        .post('/api/v1/users/register')
        .send({
          phoneNumber,
          fullName: `Recon Customer ${label}`,
          password,
        })
        .expect(201);
      const token = await login(phoneNumber);
      await request(app.getHttpServer())
        .post('/api/v1/wallets/me/top-ups/card')
        .set('Authorization', `Bearer ${token}`)
        .set('Idempotency-Key', ids.idempotencyKey(`topup-${label}`))
        .send({
          amount: '4000.00',
          cardPan: '4111111111111111',
          expiryMonth: 12,
          expiryYear: 2029,
          cvv: '123',
        })
        .expect(200);
      return token;
    };

    customer1Token = await createFundedCustomer(customer1Phone, 'c1');
    customer2Token = await createFundedCustomer(customer2Phone, 'c2');
    customer3Token = await createFundedCustomer(customer3Phone, 'c3');

    const createBillerWithFee = async (
      code: string,
      name: string,
      category: string,
      protocol: BillerProtocol,
      endpointConfig: Record<string, unknown>,
      feeBody: Record<string, unknown>,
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
              fieldName: 'account_ref',
              fieldLabel: 'Account Reference',
              fieldType: 'string',
              isRequired: true,
            },
          ],
        })
        .expect(201);
      const billerId = BigInt(res.body.data.id);

      await request(app.getHttpServer())
        .put('/api/v1/fees')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ billerId: billerId.toString(), ...feeBody })
        .expect(200);

      return billerId;
    };

    electroOkBillerId = await createBillerWithFee(
      ids.billerCode('ELOK'),
      'ElectroCo Sync OK',
      'ELECTRICITY',
      BillerProtocol.REST_SYNC,
      { mode: 'MOCK', mockBehavior: 'SUCCESS' },
      { feeType: FeeType.FIXED, fixedAmount: '2.50' },
    );

    electroRejectBillerId = await createBillerWithFee(
      ids.billerCode('ELRJ'),
      'ElectroCo Sync Reject',
      'ELECTRICITY',
      BillerProtocol.REST_SYNC,
      { mode: 'MOCK', mockBehavior: 'REJECT' },
      { feeType: FeeType.FIXED, fixedAmount: '2.50' },
    );

    electroTimeoutBillerId = await createBillerWithFee(
      ids.billerCode('ELTO'),
      'ElectroCo Sync Timeout',
      'ELECTRICITY',
      BillerProtocol.REST_SYNC,
      { mode: 'MOCK', mockBehavior: 'TIMEOUT' },
      { feeType: FeeType.FIXED, fixedAmount: '2.50' },
    );

    netCoBillerId = await createBillerWithFee(
      ids.billerCode('NETB'),
      'NetCo Batch CSV',
      'INTERNET',
      BillerProtocol.BATCH_CSV,
      { mode: 'MOCK', mockBehavior: 'SUCCESS' },
      {
        feeType: FeeType.TIERED,
        tierThreshold: '200.00',
        tierLowFee: '2.00',
        tierHighFee: '4.00',
      },
    );

    secondBillerId = await createBillerWithFee(
      ids.billerCode('OTHR'),
      'Other Biller',
      'WATER',
      BillerProtocol.REST_SYNC,
      { mode: 'MOCK', mockBehavior: 'SUCCESS' },
      { feeType: FeeType.FIXED, fixedAmount: '2.50' },
    );
  });

  afterAll(async () => {
    if (app) {
      await app.close();
    }
    if (previousJwtSecret === undefined) {
      delete process.env.JWT_SECRET;
    } else {
      process.env.JWT_SECRET = previousJwtSecret;
    }
  });

  it('Hard Case #7 E2E: flags settlement rows marked PAID against FAILED and REFUNDED payments as CRITICAL_DISCREPANCY without altering payment state or balances, and supports full Support review workflow', async () => {
    // 1. Execute real refused payment via API (transitions SENT_TO_BILLER -> FAILED -> REFUNDED)
    const refusedRes = await request(app.getHttpServer())
      .post('/api/v1/payments')
      .set('Authorization', `Bearer ${customer1Token}`)
      .set('Idempotency-Key', ids.idempotencyKey('hc7-refused'))
      .send({
        billerId: electroRejectBillerId.toString(),
        billReference: 'MTR-HC7-1',
        billAmount: '350.00',
      })
      .expect(200);

    expect(refusedRes.body.data.status).toBe(PaymentStatus.REFUNDED);
    const refundedPaymentId = BigInt(refusedRes.body.data.id);
    const refundedPaymentRef = refusedRes.body.data.paymentReference as string;

    // 2. Also create a payment currently sitting in FAILED state (simulating UC-04 Exception 4a pending hold release)
    const refused2Res = await request(app.getHttpServer())
      .post('/api/v1/payments')
      .set('Authorization', `Bearer ${customer1Token}`)
      .set('Idempotency-Key', ids.idempotencyKey('hc7-failed'))
      .send({
        billerId: electroRejectBillerId.toString(),
        billReference: 'MTR-HC7-2',
        billAmount: '125.50',
      })
      .expect(200);

    const failedPaymentId = BigInt(refused2Res.body.data.id);
    const failedPaymentRef = refused2Res.body.data.paymentReference as string;
    await prisma.payment.update({
      where: { id: failedPaymentId },
      data: { status: PaymentStatus.FAILED },
    });

    const walletBefore = await request(app.getHttpServer())
      .get('/api/v1/wallets/me')
      .set('Authorization', `Bearer ${customer1Token}`)
      .expect(200);
    const journalsBefore = await prisma.journalTransaction.count({
      where: { paymentId: { in: [refundedPaymentId, failedPaymentId] } },
    });

    // 3. Ingest nightly settlement file listing BOTH payments as PAID
    hc7Csv = [
      'payment_reference,external_transaction_reference,bill_reference,amount,currency,status',
      `${failedPaymentRef},EC-HC7-FAILED,MTR-HC7-2,125.50,EGP,PAID`,
      `${refundedPaymentRef},EC-HC7-REFUNDED,MTR-HC7-1,350.00,EGP,PAID`,
    ].join('\n');
    hc7Checksum = sha256(hc7Csv);

    const ingestRes = await request(app.getHttpServer())
      .post('/api/v1/reconciliation/settlement-files')
      .set('Authorization', `Bearer ${supportToken}`)
      .send({
        billerId: electroRejectBillerId.toString(),
        fileName: `electroco-hc7-${todayUtc}.csv`,
        fileChecksum: hc7Checksum,
        businessDate: todayUtc,
        storageKey: `settlements/electroco/${ids.reference('HC7')}.csv`,
        csvContent: hc7Csv,
      })
      .expect(201);

    expect(ingestRes.body.success).toBe(true);
    expect(ingestRes.body.data.idempotentReplay).toBe(false);
    expect(ingestRes.body.data.settlementFile.status).toBe(
      SettlementFileStatus.PROCESSED,
    );
    expect(ingestRes.body.data.report.totalRecords).toBe(2);
    expect(ingestRes.body.data.report.matchedRecords).toBe(0);
    expect(ingestRes.body.data.report.discrepancyRecords).toBe(2);
    expect(ingestRes.body.data.report.status).toBe(
      ReconciliationReportStatus.GENERATED,
    );

    hc7ReportId = ingestRes.body.data.report.id as string;
    const settlementFileId = BigInt(ingestRes.body.data.settlementFile.id);

    const entries = ingestRes.body.data.entries as Array<{
      paymentId: string;
      billerStatus: string;
      internalStatus: PaymentStatus;
      billerAmount: string;
      internalAmount: string;
      matchResult: ReconciliationMatchResult;
      resolutionAction: string;
    }>;
    expect(entries).toHaveLength(2);
    expect(
      entries.find((e) => e.paymentId === failedPaymentId.toString()),
    ).toMatchObject({
      billerStatus: 'PAID',
      internalStatus: PaymentStatus.FAILED,
      billerAmount: '125.50',
      internalAmount: '125.50',
      matchResult: ReconciliationMatchResult.CRITICAL_DISCREPANCY,
      resolutionAction: 'SUPPORT_REVIEW_PAID_VS_FAILED_MISMATCH',
    });
    expect(
      entries.find((e) => e.paymentId === refundedPaymentId.toString()),
    ).toMatchObject({
      billerStatus: 'PAID',
      internalStatus: PaymentStatus.REFUNDED,
      billerAmount: '350.00',
      internalAmount: '350.00',
      matchResult: ReconciliationMatchResult.CRITICAL_DISCREPANCY,
      resolutionAction: 'SUPPORT_REVIEW_PAID_VS_FAILED_MISMATCH',
    });

    // 4. Verify neither payment was overwritten and zero extra ledger journals / refunds were created
    const reloadedFailed = await prisma.payment.findUniqueOrThrow({
      where: { id: failedPaymentId },
    });
    const reloadedRefunded = await prisma.payment.findUniqueOrThrow({
      where: { id: refundedPaymentId },
    });
    expect(reloadedFailed.status).toBe(PaymentStatus.FAILED);
    expect(reloadedRefunded.status).toBe(PaymentStatus.REFUNDED);

    const walletAfter = await request(app.getHttpServer())
      .get('/api/v1/wallets/me')
      .set('Authorization', `Bearer ${customer1Token}`)
      .expect(200);
    expect(walletAfter.body.data.availableBalance).toBe(
      walletBefore.body.data.availableBalance,
    );
    expect(walletAfter.body.data.heldBalance).toBe(
      walletBefore.body.data.heldBalance,
    );

    const journalsAfter = await prisma.journalTransaction.count({
      where: { paymentId: { in: [refundedPaymentId, failedPaymentId] } },
    });
    expect(journalsAfter).toBe(journalsBefore);

    // 5. Support reviews report, entries, discrepancy queue, and transitions status GENERATED -> IN_REVIEW -> RESOLVED
    const reportListRes = await request(app.getHttpServer())
      .get(
        `/api/v1/reconciliation/reports?billerId=${electroRejectBillerId.toString()}&hasDiscrepancies=true&reportDate=${todayUtc}`,
      )
      .set('Authorization', `Bearer ${supportToken}`)
      .expect(200);
    expect(
      reportListRes.body.data.some((r: { id: string }) => r.id === hc7ReportId),
    ).toBe(true);

    const reportDetailRes = await request(app.getHttpServer())
      .get(`/api/v1/reconciliation/reports/${hc7ReportId}`)
      .set('Authorization', `Bearer ${supportToken}`)
      .expect(200);
    expect(reportDetailRes.body.data.entries).toHaveLength(2);
    expect(reportDetailRes.body.data.summaryJson.totalBillerAmount).toBe(
      '475.50',
    );

    const entriesRes = await request(app.getHttpServer())
      .get(
        `/api/v1/reconciliation/reports/${hc7ReportId}/entries?onlyDiscrepancies=true`,
      )
      .set('Authorization', `Bearer ${supportToken}`)
      .expect(200);
    expect(entriesRes.body.data).toHaveLength(2);

    const discrepanciesRes = await request(app.getHttpServer())
      .get(
        `/api/v1/reconciliation/discrepancies?billerId=${electroRejectBillerId.toString()}&matchResult=CRITICAL_DISCREPANCY`,
      )
      .set('Authorization', `Bearer ${supportToken}`)
      .expect(200);
    expect(discrepanciesRes.body.data.length).toBeGreaterThanOrEqual(2);

    const inReviewRes = await request(app.getHttpServer())
      .patch(`/api/v1/reconciliation/reports/${hc7ReportId}/status`)
      .set('Authorization', `Bearer ${supportToken}`)
      .send({
        status: ReconciliationReportStatus.IN_REVIEW,
        rationale: 'Support reviewing Hard Case #7 PAID-vs-FAILED entries',
      })
      .expect(200);
    expect(inReviewRes.body.data.status).toBe(
      ReconciliationReportStatus.IN_REVIEW,
    );

    const resolvedRes = await request(app.getHttpServer())
      .patch(`/api/v1/reconciliation/reports/${hc7ReportId}/status`)
      .set('Authorization', `Bearer ${supportToken}`)
      .send({
        status: ReconciliationReportStatus.RESOLVED,
        rationale: 'Escalated to biller finance operations',
      })
      .expect(200);
    expect(resolvedRes.body.data.status).toBe(
      ReconciliationReportStatus.RESOLVED,
    );

    // Invalid backwards transition RESOLVED -> IN_REVIEW rejected with 409
    await request(app.getHttpServer())
      .patch(`/api/v1/reconciliation/reports/${hc7ReportId}/status`)
      .set('Authorization', `Bearer ${supportToken}`)
      .send({ status: ReconciliationReportStatus.IN_REVIEW })
      .expect(409);

    // 6. Verify immutable AuditLogs and transactional OutboxEvents committed atomically
    const fileAudits = await auditService.findByEntity(
      'SettlementFile',
      settlementFileId,
    );
    expect(fileAudits).toHaveLength(1);
    expect(fileAudits[0].action).toBe('SETTLEMENT_FILE_INGESTED');

    const reportAudits = await auditService.findByEntity(
      'ReconciliationReport',
      BigInt(hc7ReportId),
    );
    expect(reportAudits.map((a) => a.action)).toEqual(
      expect.arrayContaining([
        'RECONCILIATION_REPORT_GENERATED',
        'RECONCILIATION_REPORT_STATUS_UPDATED',
      ]),
    );

    const outboxRows = await prisma.outboxEvent.findMany({
      where: {
        aggregateType: 'ReconciliationReport',
        aggregateId: BigInt(hc7ReportId),
      },
    });
    expect(outboxRows.map((ev) => ev.eventType)).toEqual(
      expect.arrayContaining([
        RECONCILIATION_EVENT_TYPES.REPORT_GENERATED,
        RECONCILIATION_EVENT_TYPES.DISCREPANCY_DETECTED,
      ]),
    );
  });

  it('prevents duplicate file reprocessing (idempotentReplay=true) and rejects checksum reuse across billers (409)', async () => {
    const fileCountBefore = await prisma.settlementFile.count();
    const reportCountBefore = await prisma.reconciliationReport.count();
    const entryCountBefore = await prisma.reconciliationEntry.count();

    const replayRes = await request(app.getHttpServer())
      .post('/api/v1/reconciliation/settlement-files')
      .set('Authorization', `Bearer ${supportToken}`)
      .send({
        billerId: electroRejectBillerId.toString(),
        fileName: `electroco-hc7-${todayUtc}.csv`,
        fileChecksum: hc7Checksum,
        businessDate: todayUtc,
        storageKey: `settlements/electroco/${ids.reference('REPLAY')}.csv`,
        csvContent: hc7Csv,
      })
      .expect(200);

    expect(replayRes.body.data.idempotentReplay).toBe(true);
    expect(replayRes.body.data.report.id).toBe(hc7ReportId);
    expect(await prisma.settlementFile.count()).toBe(fileCountBefore);
    expect(await prisma.reconciliationReport.count()).toBe(reportCountBefore);
    expect(await prisma.reconciliationEntry.count()).toBe(entryCountBefore);

    // Same fileChecksum under a different biller must return 409 CONFLICT
    const crossBillerRes = await request(app.getHttpServer())
      .post('/api/v1/reconciliation/settlement-files')
      .set('Authorization', `Bearer ${supportToken}`)
      .send({
        billerId: secondBillerId.toString(),
        fileName: `other-biller-${todayUtc}.csv`,
        fileChecksum: hc7Checksum,
        businessDate: todayUtc,
        storageKey: `settlements/other/${ids.reference('CROSS')}.csv`,
        csvContent: hc7Csv,
      })
      .expect(409);
    expect(crossBillerRes.body.error.code).toBe(DomainErrorCode.CONFLICT);
  });

  it('resolves UNKNOWN payments via public Payment contract when explicitly confirmed PAID/FAILED, and NEVER auto-refunds UNKNOWN missing from settlement file', async () => {
    // Create 3 real UNKNOWN payments (funds locked in heldBalance)
    const createUnknown = async (suffix: string, billAmount: string) => {
      const res = await request(app.getHttpServer())
        .post('/api/v1/payments')
        .set('Authorization', `Bearer ${customer2Token}`)
        .set('Idempotency-Key', ids.idempotencyKey(`unk-${suffix}`))
        .send({
          billerId: electroTimeoutBillerId.toString(),
          billReference: `MTR-UNK-${suffix}`,
          billAmount,
        })
        .expect(202);
      expect(res.body.data.status).toBe(PaymentStatus.UNKNOWN);
      return {
        id: BigInt(res.body.data.id),
        ref: res.body.data.paymentReference as string,
      };
    };

    const unkPaid = await createUnknown('paid', '100.00'); // total = 102.50
    const unkFailed = await createUnknown('fail', '200.00'); // total = 202.50
    const unkMissing = await createUnknown('miss', '150.00'); // total = 152.50

    const walletBefore = await request(app.getHttpServer())
      .get('/api/v1/wallets/me')
      .set('Authorization', `Bearer ${customer2Token}`)
      .expect(200);
    // All three holds active: 102.50 + 202.50 + 152.50 = 457.50
    expect(walletBefore.body.data.heldBalance).toBe('457.50');

    // Settlement file includes unkPaid (PAID) and unkFailed (FAILED), but OMITS unkMissing!
    const csv = [
      'payment_reference,external_transaction_reference,amount,currency,status',
      `${unkPaid.ref},EC-LATE-PAID,100.00,EGP,PAID`,
      `${unkFailed.ref},EC-LATE-FAIL,200.00,EGP,FAILED`,
    ].join('\n');

    const res = await request(app.getHttpServer())
      .post('/api/v1/reconciliation/settlement-files')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        billerId: electroTimeoutBillerId.toString(),
        fileName: `electroco-unk-${todayUtc}.csv`,
        businessDate: todayUtc,
        storageKey: `settlements/electroco/${ids.reference('UNK')}.csv`,
        csvContent: csv,
      })
      .expect(201);

    expect(res.body.data.report.totalRecords).toBe(3);
    expect(res.body.data.report.matchedRecords).toBe(2);
    expect(res.body.data.report.discrepancyRecords).toBe(1);

    const entries = res.body.data.entries as Array<{
      paymentId: string;
      matchResult: ReconciliationMatchResult;
      resolutionAction: string;
    }>;

    expect(
      entries.find((e) => e.paymentId === unkPaid.id.toString()),
    ).toMatchObject({
      matchResult: ReconciliationMatchResult.RECONCILED_LATE,
      resolutionAction: 'PAYMENT_SETTLED_VIA_RECONCILIATION',
    });
    expect(
      entries.find((e) => e.paymentId === unkFailed.id.toString()),
    ).toMatchObject({
      matchResult: ReconciliationMatchResult.RECONCILED_REFUNDED,
      resolutionAction: 'PAYMENT_REFUNDED_VIA_RECONCILIATION',
    });
    expect(
      entries.find((e) => e.paymentId === unkMissing.id.toString()),
    ).toMatchObject({
      matchResult: ReconciliationMatchResult.MISSING_IN_BILLER,
      resolutionAction: 'AWAITING_BILLER_CONFIRMATION_NO_AUTO_REFUND',
    });

    // Verify real PostgreSQL payment states & state histories
    const pPaid = await prisma.payment.findUniqueOrThrow({
      where: { id: unkPaid.id },
      include: { stateHistory: { orderBy: { id: 'asc' } } },
    });
    expect(pPaid.status).toBe(PaymentStatus.COMPLETED);
    expect(pPaid.stateHistory.map((h) => h.toStatus)).toContain(
      PaymentStatus.COMPLETED,
    );

    const pFailed = await prisma.payment.findUniqueOrThrow({
      where: { id: unkFailed.id },
      include: { stateHistory: { orderBy: { id: 'asc' } } },
    });
    expect(pFailed.status).toBe(PaymentStatus.REFUNDED);
    expect(pFailed.stateHistory.map((h) => h.toStatus)).toEqual(
      expect.arrayContaining([PaymentStatus.FAILED, PaymentStatus.REFUNDED]),
    );

    // SAFETY INVARIANT: unkMissing MUST stay UNKNOWN with its 152.50 EGP STILL HELD!
    const pMissing = await prisma.payment.findUniqueOrThrow({
      where: { id: unkMissing.id },
    });
    expect(pMissing.status).toBe(PaymentStatus.UNKNOWN);

    const walletAfter = await request(app.getHttpServer())
      .get('/api/v1/wallets/me')
      .set('Authorization', `Bearer ${customer2Token}`)
      .expect(200);
    // 4000.00 - 102.50 (settled) - 152.50 (still held) = 3745.00 available, 152.50 held
    expect(walletAfter.body.data.heldBalance).toBe('152.50');
    expect(walletAfter.body.data.availableBalance).toBe('3745.00');
  });

  it('matches COMPLETED payments, classifies amount mismatch / duplicate rows / unexpected rows / unknown status / missing COMPLETED, and supports NetCo BATCH_CSV morning results', async () => {
    const createOk = async (suffix: string, billAmount: string) => {
      const res = await request(app.getHttpServer())
        .post('/api/v1/payments')
        .set('Authorization', `Bearer ${customer3Token}`)
        .set('Idempotency-Key', ids.idempotencyKey(`ok-${suffix}`))
        .send({
          billerId: electroOkBillerId.toString(),
          billReference: `MTR-OK-${suffix}`,
          billAmount,
        })
        .expect(200);
      expect(res.body.data.status).toBe(PaymentStatus.COMPLETED);
      return {
        id: BigInt(res.body.data.id),
        ref: res.body.data.paymentReference as string,
      };
    };

    const pMatch = await createOk('match', '100.00');
    const pAmtMismatch = await createOk('amt', '200.00');
    const pUnknownStatus = await createOk('unkst', '75.00');
    const pMissingCompleted = await createOk('miss', '50.00');

    const csv = [
      'payment_reference,external_transaction_reference,amount,currency,status',
      `${pMatch.ref},EC-M-1,100.00,EGP,PAID`,
      `${pMatch.ref},EC-M-1,100.00,EGP,PAID`,
      `${pAmtMismatch.ref},EC-M-2,200.05,EGP,PAID`,
      `${pUnknownStatus.ref},EC-M-3,75.00,EGP,PENDING_BANK_CLEARING`,
      `PAY-NOT-IN-PAYLINK,EC-UNEXP-99,60.00,EGP,PAID`,
    ].join('\n');

    const res = await request(app.getHttpServer())
      .post('/api/v1/reconciliation/settlement-files')
      .set('Authorization', `Bearer ${supportToken}`)
      .send({
        billerId: electroOkBillerId.toString(),
        fileName: `electroco-full-${todayUtc}.csv`,
        businessDate: todayUtc,
        storageKey: `settlements/electroco/${ids.reference('FULL')}.csv`,
        csvContent: csv,
      })
      .expect(201);

    expect(res.body.data.report.totalRecords).toBe(6);
    expect(res.body.data.report.matchedRecords).toBe(1);
    expect(res.body.data.report.discrepancyRecords).toBe(5);
    expect(res.body.data.report.summaryJson.breakdown).toMatchObject({
      reconciled: 1,
      duplicateRows: 1,
      amountMismatches: 1,
      unknownStatusRows: 1,
      unexpectedRecords: 1,
      missingInBiller: 1,
    });
    expect(
      (res.body.data.entries as Array<{ paymentId: string | null; matchResult: string }>).find(
        (e) => e.paymentId === pMissingCompleted.id.toString(),
      )?.matchResult,
    ).toBe(ReconciliationMatchResult.MISSING_IN_BILLER);

    // NetCo BATCH_CSV morning result CSV via NetCoSettlementParser -> NetCoAdapter.parseBatchResultCsv
    const netCoPay = await request(app.getHttpServer())
      .post('/api/v1/payments')
      .set('Authorization', `Bearer ${customer3Token}`)
      .set('Idempotency-Key', ids.idempotencyKey('netco-batch'))
      .send({
        billerId: netCoBillerId.toString(),
        billReference: '0223456789',
        billAmount: '250.00',
      })
      .expect(202);
    expect(netCoPay.body.data.status).toBe(PaymentStatus.SENT_TO_BILLER);

    const netCoCsv = [
      'payment_reference,bill_reference,amount,status,external_ref',
      `${netCoPay.body.data.paymentReference},0223456789,250.00,PAID,NC-BATCH-99`,
    ].join('\n');

    const netCoRecon = await request(app.getHttpServer())
      .post('/api/v1/reconciliation/settlement-files')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        billerId: netCoBillerId.toString(),
        fileName: `netco-result-${todayUtc}.csv`,
        businessDate: todayUtc,
        storageKey: `settlements/netco/${ids.reference('NC')}.csv`,
        csvContent: netCoCsv,
      })
      .expect(201);

    expect(netCoRecon.body.data.entries[0].matchResult).toBe(
      ReconciliationMatchResult.RECONCILED_LATE,
    );
    const settledNetCo = await prisma.payment.findUniqueOrThrow({
      where: { id: BigInt(netCoPay.body.data.id) },
    });
    expect(settledNetCo.status).toBe(PaymentStatus.COMPLETED);
  });

  it('rejects invalid files atomically without creating partial reports/entries and preserves ON DELETE RESTRICT', async () => {
    const fileCountBefore = await prisma.settlementFile.count();
    const reportCountBefore = await prisma.reconciliationReport.count();
    const entryCountBefore = await prisma.reconciliationEntry.count();

    // Valid row 1 + corrupt row 2 (bad amount) -> atomic rejection, zero DB writes
    await request(app.getHttpServer())
      .post('/api/v1/reconciliation/settlement-files')
      .set('Authorization', `Bearer ${supportToken}`)
      .send({
        billerId: secondBillerId.toString(),
        fileName: 'corrupt.csv',
        businessDate: todayUtc,
        storageKey: `settlements/other/${ids.reference('BAD1')}.csv`,
        csvContent:
          'payment_reference,amount,status\nPAY-VALID,100.00,PAID\nPAY-BAD,abc,PAID',
      })
      .expect(400);

    // Non-EGP currency rejected
    await request(app.getHttpServer())
      .post('/api/v1/reconciliation/settlement-files')
      .set('Authorization', `Bearer ${supportToken}`)
      .send({
        billerId: secondBillerId.toString(),
        fileName: 'usd.csv',
        businessDate: todayUtc,
        storageKey: `settlements/other/${ids.reference('USD')}.csv`,
        csvContent: 'payment_reference,amount,currency,status\nPAY-1,100.00,USD,PAID',
      })
      .expect(400);

    // Path-traversal storageKey rejected
    await request(app.getHttpServer())
      .post('/api/v1/reconciliation/settlement-files')
      .set('Authorization', `Bearer ${supportToken}`)
      .send({
        billerId: secondBillerId.toString(),
        fileName: 'valid.csv',
        businessDate: todayUtc,
        storageKey: '../../etc/passwd',
        csvContent: 'payment_reference,amount,status\nPAY-1,100.00,PAID',
      })
      .expect(400);

    expect(await prisma.settlementFile.count()).toBe(fileCountBefore);
    expect(await prisma.reconciliationReport.count()).toBe(reportCountBefore);
    expect(await prisma.reconciliationEntry.count()).toBe(entryCountBefore);

    // Verify ON DELETE RESTRICT prevents cascading deletion of reconciliation_reports
    await expect(
      prisma.$executeRaw(
        Prisma.sql`DELETE FROM "reconciliation_reports" WHERE "id" = ${BigInt(hc7ReportId)}`,
      ),
    ).rejects.toThrow(/foreign key constraint|violates/i);
  });

  it('enforces strict RBAC (401 unauthenticated, 403 CUSTOMER & AGENT, 200 SUPPORT & ADMIN) across all reconciliation routes', async () => {
    const routes: Array<{ method: 'get' | 'post' | 'patch'; path: string }> = [
      { method: 'get', path: '/api/v1/reconciliation/reports' },
      { method: 'get', path: '/api/v1/reconciliation/discrepancies' },
      { method: 'get', path: `/api/v1/reconciliation/reports/${hc7ReportId}` },
      {
        method: 'get',
        path: `/api/v1/reconciliation/reports/${hc7ReportId}/entries`,
      },
      { method: 'post', path: '/api/v1/reconciliation/settlement-files' },
      {
        method: 'patch',
        path: `/api/v1/reconciliation/reports/${hc7ReportId}/status`,
      },
    ];

    for (const route of routes) {
      const server = app.getHttpServer();
      await request(server)[route.method](route.path).expect(401);

      await request(server)[route.method](route.path)
        .set('Authorization', `Bearer ${customer1Token}`)
        .expect(403);

      await request(server)[route.method](route.path)
        .set('Authorization', `Bearer ${agentToken}`)
        .expect(403);
    }

    await request(app.getHttpServer())
      .get('/api/v1/reconciliation/reports')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    await request(app.getHttpServer())
      .get('/api/v1/reconciliation/discrepancies')
      .set('Authorization', `Bearer ${supportToken}`)
      .expect(200);
  });

  it('ReconciliationEventConsumer ingests reconciliation.settlement_file.received events idempotently against PostgreSQL', async () => {
    const eventCsv = [
      'payment_reference,external_transaction_reference,amount,currency,status',
      `PAY-EVT-${ids.reference('X')},EC-EVT-1,55.00,EGP,PAID`,
    ].join('\n');

    const eventPayload = {
      eventId: ids.reference('EVT'),
      eventType: RECONCILIATION_EVENT_TYPES.SETTLEMENT_FILE_RECEIVED,
      occurredAt: new Date().toISOString(),
      billerId: secondBillerId.toString(),
      fileName: `event-settlement-${todayUtc}.csv`,
      businessDate: todayUtc,
      storageKey: `settlements/events/${ids.reference('EVFILE')}.csv`,
      csvContent: eventCsv,
    } as const;

    const first =
      await eventConsumer.handleSettlementFileReceived(eventPayload);
    expect(first.idempotentReplay).toBe(false);
    expect(first.report.discrepancyRecords).toBe(1);

    // At-least-once broker redelivery produces idempotent replay with zero duplicates
    const redelivered =
      await eventConsumer.handleSettlementFileReceived(eventPayload);
    expect(redelivered.idempotentReplay).toBe(true);
    expect(redelivered.report.id).toBe(first.report.id);
  });

  it('rolls back ReconciliationReport and ReconciliationEntry rows atomically in PostgreSQL on mid-transaction failure', async () => {
    const fileName = `rollback-${ids.reference('RB')}.csv`;
    const fileChecksum = sha256(fileName);

    await expect(
      prisma.runInTransaction(async (tx) => {
        const file = await tx.settlementFile.create({
          data: {
            billerId: secondBillerId,
            fileName,
            fileChecksum,
            businessDate: new Date(`${todayUtc}T00:00:00.000Z`),
            storageKey: `settlements/other/${fileName}`,
            status: SettlementFileStatus.PROCESSED,
            recordCount: 1,
          },
        });
        const report = await tx.reconciliationReport.create({
          data: {
            settlementFileId: file.id,
            reportDate: new Date(`${todayUtc}T00:00:00.000Z`),
            totalRecords: 1,
            matchedRecords: 0,
            discrepancyRecords: 1,
            status: ReconciliationReportStatus.GENERATED,
            summaryJson: { currency: 'EGP' },
          },
        });
        await tx.reconciliationEntry.create({
          data: {
            reconciliationReportId: report.id,
            paymentId: null,
            billerTransactionRef: 'RB-REF-1',
            billerStatus: 'PAID',
            internalStatus: null,
            billerAmount: new Prisma.Decimal('100.00'),
            internalAmount: null,
            matchResult: ReconciliationMatchResult.CRITICAL_DISCREPANCY,
            resolutionAction: 'ROLLBACK_CHECK',
          },
        });
        throw new Error('Simulated atomic rollback verification');
      }),
    ).rejects.toThrow('Simulated atomic rollback verification');

    const persistedFile = await prisma.settlementFile.findUnique({
      where: { fileChecksum },
    });
    expect(persistedFile).toBeNull();
  });
});
