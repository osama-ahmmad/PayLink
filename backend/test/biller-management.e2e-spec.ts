import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { configureApp } from '../src/app.setup.js';
import {
  AccountStatus,
  BillInquiryStatus,
  BillerProtocol,
  BillerStatus,
  KycStatus,
  UserRole,
  VerificationTier,
} from '../src/common/enums/domain.enums.js';
import { sumMoneyAmounts } from '../src/common/utils/serialization.util.js';
import { BillInquiriesService } from '../src/modules/biller-management/bill-inquiries/bill-inquiries.service.js';
import { hashPassword } from '../src/modules/identity-administration/users/utils/password-hasher.util.js';
import { FeesService } from '../src/modules/wallet-financial/fees/fees.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';

describe('Biller Management & Bill Inquiry (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let billInquiriesService: BillInquiriesService;

  const previousJwtSecret = process.env.JWT_SECRET;
  const runSuffix = String(Date.now()).slice(-7);
  const createdUserIds: bigint[] = [];
  const createdBillerIds: bigint[] = [];
  const createdInquiryIds: bigint[] = [];

  const adminPhone = `018${runSuffix}1`;
  const supportPhone = `018${runSuffix}2`;
  const customerAPhone = `018${runSuffix}3`;
  const customerBPhone = `018${runSuffix}4`;
  const agentPhone = `018${runSuffix}5`;
  const password = 'PayLinkTest!2026';

  let adminToken: string;
  let supportToken: string;
  let customerAId: bigint;
  let customerAToken: string;
  let customerBToken: string;
  let agentToken: string;

  let electroCoId: string;
  let electroCoCode: string;
  let aquaCoId: string;
  let timeoutBillerId: string;
  let inquiryAId: string;
  let inquiryAReference: string;

  beforeAll(async () => {
    process.env.JWT_SECRET =
      'paylink_biller_e2e_test_secret_minimum_32_characters_long';

    // Deterministic FeesService test double (Group 3 FeesModule is not yet merged on main).
    const mockFeesService = {
      calculateFeeBreakdown: async (
        _billerId: bigint,
        billAmount: string,
        isAgentAssisted: boolean,
      ) => ({
        billAmount,
        serviceFee: '2.50',
        agentCommission: isAgentAssisted ? '1.00' : '0.00',
        totalAmount: sumMoneyAmounts(billAmount, '2.50'),
        promoApplied: false,
      }),
    };

    const moduleFixture = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(FeesService)
      .useValue(mockFeesService)
      .compile();

    app = moduleFixture.createNestApplication();
    configureApp(app);
    prisma = app.get(PrismaService);
    billInquiriesService = app.get(BillInquiriesService);
    await app.init();

    const passwordHash = await hashPassword(password);

    const seedUser = async (
      phoneNumber: string,
      email: string,
      fullName: string,
      role: UserRole,
    ) => {
      const user = await prisma.user.create({
        data: {
          phoneNumber,
          email,
          fullName,
          passwordHash,
          role,
          verificationTier: VerificationTier.BASIC,
          status: AccountStatus.ACTIVE,
          kycStatus: KycStatus.UNVERIFIED,
        },
      });
      createdUserIds.push(user.id);
      return user;
    };

    await seedUser(
      adminPhone,
      `biller.admin.${runSuffix}@paylink.test`,
      'E2E Biller Admin',
      UserRole.ADMIN,
    );
    await seedUser(
      supportPhone,
      `biller.support.${runSuffix}@paylink.test`,
      'E2E Biller Support',
      UserRole.SUPPORT,
    );
    const customerA = await seedUser(
      customerAPhone,
      `biller.custa.${runSuffix}@paylink.test`,
      'E2E Customer A',
      UserRole.CUSTOMER,
    );
    customerAId = customerA.id;
    await seedUser(
      customerBPhone,
      `biller.custb.${runSuffix}@paylink.test`,
      'E2E Customer B',
      UserRole.CUSTOMER,
    );
    await seedUser(
      agentPhone,
      `biller.agent.${runSuffix}@paylink.test`,
      'E2E Retail Agent',
      UserRole.AGENT,
    );

    const login = async (phoneNumber: string): Promise<string> => {
      const res = await request(app.getHttpServer())
        .post('/api/v1/auth/login')
        .send({ phoneNumber, password })
        .expect(200);
      return res.body.data.accessToken as string;
    };

    adminToken = await login(adminPhone);
    supportToken = await login(supportPhone);
    customerAToken = await login(customerAPhone);
    customerBToken = await login(customerBPhone);
    agentToken = await login(agentPhone);
  });

  afterAll(async () => {
    if (prisma) {
      if (createdBillerIds.length > 0) {
        await prisma.billInquiry.deleteMany({
          where: { billerId: { in: createdBillerIds } },
        });
        await prisma.billerServiceSchema.deleteMany({
          where: { billerId: { in: createdBillerIds } },
        });
        await prisma.biller.deleteMany({
          where: { id: { in: createdBillerIds } },
        });
      }
      if (createdInquiryIds.length > 0) {
        await prisma.billInquiry.deleteMany({
          where: { id: { in: createdInquiryIds } },
        });
      }
      if (createdUserIds.length > 0) {
        await prisma.auditLog.deleteMany({
          where: { actorUserId: { in: createdUserIds } },
        });
        await prisma.user.deleteMany({
          where: { id: { in: createdUserIds } },
        });
      }
    }

    await app?.close();

    if (previousJwtSecret === undefined) {
      delete process.env.JWT_SECRET;
    } else {
      process.env.JWT_SECRET = previousJwtSecret;
    }
  });

  it('rejects unauthenticated access to biller catalog with 401', async () => {
    const res = await request(app.getHttpServer())
      .get('/api/v1/billers')
      .expect(401);

    expect(res.body.success).toBe(false);
    expect(res.body.error.code).toBe('UNAUTHORIZED');
  });

  it('allows ADMIN to create billers with service schemas and rejects non-admin creation with 403', async () => {
    electroCoCode = `ELEC_${runSuffix}`;

    await request(app.getHttpServer())
      .post('/api/v1/billers')
      .set('Authorization', `Bearer ${customerAToken}`)
      .send({
        code: electroCoCode,
        name: 'Unauthorized Biller',
        category: 'Electricity',
        protocol: BillerProtocol.REST_SYNC,
        endpointConfig: { mode: 'MOCK' },
        serviceSchemas: [
          {
            fieldName: 'meter_number',
            fieldLabel: 'Meter Number',
            fieldType: 'string',
            isRequired: true,
          },
        ],
      })
      .expect(403);

    const createElectro = await request(app.getHttpServer())
      .post('/api/v1/billers')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        code: electroCoCode.toLowerCase(),
        name: 'ElectroCo Electricity',
        category: 'Electricity',
        protocol: BillerProtocol.REST_SYNC,
        endpointConfig: {
          mode: 'MOCK',
          mockOutstandingAmount: '350.00',
          timeoutMs: 10000,
          apiKey: 'local-test-secret',
        },
        serviceSchemas: [
          {
            fieldName: 'meter_number',
            fieldLabel: 'Electricity Meter Number',
            fieldType: 'string',
            isRequired: true,
            validationRegex: '^[0-9]{8,12}$',
          },
        ],
      })
      .expect(201);

    expect(createElectro.body.success).toBe(true);
    expect(createElectro.body.data.code).toBe(electroCoCode);
    expect(typeof createElectro.body.data.id).toBe('string');
    expect(createElectro.body.data.endpointConfig.apiKey).toBe('[REDACTED]');
    expect(createElectro.body.data.serviceSchemas).toHaveLength(1);
    electroCoId = createElectro.body.data.id as string;
    createdBillerIds.push(BigInt(electroCoId));

    // Duplicate biller code -> 409 CONFLICT
    const dup = await request(app.getHttpServer())
      .post('/api/v1/billers')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        code: electroCoCode,
        name: 'Duplicate ElectroCo',
        category: 'Electricity',
        protocol: BillerProtocol.REST_SYNC,
        endpointConfig: { mode: 'MOCK' },
        serviceSchemas: [
          {
            fieldName: 'meter_number',
            fieldLabel: 'Meter',
            fieldType: 'string',
            isRequired: true,
          },
        ],
      })
      .expect(409);
    expect(dup.body.error.code).toBe('CONFLICT');

    // Create AquaCo SOAP biller + deterministic timeout test biller
    const createAqua = await request(app.getHttpServer())
      .post('/api/v1/billers')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        code: `AQUA_${runSuffix}`,
        name: 'AquaCo Water',
        category: 'Water',
        protocol: BillerProtocol.SOAP_XML,
        endpointConfig: {
          mode: 'MOCK',
          mockOutstandingAmount: '120.00',
          timeoutMs: 10000,
        },
        serviceSchemas: [
          {
            fieldName: 'account_number',
            fieldLabel: 'Water Account Number',
            fieldType: 'string',
            isRequired: true,
            validationRegex: '^WTR-[0-9]{6}$',
          },
        ],
      })
      .expect(201);
    aquaCoId = createAqua.body.data.id as string;
    createdBillerIds.push(BigInt(aquaCoId));

    const createTimeout = await request(app.getHttpServer())
      .post('/api/v1/billers')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        code: `TMO_${runSuffix}`,
        name: 'Timeout Simulation Biller',
        category: 'Electricity',
        protocol: BillerProtocol.REST_SYNC,
        endpointConfig: {
          mode: 'MOCK',
          mockBehavior: 'TIMEOUT',
          timeoutMs: 10000,
        },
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
    timeoutBillerId = createTimeout.body.data.id as string;
    createdBillerIds.push(BigInt(timeoutBillerId));
  });

  it('serves active biller catalog and service schemas to customers without exposing endpointConfig', async () => {
    const listRes = await request(app.getHttpServer())
      .get(`/api/v1/billers?search=${electroCoCode}`)
      .set('Authorization', `Bearer ${customerAToken}`)
      .expect(200);

    expect(listRes.body.success).toBe(true);
    expect(listRes.body.meta.totalItems).toBeGreaterThanOrEqual(1);
    const found = listRes.body.data.find(
      (item: { id: string }) => item.id === electroCoId,
    );
    expect(found).toBeDefined();
    expect(found.endpointConfig).toBeUndefined();

    // Non-admin cannot query DISABLED billers
    await request(app.getHttpServer())
      .get('/api/v1/billers?status=DISABLED')
      .set('Authorization', `Bearer ${customerAToken}`)
      .expect(403);

    // Inspect schemas
    const schemasRes = await request(app.getHttpServer())
      .get(`/api/v1/billers/${electroCoId}/schemas`)
      .set('Authorization', `Bearer ${customerAToken}`)
      .expect(200);

    expect(schemasRes.body.data).toHaveLength(1);
    expect(schemasRes.body.data[0].fieldName).toBe('meter_number');
  });

  it('executes bill inquiries linked to the correct Biller, enforces schema validation, and supports multiple inquiries per Biller (APR-07)', async () => {
    // Missing required schema parameter -> 400 VALIDATION_ERROR
    const invalidSchemaRes = await request(app.getHttpServer())
      .post('/api/v1/bill-inquiries')
      .set('Authorization', `Bearer ${customerAToken}`)
      .send({
        billerId: electroCoId,
        billReference: '1234567890',
        parameters: { meter_number: 'INVALID' },
      })
      .expect(400);
    expect(invalidSchemaRes.body.error.code).toBe('VALIDATION_ERROR');

    // Missing biller -> 404 RESOURCE_NOT_FOUND
    await request(app.getHttpServer())
      .post('/api/v1/bill-inquiries')
      .set('Authorization', `Bearer ${customerAToken}`)
      .send({
        billerId: '999999999',
        billReference: '1234567890',
        parameters: { meter_number: '1234567890' },
      })
      .expect(404);

    // Customer A executes ElectroCo inquiry -> 201 Created
    const inq1 = await request(app.getHttpServer())
      .post('/api/v1/bill-inquiries')
      .set('Authorization', `Bearer ${customerAToken}`)
      .send({
        billerId: electroCoId,
        billReference: '1234567890',
        parameters: { meter_number: '1234567890' },
      })
      .expect(201);

    expect(inq1.body.success).toBe(true);
    expect(inq1.body.data.billerId).toBe(electroCoId);
    expect(inq1.body.data.biller.code).toBe(electroCoCode);
    expect(inq1.body.data.outstandingAmount).toBe('350.00');
    expect(inq1.body.data.feeAmount).toBe('2.50');
    expect(inq1.body.data.totalDue).toBe('352.50');
    expect(inq1.body.data.status).toBe(BillInquiryStatus.ACTIVE);
    inquiryAId = inq1.body.data.id as string;
    inquiryAReference = inq1.body.data.inquiryReference as string;
    createdInquiryIds.push(BigInt(inquiryAId));

    // Agent executes a second inquiry for the same Biller -> confirms 1:N Biller -> BillInquiry cardinality
    const inq2 = await request(app.getHttpServer())
      .post('/api/v1/bill-inquiries')
      .set('Authorization', `Bearer ${agentToken}`)
      .send({
        billerId: electroCoId,
        billReference: '9876543210',
        parameters: { meter_number: '9876543210' },
      })
      .expect(201);
    expect(inq2.body.data.billerId).toBe(electroCoId);
    createdInquiryIds.push(BigInt(inq2.body.data.id as string));

    // AquaCo SOAP inquiry
    const inqAqua = await request(app.getHttpServer())
      .post('/api/v1/bill-inquiries')
      .set('Authorization', `Bearer ${customerAToken}`)
      .send({
        billerId: aquaCoId,
        billReference: 'WTR-123456',
        parameters: { account_number: 'WTR-123456' },
      })
      .expect(201);
    expect(inqAqua.body.data.billerId).toBe(aquaCoId);
    expect(inqAqua.body.data.outstandingAmount).toBe('120.00');
    expect(inqAqua.body.data.totalDue).toBe('122.50');
    createdInquiryIds.push(BigInt(inqAqua.body.data.id as string));
  });

  it('denies cross-user inquiry access (403) while permitting owner and SUPPORT/ADMIN access', async () => {
    await request(app.getHttpServer())
      .get(`/api/v1/bill-inquiries/${inquiryAId}`)
      .set('Authorization', `Bearer ${customerBToken}`)
      .expect(403);

    await request(app.getHttpServer())
      .get(`/api/v1/bill-inquiries/reference/${inquiryAReference}`)
      .set('Authorization', `Bearer ${customerBToken}`)
      .expect(403);

    const ownerRead = await request(app.getHttpServer())
      .get(`/api/v1/bill-inquiries/${inquiryAId}`)
      .set('Authorization', `Bearer ${customerAToken}`)
      .expect(200);
    expect(ownerRead.body.data.id).toBe(inquiryAId);

    const supportRead = await request(app.getHttpServer())
      .get(`/api/v1/bill-inquiries/reference/${inquiryAReference}`)
      .set('Authorization', `Bearer ${supportToken}`)
      .expect(200);
    expect(supportRead.body.data.inquiryReference).toBe(inquiryAReference);

    const myInquiries = await request(app.getHttpServer())
      .get('/api/v1/bill-inquiries/me')
      .set('Authorization', `Bearer ${customerAToken}`)
      .expect(200);
    expect(myInquiries.body.data.length).toBeGreaterThanOrEqual(2);
  });

  it('handles deterministic provider timeout (504 BILLER_TIMEOUT) and records FAILED inquiry linked to Biller', async () => {
    const res = await request(app.getHttpServer())
      .post('/api/v1/bill-inquiries')
      .set('Authorization', `Bearer ${customerAToken}`)
      .send({
        billerId: timeoutBillerId,
        billReference: '12345678',
        parameters: { meter_number: '12345678' },
      })
      .expect(504);

    expect(res.body.success).toBe(false);
    expect(res.body.error.code).toBe('BILLER_TIMEOUT');

    const failedRecord = await prisma.billInquiry.findFirst({
      where: {
        billerId: BigInt(timeoutBillerId),
        status: BillInquiryStatus.FAILED,
      },
    });
    expect(failedRecord).not.toBeNull();
    expect(failedRecord?.billerId).toBe(BigInt(timeoutBillerId));
  });

  it('disables a biller immediately rejecting inquiries (422 BILLER_DISABLED) and verifies Payment contract consumption', async () => {
    // Validate and consume Customer A's inquiry via Payment Processing public contract
    const paymentCtx = await billInquiriesService.validateInquiryForPayment(
      BigInt(inquiryAId),
      customerAId,
      BigInt(electroCoId),
    );
    expect(paymentCtx.billerId).toBe(BigInt(electroCoId));
    expect(paymentCtx.totalDue).toBe('352.50');

    await billInquiriesService.markInquiryConsumed(BigInt(inquiryAId));
    await expect(
      billInquiriesService.markInquiryConsumed(BigInt(inquiryAId)),
    ).rejects.toMatchObject({ code: 'INVALID_STATE_TRANSITION' });

    // Disable ElectroCo
    const disabledRes = await request(app.getHttpServer())
      .patch(`/api/v1/billers/${electroCoId}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        status: BillerStatus.DISABLED,
        rationale: 'Scheduled maintenance window',
      })
      .expect(200);
    expect(disabledRes.body.data.status).toBe(BillerStatus.DISABLED);

    // Inquiries against disabled biller immediately rejected with 422 BILLER_DISABLED
    const rejectedInq = await request(app.getHttpServer())
      .post('/api/v1/bill-inquiries')
      .set('Authorization', `Bearer ${customerAToken}`)
      .send({
        billerId: electroCoId,
        billReference: '1234567890',
        parameters: { meter_number: '1234567890' },
      })
      .expect(422);
    expect(rejectedInq.body.error.code).toBe('BILLER_DISABLED');

    // Reactivate ElectroCo
    const reactivated = await request(app.getHttpServer())
      .patch(`/api/v1/billers/${electroCoId}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        status: BillerStatus.ACTIVE,
        rationale: 'Maintenance completed',
      })
      .expect(200);
    expect(reactivated.body.data.status).toBe(BillerStatus.ACTIVE);
  });
});
