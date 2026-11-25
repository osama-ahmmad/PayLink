# Refund a Failed Payment Sequence Diagram

## 1. Overview & Objective

This sequence diagram models the **Refund a Failed Payment** workflow for the PayLink system. It demonstrates how funds held or debited during a failed or unconfirmed payment are safely released back into a customer's available balance in accordance with double-entry accounting principles and the state machine defined in **Section 2.5** of the project specification.

## 2. Participating Components

| Component / Module | Layer / Role | Responsibility in Refund Sequence | 
| ----- | ----- | ----- | 
| **Customer / Support Staff** | Actor | Initiates refund inquiry or triggers support manual review for stalled payments. | 
| **Payment Processing Engine** | Orchestration Controller | Validates payment state, enforces transition constraints, and coordinates refund steps. | 
| **Biller Integration Adapter** | Integration Gateway | Queries biller status or processes reconciliation settlement files to confirm non-delivery. | 
| **Account & Wallet Service** | Core Financial Ledger | Performs atomic ledger adjustments, transfers held/debited balance to available balance. | 
| **Audit & Logging Service** | Compliance | Writes immutable audit log entries recording refund reason, initiator, and timestamps. | 
| **Notification Service** | Async Messaging | Dispatches refund confirmation SMS/Push alerts to the customer. | 

## 3. Payment Life Cycle State Mapping

The refund process follows the strict state transition rules from **Section 2.5**:

* `SentToBiller` $\rightarrow$ `Failed` (Biller returns explicit refusal or error code)

* `Failed` $\rightarrow$ `Refunded` (Automated release of reserved funds from held to available balance)

* `Unknown` $\rightarrow$ `Failed` (Reconciliation or retry policies confirm biller never received the payment)

* `Unknown` $\rightarrow$ **NO AUTOMATIC REFUND** (Funds remain held until finality is confirmed to prevent double-spending/un-reconciled losses)

## 4. Mermaid Sequence Diagram

```mermaid
%%{init: {'theme': 'dark'}}%%
sequenceDiagram
    autonumber
    actor User as Customer / Support Staff
    participant API as Payment Processing API
    participant Adapter as Biller Adapter
    participant Wallet as Wallet Service
    participant Audit as Audit Logger
    participant Notify as Notification Service

    %% TRIGGER SOURCE 1: AUTOMATED REFUND (EXPLICIT BILLER REJECTION)
    rect rgb(30, 41, 59)
        Note over API, Adapter: Trigger 1: Automatic Refund on Immediate Biller Rejection
        Adapter-->>API: Payment Refused (e.g., AquaCo invalid meter / biller error)
        API->>API: Transition State to FAILED
    end

    %% TRIGGER SOURCE 2: RECONCILIATION / SUPPORT RESOLUTION FOR UNKNOWN STATE
    rect rgb(55, 35, 30)
        Note over User, API: Trigger 2: Manual / Reconciliation Resolution for UNKNOWN Payments
        User->>API: POST /api/v1/payments/{paymentId}/refund-check (or Batch Job)
        API->>API: Verify Current State == UNKNOWN
        API->>Adapter: CheckFinalStatus(paymentReference)
        alt Biller Confirms Payment WAS Received
            Adapter-->>API: Payment Succeeded on Biller Side
            API->>API: Transition State to COMPLETED
            API-->>User: 400 Bad Request (Cannot Refund: Biller Received Payment)
        else Biller Confirms Payment WAS NOT Received
            Adapter-->>API: Payment Not Found / Voided
            API->>API: Transition State to FAILED
        end
    end

    %% MAIN REFUND EXECUTION FLOW
    rect rgb(20, 50, 35)
        Note over API, Wallet: Core Refund Execution & Ledger Entry
        API->>API: Verify State Transition (FAILED to REFUNDED)
        
        alt State is NOT FAILED (e.g. COMPLETED or Already REFUNDED)
            API-->>User: 409 Conflict (Payment already finalized or refunded)
        else State IS FAILED
            API->>Wallet: ReleaseHeldFunds(paymentId, amount, userId, reason)
            
            rect rgb(35, 40, 50)
                Note over Wallet: Atomic Ledger Operation
                Wallet->>Wallet: Begin Database Transaction
                Wallet->>Wallet: Deduct amount from held_balance
                Wallet->>Wallet: Credit amount to available_balance
                Wallet->>Wallet: Write Ledger Entry (TYPE: REFUND_RELEASE, REF_ID: paymentId)
                
                alt Database Transaction Fails (Concurrency / DB Error)
                    Wallet-->>API: Transaction Rollback Error
                    API->>API: Retain State as FAILED (Flag for Support Alert)
                    API-->>User: 500 Internal Error (Refund processing deferred)
                else Transaction Succeeded
                    Wallet->>Wallet: Commit Transaction
                    Wallet-->>API: Fund Release Confirmed (Ledger ID)
                end
            end

            API->>API: Transition State to REFUNDED
            
            %% AUDIT LOGGING
            API->>Audit: LogAction(ACTION: PAYMENT_REFUNDED, Actor: SYSTEM/SUPPORT, PaymentId)
            Audit-->>API: Audit Written

            %% ASYNC NOTIFICATION
            API->>Notify: Dispatch (REFUND_COMPLETED Event)
            Notify-->>User: Push / SMS Sent ("Funds released back to your wallet")

            API-->>User: 200 OK (Refund Completed, Updated Wallet Balance)
        end
    end
```

## 5. Detailed Step Execution & Failure Handling

### Step 1: Refund Trigger Identification

A refund occurs under two distinct scenarios:

1. **Immediate Automated Refund:** The biller responds synchronously or asynchronously with an explicit rejection (e.g., AquaCo error response). State changes immediately from `SentToBiller` $\rightarrow$ `Failed`.

2. **Reconciliation / Async Retry Refund:** Payments stuck in the `Unknown` state are **never automatically refunded** at timeout. Once 3 retry attempts pass or a daily settlement CSV file confirms the biller did not process the payment, the state moves from `Unknown` $\rightarrow$ `Failed`.

### Step 2: Transition & State Invariant Checks

Before touching wallet balances, the Payment Processing API verifies strict state machine invariants:

* Only payments in the `Failed` state can transition to `Refunded`.

* If a request is received for a payment in state `Completed`, `Refunded`, or `Rejected`, the API rejects the operation with `409 Conflict` to prevent duplicate money creation.

### Step 3: Atomic Ledger Fund Release

1. The Wallet Service executes an **atomic database transaction**:
   

   $$
   \text{held\_balance} \leftarrow \text{held\_balance} - \text{Total Amount}
   $$

   $$
   \text{available\_balance} \leftarrow \text{available\_balance} + \text{Total Amount}
   $$

2. An immutable ledger entry is written with type `REFUND_RELEASE`.

3. If database concurrency locks or IO errors occur, the transaction rolls back, leaving the payment in `Failed` status so it can be safely retried without loss of auditability.

### Step 4: Audit & Notification

1. An immutable audit record is logged containing the actor (System or Support User ID), payment ID, timestamp, and reasoning.

2. The Notification Service emits a customer notification informing them of the returned funds and updated available balance.