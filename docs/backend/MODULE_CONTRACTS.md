# PayLink — Cross-Module Contracts & Integration Guide

**Document date:** 2026-12-06  
**Verification:** Acyclic DI graph tested in `backend/src/app.module.spec.ts` (zero `forwardRef` usages).

---

## 1. Four Core Module Groups & Ownership

| Group | Owner | Folder (`backend/src/modules/...`) | Modules | Primary Responsibilities |
| :--- | :--- | :--- | :--- | :--- |
| **1. Identity & Administration** | **Shimaa** | `identity-administration/` | `auth`, `users`, `kyc`, `limits` | User management, JWT auth (`TOKEN_VERIFIER`), RBAC, KYC submissions/reviews (`APR-09`), admin limits (`LimitConfiguration`) |
| **2. Biller Management** | **Ahmed** | `biller-management/` | `billers`, `bill-inquiries` | Biller catalog, service schemas, external protocol adapters (`BillerAdapter`), live bill inquiries (`APR-07`) |
| **3. Wallet & Financial** | **Mohammed** | `wallet-financial/` | `wallets`, `ledger`, `fees`, `reconciliation` *(provisional)* | Wallet balances & funding (card/agent cash), double-entry ledger, fee strategies & 40% commission, daily settlement reconciliation |
| **4. Payment Processing** | **Osama** | `payment-processing/` | `payments`, `refunds`, `disputes` | Payment orchestration, `PaymentStateMachine`, idempotency, 10s timeout & 1/5/15m retries, TopUpNet callbacks, completed-payment refunds (`AMB-01`), independent disputes (`APR-04`) |
| **Supporting (Cross-Cutting)** | *Pending Approval* | `supporting/` | `audit`, `fraud`, `notifications`, `promotions` | Immutable audit logging, velocity/limit risk guard, async notifications/outbox, independent zero-fee promotions (`APR-08`) |

---

## 2. Dependency Direction & Integration Rules

```text
Shared Infrastructure (common/, prisma/, config/)
   ▲
Supporting Leaves (audit, notifications)
   ▲
Group 1: Identity & Administration (users → auth, kyc; limits)
   ▲
Supporting Risk/Promo (fraud → users, limits; promotions → billers)
   ▲
Group 2: Biller Management (billers; bill-inquiries → billers, fees)
   ▲
Group 3: Wallet & Financial (ledger → wallets; fees → billers, promotions)
   ▲
Group 4: Payment Processing (payments → users, wallets, ledger, billers, bill-inquiries, fees, fraud, audit, notifications;
                             refunds → payments, users, ledger, billers, audit, notifications;
                             disputes → payments, refunds, users, audit, notifications)
   ▲
Reconciliation (provisional in Group 3: reconciliation → billers, payments, audit, notifications)
```

### Mandatory Cross-Module Rules
1. **Never query or mutate another module's private internals directly.** Import the owning module and call its exported NestJS service.
2. **Share atomic ACID transactions via `PrismaTransactionClient` (`tx`):** Call `prisma.runInTransaction(async (tx) => ...)` at the orchestrating service boundary and pass `tx` into participating methods (`LedgerService.postBalancedJournal`, `AuditService.record`, `NotificationsService.enqueueNotification`, `LimitsService.updateTierLimit`).
3. **Never introduce circular dependencies or `forwardRef`.**
4. **Consume shared auth via `BearerAuthGuard` + `RolesGuard`:** Import `AuthModule` where `BearerAuthGuard` is used; `AuthModule` exports `TOKEN_VERIFIER` bound to `AuthService`.

---

## 3. Public Service & Port Contracts Matrix

| Module | Exported Service / Token | Key Cross-Module Contracts Provided | Consumed By |
| :--- | :--- | :--- | :--- |
| `auth` | `AuthService`, `TOKEN_VERIFIER` | `authenticate(dto): Promise<AuthLoginResult>`, `verifyAccessToken(token): Promise<AuthenticatedUser>` | Global `APP_GUARD` (`BearerAuthGuard`) & all protected controllers |
| `users` | `UsersService` | `registerCustomer`, `createUserByAdmin`, `findById`, `findByPhoneNumber`, `getProfileById`, `getUserByIdForRequester`, `updateOwnProfile`, `listUsers`, `updateUserRole`, `updateKycState`, `updateVerificationTier`, `setManualBlock`, `applyVelocityBlock`, `clearExpiredVelocityBlock`, `deactivateUser`, `toUserReference`, `findCredentialsByPhoneNumber` *(auth-only)* | `auth`, `kyc`, `wallets`, `fraud`, `payments`, `refunds`, `disputes` |
| `kyc` | `KycService` | `submitDocuments`, `listMySubmissions`, `listSubmissions`, `getSubmissionByIdForRequester`, `reviewSubmission` (`assertKycReviewerInvariant`) | Identity APIs |
| `limits` | `LimitsService` | `getTierLimit(tier, tx?)`, `listAllTierLimits()`, `updateTierLimit(dto, actorId, tx?, ip?)`, `assertPaymentWithinLimits(input, tx?)` | `fraud`, `wallets`, `payments`, and Admin APIs |
| `billers` | `BillersService`, `BillerSchemaValidationService`, `BillerAdapterFactory`, `BillerAdapter` port | `listActiveBillers`, `listBillersForRequester`, `findById`, `findByCode`, `getActiveBillerOrThrow`, `toBillerReference`, `createBiller`, `updateBiller`, `updateBillerStatus`, `replaceServiceSchemas`, `validateInquiryParameters`, `resolveAdapter` (ElectroCo `REST_SYNC`, AquaCo `SOAP_XML`, TopUpNet `REST_ASYNC`, NetCo `BATCH_CSV`) | `bill-inquiries`, `promotions`, `fees`, `payments`, `refunds`, `reconciliation` |
| `bill-inquiries` | `BillInquiriesService` | `inquireBill(requester, dto)`, `listMyInquiries(requester, query)`, `getInquiryByIdForRequester`, `getInquiryByReferenceForRequester`, `findById(id, tx?)`, `findByReference(ref, tx?)`, `validateInquiryForPayment(inquiryId, requesterUserId, expectedBillerId?, tx?)`, `markInquiryConsumed(inquiryId, tx?)` | `payments` |
| `ledger` | `LedgerService` | `postBalancedJournal(input, tx?)`, `computeWalletBalance(walletId, tx?)`, `getDailyOperationalTotals(date)` | `wallets`, `payments`, `refunds` |
| `wallets` | `WalletsService` | `getWalletBalanceForUser`, `topUpBySimulatedCard`, `topUpByAgentCash` | `payments` |
| `fees` | `FeesService`, `FeeStrategy` port | `calculateFeeBreakdown(billerId, billAmount, isAgentAssisted)`, `upsertFeeConfiguration` | `bill-inquiries`, `payments` |
| `reconciliation` | `ReconciliationService`, `ReconciliationEventConsumer`, `ReconciliationOutboxRelayService`, `SettlementParserRegistry`, `SETTLEMENT_FILE_STORAGE`, `RECONCILIATION_EVENT_BROKER`, `RECONCILIATION_EVENT_PUBLISHER` *(Redis Streams / InMemory broker via shared `RedisStreamsClient`)* | `ingestAndReconcile(dto, actor?, ip?)`, `getReportByDate(date)`, `listReports(query)`, `getReportById(id)`, `listReportEntries(id, query)`, `listDiscrepancies(query)`, `updateReportStatus(id, dto, actor, ip?)`, `handleSettlementFileReceived(event)`, `handleBrokerMessage(msg)`, `ReconciliationOutboxRelayService.runWorkerCycle(now?)`, `BrokerReconciliationEventPublisher.publish` / `publishSettlementFileReceived` + Support/Admin REST API (`/api/v1/reconciliation/...`) | Support/Admin APIs, nightly scheduler, standalone `reconciliation-worker` (`dist/worker/reconciliation.worker.js`) |
| `payments` | `PaymentsService`, `PaymentStateMachine`, `PAYMENT_FINANCIAL_GATEWAY`, `PAYMENT_BILLER_GATEWAY` | `initiatePayment`, `approveAgentPaymentOtp`, `findByReference`, `findByIdForRequester`, `findPaymentForInternalWorkflow`, `findPaymentsForReconciliation`, `resolvePaymentFromReconciliation`, `getPaymentStateHistory`, `listPayments`, `processBillerCallback`, `requeryUnknownPayment`, `processDueUnknownRetries`, `retryFailedHoldRelease`, `assertTransition` | `refunds`, `disputes`, `reconciliation` |
| `refunds` | `RefundsService` | `executeCompletedPaymentRefund(approver, dto, ip?)`, `listRefunds(query, requester)`, `getRefundByIdForRequester(id, requester)` | `disputes` |
| `disputes` | `DisputesService` | `openDispute`, `listMyDisputes`, `listDisputes`, `getDisputeByIdForRequester`, `approveDispute`, `rejectDispute` | Customer & Support APIs |
| `audit` | `AuditService` | `record(input, tx?)`, `findByEntity(type, id, tx?)`, `findById(id)`, `queryAuditLogs(query)` + Admin/Support read-only API (`/api/v1/audit-logs`) | All domain modules |
| `fraud` | `FraudService` *(Chain of Responsibility: `AccountStatusFraudCheck` → `SinglePaymentLimitFraudCheck` → `RollingDailyLimitFraudCheck` → `VelocityLimitFraudCheck`)* | `evaluatePaymentEligibility(userId, billAmount, options?)`, `evaluateVelocityWindow(userId, options?)`, `getEligibilityCheckOrder()` | `payments` |
| `notifications` | `NotificationsService`, `OutboxRelayService`, `NotificationTemplateEngine`, `NotificationAdapterRegistry`, `NOTIFICATION_ADAPTERS`, `NOTIFICATION_EVENT_BROKER`, `NOTIFICATION_EVENT_OBSERVERS` *(Observer Pattern + Redis Streams / InMemory broker)* | `enqueueNotification(payload, tx?)`, `handleConsumedOutboxEvent(message, now?)`, `processPendingRetries(now?)`, `findByPaymentId(paymentId)`, `OutboxRelayService.runWorkerCycle(now?)` | `wallets`, `payments`, `refunds`, `disputes`, `reconciliation`, standalone `notification-worker` |
| `promotions` | `PromotionsService` | `findActivePromotionForBiller(billerId, at)`, `configurePromotion(dto, actorId)` | `fees` |

---

## 4. Shared Contracts (`backend/src/common/` & `backend/src/prisma/`)
- **Enums (`common/enums/domain.enums.ts`):** All 29 PostgreSQL/Prisma enums.
- **References & Money (`common/types/shared-contracts.interface.ts`):** `UserReference`, `WalletReference`, `BillerReference`, `PaymentReference`, `MoneyAmount`, `PaginatedResult<T>`, `DECIMAL_AMOUNT_PATTERN`, `PERCENTAGE_POINTS_PATTERN`, `POSITIVE_BIGINT_STRING_PATTERN`.
- **Serialization & Exact Math (`common/utils/serialization.util.ts`):** `serializeApiValue`, `toMoneyString`, `applyPercentagePoints`, `sumMoneyAmounts`.
- **Transactions (`prisma/prisma.types.ts`):** `PrismaTransactionClient`, `FinancialTransactionOptions`.
- **Errors (`common/exceptions/domain.exception.ts`):** `DomainErrorCode`, `DomainException`.
- **Shared Redis Streams Transport (`common/broker/redis-streams.client.ts`):** Domain-agnostic RESP2/TCP Redis Streams client (`PING`, `AUTH`, `XADD`, `XGROUP CREATE ... MKSTREAM`, `XREADGROUP`, `XAUTOCLAIM`, `XACK`) reused by `NotificationsModule` and `ReconciliationModule` without cross-domain coupling.
