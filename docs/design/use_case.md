# PayLink – Use Case Diagram

```mermaid
%%{init: {
  "theme": "base",
  "themeVariables": {
    "background": "#ffffff",
    "primaryColor": "#ffffff",
    "primaryTextColor": "#000000",
    "primaryBorderColor": "#000000",
    "secondaryColor": "#ffffff",
    "tertiaryColor": "#ffffff",
    "lineColor": "#000000",
    "textColor": "#000000",
    "clusterBkg": "#ffffff",
    "clusterBorder": "#000000",
    "edgeLabelBackground": "#ffffff",
    "fontSize": "16px"
  },
  "layout": "elk",
  "elk": { "mergeEdges": false, "nodePlacementStrategy": "BRANDES_KOEPF" },
  "flowchart": { "nodeSpacing": 70, "rankSpacing": 120, "curve": "linear", "htmlLabels": true, "padding": 24 }
}}%%
flowchart LR

%% ============ PRIMARY ACTORS (left) ============
Customer["«actor»<br/><b>Customer</b>"]
Agent["«actor»<br/><b>Retail Agent</b>"]
Support["«actor»<br/><b>Support Employee</b>"]
Admin["«actor»<br/><b>System Administrator</b>"]
Sched["«timer»<br/><b>Automated Scheduler<br/>/ System</b>"]

%% ============ SYSTEM BOUNDARY ============
subgraph PAYLINK["PayLink Platform (Backend Core)"]

  %% --- the 12 use cases ---
  UC01(["<b>UC-01</b><br/>Pay Utility Bill<br/>from Personal Wallet"])
  UC02(["<b>UC-02</b><br/>Agent Pays Bill<br/>on Behalf of Customer"])
  UC03(["<b>UC-03</b><br/>Wallet Top-Up<br/>(Card / Agent Cash)"])
  UC04(["<b>UC-04</b><br/>Release Held Funds<br/>on Biller Refusal"])
  UC05(["<b>UC-05</b><br/>Handle Timeout &amp;<br/>Async Settlement"])
  UC06(["<b>UC-06</b><br/>Request &amp; Approve<br/>Refund"])
  UC07(["<b>UC-07</b><br/>Daily Settlement<br/>Reconciliation"])
  UC08(["<b>UC-08</b><br/>Register &amp; Upgrade<br/>Verification"])
  UC09(["<b>UC-09</b><br/>Enforce Velocity Control<br/>&amp; Auto-Unblock"])
  UC10(["<b>UC-10</b><br/>Manage Biller Catalog<br/>&amp; Service Schemas"])
  UC11(["<b>UC-11</b><br/>Configure Fees, Limits<br/>&amp; Promotions"])
  UC12(["<b>UC-12</b><br/>Inspect Audit Trail<br/>&amp; Payment History"])

  %% --- supporting flows (included) ---
  S1(["Inquire Bill<br/>(FR-08)"])
  S2(["Calculate Service Fee<br/>(FR-16)"])
  P(["Orchestrate Payment<br/>(FR-09, FR-10, FR-11)"])
  S3(["Validate Limits<br/>&amp; Fraud (FR-18)"])
  S4(["Hold Funds &amp; Post Ledger<br/>(FR-05, FR-12)"])
  S5(["Dispatch Payment<br/>to Biller (FR-15)"])
  S6(["Send Notifications<br/>(FR-22, FR-23)"])
  S8(["Credit Agent Commission<br/>40% of Fee (FR-17)"])

  %% --- optional flows (extending) ---
  X2(["Apply Promo<br/>Zero Fee (BR-FEE-04)"])
  X3(["Verify Customer OTP<br/>(UC-02 Mode 2)"])
  X4(["Submit &amp; Approve KYC<br/>(FR-02)"])
  X5(["Manual Block / Unblock<br/>Account (FR-21)"])
  X6(["Browse Biller Catalog<br/>(FR-07)"])
  X7(["View Daily Operational<br/>Totals (FR-28)"])

  %% --- cross-cutting note (no edges, to keep the diagram readable) ---
  N1["<b>Note (FR-25, NFR-AUD-01)</b><br/>Every use case UC-01 to UC-12 implicitly<br/>writes an immutable Audit Log entry<br/>(who / when / why / before / after)"]
end

%% ============ SECONDARY ACTORS (right) ============
Billers["«actor»<br/><b>Biller Adapter</b><br/>(generic)"]
Electro["«system»<br/><b>ElectroCo Adapter</b><br/>(REST Sync)"]
Aqua["«system»<br/><b>AquaCo Adapter</b><br/>(SOAP/XML)"]
TopUp["«system»<br/><b>TopUpNet Adapter</b><br/>(REST Async/Webhook)"]
NetCo["«system»<br/><b>NetCo Adapter</b><br/>(Daily Batch CSV – Optional)"]
Card["«system»<br/><b>Mock Card Gateway</b>"]
Notif["«system»<br/><b>Notification Gateways</b><br/>(SMS / Push / Email)"]

%% ============ ASSOCIATIONS: left actors ============
Customer --- UC01
Customer --- UC02
Customer --- UC03
Customer --- UC06
Customer --- UC08
Customer --- X6
Agent --- UC02
Agent --- UC03
Agent --- X6
Support --- UC06
Support --- UC07
Support --- UC12
Support --- X4
Support --- X5
Admin --- UC10
Admin --- UC11
Admin --- X4
Admin --- X7
Sched --- UC04
Sched --- UC05
Sched --- UC07
Sched --- UC09

%% ============ INCLUDE ============
UC01 -. "«include»" .-> S1
UC01 -. "«include»" .-> S2
UC01 -. "«include»" .-> P
UC02 -. "«include»" .-> S1
UC02 -. "«include»" .-> S2
UC02 -. "«include»" .-> P
UC02 -. "«include»" .-> S8
P -. "«include»" .-> S3
P -. "«include»" .-> S4
P -. "«include»" .-> S5
P -. "«include»" .-> S6
UC03 -. "«include»" .-> S4
UC03 -. "«include»" .-> S6
UC06 -. "«include»" .-> S4
UC06 -. "«include»" .-> S6

%% ============ EXTEND (extension -> base) ============
UC04 -. "«extend»" .-> P
UC05 -. "«extend»" .-> P
X2 -. "«extend»" .-> S2
X3 -. "«extend»" .-> UC02
UC09 -. "«extend»" .-> S3
X5 -. "«extend»" .-> UC09
X4 -. "«extend»" .-> UC08

%% ============ ASSOCIATIONS: right actors ============
S1 --- Billers
S5 --- Billers
UC05 --- Billers
UC06 --- Billers
UC07 --- Billers
Billers --- Electro
Billers --- Aqua
Billers --- TopUp
Billers --- NetCo
UC05 --- TopUp
UC07 --- NetCo
UC03 --- Card
S6 --- Notif

%% ============ STYLING (white background, black text) ============
classDef actor fill:#ffffff,stroke:#000000,stroke-width:2px,color:#000000;
classDef usecase fill:#ffffff,stroke:#000000,stroke-width:2.5px,color:#000000;
classDef support fill:#ffffff,stroke:#000000,stroke-width:1px,color:#000000,stroke-dasharray:5 3;
class Customer,Agent,Support,Admin,Sched,Billers,Electro,Aqua,TopUp,NetCo,Card,Notif actor;
class UC01,UC02,UC03,UC04,UC05,UC06,UC07,UC08,UC09,UC10,UC11,UC12 usecase;
class S1,S2,S3,S4,S5,S6,S8,P,X2,X3,X4,X5,X6,X7 support;
classDef note fill:#ffffff,stroke:#000000,stroke-width:1px,color:#000000,stroke-dasharray:2 2;
class N1 note;
style PAYLINK fill:none,stroke:#000000,stroke-width:2px,color:#000000;
```