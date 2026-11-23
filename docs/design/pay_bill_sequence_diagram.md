# Pay a Bill Sequence Diagram

## 1. Overview & Objective

This sequence diagram models the core **Pay a Bill** workflow for the PayLink backend system. It details how the system validates requests, enforces business limits, reserves customer funds in the wallet ledger, interacts with third-party biller adapters, and handles both nominal (success) and edge-case (failure, rejection, timeout) scenarios.

## 2. Participating Components

| Component / Module | Layer / Role | Responsibility in Sequence |
| ----- | ----- | ----- |
| **Customer / Agent App** | Client | Initiates the payment request with user credentials, bill details, and idempotency key. |
| **Payment Processing API** | Orchestration Controller | Manages the payment life cycle, state transitions, idempotency checks, and execution pipeline. |
| **Fee & Commission Engine** | Domain Module | Calculates fixed/tiered/percentage service fees, promotional discounts, and agent commissions. |
| **Fraud Check Chain** | Domain Chain | Validates daily payment limits, velocity constraints (over 5 payments/min), and account block status. |
| **Account & Wallet Service** | Core Financial Ledger | Handles balance checks, holds customer funds, records immutable ledger entries, and handles refunds. |
| **Biller Integration Adapter** | Integration Gateway | Normalizes communication with external biller protocols (ElectroCo REST, AquaCo SOAP, TopUpNet Callback). |
| **External Biller API** | External System / Mock | Third-party biller system executing the payment. |
| **Notification Service** | Async Messaging | Queues and dispatches SMS and Push Notifications on completion, rejection, or failure. |

## 3. Payment Life Cycle State Mapping

The diagram directly models state transitions specified in **Section 2.5** of the project brief:

* `Initiated` $\rightarrow$ `FundsHeld` (Fraud checks pass and wallet holds total amount)
* `Initiated` $\rightarrow$ `Rejected` (Fraud check fails or insufficient balance)
* `FundsHeld` $\rightarrow$ `SentToBiller` (Outbound call dispatched to biller adapter)
* `SentToBiller` $\rightarrow$ `Completed` (Biller confirms payment)
* `SentToBiller` $\rightarrow$ `Failed` (Biller rejects payment)
* `SentToBiller` $\rightarrow$ `Unknown` (Biller request times out after 10 seconds)
* `Failed` $\rightarrow$ `Refunded` (Hold balance released back to available balance)

## 4. Mermaid Sequence Diagram

```mermaid
sequenceDiagram
    autonumber
    actor Client as Customer / Agent App
    participant API as Payment Processing API
    participant Fee as Fee Engine
    participant Fraud as Fraud Check Chain
    participant Wallet as Wallet Service
    participant Adapter as Biller Adapter
    participant Biller as External Biller API
    participant Notify as Notification Service

    %% STEP 1: REQUEST & IDEMPOTENCY CHECK
    Client->>API: POST /api/v1/payments (Idempotency-Key, BillerID, AccountNo, Amount)
    API->>API: Verify Idempotency Key
    alt Duplicate Idempotency Key Detected
        API-->>Client: 200 OK (Return Existing Cached Payment Result)
    end

    %% STEP 2: FEE CALCULATION & FRAUD CHECKS
    rect rgb(0, 0, 85)
        Note over API, Fee: Fee & Total Amount Calculation
        API->>Fee: CalculateFee(billerType, amount, isPromoActive)
        Fee-->>API: Service Fee & Total Amount
    end

    rect rgb(0, 0, 85)
        Note over API, Fraud: Phase 1 Validation (Fraud & Limits)
        API->>Fraud: EvaluateRules(userId, amount, velocityCount)
        alt Fraud Check Fails (Limit exceeded / Account blocked / Velocity over 5)
            Fraud-->>API: Rule Violation Error
            API->>API: Transition State to REJECTED
            API-->>Client: 400 Bad Request (Payment Rejected)
        else Fraud Check Passed
            Fraud-->>API: Approved
        end
    end

    %% STEP 3: WALLET HOLD CREATION
    rect rgb(0, 0, 85)
        Note over API, Wallet: Reserve Funds in Wallet Ledger
        API->>Wallet: HoldFunds(userId, totalAmount)
        alt Insufficient Available Balance
            Wallet-->>API: Insufficient Balance Error
            API->>API: Transition State to REJECTED
            API-->>Client: 400 Bad Request (Insufficient Funds)
        else Funds Available
            Wallet->>Wallet: Deduct totalAmount from Available to Held Balance
            Wallet->>Wallet: Write Ledger Entry (TYPE: HOLD)
            Wallet-->>API: Hold Confirmed (Hold ID)
            API->>API: Transition State to FUNDS_HELD
        end
    end

    %% STEP 4: BILLER INTEGRATION & EXECUTION
    rect rgb(0, 0, 85)
        Note over API, Biller: Phase 2 Execution & Outbound Call
        API->>Adapter: ExecutePayment(billerRef, amount, idempotencyKey)
        API->>API: Transition State to SENT_TO_BILLER
        Adapter->>Biller: Send Request (REST/JSON or SOAP/XML)

        %% SCENARIO A: SUCCESS
        alt Scenario A: Biller Confirms (Success)
            Biller-->>Adapter: 200 OK / Success Response
            Adapter-->>API: Payment Confirmed
            API->>API: Transition State to COMPLETED
            
            API->>Wallet: FinalizeCharge(HoldID, agentId)
            Wallet->>Wallet: Debit Held Balance
            Wallet->>Wallet: Credit Fee Income Account
            opt Agent Transaction
                Wallet->>Wallet: Credit Agent Wallet (40% Fee Commission)
            end
            Wallet-->>API: Ledger Settled

            API->>Notify: Dispatch (PAYMENT_COMPLETED Event)
            Notify-->>Client: Push / SMS Confirmation Delivered
            API-->>Client: 200 OK (Payment Completed, Receipt Details)

        %% SCENARIO B: EXPLICIT REJECTION
        else Scenario B: Biller Refuses (Explicit Failure)
            Biller-->>Adapter: Payment Error / Rejection
            Adapter-->>API: Payment Refused Reason
            API->>API: Transition State to FAILED

            API->>Wallet: ReleaseHold(HoldID, reason)
            Wallet->>Wallet: Transfer totalAmount from Held to Available Balance
            Wallet->>Wallet: Write Ledger Entry (TYPE: REFUND_RELEASE)
            Wallet-->>API: Hold Released
            API->>API: Transition State to REFUNDED

            API->>Notify: Dispatch (PAYMENT_FAILED Event)
            Notify-->>Client: Push / SMS Failure Reason Alert
            API-->>Client: 400 Bad Request (Payment Failed & Refund Released)

        %% SCENARIO C: TIMEOUT / NO ANSWER
        else Scenario C: Biller Timeout (Over 10 Seconds)
            Biller --x Adapter: Connection Timeout / No Answer
            Adapter-->>API: Timeout Error (10s threshold reached)
            API->>API: Transition State to UNKNOWN
            Note over API, Wallet: Money remains HELD. Retries/Reconciliation will resolve.
            API->>Notify: Dispatch (PAYMENT_PENDING Event)
            API-->>Client: 202 Accepted (Payment Processing in UNKNOWN state)
        end
    end
```

## 5. Detailed Step Execution

### Step 1: Request & Idempotency Check

1. The client submits a payment request containing an `Idempotency-Key` header.
2. The API checks if the key was previously processed:
   * If **yes**, it returns the cached result without re-executing fees, holds, or biller calls (Hard Case #1).

### Step 2: Fee & Total Calculation & Fraud Evaluation

1. **Fee Calculation:** The engine computes the total amount:

   $$
   \text{Total Amount} = \text{Bill Amount} + \text{Service Fee}
   $$

   *(Applying fixed fees, tiered mobile fees, or promotional fee waivers as configured).*

2. **Fraud Evaluation:** A Chain of Responsibility checks account status, daily limit expenditure, and velocity ($>5$ payments within 60 seconds). If any rule fails, the payment immediately transitions to `REJECTED`.

### Step 3: Wallet Hold Allocation

1. The Payment API requests a fund reservation from the Wallet Service.
2. The Wallet checks if $\text{Available Balance} \ge \text{Total Amount}$.
3. If valid, the system deducts $\text{Total Amount}$ from `available_balance`, adds it to `held_balance`, and writes an immutable `HOLD` entry to the ledger. State moves to `FUNDS_HELD`.

### Step 4: Biller Adapter Dispatch & Outcome Execution

1. Payment state transitions to `SENT_TO_BILLER`.
2. The adapter transforms the request into the biller's protocol (REST for ElectroCo, SOAP XML for AquaCo) and dispatches it with a 10-second timeout guard.

#### Scenario Outcomes:

* **Scenario A (Completed):**
  * State becomes `COMPLETED`.
  * The held balance is permanently debited. Fee income is credited. If an agent conducted the transaction, 40% of the service fee is credited to the agent's wallet.
  * SMS/Push notifications are triggered asynchronously.

* **Scenario B (Failed $\rightarrow$ Refunded):**
  * State becomes `FAILED`.
  * The held funds are automatically released back to `available_balance`, recorded via a `REFUND_RELEASE` ledger entry, and the state advances to `REFUNDED`.

* **Scenario C (Unknown):**
  * If the 10-second timeout threshold is exceeded, state becomes `UNKNOWN`.
  * **Funds remain held.** No automatic refund occurs until asynchronous retries or nightly reconciliation confirms whether the biller received the funds.