# PayLink – Domain & Service Class Diagram

```mermaid
classDiagram
direction TB

%% =====================================================================
%% LAYER 1: PRESENTATION LAYER
%% (Auth & Validation, REST / Webhook Controllers)
%% =====================================================================
namespace Presentation_Layer {

  class AuthFilter {
    +authenticate(token: String) UserAccount
    +authorize(account: UserAccount, requiredRole: UserRole) Boolean
  }

  class RequestValidator {
    +validate(payload: Map, schema: BillerServiceSchema[]) Boolean
    +validateIdempotencyKey(key: String) Boolean
  }

  class PaymentController {
    +createPayment(request: Json) Json
    +getPaymentStatus(paymentId: BigInt) Json
  }

  class BillerController {
    +listBillers() Json
    +inquireBill(billerCode: String, accountRef: String) Json
  }

  class WalletController {
    +getBalance(walletId: BigInt) Json
    +topUp(walletId: BigInt, request: Json) Json
  }

  class DisputeController {
    +openDispute(paymentId: BigInt, reason: String) Json
    +approveDispute(ticketId: BigInt, notes: String) Json
    +rejectDispute(ticketId: BigInt, notes: String) Json
  }

  class BillerWebhookController {
    +receiveCallback(billerCode: String, callbackId: String, payload: Json) void
  }
}

%% =====================================================================
%% LAYER 2: APPLICATION & DOMAIN LAYER
%% =====================================================================
namespace Application_And_Domain_Layer {

  %% ---------- Identity & KYC + Wallet & Ledger + Audit ----------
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
    +BigInt id
    +String phoneNumber
    -String passwordHash
    +UserRole role
    +VerificationTier verificationTier
    +KycStatus kycStatus
    +AccountStatus status
    +DateTime velocityBlockedUntil
    +DateTime createdAt
    +getDailyLimit() Decimal
    +canInitiatePayment(now: DateTime) Boolean
    +upgradeToVerified(actorId: BigInt) void
    +applyVelocityBlock(until: DateTime) void
    +setManualBlock(blocked: Boolean, reason: String) void
  }

  class KYCSubmissionStatus {
    <<enumeration>>
    PENDING
    APPROVED
    REJECTED
  }

  class KYCSubmission {
    +BigInt id
    +BigInt userId
    +BigInt? reviewedByUserId
    +String documentType
    +String documentReference
    +KYCSubmissionStatus status
    +String reviewNote
    +DateTime submittedAt
    +DateTime? reviewedAt
  }

  class Wallet {
    +BigInt id
    +BigInt ownerId
    +String currency
    +Decimal availableBalance
    +Decimal heldBalance
    +DateTime updatedAt
    +computeAvailableBalance(entries: LedgerEntry[]) Decimal
    +computeHeldBalance(entries: LedgerEntry[]) Decimal
    +hasSufficientFunds(amount: Decimal) Boolean
  }

  class LedgerAccount {
    +BigInt id
    +BigInt? walletId
    +String accountCode
    +String accountType
    +EntryDirection normalSide
    +String currency
    +String balanceBucket
  }

  class JournalTransaction {
    +BigInt id
    +String referenceNumber
    +String transactionType
    +JournalStatus status
    +String description
    +BigInt correlationId
    +DateTime postedAt
    +validateDoubleEntryBalance() Boolean
  }

  class JournalStatus {
    <<enumeration>>
  }

  class LedgerEntry {
    +BigInt id
    +BigInt journalId
    +BigInt ledgerAccountId
    +EntryDirection entrySide
    +Decimal amount
    +DateTime createdAt
  }

  class LedgerService {
    +postTopUp(walletId: BigInt, amount: Decimal, source: String) JournalTransaction
    +holdFunds(walletId: BigInt, paymentId: BigInt, total: Decimal) JournalTransaction
    +settleHold(payment: Payment) JournalTransaction
    +releaseHold(payment: Payment) JournalTransaction
    +creditAgentCommission(agentWalletId: BigInt, paymentId: BigInt, commission: Decimal) JournalTransaction
    +postApprovedRefund(walletId: BigInt, refund: RefundTransaction) JournalTransaction
    +getDailyOperationalTotals(date: DateTime) Json
  }

  class AuditLog {
    +BigInt id
    +BigInt actorId
    +String actorType
    +String ipAddress
    +String action
    +String entityType
    +BigInt entityId
    +Json beforeState
    +Json afterState
    +String rationale
    +BigInt correlationId
    +DateTime createdAt
    +record(entry: AuditLog) void
  }

  %% ---------- Biller Integration (Domain Models) ----------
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
    +BigInt id
    +String code
    +String name
    +String category
    +BillerStatus status
    +ProtocolType protocol
    +String endpointConfig
    +isAvailable() Boolean
  }

  class BillerServiceSchema {
    +BigInt id
    +BigInt billerId
    +String fieldName
    +String fieldLabel
    +String fieldType
    +String validationRegex
    +Boolean isRequired
    +validateInput(payload: Map) Boolean
  }

  class FeeType {
    <<enumeration>>
    FIXED
    PERCENTAGE
    TIERED
  }

  class FeeConfiguration {
    +BigInt id
    +BigInt billerId
    +FeeType feeType
    +Decimal fixedAmount
    +Decimal percentageRate
    +Decimal minFee
    +Decimal tierThreshold
    +Decimal tierLowFee
    +Decimal tierHighFee
  }

  class Promotion {
    +BigInt id
    +BigInt billerId
    +Decimal promoFeeOverride
    +DateTime promoStartsAt
    +DateTime promoEndsAt
  }

  class BillInquiryStatus {
    <<enumeration>>
  }

  class BillInquiry {
    +BigInt id
    +BigInt billerId
    +String inquiryReference
    +String billReference
    +Json inquiryData
    +Decimal outstandingAmount
    +Decimal feeAmount
    +Decimal totalDue
    +BillInquiryStatus status
    +DateTime queriedAt
    +DateTime expiresAt
  }

  %% ---------- Payment Orchestration, Refunds & Reconciliation ----------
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
    +BigInt id
    +String idempotencyKey
    +String paymentReference
    +BigInt payerWalletId
    +BigInt initiatedByUserId
    +BigInt? agentWalletId
    +BigInt billerId
    +String billReference
    +Decimal billAmount
    +Decimal serviceFee
    +Decimal agentCommission
    +Decimal totalAmount
    +PaymentStatus status
    +String externalTransactionReference
    +int retryCount
    +DateTime nextRetryAt
    +DateTime completedAt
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

  class DisputeStatus {
    <<enumeration>>
    PENDING_SUPPORT_REVIEW
    APPROVED
    REJECTED
  }

  class DisputeTicket {
    +BigInt id
    +BigInt paymentId
    +BigInt requestedByUserId
    +BigInt? reviewedBySupportId
    +String reason
    +DisputeStatus status
    +DateTime createdAt
    +DateTime resolvedAt
    +approve(supportId: BigInt, notes: String) RefundTransaction
    +reject(supportId: BigInt, notes: String) void
  }

  class RefundTransaction {
    +BigInt id
    +BigInt originalPaymentId
    +BigInt disputeTicketId
    +Decimal refundAmount
    +RefundStatus status
    +String reason
    +String billerCancellationStatus
    +Decimal retainedFeeAmount
    +Decimal retainedCommission
    +DateTime processedAt
  }

  class RefundStatus {
    <<enumeration>>
  }

  class ReconciliationReport {
    +BigInt id
    +BigInt billerId
    +DateTime settlementDate
    +int totalMatched
    +int lateResolvedCount
    +int criticalDiscrepancyCount
    +Json discrepancies
    +DateTime generatedAt
  }

  class ReconciliationService {
    +ingestSettlementFile(billerId: BigInt, file: File) ReconciliationReport
    +reconcileRecord(record: SettlementLine) void
    +flagCriticalDiscrepancy(payment: Payment, record: SettlementLine) void
  }

  %% ---------- Repository Interfaces ----------
class PaymentRepository {
    <<interface>>
    +save(payment: Payment) void
    +findById(id: BigInt) Payment
    +findByIdempotencyKey(key: String) Payment
    +findByStatus(status: PaymentStatus) Payment[]
}

class WalletRepository {
    <<interface>>
    +findById(id: BigInt) Wallet
    +lockForUpdate(id: BigInt) Wallet
    +save(wallet: Wallet) void
}

class LedgerRepository {
    <<interface>>
    +saveJournal(journal: JournalTransaction, entries: LedgerEntry[]) void
    +findEntriesByWallet(walletId: BigInt) LedgerEntry[]
}

class BillerRepository {
    <<interface>>
    +findByCode(code: String) Biller
    +findAllActive() Biller[]
    +findSchemas(billerId: BigInt) BillerServiceSchema[]
}

  %% ---------- Fraud / Fees / Refunds ----------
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
    +updateDynamicLimits(tier: VerificationTier, dailyLimit: Decimal, minSingle: Decimal, maxSingle: Decimal) void
  }

  %% ---------- Notifications ----------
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
    +BigInt id
    +BigInt recipientUserId
    +BigInt paymentId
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
%% LAYER 3: INFRASTRUCTURE & ADAPTERS LAYER
%% (Scheduler / Workers, Repositories, Adapters, Outbox / Broker Consumers)
%% =====================================================================
namespace Infrastructure_And_Adapters_Layer {

  %% ---------- Scheduler / Workers ----------
  class RetryScheduler {
    -int[] backoffMinutes
    +scheduleUnknownRequery(paymentId: BigInt, attempt: int) void
    +executeRequery(paymentId: BigInt) void
  }

  %% ---------- Repository Implementations ----------
  class PaymentRepositoryImpl {
      +save(payment: Payment) void
      +findById(id: BigInt) Payment
      +findByIdempotencyKey(key: String) Payment
      +findByStatus(status: PaymentStatus) Payment[]
  }

  class WalletRepositoryImpl {
      +findById(id: BigInt) Wallet
      +lockForUpdate(id: BigInt) Wallet
      +save(wallet: Wallet) void
  }

  class LedgerRepositoryImpl {
      +saveJournal(journal: JournalTransaction, entries: LedgerEntry[]) void
      +findEntriesByWallet(walletId: BigInt) LedgerEntry[]
  }

  class BillerRepositoryImpl {
      +findByCode(code: String) Biller
      +findAllActive() Biller[]
      +findSchemas(billerId: BigInt) BillerServiceSchema[]
  }

  %% ---------- Biller Adapters ----------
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
    +exportDailyBatchCsv(date: DateTime) File
    +importMorningResultCsv(file: File) ReconciliationResult[]
  }

  %% ---------- Notification Adapters ----------
  class NotificationAdapter {
    <<interface>>
    +supports(channel: NotificationChannel) Boolean
    +send(msg: NotificationMessage) Boolean
  }

  class SmsAdapter {
    +send(msg: NotificationMessage) Boolean
  }

  class PushAdapter {
    +send(msg: NotificationMessage) Boolean
  }

  class EmailAdapter {
    +send(msg: NotificationMessage) Boolean
  }

  %% ---------- File Storage Client ----------
  class SettlementFileStorageClient {
    +storeSettlementFile(billerId: BigInt, date: DateTime, file: File) String
    +fetchSettlementFile(path: String) File
  }

  %% ---------- Outbox Publisher / Broker Consumers ----------
  class OutboxPublisher {
    +publishPendingEvents() void
  }

  class BrokerConsumer {
    +onEvent(topic: String, event: Json) void
  }
}

%% =====================================================================
%% LAYER 4: DATA & MESSAGING LAYER
%% (Message Broker, PostgreSQL, Settlement File Storage)
%% PostgreSQL is not a code class; it is represented through the Repositories in Layer 3
%% =====================================================================
namespace Data_And_Messaging_Layer {

  class MessageBroker {
    <<interface>>
    +publish(topic: String, event: Json) void
    +subscribe(topic: String, handler: Function) void
  }

  class FileStorage {
    <<interface>>
    +put(path: String, file: File) void
    +get(path: String) File
  }
}

%% =====================================================================
%% RELATIONSHIPS & MULTIPLICITIES
%% =====================================================================

%% Module 1 Relations
UserAccount "1" --> "1" Wallet : owns
Wallet "0..1" --> "0..*" LedgerAccount : has wallet-scoped accounts
LedgerAccount "1" --> "0..*" LedgerEntry : receives postings
JournalTransaction "1" *-- "2..*" LedgerEntry : contains balanced
LedgerService ..> JournalTransaction : creates
LedgerService ..> Wallet : locks & queries
UserAccount "1" --> "0..*" AuditLog : triggers
LedgerEntry "1" --> "1" AuditLog : traced by
UserAccount "1" --> "0..*" KYCSubmission : submits
UserAccount "0..1" --> "0..*" KYCSubmission : reviews
UserAccount --> DisputeTicket : requested by
UserAccount --> DisputeTicket : reviewed by Support

%% Module 2 Relations
Biller "1" *-- "1..*" BillerServiceSchema : defines inputs
Biller "1" --> "1..*" BillInquiry : generates
Biller "1" --> "1..*" FeeConfiguration : priced by
Biller --> Promotion : designated for
BillerAdapter <|.. ElectroCoAdapter : implements
BillerAdapter <|.. AquaCoAdapter : implements
BillerAdapter <|.. TopUpNetAdapter : implements
BillerAdapter <|.. NetCoAdapter : implements

%% Module 3 Relations
UserAccount "1" --> "0..*" Payment : initiates
Wallet "1" --> "0..*" Payment : funds
Wallet "0..1" --> "0..*" Payment : agent commission wallet
Biller "1" --> "0..*" Payment : settles via
BillInquiry "1" --> "1" Payment : leads to
PaymentOrchestrator --> Payment : manages lifecycle
PaymentOrchestrator ..> PaymentStateMachine : validates transitions
PaymentOrchestrator --> BillerAdapter : dispatches to
PaymentOrchestrator --> LedgerService : posts holds & settlements
PaymentOrchestrator --> FraudGuardService : validates risk
PaymentOrchestrator --> FeeCalculationService : calculates fees
RetryScheduler ..> PaymentOrchestrator : triggers re-query
Payment --> DisputeTicket : disputed via
DisputeTicket --> RefundTransaction : linked to
Payment "1" --> "0..*" RefundTransaction : refunded by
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

%% =====================================================================
%% NEW RELATIONSHIPS
%% =====================================================================

%% Layer 1 -> Layer 2
PaymentController --> PaymentOrchestrator : delegates
WalletController --> LedgerService : delegates
DisputeController --> DisputeTicket : approves / rejects
BillerWebhookController --> PaymentOrchestrator : async callbacks
BillerController ..> Biller : lists catalog
BillerController ..> BillInquiry : returns
AuthFilter ..> UserAccount : authenticates
RequestValidator ..> BillerServiceSchema : validates against
PaymentController ..> RequestValidator : validates input

%% Layer 2 -> Layer 3
%% Application Layer depends on Repository Interfaces
PaymentOrchestrator ..> PaymentRepository : uses
LedgerService ..> LedgerRepository : uses
LedgerService ..> WalletRepository : uses
FeeCalculationService ..> BillerRepository : reads biller details
FeeCalculationService ..> FeeConfiguration : applies fee rules
FeeCalculationService ..> Promotion : evaluates promotion schedule

ReconciliationService --> SettlementFileStorageClient : reads settlement files
NotificationService --> NotificationAdapter : sends via

%% Infrastructure implements Repository Interfaces
PaymentRepositoryImpl ..|> PaymentRepository : implements
WalletRepositoryImpl ..|> WalletRepository : implements
LedgerRepositoryImpl ..|> LedgerRepository : implements
BillerRepositoryImpl ..|> BillerRepository : implements


%% Layer 3 internal
NotificationAdapter <|.. SmsAdapter : implements
NotificationAdapter <|.. PushAdapter : implements
NotificationAdapter <|.. EmailAdapter : implements

PaymentRepositoryImpl ..> Payment : persists
WalletRepositoryImpl ..> Wallet : persists
LedgerRepositoryImpl ..> LedgerEntry : persists
BillerRepositoryImpl ..> Biller : persists
BrokerConsumer ..> NotificationService : delivers events

%% Layer 3 -> Layer 4
OutboxPublisher --> MessageBroker : publishes to
BrokerConsumer --> MessageBroker : consumes from
SettlementFileStorageClient --> FileStorage : uses
```

## Database Mapping and Integrity Rules

- Every persisted entity `id` is an auto-incrementing `BigInt` primary key. Foreign-key fields and references use `BigInt`; nullable foreign keys are marked with `?`.
- Class names use PascalCase and fields use camelCase. Prisma fields map to snake_case database columns (for example, `reviewedByUserId` to `reviewed_by_user_id`).
- Monetary amounts, fees, rates, and percentages use `Decimal`; precision and scale are intentionally unspecified because the approved design does not define them.
- Persisted timestamps use UTC `DateTime` values. Status fields use enums. Enum literals are shown only when supported by the requirements or existing design.
- `Payment.agentWalletId` is nullable and represents the agent wallet associated with an agent-assisted payment. It may be the payer wallet for cash collection or the commission recipient wallet for a customer-wallet payment; it is absent on non-agent payments. `initiatedByUserId` identifies the actor who initiated the payment.
- Each `BillInquiry` has one required `Biller`; a Biller has one or more inquiries. A promotion references its designated Biller, but no promotion cardinalities or eligibility rules are specified.
- A `DisputeTicket` records the request and its review; an approved ticket links to a distinct `RefundTransaction`. An approved dispute does not change the original completed Payment, and only the bill amount is refunded.
- Under BR-FEE-04, `Promotion.promoFeeOverride` is `0.00`; no additional promotion eligibility criteria are defined.
- KYC submissions have a required submitting `userId` and nullable `reviewedByUserId`. `PENDING` requires no reviewer; `APPROVED` and `REJECTED` require a reviewer who is an authorized Admin.
- `LedgerAccount.walletId` is optional because not every account type is documented as wallet-scoped. Every `LedgerEntry` references one `LedgerAccount`.

### Foreign-Key and Retention Policies

- User deletion is handled by soft delete or deactivation.
- Financial records and ledger records use `RESTRICT`; neither may be cascade-deleted.
- Optional foreign keys use `SET NULL`; disposable dependent data may use `CASCADE`.
- Primary-key updates are practically prohibited.
- Audit records are never automatically deleted. Financial history is retained according to the approved retention policy; no retention period is specified here.

## Unresolved Decisions and ERD Conflicts

- The ERD does not define decimal precision or scale, complete status-enum literal sets for bill inquiries, journal transactions, and refunds, ledger-account type values, or which account types are wallet-scoped. Those details remain unspecified.
- UC-06 does not define dispute-to-payment or dispute-to-refund cardinalities; the diagram therefore shows these associations without multiplicities. Promotion cardinalities and eligibility beyond the designated Biller and configured time window are also unspecified.
- The ERD has no `DisputeTicket` or `Promotion` entity or their associated relationships. Their inclusion here follows UC-06 and the approved promotion separation.
- The ERD places promotion configuration fields in `FeeConfiguration`; this diagram moves the promotional override and schedule to `Promotion`, as required by the approved separation of responsibilities.
- The ERD's `Wallet`–`LedgerAccount` relationship implies wallet ownership for every ledger account. This diagram makes `LedgerAccount.walletId` optional because the approved decision explicitly says not every account must belong to a wallet.
- `balanceBucket` is moved from `LedgerEntry` to `LedgerAccount` per the approved decision, but it is absent from the ERD's `LedgerAccount` attributes.
- The ERD's `KYCSubmission` has no explicit submitting-user or reviewer foreign-key attributes and uses one combined submits/reviews relationship. This diagram adds the required `userId` and nullable `reviewedByUserId` and separates those roles.
- The ERD does not define the agent-wallet association or marker on `Payment`; the existing class field is retained and made nullable to represent the FR-17 flows without adding an unrelated relationship.