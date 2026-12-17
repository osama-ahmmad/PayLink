# PayLink — Five Design Patterns Catalogue & AI Refactoring Critique

**Project:** PayLink Digital Wallet & Utility Bill-Payment Backend
**Baseline:** Phase 2 Final Submission (`backend/src/modules/`)
**Patterns Documented:** 1. Adapter · 2. Factory · 3. Strategy · 4. State · 5. Chain of Responsibility *(Bonus 6th pattern in codebase: Observer in `NotificationsModule`, included in the Repository Mapping table).*

> **Historical Accuracy Notice:** Where pre-refactoring code existed in earlier commits or stubs, actual repository evidence is referenced. Where a pattern was introduced cleanly during initial module implementation (e.g., Strategy and State), the "before" snippet is explicitly labeled as an **illustrative anti-pattern** representing the naive implementation avoided.

---

## Pattern 1 — Adapter Pattern (External Biller Protocol Isolation)

### A. Problem Before Refactoring
PayLink must integrate with four heterogeneous utility providers: **ElectroCo** (REST/JSON — later upgraded in Phase 2 to **API v2** with renamed fields, EGP→integer piaster conversion, and HMAC-SHA256 request signing), **AquaCo** (SOAP-style XML over HTTP with SOAP Faults), **TopUpNet** (asynchronous REST returning `202 Accepted` + signed HMAC webhook callbacks), and **NetCo** (batch CSV).

Without an adapter boundary, `PaymentsService` and `BillInquiriesService` would contain protocol-specific HTTP/XML/CSV parsing, field mapping, and signature code directly inside financial transaction orchestration. In early `main` (`PR #40` / `PR #41`), `ElectroCoAdapter` used v1 JSON fields (`meterNumber`, decimal `amount`) before the Phase 2 ElectroCo v2 breaking change (`PR #56`).

*Illustrative coupled anti-pattern (avoided):*
```ts
// Anti-pattern: protocol logic coupled directly inside PaymentsService
if (biller.code === 'ELECTROCO') {
  const res = await fetch(`${url}/v2/payments`, { /* HMAC + piaster conversion */ });
} else if (biller.code === 'AQUACO') {
  const xml = `<soap:Envelope>...</soap:Envelope>`;
  const res = await fetch(`${url}/soap`, { body: xml });
}
```

### B. AI Refactoring Prompt
> *(Actual Phase 2 Prompt — see `docs/prompt-log.md` Prompt #15, 2026-12-17, Ahmed, Antigravity – Gemini):*
> "Implement the ElectroCo API v2 change request (renamed fields, EGP to integer piaster conversion, HMAC-SHA256 request signing with `X-ElectroCo-Timestamp` and `X-ElectroCo-Signature`) strictly inside `ElectroCoAdapter`, its utility module, and `mock-billers/electroco`, proving zero modifications to `PaymentsModule`, `WalletsModule`, `LedgerModule`, `FeesModule`, or other biller adapters (`NFR-MOD-01`)."

### C. AI Proposed Solution
The AI implemented the `BillerAdapter` interface (`inquireBill`, `executePayment`, `queryPaymentStatus`, `cancelPayment`) across four concrete adapters (`ElectroCoAdapter`, `AquaCoAdapter`, `TopUpNetAdapter`, `NetCoAdapter`) and extracted ElectroCo v2 signing/piaster helpers into `electroco-v2.util.ts`.

### D. Critical AI Evaluation
- **What the AI did correctly:** Isolated all four protocol dialects behind a single domain-normalized `BillerPaymentResult` / `BillerInquiryResult` contract, enabling ElectroCo v2 to ship with `0` lines changed in `PaymentsModule` or `LedgerModule` (`git diff --stat 9bd599c..9c8197f`).
- **What could introduce bugs / required human correction:**
  1. Initial AI drafts used JavaScript `Number(amount) * 100` for EGP→piaster conversion, risking IEEE-754 floating-point drift (e.g., `19.99 * 100 = 1998.9999999999998`, violating `NFR-NUM-01`). Human review enforced exact string/BigInt decimal parsing (`egpToPiasters` / `piastersToEgp` in `electroco-v2.util.ts`).
  2. Initial HTTP error classification mapped biller HTTP `502`/`503`/`504` to `REJECTED` (which would falsely release funds!). Human review enforced normalizing transient 5xx and timeouts to `UNKNOWN` so funds remain safely in `HELD`.
  3. Initial HMAC verification used `===` instead of `crypto.timingSafeEqual`, which was corrected to constant-time comparison.

### E. Final Implementation
- **Files:** `backend/src/modules/biller-management/billers/interfaces/biller-adapter.interface.ts`, `adapters/{electroco,aquaco,topupnet,netco}.adapter.ts`, `adapters/electroco-v2.util.ts`, `adapters/biller-adapter.helpers.ts`.
- **Benefits & Trade-offs:** Strict `NFR-MOD-01` isolation (proven by ElectroCo v2 PR #56) and deterministic mock/live switching; trade-off is a small translation layer per new provider.

---

## Pattern 2 — Factory Pattern (`BillerAdapterFactory`)

### A. Problem Before Refactoring
During early core integration (`CORE_MODULE_DEPENDENCY_AUDIT.md`, prior to `PR #43`), `PaymentsModule` had an empty adapter injection array (`PAYMENT_BILLER_ADAPTERS: []`) and `DefaultPaymentBillerGateway` could not dynamically resolve adapters for either known billers (`ELECTROCO`, `AQUACO`, `TOPUPNET`, `NETCO`) or newly onboarded admin-configured billers (`Hard Case #8`).

*Historical stub before wiring (`DefaultPaymentBillerGateway` prior to `fix/core-integration`):*
```ts
// Historical issue documented in CORE_MODULE_DEPENDENCY_AUDIT.md:
// PAYMENT_BILLER_ADAPTERS was wired as [] so live/mock biller dispatch threw NotImplementedException.
```

### B. AI Refactoring Prompt
> *(Reconstructed from `docs/prompt-log.md` Prompt #09 & `fix/core-integration`):*
> "Design a NestJS injectable `BillerAdapterFactory` that resolves the concrete `BillerAdapter` first by exact biller code and second by `BillerProtocol` fallback so newly configured admin billers on existing protocols work with zero code changes (`Hard Case #8`)."

### C. AI Proposed Solution
`BillerAdapterFactory` injects all four concrete adapters via NestJS DI and exposes `resolveAdapter({ code, protocol })`:
1. Exact code match via `adapter.supports(target.code)`.
2. Protocol fallback via `adapter.protocol === target.protocol`.
3. Structured `BillerIntegrationException` (`BILLER_ADAPTER_NOT_FOUND`, HTTP 501) if unsupported.

### D. Critical AI Evaluation
- **What the AI did correctly:** Eliminated `switch (biller.code)` branching across `BillInquiriesService` and `DefaultPaymentBillerGateway` while preserving NestJS constructor injection.
- **What was unnecessary / required human correction:**
  1. An initial AI suggestion proposed dynamic runtime `import()` of adapter files by string path — unnecessary complexity and a security/bundling risk under ESM + SWC. Replaced with explicit NestJS DI registration.
  2. Without the second-tier `protocol` fallback, onboarding a brand-new electricity biller via `POST /api/v1/billers` (`Hard Case #8`) failed with `501`. Adding protocol fallback enabled zero-code biller onboarding.

### E. Final Implementation
- **Files:** `backend/src/modules/biller-management/billers/adapters/biller-adapter.factory.ts`, `backend/src/modules/payment-processing/common/payment-biller.gateway.ts`.
- **Benefits & Trade-offs:** Clean Open/Closed extensibility (`Hard Case #8` verified in `biller-mock-servers.e2e-spec.ts`); adding a *brand-new protocol* still requires registering one new adapter in `BillersModule`.

---

## Pattern 3 — Strategy Pattern (Fee & Promotion Calculation Engine)

### A. Problem Before Refactoring
PayLink requires four distinct fee rules (`docs/requirements.md §2.6`): Fixed (`2.50 EGP` for electricity/water), Percentage with floor (`1.5%`, min `1.00 EGP` for mobile top-up), Tiered (`2.00 EGP` ≤ `200 EGP`, `4.00 EGP` above for internet), and Promotional override (`0.00 EGP` or custom override during an active promo window), all using exact `DECIMAL(18,2)` math (`NFR-NUM-01`).

*Illustrative anti-pattern (avoided in `FeesModule`, `PR #42`):*
```ts
// Anti-pattern: monolithic conditional fee calculator with JS floating point
let fee = 0;
if (cfg.feeType === 'FIXED') fee = Number(cfg.fixedAmount);
else if (cfg.feeType === 'PERCENTAGE') fee = Math.max(Number(cfg.minFee), billAmount * 0.015);
else if (cfg.feeType === 'TIERED') fee = billAmount <= 200 ? 2 : 4;
```

### B. AI Refactoring Prompt
> *(Reconstructed from `PR #42` Wallet & Financial implementation):*
> "Implement PayLink fee calculation using the Strategy Pattern (`FeeStrategy`) supporting `FixedFeeStrategy`, `PercentageFeeStrategy`, `TieredFeeStrategy`, and `PromoZeroFeeStrategy`. Enforce exact `Prisma.Decimal` `ROUND_HALF_UP` arithmetic (`DEC-01`: percentage stored as percentage points like `1.50`), reject negative/zero inputs, and keep `FeesService` decoupled from individual formulas."

### C. AI Proposed Solution
Defined `FeeStrategy` interface (`calculate(billAmount: string): DecimalAmountString`) with four immutable strategy classes in `fee-strategies.ts`. `FeesService` resolves active promotions first (`PromoZeroFeeStrategy`) and otherwise instantiates the configured strategy from `fee_configurations`.

### D. Critical AI Evaluation
- **What the AI did correctly:** Clean single-responsibility strategy classes with constructor-time invariant checks and unit testability (`fees.service.spec.ts`).
- **What violated project conventions / required human correction:**
  1. Initial AI proposal stored `percentageRate` as `0.015` (fraction) instead of `1.50` (percentage points), contradicting `DEC-01` in `docs/database/DECISION_REGISTER.md` and causing 100× fee miscalculations. Corrected to `applyPercentagePoints(amount, rate)` dividing by `100` in `Prisma.Decimal`.
  2. Initial AI code queried `prisma.promotion` directly inside `FeesService` before `PromotionsModule` was implemented. Refactored to delegate through `PromotionsService.findActivePromotionForBiller()`.

### E. Final Implementation
- **Files:** `backend/src/modules/wallet-financial/fees/interfaces/fee-strategy.interface.ts`, `strategies/fee-strategies.ts`, `fees.service.ts`.
- **Benefits & Trade-offs:** Zero floating-point drift, admin-configurable rules without redeployment (`FR-24`), and easy addition of new fee models; trade-off is slight boilerplate per strategy class.

---

## Pattern 4 — State Pattern (`PaymentStateMachine`)

### A. Problem Before Refactoring
A PayLink payment has 8 states and strictly **9 allowed transitions** (Brief §2.5). Illegal transitions — such as directly refunding an `UNKNOWN` payment before biller confirmation, or mutating a terminal `COMPLETED`/`REJECTED`/`REFUNDED` payment — would cause double-charges or unrecoverable financial loss.

*Illustrative anti-pattern (avoided in `PaymentsModule`, `PR #41`):*
```ts
// Anti-pattern: scattered status checks across service methods
if (payment.status !== 'SENT_TO_BILLER' && payment.status !== 'UNKNOWN') {
  throw new Error('Cannot complete');
}
// Easy to miss a check in callbacks, retries, or reconciliation!
```

### B. AI Refactoring Prompt
> *(Reconstructed from `PR #41` Payment Processing & `docs/prompt-log.md` Prompt #04):*
> "Encapsulate the PayLink payment lifecycle from Student Brief §2.5 in a dedicated `PaymentStateMachine` enforcing all 9 valid transitions, immutable terminal states (`COMPLETED`, `REJECTED`, `REFUNDED`), and throwing `409 INVALID_STATE_TRANSITION` on any illegal transition."

### C. AI Proposed Solution
Implemented `PaymentStateMachine` with an authoritative readonly transition table (`ALLOWED_TRANSITIONS`), `canTransition()`, `assertTransition()`, `isTerminal()`, and `getAllowedNextStates()`, paired with atomic DB-level conditional updates (`updateMany({ where: { id, status: current } })`) and `PaymentStateHistory` auditing.

### D. Critical AI Evaluation
- **What the AI did correctly:** Centralized every legal transition in one inspectable table matching `docs/design/payment-state-machine.md` 1:1 and verified every illegal transition in `payment-state-machine.spec.ts`.
- **What could introduce bugs / required human correction:**
  1. Initial AI proposal transitioned `COMPLETED → REFUNDED` on Support-approved disputes, which contradicted the Student Brief §2.5 ("Completed, Rejected and Refunded are final") and `APR-04`. Corrected so `Payment.status` remains `COMPLETED` while a separate `RefundTransaction` tracks the bill-only refund (`AMB-01`).
  2. In-memory state checks alone are insufficient under concurrency (e.g., callback + retry arriving simultaneously). Human review added optimistic `WHERE status = expected` conditional DB updates inside `PaymentsService`.

### E. Final Implementation
- **Files:** `backend/src/modules/payment-processing/payments/state/payment-state-machine.ts`, `payment-state-machine.spec.ts`, `payments.service.ts`.
- **Benefits & Trade-offs:** Impossible to bypass lifecycle invariants from callbacks, retries, or reconciliation; trade-off is a compact transition-table implementation rather than 8 separate state subclasses (deliberately chosen to avoid class explosion in NestJS DI).

---

## Pattern 5 — Chain of Responsibility Pattern (Fraud & Risk Pipeline)

### A. Problem Before Refactoring
Before holding wallet funds on `POST /api/v1/payments`, PayLink must evaluate four ordered risk checks (`FR-18`, `FR-19`, `BR-FRD-01`): (1) account status (`MANUALLY_BLOCKED`, `DEACTIVATED`, active `VELOCITY_BLOCKED` cooldown), (2) single-payment min/max bounds (`5–10,000 EGP`), (3) rolling 24-hour tier limit (`5,000` BASIC / `30,000` VERIFIED), and (4) velocity control (`>5` attempts in 60 seconds → 10-minute `VELOCITY_BLOCKED`).

*Historical state before refactoring (`backend/src/modules/supporting/fraud/fraud.service.ts` prior to `PR #45`):*
`FraudModule` existed as a `NotImplementedException` stub; placing all four checks inline inside `PaymentsService` would have bloated payment orchestration and prevented independent rule testing.

### B. AI Refactoring Prompt
> *(Actual Phase 2 Prompt — see `docs/prompt-log.md` Prompt #10, 2026-12-12, Shimaa, Antigravity – Gemini):*
> "Implement `FraudModule` using strict Red → Green → Refactor TDD and refactor into a concurrency-safe 4-step Chain of Responsibility (`AccountStatus` → `SinglePaymentLimit` → `RollingDailyLimit` → `VelocityLimit`), wired inside `PaymentsService`'s wallet-locked PostgreSQL transaction."

### C. AI Proposed Solution
Created `FraudCheckHandler` interface, `AbstractFraudCheckHandler` base class (`setNext()`, `handle()`), and four concrete handlers (`AccountStatusFraudCheck`, `SinglePaymentLimitFraudCheck`, `RollingDailyLimitFraudCheck`, `VelocityLimitFraudCheck`) assembled by `FraudService.evaluatePaymentEligibility()`.

### D. Critical AI Evaluation
- **What the AI did correctly:** Cleanly separated each risk policy into its own unit-testable handler (`fraud-check-chain.spec.ts`, 91.11% line coverage) with short-circuit fail-fast semantics.
- **What could introduce bugs / required human correction:**
  1. Initial AI draft ran fraud checks *outside* the wallet `SELECT ... FOR UPDATE` transaction, creating a TOCTOU race condition where two concurrent payments could both pass the rolling daily limit or velocity check! Human review moved `evaluatePaymentEligibility(input, tx)` strictly inside the wallet-locked transaction.
  2. Initial AI velocity handler persisted `VELOCITY_BLOCKED` inside the rolled-back payment transaction — meaning the block was rolled back when `DomainException` was thrown! Human review ensured velocity blocking persists independently so the 10-minute cooldown actually takes effect (`BR-FRD-01`).

### E. Final Implementation
- **Files:** `backend/src/modules/supporting/fraud/interfaces/fraud-check.interface.ts`, `handlers/abstract-fraud-check.handler.ts`, `handlers/{account-status,single-payment-limit,rolling-daily-limit,velocity-limit}.fraud-check.ts`, `fraud.service.ts`.
- **Benefits & Trade-offs:** Adding a new fraud rule (e.g., geo-anomaly or biller blacklist) requires adding one handler without modifying existing checks; trade-off is careful ordering dependency (status check must precede velocity mutation).

---

## F. Repository Mapping Summary

| # | Pattern | Main Classes / Interfaces | Repository Directory | Related Modules | Primary Responsibility |
|---|---|---|---|---|---|
| 1 | **Adapter** | `BillerAdapter`, `ElectroCoAdapter`, `AquaCoAdapter`, `TopUpNetAdapter`, `NetCoAdapter`, `electroco-v2.util.ts` | `backend/src/modules/biller-management/billers/adapters/` | `BillersModule`, `BillInquiriesModule`, `PaymentsModule` | Isolates REST v2 (HMAC + piasters), SOAP/XML, async webhook, and batch CSV protocols behind one domain contract (`NFR-MOD-01`). |
| 2 | **Factory** | `BillerAdapterFactory` | `backend/src/modules/biller-management/billers/adapters/` | `BillersModule`, `PaymentsModule` | Dynamically resolves concrete adapters by biller code or protocol fallback for zero-code biller onboarding (`Hard Case #8`). |
| 3 | **Strategy** | `FeeStrategy`, `FixedFeeStrategy`, `PercentageFeeStrategy`, `TieredFeeStrategy`, `PromoZeroFeeStrategy` | `backend/src/modules/wallet-financial/fees/strategies/` | `FeesModule`, `PromotionsModule`, `BillInquiriesModule`, `PaymentsModule` | Encapsulates exact-decimal fee & promotion calculation formulas (`FR-16`, `NFR-NUM-01`). |
| 4 | **State** | `PaymentStateMachine` | `backend/src/modules/payment-processing/payments/state/` | `PaymentsModule`, `ReconciliationModule`, `RefundsModule` | Enforces all 9 valid payment transitions and terminal-state immutability (`FR-11`, §2.5). |
| 5 | **Chain of Responsibility** | `FraudCheckHandler`, `AbstractFraudCheckHandler`, `AccountStatusFraudCheck`, `SinglePaymentLimitFraudCheck`, `RollingDailyLimitFraudCheck`, `VelocityLimitFraudCheck` | `backend/src/modules/supporting/fraud/handlers/` | `FraudModule`, `PaymentsModule`, `LimitsModule`, `UsersModule` | Evaluates ordered pre-hold account, single-limit, rolling 24h, and 5-in-60s velocity checks (`FR-18`, `FR-19`). |
| *6* | *Observer (Bonus)* | `NotificationEventBus`, `NotificationObserver`, `PaymentLifecycleNotificationObserver` | `backend/src/modules/supporting/notifications/observers/` | `NotificationsModule`, `PaymentsModule` | Decouples payment/refund/dispute lifecycle events from SMS/Push/Email dispatch & 3x retry (`FR-22`, `FR-23`, `Hard Case #5`). |
