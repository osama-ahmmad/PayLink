import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  AccountStatus,
  ActorType,
  ApprovalStatus,
  BalanceBucket,
  BillerCancellationStatus,
  BillerProtocol,
  BillerStatus,
  BillInquiryStatus,
  CallbackProcessingStatus,
  DisputeStatus,
  EntrySide,
  FeeType,
  JournalStatus,
  JournalTransactionType,
  KycStatus,
  KycSubmissionStatus,
  LedgerAccountType,
  PaymentStatus,
  ReconciliationMatchResult,
  ReconciliationReportStatus,
  RefundStatus,
  SettlementFileStatus,
  UserRole,
  VerificationTier,
  WalletFundingStatus,
  WalletFundingType,
} from '../enums/domain.enums.js';
import {
  ApiErrorDetailModel,
  ApiErrorResponseModel,
  PaginationMetaResponseModel,
} from './api-envelope.dto.js';

const BIGINT_ID_PROP = {
  type: 'string',
  pattern: '^[1-9]\\d*$',
  example: '101',
} as const;

const MONEY_PROP = {
  type: 'string',
  pattern: '^\\d+(\\.\\d{1,2})?$',
  example: '350.00',
} as const;

const TIMESTAMP_PROP = {
  type: 'string',
  format: 'date-time',
  example: '2026-12-17T00:00:00.000Z',
} as const;

/* =========================================================================
 * Infrastructure Health Responses
 * ========================================================================= */

export class DatabaseHealthOkResponseModel {
  @ApiProperty({ example: 'ok', enum: ['ok'] })
  status!: 'ok';

  @ApiProperty({ example: 'up', enum: ['up'] })
  database!: 'up';
}

export class DatabaseHealthErrorResponseModel {
  @ApiProperty({ example: 'error', enum: ['error'] })
  status!: 'error';

  @ApiProperty({ example: 'down', enum: ['down'] })
  database!: 'down';
}

/* =========================================================================
 * Group 1 — Identity & Administration Responses
 * ========================================================================= */

export class UserProfileResponseModel {
  @ApiProperty(BIGINT_ID_PROP)
  id!: string;

  @ApiProperty({ example: '01012345678' })
  phoneNumber!: string;

  @ApiProperty({ type: 'string', nullable: true, example: 'user@paylink.eg' })
  email!: string | null;

  @ApiProperty({ example: 'Amira Hassan' })
  fullName!: string;

  @ApiProperty({ enum: UserRole, enumName: 'UserRole', example: UserRole.CUSTOMER })
  role!: UserRole;

  @ApiProperty({
    enum: VerificationTier,
    enumName: 'VerificationTier',
    example: VerificationTier.BASIC,
  })
  verificationTier!: VerificationTier;

  @ApiProperty({
    enum: AccountStatus,
    enumName: 'AccountStatus',
    example: AccountStatus.ACTIVE,
  })
  status!: AccountStatus;

  @ApiProperty({
    enum: KycStatus,
    enumName: 'KycStatus',
    example: KycStatus.UNVERIFIED,
  })
  kycStatus!: KycStatus;

  @ApiProperty({ ...TIMESTAMP_PROP, nullable: true, example: null })
  velocityBlockedUntil!: string | null;

  @ApiProperty({ ...TIMESTAMP_PROP, nullable: true, example: null })
  deletedAt!: string | null;

  @ApiProperty({ ...BIGINT_ID_PROP, nullable: true, example: '201' })
  walletId!: string | null;

  @ApiProperty(TIMESTAMP_PROP)
  createdAt!: string;

  @ApiProperty(TIMESTAMP_PROP)
  updatedAt!: string;
}

export class AuthLoginResultResponseModel {
  @ApiProperty({
    description: 'Signed HS256 JWT access token',
    example: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.payload.signature',
  })
  accessToken!: string;

  @ApiProperty({ example: 'Bearer', enum: ['Bearer'] })
  tokenType!: 'Bearer';

  @ApiProperty({
    description: 'Access token lifetime in seconds',
    example: 3600,
  })
  expiresIn!: number;

  @ApiProperty({ type: () => UserProfileResponseModel })
  user!: UserProfileResponseModel;
}

export class KycSubmissionResponseModel {
  @ApiProperty(BIGINT_ID_PROP)
  id!: string;

  @ApiProperty(BIGINT_ID_PROP)
  userId!: string;

  @ApiProperty({ ...BIGINT_ID_PROP, nullable: true, example: null })
  reviewedByUserId!: string | null;

  @ApiProperty({ example: 'NATIONAL_ID' })
  documentType!: string;

  @ApiProperty({ example: 'EG-NID-29801010101234' })
  documentReference!: string;

  @ApiProperty({
    enum: KycSubmissionStatus,
    enumName: 'KycSubmissionStatus',
    example: KycSubmissionStatus.PENDING,
  })
  status!: KycSubmissionStatus;

  @ApiProperty({ type: 'string', nullable: true, example: null })
  reviewNote!: string | null;

  @ApiProperty(TIMESTAMP_PROP)
  submittedAt!: string;

  @ApiProperty({ ...TIMESTAMP_PROP, nullable: true, example: null })
  reviewedAt!: string | null;

  @ApiProperty(TIMESTAMP_PROP)
  createdAt!: string;

  @ApiProperty(TIMESTAMP_PROP)
  updatedAt!: string;
}

export class TierLimitPolicyResponseModel {
  @ApiProperty({
    enum: VerificationTier,
    enumName: 'VerificationTier',
    example: VerificationTier.BASIC,
  })
  verificationTier!: VerificationTier;

  @ApiProperty({ ...MONEY_PROP, example: '5000.00' })
  dailyPaymentLimit!: string;

  @ApiProperty({ ...MONEY_PROP, example: '5.00' })
  minSinglePayment!: string;

  @ApiProperty({ ...MONEY_PROP, example: '10000.00' })
  maxSinglePayment!: string;
}

/* =========================================================================
 * Group 2 — Biller Management & Bill Inquiries Responses
 * ========================================================================= */

export class BillerServiceSchemaResponseModel {
  @ApiProperty(BIGINT_ID_PROP)
  id!: string;

  @ApiProperty(BIGINT_ID_PROP)
  billerId!: string;

  @ApiProperty({ example: 'meter_number' })
  fieldName!: string;

  @ApiProperty({ example: 'Electricity Meter Number' })
  fieldLabel!: string;

  @ApiProperty({ example: 'STRING' })
  fieldType!: string;

  @ApiProperty({ example: true })
  isRequired!: boolean;

  @ApiProperty({ type: 'string', nullable: true, example: '^[0-9]{10,14}$' })
  validationRegex!: string | null;

  @ApiProperty(TIMESTAMP_PROP)
  createdAt!: string;

  @ApiProperty(TIMESTAMP_PROP)
  updatedAt!: string;
}

export class BillerCatalogResponseModel {
  @ApiProperty(BIGINT_ID_PROP)
  id!: string;

  @ApiProperty({ example: 'ELECTROCO' })
  code!: string;

  @ApiProperty({ example: 'ElectroCo Electricity' })
  name!: string;

  @ApiProperty({ example: 'ELECTRICITY' })
  category!: string;

  @ApiProperty({
    enum: BillerProtocol,
    enumName: 'BillerProtocol',
    example: BillerProtocol.REST_SYNC,
  })
  protocol!: BillerProtocol;

  @ApiProperty({
    enum: BillerStatus,
    enumName: 'BillerStatus',
    example: BillerStatus.ACTIVE,
  })
  status!: BillerStatus;

  @ApiProperty({ type: () => [BillerServiceSchemaResponseModel] })
  serviceSchemas!: BillerServiceSchemaResponseModel[];

  @ApiProperty(TIMESTAMP_PROP)
  createdAt!: string;

  @ApiProperty(TIMESTAMP_PROP)
  updatedAt!: string;
}

export class BillerAdminResponseModel extends BillerCatalogResponseModel {
  @ApiProperty({
    type: 'object',
    additionalProperties: true,
    description: 'Sanitized integration configuration (secret-like keys redacted)',
    example: { mode: 'HTTP', baseUrl: 'http://mock-electroco:4001', timeoutMs: 10000 },
  })
  endpointConfig!: Record<string, unknown>;
}

export class BillInquiryBillerSummaryResponseModel {
  @ApiProperty(BIGINT_ID_PROP)
  id!: string;

  @ApiProperty({ example: 'ELECTROCO' })
  code!: string;

  @ApiProperty({ example: 'ElectroCo Electricity' })
  name!: string;

  @ApiProperty({ example: 'ELECTRICITY' })
  category!: string;

  @ApiProperty({
    enum: BillerProtocol,
    enumName: 'BillerProtocol',
    example: BillerProtocol.REST_SYNC,
  })
  protocol!: BillerProtocol;

  @ApiProperty({
    enum: BillerStatus,
    enumName: 'BillerStatus',
    example: BillerStatus.ACTIVE,
  })
  status!: BillerStatus;
}

export class BillInquiryResponseModel {
  @ApiProperty(BIGINT_ID_PROP)
  id!: string;

  @ApiProperty(BIGINT_ID_PROP)
  billerId!: string;

  @ApiProperty(BIGINT_ID_PROP)
  requestedByUserId!: string;

  @ApiProperty({ example: 'INQ-20261217-0001' })
  inquiryReference!: string;

  @ApiProperty({ example: '123456789012' })
  billReference!: string;

  @ApiProperty({
    type: 'object',
    additionalProperties: true,
    example: { subscriberName: 'Amira Hassan', billingCycle: '2026-12' },
  })
  inquiryData!: Record<string, unknown>;

  @ApiProperty({ ...MONEY_PROP, example: '350.00' })
  outstandingAmount!: string;

  @ApiProperty({ ...MONEY_PROP, example: '2.50' })
  feeAmount!: string;

  @ApiProperty({ ...MONEY_PROP, example: '352.50' })
  totalDue!: string;

  @ApiProperty({
    enum: BillInquiryStatus,
    enumName: 'BillInquiryStatus',
    example: BillInquiryStatus.ACTIVE,
  })
  status!: BillInquiryStatus;

  @ApiProperty(TIMESTAMP_PROP)
  expiresAt!: string;

  @ApiProperty(TIMESTAMP_PROP)
  createdAt!: string;

  @ApiProperty(TIMESTAMP_PROP)
  updatedAt!: string;

  @ApiProperty({ type: () => BillInquiryBillerSummaryResponseModel })
  biller!: BillInquiryBillerSummaryResponseModel;
}

/* =========================================================================
 * Group 3 — Wallet, Ledger & Fees Responses
 * ========================================================================= */

export class LedgerAccountSummaryResponseModel {
  @ApiProperty(BIGINT_ID_PROP)
  id!: string;

  @ApiProperty({ ...BIGINT_ID_PROP, nullable: true, example: '201' })
  walletId!: string | null;

  @ApiProperty({ example: 'WALLET_201_AVAILABLE' })
  accountCode!: string;

  @ApiProperty({
    enum: LedgerAccountType,
    enumName: 'LedgerAccountType',
    example: LedgerAccountType.LIABILITY,
  })
  accountType!: LedgerAccountType;

  @ApiProperty({
    enum: EntrySide,
    enumName: 'EntrySide',
    example: EntrySide.CREDIT,
  })
  normalSide!: EntrySide;

  @ApiProperty({ example: 'EGP' })
  currency!: string;

  @ApiProperty({
    enum: BalanceBucket,
    enumName: 'BalanceBucket',
    example: BalanceBucket.AVAILABLE,
  })
  balanceBucket!: BalanceBucket;
}

export class DerivedWalletBalanceResponseModel {
  @ApiProperty(BIGINT_ID_PROP)
  walletId!: string;

  @ApiProperty({ example: 'EGP' })
  currency!: string;

  @ApiProperty({ ...MONEY_PROP, example: '1250.00' })
  availableBalance!: string;

  @ApiProperty({ ...MONEY_PROP, example: '0.00' })
  heldBalance!: string;
}

export class WalletDetailsResponseModel {
  @ApiProperty(BIGINT_ID_PROP)
  id!: string;

  @ApiProperty(BIGINT_ID_PROP)
  userId!: string;

  @ApiProperty({ example: 'EGP' })
  currency!: string;

  @ApiProperty({ ...MONEY_PROP, example: '1250.00' })
  availableBalance!: string;

  @ApiProperty({ ...MONEY_PROP, example: '0.00' })
  heldBalance!: string;

  @ApiProperty({ type: () => [LedgerAccountSummaryResponseModel] })
  ledgerAccounts!: LedgerAccountSummaryResponseModel[];

  @ApiProperty(TIMESTAMP_PROP)
  createdAt!: string;

  @ApiProperty(TIMESTAMP_PROP)
  updatedAt!: string;
}

export class WalletLedgerEntryResponseModel {
  @ApiProperty(BIGINT_ID_PROP)
  entryId!: string;

  @ApiProperty(BIGINT_ID_PROP)
  journalTransactionId!: string;

  @ApiProperty({ example: 'JRN-TOPUP-0001' })
  referenceNumber!: string;

  @ApiProperty({
    enum: JournalTransactionType,
    enumName: 'JournalTransactionType',
    example: JournalTransactionType.TOP_UP_CARD,
  })
  transactionType!: JournalTransactionType;

  @ApiProperty({
    enum: JournalStatus,
    enumName: 'JournalStatus',
    example: JournalStatus.POSTED,
  })
  journalStatus!: JournalStatus;

  @ApiProperty({ type: 'string', nullable: true, example: 'Simulated card top-up' })
  description!: string | null;

  @ApiProperty(BIGINT_ID_PROP)
  ledgerAccountId!: string;

  @ApiProperty({ example: 'WALLET_201_AVAILABLE' })
  accountCode!: string;

  @ApiProperty({
    enum: BalanceBucket,
    enumName: 'BalanceBucket',
    example: BalanceBucket.AVAILABLE,
  })
  balanceBucket!: BalanceBucket;

  @ApiProperty({ enum: EntrySide, enumName: 'EntrySide', example: EntrySide.CREDIT })
  entrySide!: EntrySide;

  @ApiProperty({ ...MONEY_PROP, example: '1000.00' })
  amount!: string;

  @ApiProperty({ example: 'EGP' })
  currency!: string;

  @ApiProperty({ ...BIGINT_ID_PROP, nullable: true, example: '301' })
  walletFundingTransactionId!: string | null;

  @ApiProperty({ ...BIGINT_ID_PROP, nullable: true, example: null })
  paymentId!: string | null;

  @ApiProperty({ ...BIGINT_ID_PROP, nullable: true, example: null })
  refundTransactionId!: string | null;

  @ApiProperty(TIMESTAMP_PROP)
  createdAt!: string;
}

export class WalletFundingResponseModel {
  @ApiProperty(BIGINT_ID_PROP)
  id!: string;

  @ApiProperty(BIGINT_ID_PROP)
  walletId!: string;

  @ApiProperty({ ...BIGINT_ID_PROP, nullable: true, example: null })
  sourceWalletId!: string | null;

  @ApiProperty(BIGINT_ID_PROP)
  initiatedByUserId!: string;

  @ApiProperty({ example: 'FND-20261217-0001' })
  referenceNumber!: string;

  @ApiProperty({ example: '550e8400-e29b-41d4-a716-446655440000' })
  idempotencyKey!: string;

  @ApiProperty({
    enum: WalletFundingType,
    enumName: 'WalletFundingType',
    example: WalletFundingType.SIMULATED_CARD,
  })
  transactionType!: WalletFundingType;

  @ApiProperty({ ...MONEY_PROP, example: '1000.00' })
  amount!: string;

  @ApiProperty({
    enum: WalletFundingStatus,
    enumName: 'WalletFundingStatus',
    example: WalletFundingStatus.COMPLETED,
  })
  status!: WalletFundingStatus;

  @ApiProperty({ type: 'string', nullable: true, example: 'CARD-AUTH-998877' })
  externalReference!: string | null;

  @ApiProperty({ ...TIMESTAMP_PROP, nullable: true })
  completedAt!: string | null;

  @ApiProperty(TIMESTAMP_PROP)
  createdAt!: string;

  @ApiProperty(TIMESTAMP_PROP)
  updatedAt!: string;
}

export class WalletFundingResultResponseModel {
  @ApiProperty({ type: () => WalletFundingResponseModel })
  funding!: WalletFundingResponseModel;

  @ApiProperty({ type: 'string', nullable: true, example: 'JRN-TOPUP-0001' })
  journalReferenceNumber!: string | null;

  @ApiProperty({ type: () => DerivedWalletBalanceResponseModel })
  walletBalance!: DerivedWalletBalanceResponseModel;

  @ApiProperty({ example: false })
  idempotentReplay!: boolean;
}

export class AgentWalletSummaryResponseModel {
  @ApiProperty(BIGINT_ID_PROP)
  walletId!: string;

  @ApiProperty(BIGINT_ID_PROP)
  userId!: string;

  @ApiProperty({ example: 'EGP' })
  currency!: string;

  @ApiProperty({ ...MONEY_PROP, example: '5000.00' })
  availableBalance!: string;

  @ApiProperty({ ...MONEY_PROP, example: '0.00' })
  heldBalance!: string;

  @ApiProperty({ example: 12 })
  cashTopUpsFundedCount!: number;

  @ApiProperty({ ...MONEY_PROP, example: '4200.00' })
  cashTopUpsFundedTotal!: string;

  @ApiProperty({ example: 18 })
  commissionsEarnedCount!: number;

  @ApiProperty({ ...MONEY_PROP, example: '24.00' })
  commissionsEarnedTotal!: string;
}

export class LedgerIntegritySummaryResponseModel {
  @ApiProperty({ ...MONEY_PROP, example: '15000.00' })
  totalDebits!: string;

  @ApiProperty({ ...MONEY_PROP, example: '15000.00' })
  totalCredits!: string;

  @ApiProperty({ example: true })
  balanced!: boolean;
}

export class DailyOperationalTotalsSummaryResponseModel {
  @ApiProperty({ example: 42 })
  paymentCount!: number;

  @ApiProperty({ example: 38 })
  completedPaymentCount!: number;

  @ApiProperty({ example: 1 })
  failedPaymentCount!: number;

  @ApiProperty({ example: 2 })
  refundedPaymentCount!: number;

  @ApiProperty({ example: 1 })
  rejectedPaymentCount!: number;

  @ApiProperty({ ...MONEY_PROP, example: '12500.00' })
  totalPaymentVolume!: string;

  @ApiProperty({ ...MONEY_PROP, example: '95.00' })
  totalFeesEarned!: string;

  @ApiProperty({ ...MONEY_PROP, example: '18.00' })
  totalAgentCommissionsPaid!: string;

  @ApiProperty({ ...MONEY_PROP, example: '10000.00' })
  totalCardTopUps!: string;

  @ApiProperty({ ...MONEY_PROP, example: '3000.00' })
  totalAgentCashTopUps!: string;

  @ApiProperty({ ...MONEY_PROP, example: '350.00' })
  totalDisputeRefunds!: string;

  @ApiProperty({ type: () => LedgerIntegritySummaryResponseModel })
  ledgerIntegrity!: LedgerIntegritySummaryResponseModel;
}

export class DailyBillerOperationalSummaryResponseModel {
  @ApiProperty(BIGINT_ID_PROP)
  billerId!: string;

  @ApiProperty({ example: 'ELECTROCO' })
  billerCode!: string;

  @ApiProperty({ example: 'ElectroCo Electricity' })
  billerName!: string;

  @ApiProperty({ example: 20 })
  totalPayments!: number;

  @ApiProperty({ example: 19 })
  completedCount!: number;

  @ApiProperty({ example: 0 })
  failedCount!: number;

  @ApiProperty({ example: 1 })
  refundedCount!: number;

  @ApiProperty({ example: 0 })
  rejectedCount!: number;

  @ApiProperty({ ...MONEY_PROP, example: '7000.00' })
  totalBillAmount!: string;

  @ApiProperty({ ...MONEY_PROP, example: '47.50' })
  totalServiceFees!: string;

  @ApiProperty({ ...MONEY_PROP, example: '10.00' })
  totalAgentCommissions!: string;
}

export class DailyOperationalTotalsResponseModel {
  @ApiProperty({ example: '2026-12-17', description: 'UTC calendar date (YYYY-MM-DD)' })
  date!: string;

  @ApiProperty({ example: 'EGP' })
  currency!: string;

  @ApiProperty({ type: () => DailyOperationalTotalsSummaryResponseModel })
  totals!: DailyOperationalTotalsSummaryResponseModel;

  @ApiProperty({ type: () => [DailyBillerOperationalSummaryResponseModel] })
  byBiller!: DailyBillerOperationalSummaryResponseModel[];
}

export class FeeConfigurationResponseModel {
  @ApiProperty(BIGINT_ID_PROP)
  id!: string;

  @ApiProperty(BIGINT_ID_PROP)
  billerId!: string;

  @ApiPropertyOptional({ example: 'ELECTROCO' })
  billerCode?: string;

  @ApiPropertyOptional({ example: 'ElectroCo Electricity' })
  billerName?: string;

  @ApiProperty({ enum: FeeType, enumName: 'FeeType', example: FeeType.FIXED })
  feeType!: FeeType;

  @ApiProperty({ ...MONEY_PROP, nullable: true, example: '2.50' })
  fixedAmount!: string | null;

  @ApiProperty({
    type: 'string',
    nullable: true,
    description: 'Percentage points (e.g., "1.50" represents 1.5%)',
    example: null,
  })
  percentageRate!: string | null;

  @ApiProperty({ ...MONEY_PROP, nullable: true, example: null })
  minFee!: string | null;

  @ApiProperty({ ...MONEY_PROP, nullable: true, example: null })
  tierThreshold!: string | null;

  @ApiProperty({ ...MONEY_PROP, nullable: true, example: null })
  tierLowFee!: string | null;

  @ApiProperty({ ...MONEY_PROP, nullable: true, example: null })
  tierHighFee!: string | null;

  @ApiProperty(TIMESTAMP_PROP)
  createdAt!: string;

  @ApiProperty(TIMESTAMP_PROP)
  updatedAt!: string;
}

export class FeeBreakdownResponseModel {
  @ApiProperty({ ...MONEY_PROP, example: '350.00' })
  billAmount!: string;

  @ApiProperty({ ...MONEY_PROP, example: '2.50' })
  serviceFee!: string;

  @ApiProperty({ ...MONEY_PROP, example: '1.00' })
  agentCommission!: string;

  @ApiProperty({ ...MONEY_PROP, example: '352.50' })
  totalAmount!: string;

  @ApiProperty({ example: false })
  promoApplied!: boolean;
}

/* =========================================================================
 * Group 4 — Payments, Refunds & Disputes Responses
 * ========================================================================= */

export class PaymentStateHistoryItemResponseModel {
  @ApiProperty(BIGINT_ID_PROP)
  id!: string;

  @ApiProperty(BIGINT_ID_PROP)
  paymentId!: string;

  @ApiProperty({
    enum: PaymentStatus,
    enumName: 'PaymentStatus',
    nullable: true,
    example: PaymentStatus.INITIATED,
  })
  fromStatus!: PaymentStatus | null;

  @ApiProperty({
    enum: PaymentStatus,
    enumName: 'PaymentStatus',
    example: PaymentStatus.FUNDS_HELD,
  })
  toStatus!: PaymentStatus;

  @ApiProperty({ enum: ActorType, enumName: 'ActorType', example: ActorType.SYSTEM })
  actorType!: ActorType;

  @ApiProperty({ ...BIGINT_ID_PROP, nullable: true, example: '101' })
  actorId!: string | null;

  @ApiProperty({ type: 'string', nullable: true, example: 'Funds reserved in held balance' })
  reason!: string | null;

  @ApiProperty(TIMESTAMP_PROP)
  changedAt!: string;
}

export class AgentApprovalSummaryResponseModel {
  @ApiProperty(BIGINT_ID_PROP)
  id!: string;

  @ApiProperty({
    enum: ApprovalStatus,
    enumName: 'ApprovalStatus',
    example: ApprovalStatus.PENDING,
  })
  status!: ApprovalStatus;

  @ApiProperty({ example: 0 })
  attemptCount!: number;

  @ApiProperty(TIMESTAMP_PROP)
  expiresAt!: string;

  @ApiProperty({ ...TIMESTAMP_PROP, nullable: true, example: null })
  verifiedAt!: string | null;
}

export class PaymentCallbackSummaryResponseModel {
  @ApiProperty(BIGINT_ID_PROP)
  id!: string;

  @ApiProperty({ example: 'EVT-TOPUP-9001' })
  externalEventId!: string;

  @ApiProperty({ example: 'TOPUP-TXN-5511' })
  externalTransactionReference!: string;

  @ApiProperty({ example: 'PAYMENT_SUCCEEDED' })
  eventType!: string;

  @ApiProperty({ example: true })
  signatureValid!: boolean;

  @ApiProperty({
    enum: CallbackProcessingStatus,
    enumName: 'CallbackProcessingStatus',
    example: CallbackProcessingStatus.PROCESSED,
  })
  processingStatus!: CallbackProcessingStatus;

  @ApiProperty(TIMESTAMP_PROP)
  receivedAt!: string;

  @ApiProperty({ ...TIMESTAMP_PROP, nullable: true })
  processedAt!: string | null;
}

export class PaymentRefundSummaryResponseModel {
  @ApiProperty(BIGINT_ID_PROP)
  id!: string;

  @ApiProperty({ ...BIGINT_ID_PROP, nullable: true, example: '501' })
  disputeTicketId!: string | null;

  @ApiProperty({ ...MONEY_PROP, example: '350.00' })
  refundAmount!: string;

  @ApiProperty({
    enum: RefundStatus,
    enumName: 'RefundStatus',
    example: RefundStatus.COMPLETED,
  })
  status!: RefundStatus;

  @ApiProperty({ example: 'Approved customer dispute for wrong meter number' })
  reason!: string;

  @ApiProperty({
    enum: BillerCancellationStatus,
    enumName: 'BillerCancellationStatus',
    example: BillerCancellationStatus.SENT,
  })
  billerCancellationStatus!: BillerCancellationStatus;

  @ApiProperty(TIMESTAMP_PROP)
  createdAt!: string;
}

export class PaymentDisputeSummaryResponseModel {
  @ApiProperty(BIGINT_ID_PROP)
  id!: string;

  @ApiProperty(BIGINT_ID_PROP)
  requestedByUserId!: string;

  @ApiProperty({ ...BIGINT_ID_PROP, nullable: true, example: null })
  reviewedByUserId!: string | null;

  @ApiProperty({ example: 'Paid wrong electricity meter number by mistake' })
  reason!: string;

  @ApiProperty({
    enum: DisputeStatus,
    enumName: 'DisputeStatus',
    example: DisputeStatus.PENDING_SUPPORT_REVIEW,
  })
  status!: DisputeStatus;

  @ApiProperty(TIMESTAMP_PROP)
  createdAt!: string;

  @ApiProperty({ ...TIMESTAMP_PROP, nullable: true, example: null })
  resolvedAt!: string | null;
}

export class PaymentDetailResponseModel {
  @ApiProperty(BIGINT_ID_PROP)
  id!: string;

  @ApiProperty({ ...BIGINT_ID_PROP, nullable: true, example: '401' })
  billInquiryId!: string | null;

  @ApiProperty(BIGINT_ID_PROP)
  billerId!: string;

  @ApiProperty(BIGINT_ID_PROP)
  initiatedByUserId!: string;

  @ApiProperty(BIGINT_ID_PROP)
  payerWalletId!: string;

  @ApiProperty({ ...BIGINT_ID_PROP, nullable: true, example: null })
  agentWalletId!: string | null;

  @ApiProperty({ example: '550e8400-e29b-41d4-a716-446655440000' })
  idempotencyKey!: string;

  @ApiProperty({ example: 'PAY-20261217-0001' })
  paymentReference!: string;

  @ApiProperty({ example: '123456789012' })
  billReference!: string;

  @ApiProperty({ ...MONEY_PROP, example: '350.00' })
  billAmount!: string;

  @ApiProperty({ ...MONEY_PROP, example: '2.50' })
  serviceFee!: string;

  @ApiProperty({ ...MONEY_PROP, example: '0.00' })
  agentCommission!: string;

  @ApiProperty({ ...MONEY_PROP, example: '352.50' })
  totalAmount!: string;

  @ApiProperty({
    enum: PaymentStatus,
    enumName: 'PaymentStatus',
    example: PaymentStatus.COMPLETED,
  })
  status!: PaymentStatus;

  @ApiProperty({ type: 'string', nullable: true, example: 'ELECTRO-CONF-8821' })
  externalTransactionReference!: string | null;

  @ApiProperty({ example: 0 })
  retryCount!: number;

  @ApiProperty({ ...TIMESTAMP_PROP, nullable: true, example: null })
  nextRetryAt!: string | null;

  @ApiProperty({ ...TIMESTAMP_PROP, nullable: true })
  completedAt!: string | null;

  @ApiProperty(TIMESTAMP_PROP)
  createdAt!: string;

  @ApiProperty(TIMESTAMP_PROP)
  updatedAt!: string;

  @ApiPropertyOptional({ example: false })
  idempotentReplay?: boolean;

  @ApiPropertyOptional({ example: false })
  approvalRequired?: boolean;

  @ApiProperty({ type: () => [PaymentStateHistoryItemResponseModel] })
  stateHistory!: PaymentStateHistoryItemResponseModel[];

  @ApiProperty({ type: () => [PaymentCallbackSummaryResponseModel] })
  callbacks!: PaymentCallbackSummaryResponseModel[];

  @ApiProperty({ type: () => [AgentApprovalSummaryResponseModel] })
  agentApprovals!: AgentApprovalSummaryResponseModel[];

  @ApiProperty({ type: () => [PaymentRefundSummaryResponseModel] })
  refundTransactions!: PaymentRefundSummaryResponseModel[];

  @ApiProperty({
    type: () => PaymentDisputeSummaryResponseModel,
    nullable: true,
    example: null,
  })
  disputeTicket!: PaymentDisputeSummaryResponseModel | null;
}

export class BillerCallbackAckResponseModel {
  @ApiProperty({ example: true })
  acknowledged!: true;

  @ApiProperty({ example: false })
  duplicate!: boolean;

  @ApiProperty(BIGINT_ID_PROP)
  callbackId!: string;

  @ApiProperty({
    enum: CallbackProcessingStatus,
    enumName: 'CallbackProcessingStatus',
    example: CallbackProcessingStatus.PROCESSED,
  })
  processingStatus!: CallbackProcessingStatus;

  @ApiProperty(BIGINT_ID_PROP)
  paymentId!: string;

  @ApiProperty({ example: 'PAY-20261217-0001' })
  paymentReference!: string;

  @ApiProperty({
    enum: PaymentStatus,
    enumName: 'PaymentStatus',
    example: PaymentStatus.COMPLETED,
  })
  paymentStatus!: PaymentStatus;
}

export class DueRetriesBatchResultResponseModel {
  @ApiProperty({ example: 3 })
  processed!: number;

  @ApiProperty({ example: 2 })
  completed!: number;

  @ApiProperty({ example: 1 })
  refunded!: number;

  @ApiProperty({ example: 0 })
  rescheduled!: number;

  @ApiProperty({ example: 0 })
  exhausted!: number;

  @ApiProperty({ example: 0 })
  failed!: number;
}

export class RefundTransactionResponseModel {
  @ApiProperty(BIGINT_ID_PROP)
  id!: string;

  @ApiProperty(BIGINT_ID_PROP)
  paymentId!: string;

  @ApiProperty({ ...BIGINT_ID_PROP, nullable: true, example: '501' })
  disputeTicketId!: string | null;

  @ApiProperty({ ...MONEY_PROP, example: '350.00' })
  refundAmount!: string;

  @ApiProperty({ ...MONEY_PROP, example: '2.50' })
  retainedServiceFee!: string;

  @ApiProperty({ ...MONEY_PROP, example: '1.00' })
  retainedAgentCommission!: string;

  @ApiProperty({
    enum: RefundStatus,
    enumName: 'RefundStatus',
    example: RefundStatus.COMPLETED,
  })
  status!: RefundStatus;

  @ApiProperty({ example: 'Support-approved bill amount refund' })
  reason!: string;

  @ApiProperty({
    enum: BillerCancellationStatus,
    enumName: 'BillerCancellationStatus',
    example: BillerCancellationStatus.SENT,
  })
  billerCancellationStatus!: BillerCancellationStatus;

  @ApiProperty(TIMESTAMP_PROP)
  createdAt!: string;

  @ApiProperty(TIMESTAMP_PROP)
  updatedAt!: string;
}

export class DisputeTicketResponseModel {
  @ApiProperty(BIGINT_ID_PROP)
  id!: string;

  @ApiProperty(BIGINT_ID_PROP)
  paymentId!: string;

  @ApiProperty(BIGINT_ID_PROP)
  requestedByUserId!: string;

  @ApiProperty({ ...BIGINT_ID_PROP, nullable: true, example: null })
  reviewedByUserId!: string | null;

  @ApiProperty({ example: 'Paid wrong utility meter number' })
  reason!: string;

  @ApiProperty({
    enum: DisputeStatus,
    enumName: 'DisputeStatus',
    example: DisputeStatus.PENDING_SUPPORT_REVIEW,
  })
  status!: DisputeStatus;

  @ApiProperty(TIMESTAMP_PROP)
  createdAt!: string;

  @ApiProperty({ ...TIMESTAMP_PROP, nullable: true, example: null })
  resolvedAt!: string | null;

  @ApiProperty(TIMESTAMP_PROP)
  updatedAt!: string;

  @ApiPropertyOptional({
    type: () => RefundTransactionResponseModel,
    nullable: true,
  })
  refundTransaction?: RefundTransactionResponseModel | null;
}

/* =========================================================================
 * Supporting Modules — Audit & Promotions Responses
 * ========================================================================= */

export class AuditLogResponseModel {
  @ApiProperty(BIGINT_ID_PROP)
  id!: string;

  @ApiProperty({ ...BIGINT_ID_PROP, nullable: true, example: '101' })
  actorUserId!: string | null;

  @ApiProperty({ ...BIGINT_ID_PROP, nullable: true, example: null })
  ledgerEntryId!: string | null;

  @ApiProperty({ enum: ActorType, enumName: 'ActorType', example: ActorType.ADMIN })
  actorType!: ActorType;

  @ApiProperty({ example: 'BILLER_STATUS_UPDATED' })
  action!: string;

  @ApiProperty({ example: 'Biller' })
  entityType!: string;

  @ApiProperty(BIGINT_ID_PROP)
  entityId!: string;

  @ApiProperty({
    type: 'object',
    additionalProperties: true,
    nullable: true,
    description: 'Sanitized previous state snapshot (secrets and raw KYC refs redacted)',
    example: { status: 'ACTIVE' },
  })
  beforeState!: Record<string, unknown> | null;

  @ApiProperty({
    type: 'object',
    additionalProperties: true,
    nullable: true,
    description: 'Sanitized new state snapshot (secrets and raw KYC refs redacted)',
    example: { status: 'DISABLED' },
  })
  afterState!: Record<string, unknown> | null;

  @ApiProperty({ type: 'string', nullable: true, example: 'Scheduled maintenance' })
  rationale!: string | null;

  @ApiProperty({ type: 'string', nullable: true, example: '127.0.0.1' })
  ipAddress!: string | null;

  @ApiProperty({ type: 'string', nullable: true, example: 'corr-2026-0001' })
  correlationId!: string | null;

  @ApiProperty(TIMESTAMP_PROP)
  createdAt!: string;
}

export class PromotionResponseModel {
  @ApiProperty(BIGINT_ID_PROP)
  id!: string;

  @ApiProperty(BIGINT_ID_PROP)
  billerId!: string;

  @ApiProperty({ example: true })
  isPromoActive!: boolean;

  @ApiProperty({ ...MONEY_PROP, example: '0.00' })
  promoFeeOverride!: string;

  @ApiProperty(TIMESTAMP_PROP)
  promoStartsAt!: string;

  @ApiProperty(TIMESTAMP_PROP)
  promoEndsAt!: string;

  @ApiPropertyOptional({ example: 'ELECTROCO' })
  billerCode?: string;

  @ApiPropertyOptional({ example: 'ElectroCo Electricity' })
  billerName?: string;

  @ApiProperty(TIMESTAMP_PROP)
  createdAt!: string;

  @ApiProperty(TIMESTAMP_PROP)
  updatedAt!: string;
}

/* =========================================================================
 * Reconciliation Responses
 * ========================================================================= */

export class SettlementFileResponseModel {
  @ApiProperty(BIGINT_ID_PROP)
  id!: string;

  @ApiProperty(BIGINT_ID_PROP)
  billerId!: string;

  @ApiProperty({ example: 'electroco_settlement_2026-12-16.csv' })
  fileName!: string;

  @ApiProperty({ example: 'a3b4c5d6e7f809101112131415161718' })
  fileChecksum!: string;

  @ApiProperty(TIMESTAMP_PROP)
  businessDate!: string;

  @ApiProperty({ example: 'settlements/electroco/2026-12-16.csv' })
  storageKey!: string;

  @ApiProperty({
    enum: SettlementFileStatus,
    enumName: 'SettlementFileStatus',
    example: SettlementFileStatus.PROCESSED,
  })
  status!: SettlementFileStatus;

  @ApiProperty({ example: 150 })
  recordCount!: number;

  @ApiProperty(TIMESTAMP_PROP)
  receivedAt!: string;

  @ApiProperty({ ...TIMESTAMP_PROP, nullable: true })
  processedAt!: string | null;

  @ApiProperty(TIMESTAMP_PROP)
  createdAt!: string;

  @ApiProperty(TIMESTAMP_PROP)
  updatedAt!: string;
}

export class ReconciliationEntryResponseModel {
  @ApiProperty(BIGINT_ID_PROP)
  id!: string;

  @ApiProperty(BIGINT_ID_PROP)
  reconciliationReportId!: string;

  @ApiProperty({ ...BIGINT_ID_PROP, nullable: true, example: '901' })
  paymentId!: string | null;

  @ApiProperty({ example: 'ELECTRO-CONF-8821' })
  billerTransactionRef!: string;

  @ApiProperty({ example: 'PAID' })
  billerStatus!: string;

  @ApiProperty({
    enum: PaymentStatus,
    enumName: 'PaymentStatus',
    nullable: true,
    example: PaymentStatus.COMPLETED,
  })
  internalStatus!: PaymentStatus | null;

  @ApiProperty({ ...MONEY_PROP, example: '350.00' })
  billerAmount!: string;

  @ApiProperty({ ...MONEY_PROP, nullable: true, example: '350.00' })
  internalAmount!: string | null;

  @ApiProperty({
    enum: ReconciliationMatchResult,
    enumName: 'ReconciliationMatchResult',
    example: ReconciliationMatchResult.RECONCILED,
  })
  matchResult!: ReconciliationMatchResult;

  @ApiProperty({ type: 'string', nullable: true, example: null })
  resolutionAction!: string | null;

  @ApiProperty(TIMESTAMP_PROP)
  createdAt!: string;

  @ApiProperty(TIMESTAMP_PROP)
  updatedAt!: string;
}

export class ReconciliationReportSummaryBreakdownResponseModel {
  @ApiProperty({ example: 145 })
  reconciled!: number;

  @ApiProperty({ example: 2 })
  reconciledLate!: number;

  @ApiProperty({ example: 1 })
  reconciledRefunded!: number;

  @ApiProperty({ example: 1 })
  criticalDiscrepancies!: number;

  @ApiProperty({ example: 1 })
  amountMismatches!: number;

  @ApiProperty({ example: 0 })
  missingInBiller!: number;

  @ApiProperty({ example: 0 })
  duplicateRows!: number;

  @ApiProperty({ example: 0 })
  unexpectedRecords!: number;

  @ApiProperty({ example: 0 })
  unknownStatusRows!: number;
}

export class ReconciliationReportSummaryResponseModel {
  @ApiProperty({ example: 'EGP', enum: ['EGP'] })
  currency!: 'EGP';

  @ApiProperty(BIGINT_ID_PROP)
  billerId!: string;

  @ApiProperty({ example: 'ELECTROCO' })
  billerCode!: string;

  @ApiProperty({ example: '2026-12-16' })
  businessDate!: string;

  @ApiProperty({ example: 'electroco_settlement_2026-12-16.csv' })
  fileName!: string;

  @ApiProperty({ example: 'a3b4c5d6e7f809101112131415161718' })
  fileChecksum!: string;

  @ApiProperty({ ...MONEY_PROP, example: '52500.00' })
  totalBillerAmount!: string;

  @ApiProperty({ ...MONEY_PROP, example: '52150.00' })
  totalMatchedAmount!: string;

  @ApiProperty({ ...MONEY_PROP, example: '350.00' })
  totalDiscrepancyBillerAmount!: string;

  @ApiProperty({ type: () => ReconciliationReportSummaryBreakdownResponseModel })
  breakdown!: ReconciliationReportSummaryBreakdownResponseModel;
}

export class ReconciliationReportResponseModel {
  @ApiProperty(BIGINT_ID_PROP)
  id!: string;

  @ApiProperty(BIGINT_ID_PROP)
  settlementFileId!: string;

  @ApiProperty(TIMESTAMP_PROP)
  reportDate!: string;

  @ApiProperty({ example: 150 })
  totalRecords!: number;

  @ApiProperty({ example: 148 })
  matchedRecords!: number;

  @ApiProperty({ example: 2 })
  discrepancyRecords!: number;

  @ApiProperty({
    enum: ReconciliationReportStatus,
    enumName: 'ReconciliationReportStatus',
    example: ReconciliationReportStatus.GENERATED,
  })
  status!: ReconciliationReportStatus;

  @ApiProperty({
    type: () => ReconciliationReportSummaryResponseModel,
    nullable: true,
  })
  summaryJson!: ReconciliationReportSummaryResponseModel | null;

  @ApiProperty(TIMESTAMP_PROP)
  createdAt!: string;

  @ApiProperty(TIMESTAMP_PROP)
  updatedAt!: string;

  @ApiPropertyOptional({
    type: () => SettlementFileResponseModel,
    nullable: true,
  })
  settlementFile?: SettlementFileResponseModel | null;
}

export class ReconciliationReportDetailResponseModel extends ReconciliationReportResponseModel {
  @ApiProperty({ type: () => [ReconciliationEntryResponseModel] })
  entries!: ReconciliationEntryResponseModel[];
}

export class IngestSettlementFileResultResponseModel {
  @ApiProperty({ example: false })
  idempotentReplay!: boolean;

  @ApiProperty({ type: () => SettlementFileResponseModel })
  settlementFile!: SettlementFileResponseModel;

  @ApiProperty({ type: () => ReconciliationReportResponseModel })
  report!: ReconciliationReportResponseModel;

  @ApiProperty({ type: () => [ReconciliationEntryResponseModel] })
  entries!: ReconciliationEntryResponseModel[];
}

export const OPENAPI_EXTRA_RESPONSE_MODELS = [
  PaginationMetaResponseModel,
  ApiErrorDetailModel,
  ApiErrorResponseModel,
  DatabaseHealthOkResponseModel,
  DatabaseHealthErrorResponseModel,
  UserProfileResponseModel,
  AuthLoginResultResponseModel,
  KycSubmissionResponseModel,
  TierLimitPolicyResponseModel,
  BillerServiceSchemaResponseModel,
  BillerCatalogResponseModel,
  BillerAdminResponseModel,
  BillInquiryBillerSummaryResponseModel,
  BillInquiryResponseModel,
  LedgerAccountSummaryResponseModel,
  DerivedWalletBalanceResponseModel,
  WalletDetailsResponseModel,
  WalletLedgerEntryResponseModel,
  WalletFundingResponseModel,
  WalletFundingResultResponseModel,
  AgentWalletSummaryResponseModel,
  LedgerIntegritySummaryResponseModel,
  DailyOperationalTotalsSummaryResponseModel,
  DailyBillerOperationalSummaryResponseModel,
  DailyOperationalTotalsResponseModel,
  FeeConfigurationResponseModel,
  FeeBreakdownResponseModel,
  PaymentStateHistoryItemResponseModel,
  AgentApprovalSummaryResponseModel,
  PaymentCallbackSummaryResponseModel,
  PaymentRefundSummaryResponseModel,
  PaymentDisputeSummaryResponseModel,
  PaymentDetailResponseModel,
  BillerCallbackAckResponseModel,
  DueRetriesBatchResultResponseModel,
  RefundTransactionResponseModel,
  DisputeTicketResponseModel,
  AuditLogResponseModel,
  PromotionResponseModel,
  SettlementFileResponseModel,
  ReconciliationEntryResponseModel,
  ReconciliationReportSummaryBreakdownResponseModel,
  ReconciliationReportSummaryResponseModel,
  ReconciliationReportResponseModel,
  ReconciliationReportDetailResponseModel,
  IngestSettlementFileResultResponseModel,
] as const;
