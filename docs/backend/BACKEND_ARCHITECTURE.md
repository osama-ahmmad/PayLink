# PayLink — Backend Architecture Specification

**Document date:** 2026-12-06  
**Framework:** NestJS 12 (`@nestjs/core` 12.0.1, Express adapter), Node.js 26, TypeScript 6 (ESM / `NodeNext`)  
**Persistence:** PostgreSQL 17 + Prisma 7.10.1 (`@prisma/adapter-pg`)  
**Testing:** Vitest 5 (`unplugin-swc`) + Supertest 7  

---

## 1. Architectural Style & Team Organization

PayLink is structured as a **Layered / Hexagonal Modular Monolith** (`docs/requirements.md` §5.1, `docs/design/architecture.md`) organized into **four team-owned business domain groups**, a **supporting cross-cutting domain group**, and **shared infrastructure**:

1. **Presentation Layer (HTTP / Webhook Transport):** NestJS Controllers, Guards (`RolesGuard`), Decorators (`@Roles`, `@CurrentUser`), Pipes (`ParseBigIntPipe`), and `SafeHttpExceptionFilter`. Controllers perform zero business logic and zero direct Prisma queries.
2. **Application & Domain Layer (`backend/src/modules/`):** 17 bounded NestJS domain modules grouped into four team ownership boundaries plus a supporting group for cross-cutting modules awaiting final ownership confirmation:
   - **Group 1 — Identity & Administration (`identity-administration/`, Owner: Shimaa):** `auth`, `users`, `kyc`, `limits` (`LimitConfiguration`).
   - **Group 2 — Biller Management (`biller-management/`, Owner: Ahmed):** `billers`, `bill-inquiries`.
   - **Group 3 — Wallet & Financial Management (`wallet-financial/`, Owner: Mohammed):** `wallets`, `ledger`, `fees`, `reconciliation` *(provisional — ownership requires team confirmation)*.
   - **Group 4 — Payments & Transaction Processing (`payment-processing/`, Owner: Osama):** `payments`, `refunds`, `disputes`.
   - **Supporting & Cross-Cutting (`supporting/`, Pending Team Ownership):** `audit`, `fraud`, `notifications`, `promotions`.
3. **Shared Infrastructure Layer (`common/`, `config/`, `health/`, `prisma/`, `generated/`):** Kept outside business ownership groups so all domain groups consume a single source of truth for Prisma access, environment validation, domain enums, guards, pipes, and error filters.
4. **Data & Messaging Layer:** PostgreSQL 17 (`docker-compose.yml`), transactional `outbox_events` ready to evolve Notifications and Reconciliation into event-driven consumers in Phase 2 (`RISK-06`).

> [!NOTE]
> The five directories under `backend/src/modules/` are **organizational ownership boundaries**, not wrapper NestJS modules. Each of the 16 domain modules remains directly registered in `AppModule` with explicit acyclic `imports` and `exports`.

---

## 2. Backend Folder Structure (`backend/src/`)

```text
backend/src/
├── modules/
│   ├── identity-administration/        # Group 1 — Owner: Shimaa
│   │   ├── auth/                       # JWT auth & credential verification
│   │   ├── users/                      # User accounts, roles, manual blocks
│   │   ├── kyc/                        # KYC submissions & APR-09 review policy
│   │   └── limits/                     # Admin Limits & Configurations (LimitConfiguration)
│   │
│   ├── biller-management/              # Group 2 — Owner: Ahmed
│   │   ├── billers/                    # Biller catalog, service schemas, BillerAdapter port
│   │   └── bill-inquiries/             # Live bill inquiry & fee preview
│   │
│   ├── wallet-financial/               # Group 3 — Owner: Mohammed
│   │   ├── wallets/                    # Wallet lifecycle, card/agent funding & agent wallet ops
│   │   ├── ledger/                     # Double-entry ledger accounts, journals, entries
│   │   ├── fees/                       # Fee configurations, FeeStrategy port, agent commission
│   │   └── reconciliation/             # Settlement files & reconciliation (provisional placement)
│   │
│   ├── payment-processing/             # Group 4 — Owner: Osama
│   │   ├── payments/                   # Payment orchestration, state machine, callbacks, retries
│   │   ├── refunds/                    # Completed-payment refund transactions (AMB-01)
│   │   └── disputes/                   # Independent DisputeTicket workflow (APR-04)
│   │
│   └── supporting/                     # Cross-cutting modules (final ownership pending)
│       ├── audit/                      # Immutable financial & administrative audit logs
│       ├── fraud/                      # Cross-cutting velocity & limit checks (reads LimitsService)
│       ├── notifications/              # Multi-channel notification dispatch & outbox events
│       └── promotions/                 # Independent promotional zero-fee campaigns (APR-08)
│
├── common/                             # Shared infrastructure
│   ├── decorators/                     # @Roles, @CurrentUser
│   ├── enums/                          # Re-exports 12 source-approved Prisma enums
│   ├── filters/                        # SafeHttpExceptionFilter
│   ├── guards/                         # RolesGuard
│   ├── pipes/                          # ParseBigIntPipe
│   └── types/                          # AuthenticatedUser principal contract
├── config/                             # Fail-fast env validation (NODE_ENV, PORT, DATABASE_URL)
├── health/                             # Implemented DB probe: GET /health/db
├── prisma/                             # Explicit PrismaModule & PrismaService (@prisma/adapter-pg)
├── generated/                          # Git-ignored generated Prisma Client (ESM)
│
├── app.controller.ts                   # Implemented root probe: GET /
├── app.controller.spec.ts
├── app.module.ts                       # Root module wiring all 16 domain + infra modules
├── app.module.spec.ts                  # Acyclic DI wiring test across all providers
├── app.service.ts
└── main.ts                             # Bootstrap, shutdown hooks, SafeHttpExceptionFilter
```

---

## 3. Cross-Group Boundaries, Shared Responsibilities & Pending Decisions

### Module Encapsulation & Dependency Rules
- **No global domain modules:** Only `ConfigModule` is global. `PrismaModule` and all 16 domain modules use explicit `imports` and `exports`.
- **Zero circular dependencies:** The module dependency graph across all groups is strictly acyclic (verified by `backend/src/app.module.spec.ts` with zero `forwardRef` usages).
- **Primary Prisma model responsibilities (not exclusive ownership):** Each Prisma model has a primary domain module responsible for its core lifecycle and writes, while necessary cross-module relationships are preserved and accessed through exported services or defined interfaces rather than bypassing another module's internals.
- **No duplicate logic or empty placeholders:** No empty `admin/` or `limits/` wrapper modules exist. Administrative endpoints live in the domain modules that hold the corresponding data (`users`, `kyc`, `billers`, `fees`, `promotions`, `fraud`, `ledger`) with coordinated ownership across groups.

### Pending Organizational & Ownership Decisions
1. **Fraud & Limits Split (`identity-administration/limits/` vs `supporting/fraud/`):**
   - **Shimaa (Group 1)** owns **`limits/`** (`LimitsModule`, `LimitsService`, `LimitConfiguration`) directly under `modules/identity-administration/limits/`.
   - Cross-cutting fraud detection and velocity checks (`FR-18`, `FR-19`, `BR-FRD-01`) remain in `modules/supporting/fraud/` (`FraudModule` imports `LimitsModule` one-way) with final `fraud` module ownership pending team approval.
2. **Reconciliation (`modules/wallet-financial/reconciliation/`):**
   - Provisionally placed under Group 3 (`wallet-financial`, Mohammed) because daily settlement files reconcile financial totals; **final ownership requires team confirmation** (as it also coordinates closely with `payments` and `billers`).
3. **Supporting Modules (`audit`, `fraud`, `notifications`, `promotions`):**
   - Kept under `modules/supporting/` until the team formally assigns owners:
     - `promotions` remains an independent domain module (`APR-08`).
     - `audit` preserves immutable financial and administrative audit logging (`FR-25`).
     - `notifications` remains reusable across all business modules (`FR-22`, `FR-23`).

### Financial, Security & Runtime Invariants
- **Exact decimal representation:** DTOs and cross-module financial interfaces pass amounts as exact decimal strings (`string`), persisted via Prisma `Decimal`. IEEE 754 floats are prohibited (`BR-FIN-01`, `NFR-NUM-01`).
- **Atomic transaction boundaries:** Operations spanning balance checks, holds, settlements, commissions, refunds, or state transitions must run inside `prisma.$transaction(...)` with row-level locking (`SELECT ... FOR UPDATE`) on the target wallet (`BR-FIN-03`, `NFR-CORR-01`).
- **State machine enforcement:** Every `Payment.status` transition must be validated through `PaymentStateMachine.assertTransition(current, next)` (`FR-11`, `BR-PAY-05`).
- **Principal derivation & RBAC:** Controllers derive actor identity strictly from `@CurrentUser()` (`AuthenticatedUser`), enforce role metadata via `@Roles(...)` + `RolesGuard`, and return sanitized errors via `SafeHttpExceptionFilter` (`NFR-SEC-01`).
- **ESM imports:** All internal TypeScript imports use explicit `.js` extensions per `"type": "module"` and `"moduleResolution": "NodeNext"`.

---

## 4. Existing vs. Planned Implementation Status

| Layer / Capability | Status | Details |
| :--- | :--- | :--- |
| Config validation (`validateEnv`) | **Implemented & Tested** | `NODE_ENV`, `PORT`, `DATABASE_URL` |
| Prisma 7 + PostgreSQL adapter (`PrismaService`) | **Implemented & Tested** | Lifecycle hooks (`$connect`, `$disconnect`), `checkHealth()` |
| Root & DB health HTTP routes (`GET /`, `GET /health/db`) | **Implemented & Tested** | Unit + E2E verified; only two live HTTP routes |
| Common guards, pipes, filters, contracts, enums (`common/`) | **Implemented & Tested** | `RolesGuard`, `ParseBigIntPipe`, `createAppValidationPipe` (`class-validator`), `DomainException`, `SafeHttpExceptionFilter` (incl. Prisma error mapping), 29 domain enums, `PaginationQueryDto`, shared references |
| Initial PostgreSQL migration (`prisma/migrations/`) | **Created & Applied** | `20261206204110_init_paylink_schema` — 25 tables, 29 enums, 39 FKs, 88 indexes, 11 `CHECK` constraints |
| `PaymentStateMachine` (`modules/payment-processing/payments/state/`) | **Implemented & Tested** | Complete transition matrix + terminal immutability + Strict Rule 2.5 |
| `assertKycReviewerInvariant` (`modules/identity-administration/kyc/policies/`) | **Implemented & Tested** | `APR-09` PENDING/APPROVED/REJECTED reviewer rule |
| 16 Domain Modules in 4 Ownership Groups + Supporting | **Ready for Parallel Sprint Development** | Registered in `AppModule`, `class-validator` DTOs, ports, `PrismaTransactionClient` tx support; service bodies await team sprint implementation |
| Feature HTTP Controllers & Biller/Notification Adapters | **Planned** | Ready for parallel sprint implementation (API prefix convention in `DEC-15`); zero fake endpoints exposed |
