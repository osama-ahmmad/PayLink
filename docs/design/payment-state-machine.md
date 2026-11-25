# PayLink: Payment Lifecycle State Machine

```mermaid
%%{init: {"flowchart": {"curve": "basis", "nodeSpacing": 60, "rankSpacing": 70, "htmlLabels": true}, "themeVariables": {"fontFamily": "Segoe UI, Helvetica, Arial, sans-serif", "fontSize": "14px"}}}%%
flowchart TB
    START(( )) -->|"valid request +<br/>Idempotency-Key"| INIT

    INIT(["<b>Initiated</b><br/>────────────<br/>entry: validate payload and idempotency<br/>do: check velocity, 24h limits, balance"])
    HELD(["<b>FundsHeld</b><br/>────────────<br/>entry: move amount + fee to held balance<br/>entry: append double-entry hold journal"])
    SENT(["<b>SentToBiller</b><br/>────────────<br/>entry: dispatch with unique reference<br/>do: start 10s timeout timer"])
    UNK(["<b>Unknown</b><br/>────────────<br/>entry: keep funds locked in held_balance<br/>entry: notify customer 'Payment processing'<br/>do: retries at 1m, 5m, 15m<br/>do: await callback or settlement file"])
    FAIL(["<b>Failed</b><br/>────────────<br/>entry: record biller refusal reason<br/>do: trigger automated hold release"])
    REJ(["<b>Rejected</b><br/>────────────<br/>entry: log rejection reason<br/>entry: zero balance impact"])
    DONE(["<b>Completed</b><br/>────────────<br/>entry: convert hold to settled debit<br/>entry: credit fee income<br/>entry: credit agent commission if agent-assisted<br/>entry: send SMS and push receipt"])
    REF(["<b>Refunded</b><br/>────────────<br/>entry: release held funds to available balance<br/>entry: append reversing ledger entry<br/>entry: notify customer with reason"])
    FINISH(((" ")))

    INIT -->|"fraud checks pass AND<br/>balance ≥ amount + fee<br/>/ reserveFunds()"| HELD
    INIT -->|"fraud check fails OR<br/>insufficient funds<br/>/ rejectPayment()"| REJ
    HELD -->|"/ dispatchToAdapter(reference)"| SENT
    SENT -->|"biller confirms PAID<br/>/ finalizePayment()"| DONE
    SENT -->|"biller refuses<br/>/ markFailed()"| FAIL
    SENT -->|"no answer, elapsed > 10s<br/>/ markUnknown()"| UNK
    UNK -->|"later confirmed (callback,<br/>retry or settlement file)<br/>/ finalizePayment()"| DONE
    UNK -->|"later refused OR reconciliation<br/>finds no payment<br/>/ markFailed()"| FAIL
    FAIL -->|"hold released<br/>/ releaseHoldToAvailableBalance()"| REF

    REJ --> FINISH
    DONE --> FINISH
    REF --> FINISH

    NOTE1["<b>Strict Rule 2.5</b><br/>Unknown is NEVER refunded automatically.<br/>Funds stay held until the system is sure<br/>the biller did not receive the payment."]
    NOTE2["<b>Two-phase reservation 2.2</b><br/>Funds are held before calling the biller.<br/>Money is reserved, not spent yet."]
    NOTE3["<b>Terminal Immutability (AMB-01)</b><br/>Completed is final. Support-approved<br/>refunds (FR-27) create a separate<br/>linked RefundTransaction."]
    NOTE1 -.- UNK
    NOTE2 -.- HELD
    NOTE3 -.- DONE

    classDef run  fill:#444441,stroke:#888780,stroke-width:1.5px,color:#F1EFE8
    classDef ok   fill:#085041,stroke:#5DCAA5,stroke-width:1.5px,color:#E1F5EE
    classDef bad  fill:#712B13,stroke:#F0997B,stroke-width:1.5px,color:#FAECE7
    classDef warn fill:#633806,stroke:#EF9F27,stroke-width:1.5px,color:#FAEEDA
    classDef note fill:#2C2C2A,stroke:#888780,stroke-dasharray:4 3,color:#D3D1C7
    classDef dot  fill:#B4B2A9,stroke:#B4B2A9,color:#B4B2A9

    class INIT,HELD,SENT,FAIL run
    class UNK warn
    class DONE ok
    class REJ,REF bad
    class NOTE1,NOTE2,NOTE3 note
    class START,FINISH dot
    linkStyle default stroke:#8a8a85,stroke-width:1.5px
```