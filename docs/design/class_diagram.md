# PayLink – Domain & Service Class Diagram

```mermaid
%%{init: {
  "theme": "base",
  "themeVariables": {
    "background": "#ffffff",
    "primaryColor": "#ffffff",
    "primaryTextColor": "#ffffff",
    "primaryBorderColor": "#000000",
    "secondaryColor": "#f8f9fa",
    "tertiaryColor": "#ffffff",
    "lineColor": "#000000",
    "textColor": "#ffffff",
    "classText": "#ffffff",
    "fontFamily": "Arial, sans-serif",
    "fontSize": "14px"
  },
  "class": {
    "useMaxWidth": true,
    "diagramPadding": 16
  }
}}%%
classDiagram
direction TB

%% =====================================================================
%% MODULE 1: ACCOUNTS, WALLETS & DOUBLE-ENTRY LEDGER
%% =====================================================================
namespace Accounts_And_Ledger_Module {
  class UserRole {
    <<enumeration>>
    CUSTOMER
    AGENT
    SUPPORT
    ADMIN
  }

  class VerificationTier {
    <<enumeration>>
    BASIC
    VERIFIED
  }

  class KycStatus {
    <<enumeration>>
    UNVERIFIED
    PENDING_REVIEW
    VERIFIED
    REJECTED
  }

  class AccountStatus {
    <<enumeration>>
    ACTIVE
    VELOCITY_BLOCKED
    MANUALLY_BLOCKED
  }

  class EntryDirection {
    <<enumeration>>
    DEBIT
    CREDIT
  }

  class UserAccount {
    +UUID id
    +String mobileNumber
    -String passwordHash
    +UserRole role
    +VerificationTier tier
    +KycStatus kycStatus
    +AccountStatus status
    +DateTime velocityBlockedUntil
    +DateTime createdAt
    +getDailyLimit() Decimal
    +canInitiatePayment(now: DateTime) Boolean
    +upgradeToVerified(actorId: UUID) void
    +applyVelocityBlock(until: DateTime) void
    +setManualBlock(blocked: Boolean, reason: String) void
  }

  class Wallet {
    +UUID id
    +UUID ownerId
    +String currency
    +Decimal availableBalance
    +Decimal heldBalance
    +DateTime updatedAt
    +computeAvailableBalance(entries: LedgerEntry[]) Decimal
    +computeHeldBalance(entries: LedgerEntry[]) Decimal
    +hasSufficientFunds(amount: Decimal) Boolean
  }

  class JournalTransaction {
    +UUID id
    +String referenceCode
    +String eventType
    +UUID correlationId
    +DateTime postedAt
    +validateDoubleEntryBalance() Boolean
  }

  class LedgerEntry {
    +UUID id
    +UUID journalId
    +UUID walletId
    +String accountCode
    +EntryDirection direction
    +Decimal amount
    +String balanceBucket
    +DateTime createdAt
  }

  class LedgerService {
    +postTopUp(walletId: UUID, amount: Decimal, source: String) JournalTransaction
    +holdFunds(walletId: UUID, paymentId: UUID, total: Decimal) JournalTransaction
    +settleHold(payment: Payment) JournalTransaction
    +releaseHold(payment: Payment) JournalTransaction
    +creditAgentCommission(agentWalletId: UUID, paymentId: UUID, commission: Decimal) JournalTransaction
    +postApprovedRefund(walletId: UUID, refund: RefundTransaction) JournalTransaction
  }

  class AuditLog {
    +UUID id
    +UUID actorId
    +UserRole actorRole
    +String originIp
    +String actionType
    +String entityType
    +UUID entityId
    +Json beforeState
    +Json afterState
    +String rationale
    +DateTime createdAt
    +record(entry: AuditLog) void
  }
}

%% =====================================================================
%% MODULE 2: BILLER CATALOG, INQUIRY & MULTI-PROTOCOL ADAPTERS
%% =====================================================================
namespace Biller_Integration_Module {
  class BillerStatus {
    <<enumeration>>
    ACTIVE
    DISABLED
  }

  class ProtocolType {
    <<enumeration>>
    REST_SYNC
    SOAP_XML
    REST_ASYNC
    BATCH_CSV
  }

  class Biller {
    +UUID id
    +String code
    +String name
    +String serviceType
    +BillerStatus status
    +ProtocolType protocol
    +String endpointConfig
    +Boolean isPromoActive
    +DateTime promoStart
    +DateTime promoEnd
    +isAvailable() Boolean
    +hasActivePromotion(now: DateTime) Boolean
  }

  class BillerServiceSchema {
    +UUID id
    +UUID billerId
    +String fieldName
    +String fieldType
    +String validationRegex
    +Boolean required
    +validateInput(payload: Map) Boolean
  }

  class BillInquiry {
    +UUID id
    +UUID billerId
    +String accountReference
    +Decimal billAmount
    +Decimal serviceFee
    +Decimal totalDue
    +DateTime queriedAt
    +DateTime expiresAt
  }

  class BillerAdapter {
    <<interface>>
    +supports(billerCode: String) Boolean
    +inquireBill(accountRef: String) BillInquiry
    +executePayment(payment: Payment) BillerResponse
    +queryPaymentStatus(paymentRef: String) BillerResponse
    +notifyCancellation(paymentRef: String) Boolean
  }

  class ElectroCoAdapter {
    -int timeoutMs
    +inquireBill(accountRef: String) BillInquiry
    +executePayment(payment: Payment) BillerResponse
    +queryPaymentStatus(paymentRef: String) BillerResponse
    +notifyCancellation(paymentRef: String) Boolean
  }

  class AquaCoAdapter {
    -int timeoutMs
    +inquireBill(accountRef: String) BillInquiry
    +executePayment(payment: Payment) BillerResponse
    +queryPaymentStatus(paymentRef: String) BillerResponse
    +validateStrictBillAmount(paid: Decimal, due: Decimal) Boolean
  }

  class TopUpNetAdapter {
    +inquireBill(accountRef: String) BillInquiry
    +executePayment(payment: Payment) BillerResponse
    +handleWebhookCallback(callbackId: String, payload: Json) void
    -isDuplicateCallback(callbackId: String) Boolean
  }

  class NetCoAdapter {
    +inquireBill(accountRef: String) BillInquiry
    +executePayment(payment: Payment) BillerResponse
    +exportDailyBatchCsv(date: Date) File
    +importMorningResultCsv(file: File) ReconciliationResult[]
  }
}

%% =====================================================================
%% MODULE 3: PAYMENT ORCHESTRATION, STATE MACHINE, REFUNDS & RECONCILIATION
%% =====================================================================
namespace Payment_And_Reconciliation_Module {
  class PaymentStatus {
    <<enumeration>>
    INITIATED
    FUNDS_HELD
    SENT_TO_BILLER
    COMPLETED
    FAILED
    UNKNOWN
    REFUNDED
    REJECTED
  }

  class Payment {
    +UUID id
    +String idempotencyKey
    +String referenceNumber
    +UUID payerWalletId
    +UUID initiatedByUserId
    +UUID agentWalletId
    +UUID billerId
    +String customerBillRef
    +Decimal billAmount
    +Decimal serviceFee
    +Decimal agentCommission
    +Decimal totalAmount
    +PaymentStatus status
    +int retryCount
    +DateTime createdAt
    +DateTime updatedAt
    +transitionTo(next: PaymentStatus) void
    +isTerminal() Boolean
  }

  class PaymentStateMachine {
    <<State Pattern>>
    +validateTransition(current: PaymentStatus, next: PaymentStatus) void
    +canTransition(current: PaymentStatus, next: PaymentStatus) Boolean
  }

  class PaymentOrchestrator {
    +initiatePayment(cmd: InitiatePaymentCmd) Payment
    +handleBillerResponse(payment: Payment, res: BillerResponse) Payment
    +handleTimeout(payment: Payment) Payment
    +processAsyncCallback(paymentRef: String, status: String) Payment
  }

  class RetryScheduler {
    -int[] backoffMinutes
    +scheduleUnknownRequery(paymentId: UUID, attempt: int) void
    +executeRequery(paymentId: UUID) void
  }

  class DisputeTicket {
    +UUID id
    +UUID paymentId
    +UUID requestedByUserId
    +UUID reviewedBySupportId
    +String reason
    +String status
    +DateTime createdAt
    +DateTime resolvedAt
    +approve(supportId: UUID, notes: String) RefundTransaction
    +reject(supportId: UUID, notes: String) void
  }

  class RefundTransaction {
    +UUID id
    +UUID originalPaymentId
    +UUID disputeTicketId
    +Decimal refundedBillAmount
    +Decimal retainedFeeAmount
    +Decimal retainedCommission
    +DateTime processedAt
  }

  class ReconciliationReport {
    +UUID id
    +UUID billerId
    +Date settlementDate
    +int totalMatched
    +int lateResolvedCount
    +int criticalDiscrepancyCount
    +Json discrepancies
    +DateTime generatedAt
  }

  class ReconciliationService {
    +ingestSettlementFile(billerId: UUID, file: File) ReconciliationReport
    +reconcileRecord(record: SettlementLine) void
    +flagCriticalDiscrepancy(payment: Payment, record: SettlementLine) void
  }
}

%% =====================================================================
%% MODULE 4: FEES, FRAUD CONTROLS & NOTIFICATIONS
%% =====================================================================
namespace Fees_Fraud_And_Notifications_Module {
  class FeeStrategy {
    <<interface>>
    +calculate(billAmount: Decimal) Decimal
  }

  class FixedFeeStrategy {
    -Decimal fixedAmount
    +calculate(billAmount: Decimal) Decimal
  }

  class PercentageFeeStrategy {
    -Decimal rate
    -Decimal minFee
    +calculate(billAmount: Decimal) Decimal
  }

  class TieredFeeStrategy {
    -Decimal threshold
    -Decimal lowerFee
    -Decimal upperFee
    +calculate(billAmount: Decimal) Decimal
  }

  class PromoZeroFeeStrategy {
    +calculate(billAmount: Decimal) Decimal
  }

  class FeeCalculationService {
    -Decimal agentCommissionRate
    +computeFee(biller: Biller, billAmount: Decimal) Decimal
    +computeAgentCommission(fee: Decimal, isAgentAssisted: Boolean) Decimal
    +updateDynamicConfig(ruleKey: String, newValue: Decimal) void
  }

  class FraudGuardService {
    -Decimal minSinglePayment
    -Decimal maxSinglePayment
    -int maxPaymentsPerMinute
    -int velocityBlockMinutes
    +validatePaymentRequest(account: UserAccount, amount: Decimal) void
    +checkSingleLimit(amount: Decimal) void
    +checkRolling24hLimit(account: UserAccount, amount: Decimal) void
    +evaluateVelocityWindow(account: UserAccount) void
  }

  class NotificationChannel {
    <<enumeration>>
    SMS
    PUSH
    EMAIL
  }

  class NotificationStatus {
    <<enumeration>>
    PENDING
    SENT
    FAILED
    UNDELIVERED
  }

  class NotificationMessage {
    +UUID id
    +UUID recipientUserId
    +UUID paymentId
    +NotificationChannel channel
    +String content
    +NotificationStatus status
    +int attemptCount
    +DateTime lastAttemptAt
    +incrementAttempt() void
    +markUndelivered() void
  }

  class NotificationService {
    -int maxRetries
    +onPaymentTerminalEvent(payment: Payment) void
    +dispatchWithRetry(msg: NotificationMessage) void
  }
}

%% =====================================================================
%% RELATIONSHIPS & MULTIPLICITIES
%% =====================================================================

%% Module 1 Relations
UserAccount "1" --> "1" Wallet : owns
Wallet "1" *-- "0..*" LedgerEntry : derives balance from
JournalTransaction "1" *-- "2..*" LedgerEntry : contains balanced
LedgerService ..> JournalTransaction : creates
LedgerService ..> Wallet : locks & queries
UserAccount "1" --> "0..*" AuditLog : triggers

%% Module 2 Relations
Biller "1" *-- "1..*" BillerServiceSchema : defines inputs
Biller "1" --> "0..*" BillInquiry : generates
BillerAdapter <|.. ElectroCoAdapter : implements
BillerAdapter <|.. AquaCoAdapter : implements
BillerAdapter <|.. TopUpNetAdapter : implements
BillerAdapter <|.. NetCoAdapter : implements

%% Module 3 Relations
UserAccount "1" --> "0..*" Payment : initiates
Wallet "1" --> "0..*" Payment : funds
Biller "1" --> "0..*" Payment : settles via
Payment "1" *-- "1" PaymentStatus : current state
PaymentOrchestrator --> Payment : manages lifecycle
PaymentOrchestrator ..> PaymentStateMachine : validates transitions
PaymentOrchestrator --> BillerAdapter : dispatches to
PaymentOrchestrator --> LedgerService : posts holds & settlements
PaymentOrchestrator --> FraudGuardService : validates risk
PaymentOrchestrator --> FeeCalculationService : calculates fees
RetryScheduler ..> PaymentOrchestrator : triggers re-query
Payment "1" --> "0..1" DisputeTicket : disputed via
DisputeTicket "1" --> "0..1" RefundTransaction : produces
RefundTransaction ..> LedgerService : credits bill amount
ReconciliationService --> ReconciliationReport : generates
ReconciliationService ..> PaymentOrchestrator : resolves Unknown

%% Module 4 Relations
FeeStrategy <|.. FixedFeeStrategy : implements
FeeStrategy <|.. PercentageFeeStrategy : implements
FeeStrategy <|.. TieredFeeStrategy : implements
FeeStrategy <|.. PromoZeroFeeStrategy : implements
FeeCalculationService o-- "1..*" FeeStrategy : selects strategy
NotificationService ..> Payment : observes domain events
NotificationService "1" *-- "0..*" NotificationMessage : dispatches & retries
```