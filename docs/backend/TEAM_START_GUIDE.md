# PayLink — Team Start Guide & Developer Onboarding

**Document date:** 2026-12-06  
**Target Branch for PRs:** `main`  
**Related Standards:** [API_STANDARDS.md](API_STANDARDS.md) | [MODULE_CONTRACTS.md](MODULE_CONTRACTS.md) | [POSTMAN_SETUP.md](../testing/POSTMAN_SETUP.md) | [DECISION_REGISTER.md](../database/DECISION_REGISTER.md)  
**Stack:** Node.js 26, NestJS 12, TypeScript 6 (ESM), Prisma 7.10.1, PostgreSQL 17, Vitest 5, `class-validator` + `class-transformer`, Postman Native Git (Free)

This guide explains how **Shimaa**, **Ahmed**, **Mohammed**, and **Osama** can pull the finalized foundation from `main` and immediately implement their assigned Core Modules in parallel without conflicts.

---

## 1. Quick Start (First-Time Setup)

```powershell
# 1. Clone and sync with main
git clone <paylink-repo-url>
Set-Location PayLink
git checkout main
git pull origin main

# 2. Create your local environment files (both are git-ignored — never commit)
Copy-Item .env.example .env
Copy-Item backend/.env.example backend/.env
# Edit POSTGRES_PASSWORD in .env and match the password in backend/.env DATABASE_URL

# 3. Start PostgreSQL 17 via Docker Compose
docker compose up -d db

# 4. Install dependencies, apply migrations, generate Prisma Client, and verify
Set-Location backend
npm ci
npm run db:migrate:deploy
npm run db:generate
npm run typecheck
npm test
npm run test:e2e

# 5. Start the dev server (http://localhost:3000)
npm run start:dev
```

---

## 2. Team Ownership & Developer Starting Guides

### Group 1 — Identity & Administration (**Owner: Shimaa**)
- **Folder:** `backend/src/modules/identity-administration/` (`auth/`, `users/`, `kyc/`, `limits/`)
- **Primary Prisma Models:** `User`, `KycSubmission`, `LimitConfiguration` *(primary responsibilities, not exclusive ownership)*
- **Exported Public Services:** `AuthService`, `UsersService`, `KycService`, `LimitsService`
- **Dependencies:** `PrismaModule`, `AuditModule` (via `AuditService`)
- **Pre-Built Foundation Available:**
  - `assertKycReviewerInvariant` in `kyc/policies/kyc-review.policy.ts` + DB constraint `kyc_submissions_reviewer_rule_chk` (`APR-09`)
  - Validated DTOs: `LoginCredentialsDto`, `RegisterCustomerDto`, `UpdateAccountBlockDto`, `SubmitKycDto`, `ReviewKycSubmissionDto`, `UpdateLimitConfigurationDto`
  - Shared guards & decorators: `RolesGuard`, `@Roles(...)`, `@CurrentUser()`, `AuthenticatedUser`
- **Postman Collection:** `backend/postman/collections/paylink-identity-administration/` (`Auth`, `Users`, `KYC`, `Admin Limits`)
- **Start Here:** Implement JWT auth strategy/guard in `auth/`, customer registration (creating initial `User` + `Wallet` + `AVAILABLE`/`HELD` `LedgerAccount`s in one transaction in coordination with Mohammed's `WalletsService`/`LedgerService`), manual block/unblock with `AuditService`, and KYC submit/review endpoints.

### Group 2 — Biller Management (**Owner: Ahmed**)
- **Folder:** `backend/src/modules/biller-management/` (`billers/`, `bill-inquiries/`)
- **Primary Prisma Models:** `Biller`, `BillerServiceSchema`, `BillInquiry`
- **Exported Public Services & Ports:** `BillersService`, `BillInquiriesService`, `BillerAdapter` (`billers/interfaces/biller-adapter.interface.ts`)
- **Dependencies:** `PrismaModule`, `AuditModule`, `FeesModule` (via `FeesService` for inquiry fee preview)
- **Pre-Built Foundation Available:**
  - `BillerAdapter` hexagonal port for ElectroCo (REST sync, 10s timeout), AquaCo (SOAP/XML), TopUpNet (REST async), and NetCo (batch CSV)
  - Validated DTOs: `CreateBillerDto` (nested `serviceSchemas` validation), `CreateBillInquiryDto` (mandatory `billerId` per `APR-07`)
- **Postman Collection:** `backend/postman/collections/paylink-biller-management/` (`Billers`, `Bill Inquiries`)
- **Start Here:** Implement biller catalog CRUD & active catalog listing in `billers/`, concrete protocol adapters implementing `BillerAdapter`, and live bill inquiry orchestration in `bill-inquiries/` (calling `FeesService.calculateFeeBreakdown`).

### Group 3 — Wallet & Financial Management (**Owner: Mohammed**)
- **Folder:** `backend/src/modules/wallet-financial/` (`wallets/`, `ledger/`, `fees/`, `reconciliation/` *[provisional]*)
- **Primary Prisma Models:** `Wallet`, `WalletFundingTransaction`, `LedgerAccount`, `JournalTransaction`, `LedgerEntry`, `FeeConfiguration`, `SettlementFile`, `ReconciliationReport`, `ReconciliationEntry`
- **Exported Public Services & Ports:** `WalletsService`, `LedgerService`, `FeesService`, `ReconciliationService`, `FeeStrategy` (`fees/interfaces/fee-strategy.interface.ts`), `PostJournalTransactionInput` (`ledger/interfaces/ledger-posting.interface.ts`)
- **Dependencies:** `PrismaModule`, `UsersModule`, `BillersModule`, `PromotionsModule`, `AuditModule`, `NotificationsModule` *(and `PaymentsModule` downstream for `ReconciliationModule`)*
- **Pre-Built Foundation Available:**
  - `PrismaService.runInTransaction(...)` + `PrismaTransactionClient` (`tx`) support on `LedgerService`, `AuditService`, `NotificationsService`
  - DB `CHECK` constraints enforcing positive ledger entries, `AVAILABLE`/`HELD` vs `SYSTEM` account wallet rules (`DEC-05`), single-source journal links (`DEC-04`), and `AGENT_CASH` distinct source wallet (`DEC-08`)
  - Exact `DECIMAL(18, 2)` money & `DECIMAL(5, 2)` percentage-points standard (`DEC-01`)
  - Validated DTOs: `SimulatedCardTopUpDto`, `AgentCashTopUpDto`, `UpsertFeeConfigurationDto`, `IngestSettlementFileDto`
- **Postman Collection:** `backend/postman/collections/paylink-wallet-financial/` (`Wallets`, `Ledger`, `Fees`, `Reconciliation`)
- **Start Here:** Implement balanced double-entry posting and balance derivation in `ledger/` (using `SELECT ... FOR UPDATE` on wallet rows inside `tx`), simulated card & agent cash top-ups in `wallets/`, Strategy-pattern fee & 40% commission calculations in `fees/`, and settlement ingestion in `reconciliation/`.

### Group 4 — Payment Processing (**Owner: Osama**)
- **Folder:** `backend/src/modules/payment-processing/` (`payments/`, `refunds/`, `disputes/`)
- **Primary Prisma Models:** `Payment`, `PaymentStateHistory`, `PaymentCallback`, `AgentPaymentApproval`, `RefundTransaction`, `DisputeTicket`
- **Exported Public Services:** `PaymentsService`, `PaymentStateMachine`, `RefundsService`, `DisputesService`
- **Dependencies:** `PrismaModule`, `UsersModule`, `WalletsModule`, `LedgerModule`, `BillersModule`, `BillInquiriesModule`, `FeesModule`, `FraudModule`, `AuditModule`, `NotificationsModule`
- **Pre-Built Foundation Available:**
  - Fully tested `PaymentStateMachine` (`payments/state/payment-state-machine.ts`) enforcing all `FR-11` / `BR-PAY-05` / `AMB-01` transitions and Strict Rule 2.5
  - Validated DTOs: `InitiatePaymentDto`, `ProcessBillerCallbackDto`, `CreateCompletedPaymentRefundDto`, `OpenDisputeTicketDto`, `ResolveDisputeTicketDto`
- **Postman Collection:** `backend/postman/collections/paylink-payment-processing/` (`Payments`, `Refunds`, `Disputes`)
- **Start Here:** Implement idempotent payment orchestration (fraud check → hold funds in `tx` → dispatch via `BillerAdapter` with 10s timeout → settle/release/mark `UNKNOWN` + 1m/5m/15m retries + TopUpNet callback deduplication), `DisputeTicket` lifecycle in `disputes/`, and completed-payment bill-only refunds in `refunds/`.

---

## 3. Shared Foundation & Integration Contracts

| Shared Asset | Path (`backend/src/...`) | Purpose |
| :--- | :--- | :--- |
| All 29 Domain Enums | `common/enums/domain.enums.ts` | Single source of truth re-exported from generated Prisma Client |
| Shared Reference & Money Contracts | `common/types/shared-contracts.interface.ts` | `UserReference`, `WalletReference`, `BillerReference`, `PaymentReference`, `DECIMAL_AMOUNT_PATTERN`, `PERCENTAGE_POINTS_PATTERN`, `PaginatedResult<T>` |
| Pagination DTO | `common/dto/pagination-query.dto.ts` | Standardized validated `page` / `limit` query DTO |
| Auth Principal & RBAC | `common/types/authenticated-user.interface.ts`, `common/decorators/`, `common/guards/roles.guard.ts` | `@Roles(...)`, `@CurrentUser()`, `RolesGuard` (401/403 enforcement) |
| Global Validation | `common/pipes/app-validation.pipe.ts` | `ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true })` active globally in `main.ts` |
| BigInt Route Param Pipe | `common/pipes/parse-bigint.pipe.ts` | Validates positive integer route params into `bigint` |
| Shared Auth Guard & Token Verifier | `common/guards/bearer-auth.guard.ts`, `common/interfaces/token-verifier.interface.ts`, `common/decorators/public.decorator.ts` | `BearerAuthGuard`, `@Public()`, `TOKEN_VERIFIER` (exported by `AuthModule`) |
| Response Envelope & Serialization | `common/interceptors/api-response.interceptor.ts`, `common/utils/serialization.util.ts`, `app.setup.ts` | `/api/v1` prefix, `{ success: true, data, meta? }`, safe `BigInt`/`Decimal`/`Date` serialization, `toMoneyString`, `applyPercentagePoints`, `sumMoneyAmounts` |
| Standard Error Handling | `common/exceptions/domain.exception.ts`, `common/filters/http-exception.filter.ts` | `DomainException` (`DomainErrorCode`) + `SafeHttpExceptionFilter` (`{ success: false, error: { code, message, details? }, timestamp, path }`) |
| Atomic Transactions | `prisma/prisma.service.ts`, `prisma/prisma.types.ts` | `prisma.runInTransaction(async (tx) => ...)` + `PrismaTransactionClient` |

### Key Coding Rules
1. **ESM `.js` extensions:** All relative TypeScript imports must end with `.js` (`import { Foo } from './foo.js'`).
2. **Never trust client `userId`:** Always extract the actor from `@CurrentUser()`.
3. **Never use `number` / `float` for money:** Pass exact decimal strings in DTOs and compute via `Prisma.Decimal` with `ROUND_HALF_UP` to 2 decimal places (`DEC-01`).
4. **Never mutate another module's tables directly:** Call the owning module's exported service and pass `tx` when atomicity is required.
5. **No circular dependencies:** Keep the dependency graph strictly acyclic (tested by `backend/src/app.module.spec.ts`).

---

## 4. Team Git Workflow & Coordination

1. **Always branch from updated `main`:**
   ```powershell
   git checkout main
   git pull origin main
   git switch -c feat/<module-name>
   ```
   Suggested branch patterns (always branch from updated `main`):
   - `feat/identity-*` (Shimaa — e.g., `feat/identity-auth`, `feat/identity-kyc`, `feat/identity-limits`)
   - `feat/billers-*` (Ahmed — e.g., `feat/billers-catalog`, `feat/billers-inquiry`)
   - `feat/wallet-*` (Mohammed — e.g., `feat/wallet-ledger`, `feat/wallet-topup`, `feat/wallet-fees`)
   - `feat/payments-*` (Osama — e.g., `feat/payments-orchestrator`, `feat/payments-disputes`, `feat/payments-refunds`)
   - `test/postman/<module>`, `fix/<module>-<issue>`, `docs/<topic>`

   Suggested Conventional Commit format:
   - `feat(<module>): <short imperative summary>`
   - `fix(<module>): <short imperative summary>`
   - `test(<module>): <short imperative summary>`
   - `docs(<topic>): <short imperative summary>`
2. **Work inside your assigned ownership folder** and corresponding Postman collection.
3. **Coordinate shared contract changes:** Any PR modifying `backend/prisma/schema.prisma`, `backend/src/common/`, `backend/src/prisma/`, `backend/postman/environments/`, or an exported service interface used by another group requires review from affected owners before merge.
4. **Run all verification checks locally before opening a PR targeting `main`:**
   ```powershell
   npm --prefix backend run db:validate
   npm --prefix backend run typecheck
   npm --prefix backend run build
   npm --prefix backend run lint
   npm --prefix backend test
   npm --prefix backend run test:e2e
   ```
5. **Open a Pull Request targeting `main`** using `.github/PULL_REQUEST_TEMPLATE.md` (include summary, linked FR/UC IDs, test evidence, and any shared contract changes). **No direct commits to `main`.** CI must pass before merging.
