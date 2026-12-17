# PayLink — Backend Module Dependency Map

**Document date:** 2026-12-06  
**Verification:** Acyclic dependency graph verified by NestJS DI compilation in `backend/src/app.module.spec.ts` (zero `forwardRef` usages).

---

## 1. Ownership-Grouped Dependency Graph (DAG)

```mermaid
flowchart TD
    subgraph Infra["Shared Infrastructure (backend/src/)"]
        CONFIG["ConfigModule (Global)"]
        PRISMA["PrismaModule"]
        HEALTH["HealthModule"]
    end

    subgraph Supporting["Supporting & Cross-Cutting (modules/supporting/ — Owner Pending)"]
        AUDIT["AuditModule"]
        NOTIF["NotificationsModule"]
        FRAUD["FraudModule"]
        PROMOS["PromotionsModule"]
    end

    subgraph G1["Group 1: Identity & Administration (modules/identity-administration/ — Shimaa)"]
        USERS["UsersModule"]
        AUTH["AuthModule"]
        KYC["KycModule"]
        LIMITS["LimitsModule"]
    end

    subgraph G2["Group 2: Biller Management (modules/biller-management/ — Ahmed)"]
        BILLERS["BillersModule"]
        INQ["BillInquiriesModule"]
    end

    subgraph G3["Group 3: Wallet & Financial (modules/wallet-financial/ — Mohammed)"]
        LEDGER["LedgerModule"]
        WALLETS["WalletsModule"]
        FEES["FeesModule"]
        RECON["ReconciliationModule (Provisional)"]
    end

    subgraph G4["Group 4: Payment Processing (modules/payment-processing/ — Osama)"]
        PAY["PaymentsModule"]
        REFUNDS["RefundsModule"]
        DISPUTES["DisputesModule"]
    end

    PRISMA --> CONFIG
    HEALTH --> PRISMA

    %% Supporting dependencies
    AUDIT --> PRISMA
    NOTIF --> PRISMA
    FRAUD --> PRISMA
    FRAUD --> USERS
    FRAUD --> LIMITS
    FRAUD --> AUDIT
    PROMOS --> PRISMA
    PROMOS --> BILLERS
    PROMOS --> AUDIT

    %% Group 1 dependencies
    USERS --> PRISMA
    USERS --> AUDIT
    AUTH --> USERS
    KYC --> PRISMA
    KYC --> USERS
    KYC --> AUDIT
    LIMITS --> PRISMA
    LIMITS --> AUDIT

    %% Group 2 dependencies
    BILLERS --> PRISMA
    BILLERS --> AUDIT
    INQ --> PRISMA
    INQ --> BILLERS
    INQ --> FEES

    %% Group 3 dependencies
    LEDGER --> PRISMA
    LEDGER --> AUDIT
    WALLETS --> PRISMA
    WALLETS --> USERS
    WALLETS --> LEDGER
    WALLETS --> AUDIT
    WALLETS --> NOTIF
    FEES --> PRISMA
    FEES --> BILLERS
    FEES --> PROMOS
    FEES --> AUDIT
    RECON --> PRISMA
    RECON --> BILLERS
    RECON --> PAY
    RECON --> AUDIT
    RECON --> NOTIF

    %% Group 4 dependencies
    PAY --> PRISMA
    PAY --> USERS
    PAY --> WALLETS
    PAY --> LEDGER
    PAY --> BILLERS
    PAY --> INQ
    PAY --> FEES
    PAY --> FRAUD
    PAY --> AUDIT
    PAY --> NOTIF
    REFUNDS --> PRISMA
    REFUNDS --> PAY
    REFUNDS --> USERS
    REFUNDS --> LEDGER
    REFUNDS --> BILLERS
    REFUNDS --> AUDIT
    REFUNDS --> NOTIF
    DISPUTES --> PRISMA
    DISPUTES --> PAY
    DISPUTES --> REFUNDS
    DISPUTES --> USERS
    DISPUTES --> AUDIT
    DISPUTES --> NOTIF
```

---

## 2. Cross-Group Communication & Acyclic Boundary Rules

1. **All cross-group access goes through exported services or interfaces:** A module inside one ownership group must never reach into another module's internal implementation or duplicate its business logic.
2. **Primary Prisma models vs. cross-module data access:** Listed Prisma models represent primary domain responsibilities, not exclusive ownership. Cross-module workflows read/coordinate through exported service contracts (`UsersService`, `LedgerService`, `BillersService`, `FeesService`, `PaymentsService`, etc.) while preserving database-level relational integrity.
3. **Why there are zero circular dependencies:**
   - **Group 1 (`identity-administration`):** `AuthModule -> UsersModule`, `KycModule -> UsersModule`; none of Group 1 depends on Groups 2, 3, or 4.
   - **Group 2 (`biller-management`):** `BillersModule` has no business-group dependencies; `BillInquiriesModule -> BillersModule, FeesModule`.
   - **Group 3 (`wallet-financial`):** `LedgerModule` is independent of `WalletsModule`; `WalletsModule -> UsersModule, LedgerModule`; `FeesModule -> BillersModule, PromotionsModule`; `ReconciliationModule` *(provisional)* consumes `PaymentsModule` and `BillersModule` one-way (neither imports `ReconciliationModule`).
   - **Group 4 (`payment-processing`):** `PaymentsModule` orchestrates across Groups 1–3 and `supporting/` without any of those modules importing `PaymentsModule` (except `ReconciliationModule` downstream); `DisputesModule -> RefundsModule -> PaymentsModule` is strictly one-way.
   - **Supporting (`supporting/`):** `AuditModule` and `NotificationsModule` are pure leaf modules (`PrismaModule` only); `FraudModule -> UsersModule, AuditModule`; `PromotionsModule -> BillersModule, AuditModule`.
4. **Shared contract review rule:** Any change to `backend/prisma/schema.prisma`, `backend/src/common/`, or an exported cross-group service/interface requires review from affected group owners before merging to `main`.
