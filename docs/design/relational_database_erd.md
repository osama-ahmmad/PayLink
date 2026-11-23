# PayLink – Relational Database Schema & Entity-Relationship Diagram (ERD)

## 1. Architectural Overview & Invariants

The **PayLink** database schema is designed to enforce domain safety, absolute financial auditability, high transaction throughput, and strict adherence to double-entry accounting principles using **PostgreSQL**.

### Key Architectural Invariants
1. **Double-Entry Financial Ledger:** No direct balance overwrites occur on user wallets. Wallet balances (`available_balance`, `held_balance`) are strictly derived state calculated from append-only, immutable `journal_transactions` and balanced `ledger_entries` (where $\sum \text{Debits} = \sum \text{Credits}$).
2. **Fixed-Point Decimal Precision:** All monetary amounts are stored as fixed-point `DECIMAL(15, 2)` (or `numeric`) to guarantee zero floating-point rounding errors.
3. **Idempotency & Concurrency Guarding:** Payments enforce strict idempotency keys (`idempotency_key UNIQUE`), preventing duplicate charges across network retries. Wallet updates employ optimistic locking (`version` sequence / atomic `UPDATE ... WHERE balance >= amount`) to prevent double-spending under concurrent API calls.
4. **Immutable Audit Trails:** Financial records (`ledger_entries`, `journal_transactions`) and system actions (`audit_logs`) forbid SQL `UPDATE` and `DELETE` operations via database triggers.

---

## 2. Mermaid Entity-Relationship Diagram

```mermaid
erDiagram
    USERS ||--o{ WALLETS : "owns"
    USERS ||--o{ PAYMENTS : "initiates_as_customer"
    USERS ||--o{ PAYMENTS : "processes_as_agent"
    USERS ||--o{ AUDIT_LOGS : "performs_action"
    USERS ||--o{ NOTIFICATIONS : "receives"
    USERS ||--o{ REFUND_TRANSACTIONS : "requests_refund"
    USERS ||--o{ REFUND_TRANSACTIONS : "approves_refund"

    WALLETS ||--o{ LEDGER_ENTRIES : "records_balance_changes"
    WALLETS ||--o{ PAYMENTS : "funds_payment"

    JOURNAL_TRANSACTIONS ||--|{ LEDGER_ENTRIES : "contains_double_entry_lines"
    JOURNAL_TRANSACTIONS ||--o| REFUND_TRANSACTIONS : "posts_refund_movement"

    BILLERS ||--o{ BILLER_SERVICE_SCHEMAS : "defines_input_schema"
    BILLERS ||--o{ BILL_INQUIRIES : "queries_outstanding_bills"
    BILLERS ||--o{ PAYMENTS : "receives_payments"
    BILLERS ||--o{ FEE_CONFIGURATIONS : "applies_fee_rules"
    BILLERS ||--o{ RECONCILIATION_REPORTS : "reconciles_daily_settlement"

    PAYMENTS ||--o{ REFUND_TRANSACTIONS : "has_refund_request"
    PAYMENTS ||--o{ NOTIFICATIONS : "triggers_notification"
    PAYMENTS ||--o{ RECONCILIATION_ENTRIES : "verified_against"

    RECONCILIATION_REPORTS ||--|{ RECONCILIATION_ENTRIES : "contains_line_items"

    USERS {
        uuid id PK
        string email UK
        string phone_number UK
        string password_hash
        string full_name
        string role "CUSTOMER | AGENT | SUPPORT | ADMIN"
        string verification_tier "BASIC | VERIFIED"
        string status "ACTIVE | VELOCITY_BLOCKED | MANUALLY_LOCKED"
        string kyc_status
        timestamp velocity_blocked_until
        timestamp created_at
        timestamp updated_at
    }

    WALLETS {
        uuid id PK
        uuid user_id FK
        decimal available_balance "15,2"
        decimal held_balance "15,2"
        string currency "3-letter ISO (EGP)"
        integer version "Optimistic lock counter"
        timestamp created_at
        timestamp updated_at
    }

    JOURNAL_TRANSACTIONS {
        uuid id PK
        string reference_number UK
        string transaction_type "PAYMENT | TOPUP | REFUND | ADJUSTMENT"
        string status "PENDING | POSTED | REJECTED"
        string description
        timestamp created_at
    }

    LEDGER_ENTRIES {
        uuid id PK
        uuid journal_transaction_id FK
        uuid wallet_id FK
        string entry_type "DEBIT | CREDIT"
        decimal amount "15,2"
        decimal balance_after "15,2"
        timestamp created_at
    }

    BILLERS {
        uuid id PK
        string code UK "ELECTROCO | AQUACO | TOPUPNET | NETCO"
        string name
        string category "ELECTRICITY | WATER | TELECOM | INTERNET"
        string protocol "REST_SYNC | SOAP_XML | REST_ASYNC | DAILY_BATCH_CSV"
        string status "ACTIVE | DISABLED"
        jsonb endpoint_config
        timestamp created_at
        timestamp updated_at
    }

    BILLER_SERVICE_SCHEMAS {
        uuid id PK
        uuid biller_id FK
        string field_name
        string field_type "TEXT | NUMBER | REGEX"
        boolean is_required
        string validation_regex
        string field_label
    }

    BILL_INQUIRIES {
        uuid id PK
        uuid customer_id FK
        uuid biller_id FK
        string bill_reference
        decimal outstanding_amount "15,2"
        decimal fee_amount "15,2"
        decimal total_due "15,2"
        timestamp expires_at
        timestamp created_at
    }

    PAYMENTS {
        uuid id PK
        string idempotency_key UK
        string payment_reference UK
        uuid customer_id FK
        uuid agent_id FK "Nullable"
        uuid wallet_id FK
        uuid biller_id FK
        string bill_reference
        decimal amount "15,2"
        decimal fee "15,2"
        decimal agent_commission "15,2"
        string status "INITIATED | FUNDS_HELD | SENT_TO_BILLER | COMPLETED | FAILED | UNKNOWN | REFUNDED | REJECTED"
        integer retry_count
        timestamp next_retry_at
        timestamp created_at
        timestamp updated_at
    }

    REFUND_TRANSACTIONS {
        uuid id PK
        uuid payment_id FK
        uuid journal_transaction_id FK "Nullable"
        uuid requested_by_id FK
        uuid approved_by_id FK "Nullable"
        decimal refund_amount "15,2 (Principal only)"
        string status "PENDING | APPROVED | REJECTED"
        text reason
        string biller_cancellation_status
        timestamp created_at
        timestamp updated_at
    }

    RECONCILIATION_REPORTS {
        uuid id PK
        date report_date
        uuid biller_id FK
        integer total_records
        integer matched_records
        integer discrepancy_records
        string status "IN_PROGRESS | COMPLETED | CRITICAL_DISCREPANCY"
        jsonb summary_json
        timestamp created_at
    }

    RECONCILIATION_ENTRIES {
        uuid id PK
        uuid report_id FK
        uuid payment_id FK "Nullable"
        string biller_transaction_ref
        string biller_status
        string internal_status
        boolean amount_match
        string resolution_action
        timestamp created_at
    }

    FEE_CONFIGURATIONS {
        uuid id PK
        uuid biller_id FK "Nullable (Global if NULL)"
        string fee_type "FIXED | PERCENTAGE | TIERED"
        decimal fixed_amount "15,2"
        decimal percentage_rate "5,4"
        decimal min_fee "15,2"
        decimal tier_threshold "15,2"
        decimal tier_low_fee "15,2"
        decimal tier_high_fee "15,2"
        boolean is_promo_active
        decimal promo_fee_override "15,2"
        timestamp created_at
        timestamp updated_at
    }

    AUDIT_LOGS {
        uuid id PK
        uuid actor_id FK
        string action
        string entity_name
        string entity_id
        jsonb before_state
        jsonb after_state
        text rationale
        string ip_address
        timestamp created_at
    }

    NOTIFICATIONS {
        uuid id PK
        uuid user_id FK
        uuid payment_id FK "Nullable"
        string channel "SMS | PUSH | EMAIL"
        string destination
        text message_body
        string status "PENDING | SENT | FAILED"
        integer retry_count
        timestamp sent_at
        timestamp created_at
    }
```

---

## 3. Data Dictionary & Table Specifications

### 3.1 `USERS`
Stores core user identity, verification tiers, security locks, and roles.
* **`id`** (`UUID`, PK): Unique user identifier.
* **`email`** (`VARCHAR(255)`, UK): Unique user email.
* **`phone_number`** (`VARCHAR(20)`, UK): Unique mobile number.
* **`role`** (`ENUM`): User role (`CUSTOMER`, `AGENT`, `SUPPORT`, `ADMIN`).
* **`verification_tier`** (`ENUM`): Customer tier (`BASIC`: 5,000 EGP/day, `VERIFIED`: 30,000 EGP/day).
* **`status`** (`ENUM`): Operational status (`ACTIVE`, `VELOCITY_BLOCKED`, `MANUALLY_LOCKED`).
* **`velocity_blocked_until`** (`TIMESTAMP`, Nullable): Expiry timestamp for automated 10-minute fraud velocity freezes.

### 3.2 `WALLETS` & DOUBLE-ENTRY LEDGER (`JOURNAL_TRANSACTIONS`, `LEDGER_ENTRIES`)
Implements strict double-entry ledger rules.
* **`WALLETS.available_balance`** (`DECIMAL(15,2)`): Unencumbered funds ready for transactions.
* **`WALLETS.held_balance`** (`DECIMAL(15,2)`): Encumbered funds temporarily locked during dynamic biller execution (`FUNDS_HELD`).
* **`JOURNAL_TRANSACTIONS`**: Top-level transaction container guaranteeing balanced accounting lines.
* **`LEDGER_ENTRIES`**: Individual debit/credit lines. Each record references a `wallet_id` and tracks post-entry snapshot balance (`balance_after`).

### 3.3 `PAYMENTS`
Represents the core payment state machine.
* **`idempotency_key`** (`VARCHAR(128)`, UK): Client-provided token enforcing single-execution guarantees.
* **`status`** (`ENUM`): Lifecycle state (`INITIATED`, `FUNDS_HELD`, `SENT_TO_BILLER`, `COMPLETED`, `FAILED`, `UNKNOWN`, `REFUNDED`, `REJECTED`).
* **`agent_id`** (`UUID`, FK, Nullable): Populated when an agent processes a payment on behalf of a customer.
* **`agent_commission`** (`DECIMAL(15,2)`): 40% fee portion credited to agent wallet upon successful completion.

### 3.4 `REFUND_TRANSACTIONS`
Manages post-completion refunds requested by support agents.
* **`refund_amount`** (`DECIMAL(15,2)`): Principal bill amount refunded to customer. Original service fee and agent commissions are strictly retained per business rules.
* **`approved_by_id`** (`UUID`, FK): Identifies support employee authorizing the refund.

### 3.5 `RECONCILIATION_REPORTS` & `RECONCILIATION_ENTRIES`
Stores daily batch reconciliation settlement details against external biller files (e.g., NetCo CSV export/import).
* **`discrepancy_records`**: Count of status/amount mismatches.
* **`status`**: Flags `CRITICAL_DISCREPANCY` when manual administrative settlement is required.

---

## 4. Key Relational Constraints & Indexing Strategy

1. **Unique Idempotency Index:**
   `CREATE UNIQUE INDEX idx_payments_idempotency ON payments(idempotency_key);`
2. **Velocity Control Composite Index:**
   `CREATE INDEX idx_payments_velocity ON payments(customer_id, created_at DESC);` (Optimizes checks for $>5$ payments in 60s).
3. **Ledger Audit Integrity Constraint:**
   Check constraint on ledger lines ensuring non-negative balance math:
   `ALTER TABLE ledger_entries ADD CONSTRAINT chk_ledger_positive_amount CHECK (amount > 0);`
4. **Foreign Keys with Strict CASCADE Restrictions:**
   All financial tables (`payments`, `ledger_entries`, `journal_transactions`) use `ON DELETE RESTRICT` to prohibit hard deletion of transaction logs.

---

## 5. Traceability Matrix

| Relational Table | Traceable Requirements | Business Rules & Invariants |
|---|---|---|
| `USERS` | FR-08, BR-02 | KYC Tiers, 10-min velocity block auto-expiry |
| `WALLETS` | FR-03, BR-01 | Fixed-point decimal balances, optimistic locking |
| `JOURNAL_TRANSACTIONS` | FR-01, FR-03, BR-09 | Double-entry accounting container |
| `LEDGER_ENTRIES` | FR-01, BR-09 | Balanced debit/credit append-only log |
| `PAYMENTS` | FR-01, FR-02, BR-03 | Idempotency, 8-stage state machine |
| `REFUND_TRANSACTIONS` | FR-06, BR-06 | Principal-only refund, fee/commission retention |
| `BILLERS` & `SCHEMAS` | FR-10, BR-07 | Dynamic service inputs, multi-protocol configurations |
| `FEE_CONFIGURATIONS` | FR-11, BR-05 | Tiered, fixed, percentage fees & active promo override |
| `RECONCILIATION_*` | FR-07, BR-08 | Daily settlement, `CRITICAL_DISCREPANCY` flagging |
| `AUDIT_LOGS` | FR-12, BR-09 | Immutable administrative and financial change tracking |