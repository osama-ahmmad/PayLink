# PayLink — Backend Module Catalog & Team Ownership Matrix

**Document date:** 2026-12-17
**Sources:** `docs/requirements.md` (`FR-01`–`FR-28`, `UC-01`–`UC-12`), `docs/design/paylink-erd.md`, `docs/design/class_diagram.md`, `docs/openapi.json`, `backend/src/`.

> [!NOTE]
> **Prisma Model Responsibility Rule:** Listed Prisma models represent each module's **primary domain responsibilities**, not exclusive database ownership. Cross-module relationships are preserved in PostgreSQL and accessed across module boundaries through exported NestJS services or explicitly defined interfaces.

---

## 1. Shared Infrastructure & Active HTTP Modules

| Module | Directory | Primary Models | Active HTTP Endpoints | Service Contracts | Dependencies | Auth / Roles | Status |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **App** | `backend/src/` | — | `GET /`, `GET /api/docs` (Swagger UI), `GET /api/docs-json` (OpenAPI 3.0) | `AppService.getHello()`, `configureApp` (`setupSwagger`) | All registered modules | Public | **Implemented** |
| **Config** | `backend/src/config/` | — | — | `validateEnv` (`ConfigModule`) | None | Internal | **Implemented** |
| **Prisma** | `backend/src/prisma/` | All 25 Prisma models (client boundary) | — | `PrismaService` (`$connect`, `$disconnect`, `checkHealth`) | `ConfigModule` | Internal | **Implemented** |
| **Health** | `backend/src/health/` | — | `GET /health/db` | `HealthService.checkDatabase()` | `PrismaModule` | Public | **Implemented** |
| **Common** | `backend/src/common/` | — | — | `BearerAuthGuard`, `RolesGuard`, `ParseBigIntPipe`, `ApiResponseInterceptor`, `SafeHttpExceptionFilter`, `@Roles`, `@CurrentUser`, 29 domain enums, shared `RedisStreamsClient` (`common/broker/`), Swagger/OpenAPI config & response models (`common/swagger/`, `docs/openapi.json`) | `generated/prisma`, `@nestjs/swagger` | Shared | **Implemented** |

---

## 2. Team Ownership Groups (17 Bounded Domain Modules)

### Group 1 — Identity & Administration (`backend/src/modules/identity-administration/`)
- **Owner:** **Shimaa**
- **Responsibilities:** User Management, Authentication & Authorization, KYC, Admin Management, and administrative Limits & Configurations (`FR-01`, `FR-02`, `FR-21`, `FR-24`).
- **Target Deliverables:** Auth APIs, User APIs, KYC APIs, Admin APIs.
- **Architectural Notes:**
  - Administrative Limits & Configurations (`LimitConfiguration`) is implemented directly in `modules/identity-administration/limits/` (`LimitsModule`, `LimitsService`) under Shimaa's ownership, while cross-cutting fraud detection and velocity checks remain in `modules/supporting/fraud/` (`FraudModule` consumes `LimitsService`).

| Module | Path (`backend/src/...`) | Primary Prisma Models | Traceable Requirements | DTOs / Interfaces / Policies | Dependencies | Authorization | Status |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **auth** | `modules/identity-administration/auth/` | *(Reads `User` via `UsersService`)* | `FR-01`, `ASM-07`, `AMB-06`, `NFR-SEC-01` | `LoginCredentialsDto`, `AuthLoginResult`, `AuthenticatedUser`, HS256 JWT (`TOKEN_VERIFIER`) | `UsersModule` | Public (`POST /api/v1/auth/login`); Bearer JWT (`GET /api/v1/auth/me`) + global `BearerAuthGuard` / `RolesGuard` | **Implemented & Tested** |
| **users** | `modules/identity-administration/users/` | `User` *(initializes `Wallet` + `AVAILABLE`/`HELD` `LedgerAccount`s on customer/agent provisioning)* | `FR-01`, `FR-21`, `US-01`, `US-29`, `UC-08`, `STK-04`, `APR-03`, `DEC-07` | `RegisterCustomerDto`, `UpdateOwnProfileDto`, `CreateUserByAdminDto`, `UpdateUserRoleDto`, `UpdateAccountBlockDto`, `DeactivateUserDto`, `ListUsersQueryDto`, `UserProfileDto` | `PrismaModule`, `AuditModule` | Public (`register`); Authenticated owner (`me`, `:id`); `SUPPORT`/`ADMIN` (list, view, block/unblock); `ADMIN` (provision, role, soft-deactivate) | **Implemented & Tested** |
| **kyc** | `modules/identity-administration/kyc/` | `KycSubmission` | `FR-02`, `US-02`, `US-03`, `UC-08`, `ASM-06`, `APR-09`, `DEC-11` | `SubmitKycDto`, `ReviewKycSubmissionDto`, `ListKycSubmissionsQueryDto`, `KycSubmissionResponseDto`, `assertKycReviewerInvariant` | `PrismaModule`, `UsersModule`, `AuditModule` | `CUSTOMER` (submit, list own, view own); `ADMIN` (list all, view, approve/reject per `APR-09`; see `DEC-11`) | **Implemented & Tested** |
| **limits** | `modules/identity-administration/limits/` | `LimitConfiguration` | `FR-18`, `FR-24`, `US-30`, `UC-11`, `BR-PAY-01..02`, `DEC-03` | `UpdateLimitConfigurationDto`, `TierLimitPolicy`, `ValidatePaymentLimitInput` | `PrismaModule`, `AuditModule` | `ADMIN` (`GET /api/v1/limits`, `GET /api/v1/limits/:tier`, `PUT /api/v1/limits`); internal read & validation by `FraudService` / Wallet / Payment modules | **Implemented & Tested** |

---

### Group 2 — Biller Management (`backend/src/modules/biller-management/`)
- **Owner:** **Ahmed**
- **Responsibilities:** Biller Management, Biller Catalog, Bill Inquiry, Biller Service Schemas, External Biller Integrations (`FR-06`, `FR-07`, `FR-08`, `FR-15`).
- **Target Deliverables:** Biller APIs, Inquiry APIs, Integration Adapters (ElectroCo REST sync, AquaCo SOAP/XML, TopUpNet REST async, NetCo batch CSV).

| Module | Path (`backend/src/...`) | Primary Prisma Models | Traceable Requirements | DTOs / Interfaces / Policies | Dependencies | Planned Authorization | Status |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **billers** | `modules/biller-management/billers/` | `Biller`, `BillerServiceSchema` | `FR-06`, `FR-07`, `FR-15`, `US-08..10`, `UC-10`, `BR-BIL-01`, `BR-BIL-03`, `NFR-MOD-01` | `CreateBillerDto`, `UpdateBillerDto`, `UpdateBillerStatusDto`, `UpdateBillerServiceSchemasDto`, `ListBillersQueryDto`, `BillerSchemaValidationService`, `BillerAdapter` port + `ElectroCoAdapter` (REST API v2, exact `BigInt` piaster math, HMAC-SHA256 signing via `electroco-v2.util.ts`), `AquaCoAdapter`, `TopUpNetAdapter`, `NetCoAdapter`, `BillerAdapterFactory` (+ runnable Docker mock servers in `mock-billers/`) | `PrismaModule`, `AuditModule` | `CUSTOMER`/`AGENT`/`SUPPORT` (active catalog & schema read); `ADMIN` (create/update/status/schemas & full listing) | **Implemented & Tested (ElectroCo v2 + Live Mock Servers + PostgreSQL E2E)** |
| **bill-inquiries** | `modules/biller-management/bill-inquiries/` | `BillInquiry` | `FR-08`, `US-11`, `US-12`, `APR-07`, `UC-01`, `UC-02` | `CreateBillInquiryDto`, `ListBillInquiriesQueryDto`, `BillInquiryResponseDto`, `PaymentInquiryContextDto` (`validateInquiryForPayment`, `markInquiryConsumed`) | `PrismaModule`, `BillersModule`, `FeesModule` | `CUSTOMER`, `AGENT` (create & list own); Owner or `SUPPORT`/`ADMIN` (read by ID/reference) | **Implemented & Tested (Live Mock Servers + PostgreSQL E2E)** |

---

### Group 3 — Wallet & Financial Management (`backend/src/modules/wallet-financial/`)
- **Owner:** **Mohammed**
- **Responsibilities:** Wallet Management, Wallet Funding / Top-up, Double-Entry Ledger, Fees & Commissions, Agent Wallet Operations (`FR-03`, `FR-04`, `FR-05`, `FR-16`, `FR-17`, `FR-28`).
- **Target Deliverables:** Wallet APIs, Ledger Services, Financial Operations.
- **Architectural Notes:**
  - `reconciliation` is **provisionally** placed under `wallet-financial/`; **its final ownership requires team confirmation**.

| Module | Path (`backend/src/...`) | Primary Prisma Models | Traceable Requirements | DTOs / Interfaces / Policies | Dependencies | Planned Authorization | Status |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **wallets** | `modules/wallet-financial/wallets/` | `Wallet`, `WalletFundingTransaction` | `FR-03`, `FR-04`, `FR-17`, `US-04..07`, `UC-02`, `UC-03`, `AMB-03..04`, `ASM-04..05`, `DEC-08` | `SimulatedCardTopUpDto`, `AgentCashTopUpDto`, `ListWalletFundingsQueryDto`, `WalletDetailsDto`, `WalletFundingResultDto`, `AgentWalletSummaryDto` | `PrismaModule`, `UsersModule`, `LedgerModule`, `AuditModule`, `NotificationsModule` | `CUSTOMER`/`AGENT` (own wallet, history, card top-up); `AGENT` (cash top-up, agent summary/commissions); `SUPPORT`/`ADMIN` (wallet inspection) | **Implemented & Tested** |
| **ledger** | `modules/wallet-financial/ledger/` | `LedgerAccount`, `JournalTransaction`, `LedgerEntry` | `FR-05`, `FR-28`, `BR-FIN-01..03`, `APR-05`, `APR-10`, `DEC-04..05` | `LedgerEntryLineInput`, `PostJournalTransactionInput`, `DerivedWalletBalance`, `HoldPaymentFundsInput`, `SettlePaymentHoldInput`, `ReleasePaymentHoldInput`, `PostDisputeRefundInput`, `DailyOperationalTotals` | `PrismaModule`, `AuditModule` | Internal posting service (no arbitrary entry API); `ADMIN` (daily totals `FR-28`) | **Implemented & Tested** |
| **fees** | `modules/wallet-financial/fees/` | `FeeConfiguration` | `FR-16`, `FR-17`, `FR-24`, `BR-FEE-01..05`, `DEC-01`, `UC-11` | `UpsertFeeConfigurationDto`, `CalculateFeePreviewDto`, `FeeStrategy` (`FixedFeeStrategy`, `PercentageFeeStrategy`, `TieredFeeStrategy`, `PromoZeroFeeStrategy`), `FeeBreakdown` | `PrismaModule`, `BillersModule`, `PromotionsModule`, `AuditModule` | `ADMIN` (configure); `ADMIN`/`SUPPORT` (list all); authenticated roles (get by biller, fee preview); internal read by `BillInquiries` & `Payments` | **Implemented & Tested** |
| **reconciliation** | `modules/wallet-financial/reconciliation/` | `SettlementFile`, `ReconciliationReport`, `ReconciliationEntry`, `OutboxEvent` | `FR-26`, `US-27`, `UC-07`, Hard Case #7, `ADR-002` | `IngestSettlementFileDto`, `ListReconciliationReportsQueryDto`, `ListReconciliationEntriesQueryDto`, `ListDiscrepanciesQueryDto`, `UpdateReconciliationReportStatusDto`, `SettlementParserRegistry` (`NetCoSettlementParser`, `StandardBillerSettlementCsvParser`), `reconciliation-matcher.util`, `LocalSettlementFileStorage`, `RedisStreamsReconciliationBroker`, `InMemoryReconciliationBroker`, `BrokerReconciliationEventPublisher`, `ReconciliationEventConsumer`, `ReconciliationOutboxRelayService`, standalone `reconciliation-worker` (`dist/worker/reconciliation.worker.js`) | `PrismaModule`, `BillersModule`, `PaymentsModule`, `AuditModule`, `NotificationsModule` | `SUPPORT`, `ADMIN` (`/api/v1/reconciliation/...`) & async Redis Streams worker | **Implemented & Tested (Phase 2 Broker Evolution Complete)** |

---

### Group 4 — Payments & Transaction Processing (`backend/src/modules/payment-processing/`)
- **Owner:** **Osama**
- **Responsibilities:** Payment Orchestration, Payment State Management, Refunds, Payment Callbacks, Payment Retry Logic, Dispute Tickets (`FR-09`–`FR-14`, `FR-17`, `FR-20`, `FR-27`).
- **Target Deliverables:** Payment APIs, Refund APIs, Transaction Processing.
- **Architectural Notes:**
  - `disputes` (`DisputeTicket`) remains independently modeled and must **not** be merged into `refunds` (`RefundTransaction`, `APR-04`).

| Module | Path (`backend/src/...`) | Primary Prisma Models | Traceable Requirements | DTOs / Interfaces / Policies | Dependencies | Planned Authorization | Status |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **payments** | `modules/payment-processing/payments/` | `Payment`, `PaymentStateHistory`, `PaymentCallback`, `AgentPaymentApproval` | `FR-09..15`, `FR-17`, `FR-20`, `UC-01`, `UC-02`, `UC-04`, `UC-05` | `InitiatePaymentDto`, `ApproveAgentPaymentOtpDto`, `ProcessBillerCallbackDto`, `ReceiveBillerCallbackBodyDto`, `ListPaymentsQueryDto`, `PaymentStateMachine`, `payment-retry.policy` | `PrismaModule`, `UsersModule`, `LimitsModule`, `WalletsModule`, `LedgerModule`, `BillersModule`, `BillInquiriesModule`, `FeesModule`, `FraudModule`, `AuditModule`, `NotificationsModule` | `CUSTOMER`, `AGENT` (pay/OTP); Owner/`SUPPORT`/`ADMIN` (search/history); `@Public()` + signature verifier (callbacks); `SUPPORT`/`ADMIN` (retries/hold-release) | **Implemented & Tested** |
| **refunds** | `modules/payment-processing/refunds/` | `RefundTransaction` | `FR-27`, `BR-REF-01`, `AMB-01`, `UC-06` | `CreateCompletedPaymentRefundDto`, `ListRefundsQueryDto`, `RefundTransactionDto` | `PrismaModule`, `PaymentsModule`, `UsersModule`, `LedgerModule`, `BillersModule`, `AuditModule`, `NotificationsModule` | `SUPPORT`/`ADMIN` (execute/list); Owner/`SUPPORT`/`ADMIN` (read) | **Implemented & Tested** |
| **disputes** | `modules/payment-processing/disputes/` | `DisputeTicket` | `FR-27`, `US-28`, `UC-06`, `APR-04`, `DEC-09`, `DEC-11` | `OpenDisputeTicketDto`, `ResolveDisputeTicketDto`, `ListDisputesQueryDto`, `DisputeTicketDto` | `PrismaModule`, `PaymentsModule`, `RefundsModule`, `UsersModule`, `AuditModule`, `NotificationsModule` | `CUSTOMER` (open/list own); `SUPPORT`/`ADMIN` (list/approve/reject — see `DEC-11`) | **Implemented & Tested** |

---

### Supporting & Cross-Cutting Modules (`backend/src/modules/supporting/`)
- **Owner:** **Pending Team Assignment** *(not arbitrarily assigned)*

| Module | Path (`backend/src/...`) | Primary Prisma Models | Traceable Requirements | DTOs / Interfaces | Dependencies | Ownership & Boundary Notes | Status |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **audit** | `modules/supporting/audit/` | `AuditLog` | `FR-25`, `NFR-AUD-01`, `UC-12`, `APR-11`, `DEC-06` | `RecordAuditLogInput`, `AuditLogResponseDto`, `ListAuditLogsQueryDto`, `AUDIT_ENTITY_TYPES` | `PrismaModule` | Owned by **Shimaa**. Preserves immutable financial & administrative audit logging across all groups (`trg_audit_logs_immutable`), sanitizes secrets/KYC refs, and exposes read-only Admin/Support query APIs (`/api/v1/audit-logs`). | **Implemented & Tested** |
| **fraud** | `modules/supporting/fraud/` | *(Reads `LimitConfiguration` via `LimitsService`, `User` via `UsersService`, read-only `Payment` windows)* | `FR-18`, `FR-19`, `UC-09`, `BR-PAY-01..02`, `BR-FRD-01` | `FraudEvaluationOptions`, `FraudCheckContext`, `FraudCheckHandler`, `AccountStatusFraudCheck`, `SinglePaymentLimitFraudCheck`, `RollingDailyLimitFraudCheck`, `VelocityLimitFraudCheck` (Chain of Responsibility) | `PrismaModule`, `UsersModule`, `LimitsModule` | Owned by **Shimaa**. Executes ordered pre-hold fraud & limit checks atomically inside caller's wallet-locked `tx` without owning balances, ledger postings, or payment transitions. | **Implemented & Tested** |
| **notifications** | `modules/supporting/notifications/` | `Notification`, `OutboxEvent` *(disjoint `ALL_NOTIFICATION_EVENT_TYPES`)* | `FR-22`, `FR-23`, `US-26`, `BR-NOT-01`, `ADR-002` | `NotificationAdapter` (`Sms`/`Push`/`Email`), `NotificationAdapterRegistry`, `NotificationTemplateEngine`, `OutboundNotificationPayload`, `NotificationEventObserver`, `OutboxRelayService`, `RedisStreamsNotificationBroker` / `InMemoryNotificationBroker` (via shared `RedisStreamsClient`) | `PrismaModule` | Owned by **Osama**. Transactional outbox + Redis Streams (`paylink:notifications:events`) + standalone `notification-worker` (`dist/worker/notifications.worker.js`); intentionally exposes **0 HTTP routes** in OpenAPI. | **Implemented & Tested (Phase 2 Broker Evolution Complete)** |
| **promotions** | `modules/supporting/promotions/` | `Promotion` | `FR-16`, `FR-24`, `US-31`, `BR-FEE-04`, `APR-08` | `ConfigurePromotionDto`, `ListPromotionsQueryDto`, `PromotionResponseDto`, `PromotionsService` (`findActivePromotionForBiller`, `configurePromotion`, `listPromotions`, `listPromotionsForBiller`) | `PrismaModule`, `BillersModule`, `AuditModule` | Remains an independent domain module separated from `Biller` and `FeeConfiguration`; exposes **3 Admin HTTP endpoints** (`/api/v1/promotions`, `/api/v1/promotions/billers/:billerId`) documented in `docs/openapi.json` and consumed by `FeesService`. | **Implemented & Tested** |

---

## 3. Team Ownership & API Testing Matrix

> All **17 HTTP controllers (78 operations across 65 paths, 104 schemas)** in `docs/openapi.json` are implemented and verified by unit & PostgreSQL 17 E2E suites (`70/70` unit files, `44/44` E2E files). `FraudModule` and `NotificationsModule` are intentionally non-HTTP internal/worker modules (0 routes). API tester assignments remain **Unassigned** until confirmed by the team.

| Group | Module | Backend Owner | HTTP Routes (`docs/openapi.json`) | Postman Collection Path | Implementation Status |
| :--- | :--- | :--- | :--- | :--- | :--- |
| Infrastructure | `app` (Root) | Shared | 1 (`GET /`) | `backend/postman/collections/paylink-system/` | **Implemented & Tested** |
| Infrastructure | `health` | Shared | 1 (`GET /health/db`) | `backend/postman/collections/paylink-system/` | **Implemented & Tested** |
| Group 1 — Identity & Admin | `auth` | **Shimaa** | 2 | `backend/postman/collections/paylink-identity-administration/Auth/` | **Implemented & Tested** |
| Group 1 — Identity & Admin | `users` | **Shimaa** | 9 | `backend/postman/collections/paylink-identity-administration/Users/` | **Implemented & Tested** |
| Group 1 — Identity & Admin | `kyc` | **Shimaa** | 5 | `backend/postman/collections/paylink-identity-administration/KYC/` | **Implemented & Tested** |
| Group 1 — Identity & Admin | `limits` | **Shimaa** | 3 | `backend/postman/collections/paylink-identity-administration/Admin Limits/` | **Implemented & Tested** |
| Group 2 — Biller Management | `billers` | **Ahmed** | 8 | `backend/postman/collections/paylink-biller-management/Billers/` & `Service Schemas/` | **Implemented & Tested (ElectroCo v2)** |
| Group 2 — Biller Management | `bill-inquiries` | **Ahmed** | 4 | `backend/postman/collections/paylink-biller-management/Bill Inquiries/` | **Implemented & Tested** |
| Group 3 — Wallet & Financial | `wallets` | **Mohammed** | 9 | `backend/postman/collections/paylink-wallet-financial/Wallets/` | **Implemented & Tested** |
| Group 3 — Wallet & Financial | `ledger` | **Mohammed** | 1 | `backend/postman/collections/paylink-wallet-financial/Ledger/` | **Implemented & Tested** |
| Group 3 — Wallet & Financial | `fees` | **Mohammed** | 4 | `backend/postman/collections/paylink-wallet-financial/Fees/` | **Implemented & Tested** |
| Group 3 — Wallet & Financial | `reconciliation` | **Ahmed** *(Broker Evolution: Shimaa)* | 6 (+ Redis Streams worker) | `backend/postman/collections/paylink-wallet-financial/Reconciliation/` *(6 live routes; Postman collection pending)* | **Implemented & Tested (Redis Streams + Worker)** |
| Group 4 — Payment Processing | `payments` | **Osama** | 10 | `backend/postman/collections/paylink-payment-processing/{Payments,Callbacks,Retries}/` | **Implemented & Tested** |
| Group 4 — Payment Processing | `refunds` | **Osama** | 3 | `backend/postman/collections/paylink-payment-processing/Refunds/` | **Implemented & Tested** |
| Group 4 — Payment Processing | `disputes` | **Osama** | 6 | `backend/postman/collections/paylink-payment-processing/Disputes/` | **Implemented & Tested** |
| Supporting (Cross-Cutting) | `audit` | **Shimaa** | 3 | *(3 read-only query endpoints live; Postman collection pending)* | **Implemented & Tested** |
| Supporting (Cross-Cutting) | `fraud` | **Shimaa** | 0 *(internal Chain of Responsibility)* | *(Cross-cutting service invoked atomically inside `POST /api/v1/payments`)* | **Implemented & Tested** |
| Supporting (Cross-Cutting) | `notifications` | **Osama** | 0 *(async outbox + Redis Streams worker)* | *(Standalone `notification-worker`, `ADR-002` — no HTTP endpoints by design)* | **Implemented & Tested (Redis Streams + Worker)** |
| Supporting (Cross-Cutting) | `promotions` | Shared | 3 | *(3 Admin endpoints live & documented in `docs/openapi.json`)* | **Implemented & Tested** |
