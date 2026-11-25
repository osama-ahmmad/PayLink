# PayLink --- Software Architecture diagram

---

```mermaid
%%{init: {
  'theme': 'dark',
  'themeVariables': {
    'fontFamily': 'Arial',
    'fontSize': '14px',
    'lineColor': '#777777',
    'primaryTextColor': '#FFFFFF'
  },
  'flowchart': {
    'nodeSpacing': 25,
    'rankSpacing': 35,
    'curve': 'linear'
  }
}}%%

flowchart TB

    CLIENTS["External Clients"]

    subgraph L1["1. Presentation Layer"]
        direction TB
        subgraph L1_MODULES[" "]
            direction LR
            A1["Auth & Validation"] ~~~ A2["REST / Webhook Controllers"]
        end
    end

    subgraph L2["2. Application & Domain Layer"]
        direction TB
        subgraph L2_MODULES[" "]
            direction LR
            B1["Payment Orchestration"] ~~~
            B2["Identity & KYC"] ~~~
            B3["Biller Integration"] ~~~
            B4["Wallet & Ledger"] ~~~
            B5["Fraud / Fees / Refunds"] ~~~
            B6["Notifications / Reconciliation / Audit"]
        end
    end

    subgraph L3["3. Infrastructure & Adapters Layer"]
        direction TB
        subgraph L3_MODULES[" "]
            direction LR
            C1["Scheduler / Workers"] ~~~
            C2["Repositories"] ~~~
            C3["Biller / Card / Notification Adapters"] ~~~
            C4["Outbox Publisher / Broker Consumers"]
        end
    end

    subgraph L4["4. Data & Messaging Layer"]
        direction TB
        subgraph L4_MODULES[" "]
            direction LR
            D1["Message Broker"] ~~~
            D2["PostgreSQL"] ~~~
            D3["Settlement File Storage"]
        end
    end

    EXT["External Billers & Providers"]

    CLIENTS --> L1
    L1 --> L2
    L2 --> L3
    L3 --> L4
    L3 --> EXT

    classDef blueNode fill:#00345D,stroke:#005080,color:#EAF4FF,stroke-width:1px;

    class CLIENTS,EXT,A1,A2,B1,B2,B3,B4,B5,B6,C1,C2,C3,C4,D1,D2,D3 blueNode;

    style L1 fill:#303030,stroke:#555555,stroke-width:1px,color:#FFFFFF
    style L2 fill:#303030,stroke:#555555,stroke-width:1px,color:#FFFFFF
    style L3 fill:#303030,stroke:#555555,stroke-width:1px,color:#FFFFFF
    style L4 fill:#303030,stroke:#555555,stroke-width:1px,color:#FFFFFF
```
