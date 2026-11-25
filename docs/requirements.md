# PayLink – Complete Requirements Engineering Package
**Document Identifier:** `PAYLINK-REQ-SPEC-V1.0`  
**Target Repository Path:** `docs/requirements.md`  
**System Name:** PayLink – Bill Payment & Digital Wallet Platform

**Team (Phase 1 Roles & Breakdown):**  
| Name | Student ID | Phase 1 Lead Role | Breakdown |
|------|------------|-------------------|-----------|
| Osama | 20240075 | Quality & DevOps Lead | Initialize repository, Dockerfile and Docker Compose file, GitHub Actions CI workflow |
| Mohamed | 20240516 | Requirements & Product Lead | Requirements engineering package, state machine diagram |
| Shimaa | 20242187 | Architecture Lead | Use case diagram, domain class diagram, state diagram review |
| Ahmed | 20240018 | Design & Data Contributor | Sequence diagrams, ER diagram |

---

## 1. Project Overview

### 1.1 Project Purpose & Executive Summary
PayLink is an enterprise-grade digital wallet and bill-payment backend platform designed for the Egyptian financial technology market. Operating similarly to established payment networks in Egypt (e.g., Fawry, Vodafone Cash), PayLink enables individual consumers to pay recurring utility bills (electricity, water, mobile telecom, and internet service providers) directly from an electronic prepaid wallet via consumer mobile applications or assisted agent terminals situated in local retail stores. 

The core mission of the platform is twofold:
1. **Consumer & Agent Value:** Eliminate physical queues at municipal utility offices by providing a reliable, 24/7 digital payment service with instant receipt issuance and multi-channel notification.
2. **Biller & Financial Settlement:** Ensure fast, exact, and indisputable financial settlement for utility billers while strictly upholding fiduciary responsibility over deposited customer balances.

### 1.2 Problem Statement & Industry Context
Traditional utility payments in Egypt frequently involve manual in-person visits to government offices, characterized by severe congestion, manual receipt handling, and payment reconciliation delays. While digital bill aggregation platforms exist, digital wallet platforms face catastrophic business and regulatory risks if their backend engines fail:
* **Double Charging:** Debiting a customer's wallet balance twice due to client retries or network timeouts causes severe reputational damage and legal liability.
* **Uncredited Payments (Lost Money):** Debiting a consumer's wallet while the utility biller fails to credit the bill creates consumer hardship (e.g., electricity service disconnection) and regulatory sanctions.
* **Negative Balance Vulnerabilities:** Concurrency race conditions allowing simultaneous debits from an underfunded wallet force the wallet operator to absorb financial losses.
* **High-Volume Concurrency Spikes:** Month-end utility bill generation triggers intense payment traffic, causing fragile backend systems to crash or enter inconsistent states.

PayLink addresses these challenges through a hardened backend architecture that guarantees transactional idempotency, enforces double-entry ledger accounting, executes distributed state-machine transitions, and manages asynchronous biller reconciliation.

### 1.3 Project Objectives
* **Financial Precision & Correctness:** Zero double charges and zero negative balances under any concurrency conditions or network failure modes (`NFR-CORR-01`).
* **High-Throughput Performance:** Sustain a minimum throughput of 100 payments per second against external biller adapters under peak load (`NFR-PERF-01`).
* **Fault Isolation & Resilience:** Complete isolation of external biller outages; an outage in one utility company must never impede payments to operational billers (`NFR-RESI-01`).
* **Extensibility & Modifiability:** Adding or upgrading a utility biller adapter must require changes solely within the Biller Integration module and configuration files, preserving zero impact on core ledger or payment engines (`NFR-MOD-01`).
* **Comprehensive Auditability:** 100% of money movements and administrative operations must generate immutable, non-repudiable audit logs (`NFR-AUD-01`).
* **High Verification Rigor:** Maintain at least 70% line coverage on all core domain logic, enforced via automated CI pipelines (`NFR-TEST-01`).

### 1.4 System Boundaries & Context
PayLink operates strictly as a backend service. The boundary interfaces are defined as follows:
* **Upstream Clients (Out of Core Scope):** Consumer Mobile Apps, Retail Agent Terminal POS applications, and Internal Administrative Portals communicate with PayLink via documented RESTful APIs protected by JSON Web Token (JWT) role-based access control.
* **Downstream External Integrations (In Scope via Mock Adapters):**
  * *ElectroCo:* Electricity utility provider (REST/JSON synchronous API, sub-second responses).
  * *AquaCo:* Municipal water utility provider (SOAP/XML over HTTP, 2 to 4 second response times).
  * *TopUpNet:* Mobile telecom operator (REST/JSON asynchronous, callback-driven settlement).
  * *NetCo:* Internet Service Provider (Batch CSV file exchange with next-morning result reconciliation).
  * *Notification Gateways:* Mock SMS gateway, Push notification broker, and Email dispatch service.

### 1.5 Intended Users & Operating Context
* **Individual Customers:** Self-service end-users paying utility bills, managing balances, and reviewing transaction histories.
* **Retail Agents:** Independent corner shop and kiosk merchants operating PayLink terminals, accepting cash over the counter to settle customer utility bills or top up customer wallets in exchange for commission.
* **Support Employees:** Customer care agents reviewing transaction histories, investigating payment discrepancies, manually approving disputed refunds, and managing account fraud locks.
* **System Administrators:** Operations personnel configuring fee structures, defining promotional zero-fee campaigns, managing biller metadata, and provisioning internal accounts.

---

## 2. Stakeholders and User Roles

The system identifies and interacts with the following authoritative stakeholders and user roles:

| ID | Stakeholder / Role | Category | Description | Primary Responsibilities |
| :--- | :--- | :--- | :--- | :--- |
| **STK-01** | **Customer** | End-User (Human) | Egyptian consumer holding a personal PayLink digital wallet. | Self-registers, tops up wallet, queries utility bills, executes payments, views transaction ledgers, requests refunds. |
| **STK-02** | **Agent** | End-User (Human) | Merchant operating a local retail shop equipped with a PayLink terminal. | Collects cash from walk-in customers, tops up customer wallets, executes bill payments on behalf of customers, earns commission. |
| **STK-03** | **Support Employee** | Internal User (Human) | Customer service and tier-2 operations personnel. | Searches payment histories by reference, reviews reconciliation discrepancy reports, blocks/unblocks accounts, approves refunds. |
| **STK-04** | **System Administrator** | Internal User (Human) | Technical operations and financial configuration manager. | Provisions internal staff accounts, manages biller catalog, configures fees and promotional waivers, views daily revenue summaries. |
| **STK-05** | **ElectroCo** | External System (Biller) | Public electricity distribution utility. | Exposes synchronous REST/JSON bill inquiry and immediate payment confirmation endpoints; provides nightly settlement files. |
| **STK-06** | **AquaCo** | External System (Biller) | Municipal water utility enterprise. | Exposes SOAP-style XML/HTTP bill inquiry and payment endpoints with higher latency; enforces strict bill payment amounts. |
| **STK-07** | **TopUpNet** | External System (Biller) | Mobile telecommunications carrier. | Exposes asynchronous REST/JSON API; returns instant HTTP accepted status, followed minutes later by an asynchronous callback. |
| **STK-08** | **NetCo** | External System (Biller) | Fixed broadband internet provider. | Ingests daily batch CSV payment files and returns reconciliation result files the following morning. |
| **STK-09** | **Notification Providers** | External System (Utility) | Third-party telecommunication gateways (SMS, Push, Email). | Ingests outbound customer notification requests; subject to transient outages and retry policies. |
| **STK-10** | **Financial Auditor / Regulator** | Regulatory Body | National banking and electronic payment regulators. | Reviews immutable transaction logs and ledger proofs ensuring solvency, auditability, and zero customer double-charging. |
| **STK-11** | **Academic Course Staff** | Evaluation Body | Course Instructors and Teaching Assistants (TAs). | Evaluates codebase, architecture decisions, TDD commit history, prompt logs, and conducts individual discussion defense. |

---

## 3. Scope Definition

### 3.1 In Scope (Phase 1 & Phase 2 Delivery)
* **Core Account & Wallet Engine:** Customer registration, tiered verification levels (Basic: 5,000 EGP/day; Verified: 30,000 EGP/day), multi-balance wallet tracking (Available Balance and Held Balance), and simulated card/agent cash wallet top-ups.
* **Double-Entry Financial Ledger:** Immutable ledger entries for every financial movement; real-time balance computation derived exclusively from settled ledger entries.
* **Dynamic Biller Catalog:** Administrative management of billers, service types, required input schemas (e.g., meter number, landline, mobile number), validation constraints, and activation statuses.
* **Bill Inquiry Engine:** Dynamic dispatch to external biller adapters to fetch live outstanding balances prior to payment authorization.
* **Multi-Tier Fee Calculation Engine:** Configurable calculation models supporting fixed fees (Electricity/Water: 2.50 EGP), percentage fees (Mobile top-up: 1.5%, min 1 EGP), tiered fees (Internet: 2 EGP up to 200 EGP, 4 EGP above), promotional zero-fee overrides, and 40% agent commission crediting.
* **Transactional Payment Processing Orchestrator:** Full state-machine lifecycle enforcement (`Initiated` $\to$ `FundsHeld` $\to$ `SentToBiller` $\to$ `Completed` / `Failed` / `Unknown` $\to$ `Refunded`), distributed locking, and strict idempotency handling.
* **Four Biller Integration Adapters (Mocked):**
  * ElectroCo (REST/JSON synchronous).
  * AquaCo (SOAP/XML over HTTP).
  * TopUpNet (REST/JSON asynchronous with callback handling and deduplication).
  * NetCo (Batch CSV file generation, daily upload, and next-morning result file processing).
* **Automated Fraud & Security Controls:** Rolling 24-hour daily transaction limit checks, single payment limits (5 EGP min, 10,000 EGP max), and account-level velocity checks (>5 payments in 60 seconds triggers a 10-minute automated payment freeze).
* **Multi-Channel Notification Dispatcher:** Orchestration of SMS and Push notifications upon payment completion or failure, featuring an automated 3-attempt exponential backoff retry pipeline.
* **Dispute & Refund Workflow:** Automated release of held balances on biller failures; support-approved manual refund workflow for completed transactions (issuing bill amount refund without fee clawback or agent commission debit).
* **Reconciliation Engine:** Daily automated comparison of external biller settlement files against internal payment records, flagging discrepancies in administrative review reports.
* **Phase 2 Architecture Evolution & Change Request:** Evolution of Notifications and Reconciliation to message-broker/event-driven communication; implementation of ElectroCo API v2 (field renaming, piaster conversion, request signing).

### 3.2 Out of Scope (Explicit Exclusions)
* **Physical Hardware Integration:** Driver integration for physical POS card readers, cash drawers, or thermal receipt printers.
* **Production Banking Card Acquiring:** Integration with real commercial payment gateways (e.g., Visa, Mastercard, Meeza payment switches); all card top-ups operate via internal simulated gateway logic.
* **Native Mobile Frontend Applications:** Development of iOS/Android mobile apps or web-based UI; the project deliverable is strictly the backend REST API, tested via automated test suites and CLI/OpenAPI interfaces.
* **Multi-Currency Transactions:** Operations in currencies other than Egyptian Pounds (EGP).
* **Direct Customer-to-Customer (P2P) Transfers:** Peer-to-peer wallet transfers; wallet funds are strictly restricted to utility bill settlement.

---

## 4. Functional Requirements

Requirements are assigned unique IDs, prioritized according to the MoSCoW framework (`Must`, `Should`, `Could`, `Won't`), and accompanied by formal `Given / When / Then` acceptance criteria.

### 4.1 Module 1: Accounts and Wallet Management
| ID | Requirement Description | Priority | Acceptance Criteria |
| :--- | :--- | :--- | :--- |
| **FR-01** | The system must allow a customer to register an account and automatically assign it a `basic` verification level. | **Must** | **Given** valid customer registration details,<br>**When** the customer submits registration,<br>**Then** an account is created with verification level `basic`, a wallet is initialized with 0.00 EGP balance, and credentials are securely stored. |
| **FR-02** | The system should allow an admin or support employee to manually upgrade a customer's verification level to `verified` following identity document review. | **Should** | **Given** an account at `basic` level with submitted identity documents,<br>**When** an admin/support approves the documents via the verification endpoint,<br>**Then** the account verification level transitions to `verified`, and the daily limit increases to 30,000 EGP. |
| **FR-03** | The system must allow a customer to view their wallet available balance, held balance, and transaction history. | **Must** | **Given** an authenticated customer,<br>**When** querying the wallet balance endpoint,<br>**Then** the system returns exact decimal values for `available_balance` and `held_balance`, along with an ordered list of recent ledger transactions. |
| **FR-04** | The system must allow a customer to top up their wallet via simulated credit/debit card or via cash deposit at an authorized agent terminal. | **Must** | **Given** a customer wallet,<br>**When** a simulated card top-up is processed with valid test card parameters OR an agent initiates cash top-up from their terminal,<br>**Then** the customer's available balance is credited with the exact amount, corresponding ledger entries are written, and the amount is between 5 and 10,000 EGP. |
| **FR-05** | The system must record every balance modification as an immutable double-entry ledger record and derive all wallet balances dynamically from ledger entries. | **Must** | **Given** any financial event (top-up, hold, fee, refund),<br>**When** the event is processed,<br>**Then** balanced debit and credit entries are written to the ledger table, and no database balance column is ever updated directly via an overwrite query. |

### 4.2 Module 2: Biller Catalog & Bill Inquiry
| ID | Requirement Description | Priority | Acceptance Criteria |
| :--- | :--- | :--- | :--- |
| **FR-06** | The system must allow an administrator to create, update, and disable billers and their associated utility services. | **Must** | **Given** an authenticated administrator,<br>**When** submitting biller configuration data (name, service type, status, endpoint config),<br>**Then** the biller catalog is updated, and disabled billers immediately reject incoming inquiry and payment requests. |
| **FR-07** | The system must allow a customer or agent to view the catalog of active billers and inspect the required input parameters for each service. | **Must** | **Given** an active biller in the catalog,<br>**When** a client requests service parameters,<br>**Then** the system returns required validation rules (e.g., `meter_number` for ElectroCo, `phone_number` for TopUpNet). |
| **FR-08** | The system must allow a customer or agent to execute a bill inquiry against a biller and display the outstanding bill amount, service fee, and total amount due. | **Must** | **Given** a valid biller identifier and account reference (e.g., meter number),<br>**When** an inquiry request is submitted,<br>**Then** PayLink calls the appropriate biller adapter, retrieves the bill (e.g., 350.00 EGP), calculates the service fee (e.g., 2.50 EGP), and returns the detailed breakdown totaling 352.50 EGP. |

### 4.3 Module 3: Payment Orchestration, State Lifecycle & Idempotency
| ID | Requirement Description | Priority | Acceptance Criteria |
| :--- | :--- | :--- | :--- |
| **FR-09** | The system must allow a customer to initiate and pay a utility bill from their available wallet balance. | **Must** | **Given** an authenticated customer with sufficient available funds,<br>**When** a payment request is initiated,<br>**Then** the system orchestrates fraud validation, funds reservation, biller invocation, and ledger finalization. |
| **FR-10** | The system must enforce strict idempotency by returning the original transaction result for any repeated payment request bearing an identical idempotency key. | **Must** | **Given** an existing payment with idempotency key `K`,<br>**When** a duplicate request is received with key `K`,<br>**Then** the system does not re-execute payment logic or charge the wallet twice, but immediately returns the original response and status code. |
| **FR-11** | The system must enforce that payment transactions transition strictly through the authoritative state lifecycle (`Initiated` $\to$ `FundsHeld` $\to$ `SentToBiller` $\to$ `Completed` / `Failed` / `Unknown` $\to$ `Refunded`) with no illegal transitions. | **Must** | **Given** a payment in any given state,<br>**When** a state transition event occurs,<br>**Then** the transition is validated against the state machine rules; any unauthorized transition attempt is rejected with an exception. |
| **FR-12** | The system must place funds on hold in the customer's wallet prior to calling external biller adapters, and release the hold immediately if the biller rejects the payment. | **Must** | **Given** a valid payment request,<br>**When** funds are verified,<br>**Then** the full payment amount + fee moves to `held_balance`; if the biller returns failure, the hold is released back to `available_balance` and status transitions to `Refunded`. |
| **FR-13** | The system must transition a payment to `Unknown` if the external biller does not respond within the 10-second timeout, and schedule automated retries at 1, 5, and 15 minutes. | **Must** | **Given** a payment sent to a live biller,<br>**When** no response is received after 10.0 seconds,<br>**Then** payment status becomes `Unknown`, funds remain held, and automated re-query tasks are scheduled at $T+1\text{m}$, $T+5\text{m}$, and $T+15\text{m}$. |
| **FR-14** | The system must accept asynchronous completion callbacks from TopUpNet and ignore duplicate callbacks without corrupting transaction state. | **Must** | **Given** a payment in `SentToBiller` or `Unknown` for TopUpNet,<br>**When** a callback arrives with `success` or `failed`,<br>**Then** the payment updates to `Completed` or `Failed`; if a duplicate callback arrives subsequently, it is logged and ignored. |
| **FR-15** | The system must integrate with at least three distinct billers exhibiting different technical protocols—ElectroCo (REST sync), AquaCo (SOAP/XML), and TopUpNet (REST async)—with NetCo (Daily batch CSV) supported as an optional fourth biller (`ASM-03`). | **Must** | **Given** the biller integration subsystem,<br>**When** payment or inquiry is executed,<br>**Then** the specific protocol adapter formats requests properly (JSON, SOAP XML, async webhooks, or optional batch CSV records) without leaking protocol details to the core payment engine. |

### 4.4 Module 4: Fee & Commission Engine
| ID | Requirement Description | Priority | Acceptance Criteria |
| :--- | :--- | :--- | :--- |
| **FR-16** | The system must calculate transaction service fees according to configured business rules (Electricity/Water fixed 2.50 EGP; Mobile 1.5% min 1 EGP; Internet tiered 2 EGP / 4 EGP; Promotional 0 fee). | **Must** | **Given** a bill payment amount and biller type,<br>**When** fee calculation is triggered,<br>**Then** the system computes the exact fee using decimal precision, and overrides the fee to 0.00 EGP if the biller has an active promotion schedule. |
| **FR-17** | The system should allow an agent to execute bill payments on behalf of a customer (debited from agent wallet or customer wallet with OTP) and credit 40% of the service fee to the agent's wallet upon completion. | **Should** | **Given** a completed payment initiated by an authorized agent,<br>**When** the payment achieves `Completed` status,<br>**Then** 40% of the collected service fee is credited to the agent's wallet ledger and an audit record is created. |

### 4.5 Module 5: Fraud Control & Limits
| ID | Requirement Description | Priority | Acceptance Criteria |
| :--- | :--- | :--- | :--- |
| **FR-18** | The system must reject any payment request exceeding the single-payment limits (min 5 EGP, max 10,000 EGP) or the rolling 24-hour daily payment limit (5,000 basic / 30,000 verified). | **Must** | **Given** an account attempting a payment,<br>**When** the single amount is outside 5–10,000 EGP OR the rolling 24h total exceeds the tier limit,<br>**Then** the payment is immediately `Rejected` with a descriptive error code and no funds are held. |
| **FR-19** | The system should automatically block an account from executing payments for 10 minutes if more than 5 payments are attempted within a 60-second window. | **Should** | **Given** an account initiating payments,<br>**When** a 6th payment is submitted within 60 seconds,<br>**Then** the account payment status is set to `VELOCITY_BLOCKED` for 10 minutes, rejecting payment attempts while permitting login, balance checks, and top-ups; unblocks automatically after 10 minutes. |
| **FR-20** | The system must allow a support employee to search payments by unique reference and inspect complete event and lifecycle history. | **Must** | **Given** an authenticated support employee,<br>**When** searching by payment reference ID,<br>**Then** the full payment aggregate, state transitions, timestamps, idempotency key, and ledger records are returned. |
| **FR-21** | The system should allow a support employee to manually block or unblock any customer or agent account. | **Should** | **Given** an authenticated support employee,<br>**When** invoking the account block/unblock endpoint with a justification note,<br>**Then** the account status updates immediately, halting or restoring transaction processing rights. |

### 4.6 Module 6: Notifications, Audit, Reconciliation & Administration
| ID | Requirement Description | Priority | Acceptance Criteria |
| :--- | :--- | :--- | :--- |
| **FR-22** | The system must dispatch multi-channel notifications (SMS and Push, with Email supported by the notification module) to the customer upon payment completion or failure. | **Must** | **Given** a payment reaching `Completed` or `Failed` status,<br>**When** the terminal state is committed,<br>**Then** SMS and push notification events (and email where applicable) containing the reference, biller, amount, and timestamp are dispatched. |
| **FR-23** | The system should retry failed outbound notifications (SMS, Push, or Email) up to 3 times before marking the notification record as `undelivered`. | **Should** | **Given** a transient failure from a notification provider,<br>**When** delivery fails,<br>**Then** the system retries up to 3 times; if still unsuccessful, the notification status is marked `undelivered` without failing the underlying payment. |
| **FR-24** | The system should allow an administrator to modify fee percentages, fixed fees, and daily tier limits dynamically via configuration without redeploying code. | **Should** | **Given** an authenticated administrator,<br>**When** updating fee or limit parameters via the admin API,<br>**Then** the new values take effect immediately for subsequent calculations without requiring service restart. |
| **FR-25** | The system must write an immutable audit log entry for every money movement and every administrative action, specifying who, when, and why. | **Must** | **Given** any financial transaction or administrative state change,<br>**When** executed,<br>**Then** an audit record is stored with actor ID, IP/origin, timestamp, action type, previous state, new state, and rationale. |
| **FR-26** | The system should ingest daily biller settlement files, execute reconciliation against PayLink payment records, and produce an exception discrepancy report. | **Should** | **Given** an uploaded daily settlement file from a biller,<br>**When** the reconciliation job runs,<br>**Then** the system matches every record, flags discrepancies (e.g., biller settled but PayLink marked `Failed`), and compiles an exceptions report for support review. |
| **FR-27** | The system could allow a customer to request a refund for an already completed bill payment, which credits the bill amount to the customer wallet upon support approval. | **Could** | **Given** a payment in `Completed` status,<br>**When** a customer requests a refund and support approves it,<br>**Then** a separate `RefundTransaction` record is created, the bill amount is credited to the customer wallet, fees and agent commissions are retained, and the biller adapter is notified. |
| **FR-28** | The system could allow an administrator to view aggregated daily operational totals (total payments, fees earned, agent commissions paid, and failure counts per biller). | **Could** | **Given** an authenticated administrator,<br>**When** requesting the daily summary dashboard endpoint,<br>**Then** the system returns accurate financial rollups aggregated from ledger entries for the requested date. |

---

## 5. Non-Functional Requirements

The following non-functional requirements represent the binding architectural quality targets for PayLink. Every target is verifiable via automated test suites, load benchmarks, or CI/CD pipelines.

| ID | Quality Attribute | Requirement Description | Measurable Target | Verification Method |
| :--- | :--- | :--- | :--- | :--- |
| **NFR-CORR-01** | **Correctness** | Concurrency control and ledger integrity must prevent double charges and negative wallet balances under race conditions. | **Zero double charges and zero negative balances** across all automated concurrency stress test suites. | Integration tests executing concurrent requests with shared wallets and duplicate idempotency keys. |
| **NFR-PERF-01** | **Performance** | The payment processing pipeline must sustain high throughput against responsive mock billers. | **100 payments per second sustained for 1 continuous minute** with 95th percentile latency $\le 200\text{ ms}$ (against sub-second mock billers). | Automated load test (k6 / Artillery / autocannon) executed against Docker Compose deployment. |
| **NFR-RESI-01** | **Resilience** | Total outage or severe latency of one utility biller must not degrade or block transactions for other billers. | **100% isolation:** Outage of Biller A (e.g., AquaCo down) causes 0 dropped requests or latency spikes for Biller B (ElectroCo). | Automated chaos integration test disabling AquaCo mock server while generating concurrent ElectroCo traffic. |
| **NFR-MOD-01** | **Modifiability** | Introducing a new biller or altering an existing biller protocol must not require changes to core modules. | **Zero source code modifications** outside the Biller Integration module and configuration files. | Git diff static analysis during Phase 2 ElectroCo v2 change request evaluation. |
| **NFR-AUD-01** | **Auditability** | Every financial balance alteration and administrative change must produce a persistent, traceable audit entry. | **100% of money movements and admin actions** possess an immutable audit record capturing actor, timestamp, delta, and rationale. | Automated audit verification test asserting audit log count equals ledger entry count for all test runs. |
| **NFR-TEST-01** | **Testability** | Core domain logic must be covered by comprehensive automated unit tests in the CI pipeline. | **At least 70% line coverage** on domain services, ledger, fee calculators, and state machine, measured in CI. | Jest / Istanbul coverage report generated automatically on every push within GitHub Actions workflow. |
| **NFR-SEC-01** | **Security & Access** | Authentication and authorization must enforce role-based access control (RBAC) across all exposed REST endpoints. | **100% of endpoints protected;** unauthorized role access attempts must return HTTP 401/403 with zero leaked stack traces. | Automated API security test suite asserting permission barriers for Customer, Agent, Support, and Admin roles. |
| **NFR-NUM-01** | **Precision** | Financial calculations must never suffer from IEEE 754 floating-point rounding errors. | **Zero floating-point rounding discrepancies;** all monetary values stored and calculated using exact fixed-point decimals (`decimal/numeric` in PostgreSQL). | Automated property-based tests verifying micro-piaster financial conservation across 100,000 synthetic transactions. |

### 5.1 Technical Requirements Baseline (Brief Section 3.4)
The following technical constraints are declared in Phase 1 and remain fixed through Phase 2:
* **Language & Framework:** Node.js with NestJS and TypeScript (`ASM-01`).
* **Database:** PostgreSQL 15+ relational database with **at least 10 tables** and versioned schema migrations stored in the repository (`ASM-02`).
* **API Contract:** **At least 20 REST endpoints** documented with OpenAPI (Swagger), plus at least one asynchronous flow (in-process events/queue in initial build, evolving to a message broker in Phase 2).
* **Design Patterns:** **At least 5 distinct design patterns** applied for concrete architectural needs: Adapter & Factory (biller protocols), Strategy (fee calculation), State (payment lifecycle), Chain of Responsibility (fraud checks), and Observer / Command (notifications & retries).
* **Architecture Style:** Layered / Hexagonal Modular Monolith in Phase 1 (minimum 6 modules), evolving **Notifications** and **Reconciliation** to an event-driven / service-based style in Phase 2 with documented ADRs in `docs/adr/`.
* **Containerization & CI/CD:** Dedicated `Dockerfile` per runnable component, unified `docker-compose.yml` launching the application, PostgreSQL, and mock billers, and a GitHub Actions workflow that builds, lints, tests, reports coverage, builds images, and deploys locally.

---

## 6. User Stories

The following 32 user stories encompass the system's operational capabilities across all primary actors, complete with MoSCoW priorities, related Functional Requirements, and strict `Given / When / Then` acceptance criteria.

| ID | User Story (`As a... I want... So that...`) | Related FR IDs | Priority | Acceptance Criteria (`Given / When / Then`) |
| :--- | :--- | :--- | :--- | :--- |
| **US-01** | **As a new customer**, I want to register for a PayLink account with my mobile number and password, so that I can establish a personal digital wallet. | FR-01 | **Must** | **Given** a unique mobile number and strong password,<br>**When** I invoke the registration endpoint,<br>**Then** my account is created with `basic` status and an initial balance of 0.00 EGP. |
| **US-02** | **As a customer**, I want to submit my national identification documents for verification, so that my daily transaction limit can be upgraded to 30,000 EGP. | FR-02 | **Should** | **Given** a customer with `basic` verification level,<br>**When** I upload valid identity documents,<br>**Then** my verification status updates to `pending_review` awaiting support inspection. |
| **US-03** | **As a support employee**, I want to review submitted customer KYC identity documents, so that I can approve or reject the upgrade to `verified`. | FR-02 | **Should** | **Given** a customer with `pending_review` KYC status,<br>**When** I approve the submission via the admin portal,<br>**Then** the customer's level becomes `verified` and daily limit increases to 30,000 EGP. |
| **US-04** | **As a customer**, I want to view my current available balance and held balance, so that I know how much funds I have available to spend. | FR-03, FR-05 | **Must** | **Given** an authenticated customer with active holds,<br>**When** I check my wallet balance,<br>**Then** I see the exact breakdown of `available_balance` and `held_balance`. |
| **US-05** | **As a customer**, I want to view an itemized history of my wallet transactions, so that I can track all credits, holds, debits, and bill payments. | FR-03, FR-05 | **Must** | **Given** an authenticated customer with past transactions,<br>**When** I request transaction history,<br>**Then** an ordered list of ledger entries with timestamps, references, and amounts is returned. |
| **US-06** | **As a customer**, I want to top up my wallet using a simulated debit/credit card, so that I can immediately add funds to pay upcoming bills. | FR-04, FR-05 | **Must** | **Given** an amount between 5.00 and 10,000.00 EGP and valid test card details,<br>**When** I confirm the simulated card top-up,<br>**Then** my available balance increases by the exact amount and a ledger entry is created. |
| **US-07** | **As a walk-in customer**, I want to deposit cash with an authorized retail agent, so that the agent can top up my PayLink wallet. | FR-04, FR-05 | **Must** | **Given** an agent terminal and customer mobile number,<br>**When** the agent submits a cash top-up for 500 EGP,<br>**Then** 500 EGP is transferred from agent wallet to customer wallet via double-entry ledger. |
| **US-08** | **As an administrator**, I want to add and configure new utility billers and services, so that PayLink can expand its utility payment network. | FR-06 | **Must** | **Given** administrative authorization,<br>**When** I create a new biller profile with service parameters,<br>**Then** the biller appears in the catalog and can accept inquiries. |
| **US-09** | **As an administrator**, I want to disable a malfunctioning utility biller, so that customers are prevented from submitting failing payment requests. | FR-06 | **Must** | **Given** an active biller experiencing issues,<br>**When** I toggle the biller status to `disabled`,<br>**Then** subsequent inquiries and payments for this biller are immediately rejected with an explanatory message. |
| **US-10** | **As a customer**, I want to browse the catalog of utility billers, so that I know which utilities are supported and what account identifiers to supply. | FR-07 | **Must** | **Given** an active biller catalog,<br>**When** I query available services,<br>**Then** I receive a list of billers along with required input field schemas (e.g., meter number). |
| **US-11** | **As a customer**, I want to query my outstanding electricity bill from ElectroCo by entering my meter number, so that I can verify the amount due before paying. | FR-08 | **Must** | **Given** a valid ElectroCo meter number,<br>**When** I execute an inquiry,<br>**Then** the system queries ElectroCo and displays 350.00 EGP due, 2.50 EGP service fee, and 352.50 EGP total. |
| **US-12** | **As a customer**, I want to query my water bill from AquaCo, so that I can see the bill amount retrieved from their SOAP interface. | FR-08, FR-15 | **Must** | **Given** a valid AquaCo customer reference,<br>**When** I execute an inquiry,<br>**Then** the system contacts AquaCo's SOAP service and displays the bill amount and fee. |
| **US-13** | **As a customer**, I want to pay my utility bill from my wallet available balance without risking a negative balance under concurrent requests, so that my utility account is settled safely and instantly. | FR-09, FR-11 | **Must** | **Given** sufficient available balance and an active inquiry,<br>**When** I confirm the payment (even if two concurrent requests arrive with balance sufficient for only one),<br>**Then** one payment holds funds, invokes the biller, completes, and issues a receipt, while any competing underfunded request is `Rejected` and the balance never goes negative. |
| **US-14** | **As a client application developer**, I want to supply an `Idempotency-Key` header with payment requests, so that network retries never double-charge the user. | FR-10 | **Must** | **Given** a previously completed payment with idempotency key `X`,<br>**When** an identical request with key `X` is re-sent,<br>**Then** the system returns the original HTTP response without re-processing. |
| **US-15** | **As a customer**, I want my funds to be held temporarily before calling the biller, so that my money is not deducted if the biller call cannot be initiated. | FR-11, FR-12 | **Must** | **Given** a payment in `Initiated` status,<br>**When** fraud checks pass,<br>**Then** funds move from `available_balance` to `held_balance` before dispatching to the biller. |
| **US-16** | **As a customer**, I want my held funds released immediately if a biller rejects my payment, so that my balance is not locked by external errors. | FR-11, FR-12 | **Must** | **Given** a payment in `SentToBiller` where AquaCo rejects the request,<br>**When** the refusal is processed,<br>**Then** payment transitions to `Failed` then `Refunded`, and held funds return to available balance. |
| **US-17** | **As a customer**, I want clear visibility when a biller times out, so that I know my payment is in processing rather than failed or lost. | FR-13 | **Must** | **Given** a payment to ElectroCo taking >10 seconds,<br>**When** timeout elapses,<br>**Then** payment state becomes `Unknown`, funds remain held, and I receive a status indicating pending processing. |
| **US-18** | **As the payment engine**, I want to re-query payments in `Unknown` status at 1, 5, and 15 minutes, so that transient network failures resolve automatically. | FR-13 | **Must** | **Given** a payment in `Unknown` state,<br>**When** background retry intervals occur,<br>**Then** status query requests are sent to the biller; if confirmed paid, payment moves to `Completed`. |
| **US-19** | **As a mobile customer**, I want to purchase a TopUpNet mobile recharge, so that my phone balance updates via asynchronous webhook settlement without duplicate processing. | FR-14, FR-15 | **Must** | **Given** a mobile top-up payment where TopUpNet returns `accepted`,<br>**When** TopUpNet posts a `success` or `failed` callback to our callback URL (including if the same callback is delivered twice),<br>**Then** the payment transitions from `SentToBiller` to `Completed` or `Failed` exactly once, and any duplicate callback is logged and ignored. |
| **US-20** | **As a customer**, I want to pay my NetCo internet bill, so that my payment is included in the daily batch settlement file. | FR-15 | **Should** | **Given** a NetCo internet payment,<br>**When** submitted,<br>**Then** funds are held, payment is queued for daily batch export, and completed upon morning result ingestion. |
| **US-21** | **As a retail agent**, I want to pay a customer's bill using my agent wallet after receiving physical cash, so that I can earn my 40% commission. | FR-17 | **Should** | **Given** an agent terminal and walk-in cash customer,<br>**When** the agent executes payment from their agent wallet,<br>**Then** bill is settled, agent balance debited, and 40% fee commission is credited to agent wallet. |
| **US-22** | **As a customer**, I want to pay a utility bill at an agent terminal using my own PayLink wallet with OTP confirmation, so that I don't need cash. | FR-17 | **Should** | **Given** a customer at an agent shop,<br>**When** agent initiates payment and customer enters OTP,<br>**Then** funds debit from customer wallet and agent terminal receives commission credit. |
| **US-23** | **As a customer**, I want to be blocked from exceeding my daily payment limit, so that unauthorized excessive spending is prevented. | FR-18 | **Must** | **Given** a `basic` customer who has paid 4,800 EGP in the last 24h,<br>**When** attempting a new 300 EGP payment,<br>**Then** transaction is `Rejected` because 5,100 EGP exceeds the 5,000 EGP daily threshold. |
| **US-24** | **As a security auditor**, I want accounts attempting more than 5 payments in 60 seconds to be blocked for 10 minutes, so that rapid automated fraud is halted. | FR-19 | **Should** | **Given** an account that just completed 5 payments in 45 seconds,<br>**When** a 6th payment is initiated within the 60-second window,<br>**Then** account transitions to `VELOCITY_BLOCKED` for 10 minutes. |
| **US-25** | **As a support employee**, I want to search any payment by its unique reference number, so that I can assist customers with transaction inquiries. | FR-20 | **Must** | **Given** a customer query with a reference number,<br>**When** I search the reference in the support console,<br>**Then** I see the complete audit trail, lifecycle states, timestamps, and biller responses. |
| **US-26** | **As a customer**, I want to receive an SMS and push notification when my payment completes or fails, so that I have instant proof of payment. | FR-22, FR-23 | **Must** | **Given** a payment reaching `Completed` or `Failed`,<br>**When** terminal state is saved,<br>**Then** SMS and push notifications are dispatched, with up to 3 automatic retries if gateways fail. |
| **US-27** | **As a support employee**, I want to review daily settlement reconciliation discrepancy reports, so that I can investigate mismatched payments. | FR-26 | **Should** | **Given** a nightly biller settlement file showing a payment PayLink marked `Failed`,<br>**When** reconciliation runs,<br>**Then** the discrepancy is highlighted in the report for support intervention. |
| **US-28** | **As a customer**, I want to request a refund for a completed payment made in error, so that support can review and credit the bill amount back to my wallet. | FR-27 | **Could** | **Given** an existing `Completed` payment,<br>**When** customer requests a refund and support approves it,<br>**Then** a separate refund transaction credits the bill amount to customer wallet (fee retained). |
| **US-29** | **As a support employee**, I want to manually block or unblock a customer or agent account with a documented reason, so that suspected fraud can be halted and legitimate accounts restored. | FR-21, FR-25 | **Should** | **Given** an authenticated support employee and a target account,<br>**When** I invoke the block or unblock endpoint with a justification note,<br>**Then** the account status updates immediately, subsequent payments are rejected while blocked, and an immutable audit log entry is recorded. |
| **US-30** | **As an administrator**, I want to update fee formulas and daily tier limits dynamically through configuration, so that business rule changes take effect without redeploying code. | FR-24, FR-25 | **Should** | **Given** an authenticated administrator,<br>**When** I update a service fee or daily tier limit via the admin configuration endpoint,<br>**Then** the new values apply immediately to subsequent inquiries and payments without restarting the service, and an audit entry is written. |
| **US-31** | **As an administrator**, I want to configure a promotional zero-fee period with start and end dates for a chosen biller, so that PayLink can run targeted marketing campaigns. | FR-16, FR-24 | **Must** | **Given** an active biller and a configured promotional window (`start_date` to `end_date`),<br>**When** a customer initiates an inquiry or payment for that biller within the window,<br>**Then** the calculated service fee is overridden to 0.00 EGP (and agent commission is 0.00 EGP). |
| **US-32** | **As an administrator**, I want to view daily operational totals for payments, fees earned, commissions paid, and failures per biller, so that I can monitor financial performance and biller health. | FR-28 | **Could** | **Given** an authenticated administrator and a target operational date,<br>**When** I request the daily summary endpoint,<br>**Then** the system returns accurate aggregated totals derived from ledger entries and payment records grouped by biller. |

---

## 7. Use Case Inventory & Detailed Specifications

### 7.1 Complete Use Case Inventory
| ID | Use Case Name | Primary Actor | Related FR IDs | Priority |
| :--- | :--- | :--- | :--- | :--- |
| **UC-01** | Pay Utility Bill from Personal Wallet | Customer | FR-08, FR-09, FR-10, FR-11, FR-12, FR-16, FR-22 | **Must** |
| **UC-02** | Agent Pays Bill on Behalf of Customer | Agent | FR-08, FR-09, FR-11, FR-16, FR-17, FR-22 | **Should** |
| **UC-03** | Wallet Top-Up (Simulated Card / Agent Cash) | Customer / Agent | FR-03, FR-04, FR-05 | **Must** |
| **UC-04** | Release Held Funds on Biller Refusal | System (Automated) | FR-11, FR-12, FR-22 | **Must** |
| **UC-05** | Biller Timeout & Asynchronous Retry (`Unknown` State) | System (Automated) | FR-11, FR-13, FR-14, FR-22 | **Must** |
| **UC-06** | Request and Approve Refund of Completed Payment | Customer & Support | FR-20, FR-25, FR-27 | **Could** |
| **UC-07** | Daily Settlement Reconciliation Batch Processing | System & Support | FR-20, FR-25, FR-26 | **Should** |
| **UC-08** | Customer Registration & Account Verification Upgrade | Customer & Support | FR-01, FR-02, FR-25 | **Must** |
| **UC-09** | Enforce Velocity Control & Automated Unblocking | System (Automated) | FR-18, FR-19, FR-25 | **Should** |
| **UC-10** | Manage Biller Catalog & Dynamic Service Schemas | Administrator | FR-06, FR-07, FR-25 | **Must** |
| **UC-11** | Configure Fees, Daily Limits, and Promotions | Administrator | FR-16, FR-24, FR-25 | **Should** |
| **UC-12** | Inspect Transaction Audit Trail and Payment History | Support Employee | FR-03, FR-20, FR-25 | **Must** |

---

### 7.2 Detailed Use Case Specifications

#### Use Case UC-01: Pay Utility Bill from Personal Wallet
1. **Use Case ID:** `UC-01`
2. **Name:** Pay Utility Bill from Personal Wallet
3. **Primary Actor:** Customer
4. **Supporting Actors:** Utility Biller Adapter (ElectroCo / AquaCo / TopUpNet), Notification Service, Financial Ledger
5. **Description:** An authenticated customer performs an inquiry for an outstanding utility bill and completes payment using their available wallet balance.
6. **Preconditions:**
   * Customer is authenticated with an active, non-blocked account.
   * Customer's wallet has an `available_balance` $\ge (\text{Bill Amount} + \text{Service Fee})$.
   * Biller is active in the catalog.
7. **Trigger:** Customer selects an active biller, enters account identifier (e.g., meter number), reviews inquiry summary, and clicks "Confirm Payment".
8. **Main Success Flow:**
   1. Customer enters utility reference number and initiates inquiry.
   2. System routes inquiry to external biller adapter and receives outstanding bill amount (e.g., 350.00 EGP).
   3. System evaluates fee rules (e.g., fixed 2.50 EGP), calculates total due (352.50 EGP), and displays summary to customer.
   4. Customer submits payment with a unique `Idempotency-Key`.
   5. System performs fraud validation: checks rolling 24-hour limit, verifies velocity count $\le 5$ in last 60 seconds, and verifies account is not blocked.
   6. System verifies sufficient available funds and creates payment record in `Initiated` status.
   7. System transitions payment to `FundsHeld`; atomically reserves 352.50 EGP (deducting from `available_balance` and adding to `held_balance`).
   8. System creates balanced ledger hold journal entries.
   9. System transitions payment to `SentToBiller` and dispatches payment request with unique PayLink reference to Biller Adapter.
   10. Biller Adapter responds with HTTP 200 and confirmation code `PAID`.
   11. System transitions payment to `Completed`.
   12. System converts hold into final settled debit, credits PayLink Fee Revenue account (2.50 EGP), and credits Biller Settlement Clearing account (350.00 EGP).
   13. System triggers asynchronous notifications (SMS and Push) to customer with receipt reference.
   14. System returns success response with receipt payload to client.
9. **Alternative Flows:**
   * *4a. Duplicate Idempotency Key Received:*
     1. System identifies existing transaction matching the key.
     2. System immediately returns stored result and receipt without re-processing or debiting funds.
   * *8a. Promotional Period Active:*
     1. System identifies active zero-fee promotion for biller.
     2. Service fee is set to 0.00 EGP; total charge equals bill amount exactly.
10. **Exception Flows:**
    * *5a. Fraud Check / Limit Failure:*
      1. Daily limit exceeded or single payment $<5$ or $>10,000$ EGP.
      2. Payment transitions to `Rejected`. No funds are held. Error returned to client.
    * *5b. Velocity Lock Triggered:*
      1. Customer attempted $>5$ payments in 60 seconds.
      2. Account payment status set to `VELOCITY_BLOCKED` for 10 minutes. Transaction `Rejected`.
    * *6a. Insufficient Funds:*
      1. Customer available balance $< 352.50$ EGP.
      2. Payment transitions to `Rejected`. Error returned indicating insufficient funds.
    * *10a. Biller Refuses Payment (Failed):*
      1. Biller responds with error/rejection.
      2. System executes Use Case `UC-04` (Release Held Funds).
    * *10b. Biller Timeout (>10 seconds):*
      1. Biller fails to respond within 10.0 seconds.
      2. System executes Use Case `UC-05` (Transition to `Unknown`).
11. **Postconditions:**
    * Customer available balance reduced by total amount (352.50 EGP).
    * Biller accounts credited in ledger.
    * Payment status is `Completed`.
    * Audit log and notification records created.
12. **Related Functional Requirements:** `FR-08`, `FR-09`, `FR-10`, `FR-11`, `FR-12`, `FR-16`, `FR-18`, `FR-19`, `FR-22`, `FR-25`.

---

#### Use Case UC-02: Agent Pays Bill on Behalf of Customer
1. **Use Case ID:** `UC-02`
2. **Name:** Agent Pays Bill on Behalf of Customer
3. **Primary Actor:** Retail Agent
4. **Supporting Actors:** Customer (Walk-in), Biller Adapter, Financial Ledger, Notification Service
5. **Description:** An agent at a retail terminal accepts cash from a walk-in customer or assists an existing PayLink customer to pay a utility bill, earning a 40% commission on the collected service fee.
6. **Preconditions:**
   * Agent is authenticated with an active Agent terminal account.
   * If using Agent Wallet (Mode 1), Agent wallet has sufficient available balance.
   * If using Customer Wallet (Mode 2), Customer has sufficient balance and approves OTP.
7. **Trigger:** Agent enters customer bill identifier into terminal and submits payment.
8. **Main Success Flow (Mode 1 – Cash Collection via Agent Wallet):**
   1. Agent queries customer's utility bill via terminal; system displays bill amount (500.00 EGP) + fee (2.50 EGP) = 502.50 EGP.
   2. Customer hands 502.50 EGP cash to agent.
   3. Agent submits payment selecting "Agent Wallet Debit".
   4. System executes fraud and limit checks against Agent wallet.
   5. System transitions payment to `FundsHeld`; reserves 502.50 EGP from Agent available balance.
   6. System dispatches payment to Biller Adapter.
   7. Biller confirms payment successfully.
   8. System transitions payment to `Completed`.
   9. Ledger converts 502.50 EGP hold into final charge against Agent wallet.
   10. System calculates agent commission: $40\% \times 2.50\text{ EGP} = 1.00\text{ EGP}$.
   11. System automatically credits 1.00 EGP commission to Agent wallet ledger (`Debit: PayLink Commission Expense, Credit: Agent Wallet`).
   12. System issues printed/electronic receipt for walk-in customer and sends SMS confirmation.
9. **Alternative Flow (Mode 2 – Assisted Customer Wallet Debit with OTP):**
   * *3a. Agent selects "Customer Wallet Debit":*
     1. Agent inputs Customer's registered mobile number.
     2. System dispatches a secure 6-digit OTP via SMS to customer's mobile.
     3. Customer informs agent of OTP; agent submits OTP.
     4. System validates OTP; funds are held from Customer's wallet balance.
     5. Upon biller confirmation, Customer's wallet is debited 502.50 EGP.
     6. System credits 1.00 EGP commission (40% of fee) to the Agent's wallet.
10. **Exception Flows:**
    * *4a. Agent Balance Insufficient (Mode 1):* Transaction rejected; agent must top up terminal wallet.
    * *3b. Invalid / Expired OTP (Mode 2):* Transaction rejected; no funds debited from customer.
    * *7a. Biller Refusal:* Funds released back to debited wallet; zero commission credited.
11. **Postconditions:**
    * Utility bill is paid at biller.
    * Debited wallet reduced by total payment amount.
    * Agent wallet credited with 40% commission.
    * Audit log updated with agent terminal identifier.
12. **Related Functional Requirements:** `FR-08`, `FR-09`, `FR-11`, `FR-12`, `FR-16`, `FR-17`, `FR-22`, `FR-25`.

---

#### Use Case UC-03: Wallet Top-Up (Simulated Card & Agent Cash)
1. **Use Case ID:** `UC-03`
2. **Name:** Wallet Top-Up
3. **Primary Actor:** Customer (for Card) / Agent (for Cash)
4. **Supporting Actors:** Mock Card Gateway Adapter, Financial Ledger, Notification Service
5. **Description:** Adds funds to a customer's PayLink wallet balance via a simulated bank card or cash deposit at an agent terminal.
6. **Preconditions:**
   * Customer account is active and not blocked.
   * Top-up amount is between 5.00 EGP and 10,000.00 EGP.
7. **Trigger:** Customer selects "Top Up" in mobile app OR Agent submits "Cash Deposit" at terminal.
8. **Main Success Flow (Simulated Card Top-Up):**
   1. Customer inputs top-up amount (e.g., 1,000.00 EGP) and test card credentials (PAN, Expiry, CVV).
   2. System validates card format and dispatches request to Mock Card Gateway Adapter.
   3. Mock Card Gateway confirms authorization.
   4. System creates balanced ledger entries: `Debit: External Card Clearing Account (1,000 EGP), Credit: Customer Wallet (1,000 EGP)`.
   5. Customer `available_balance` increases by 1,000.00 EGP.
   6. System writes audit log entry and sends SMS/Push confirmation.
9. **Alternative Flow (Agent Cash Deposit):**
   * *1a. Cash Deposit at Agent Terminal:*
     1. Customer hands 1,000.00 EGP physical cash to retail agent.
     2. Agent enters customer mobile number and 1,000.00 EGP into terminal.
     3. System verifies Agent wallet has $\ge 1,000.00$ EGP available balance.
     4. System executes double-entry ledger transfer: `Debit: Agent Wallet (1,000 EGP), Credit: Customer Wallet (1,000 EGP)`.
     5. Customer available balance increases by 1,000.00 EGP; Agent available balance decreases by 1,000.00 EGP (offset by cash in hand).
     6. System dispatches SMS receipts to both customer and agent.
10. **Exception Flows:**
    * *1a. Amount Violation:* Amount $<5.00$ EGP or $>10,000.00$ EGP; rejected with validation error.
    * *3a. Simulated Card Declined:* Test card triggers simulated decline; wallet balance unchanged.
    * *3b. Agent Has Insufficient Balance:* Agent terminal displays insufficient liquidity error.
11. **Postconditions:**
    * Customer available wallet balance increased by exact deposit amount.
    * Balanced double-entry ledger journals committed.
    * Audit trail logged.
12. **Related Functional Requirements:** `FR-03`, `FR-04`, `FR-05`, `FR-22`, `FR-25`.

---

#### Use Case UC-04: Release Held Funds on Biller Refusal
1. **Use Case ID:** `UC-04`
2. **Name:** Release Held Funds on Biller Refusal
3. **Primary Actor:** System (Automated Payment Orchestrator)
4. **Supporting Actors:** Customer, External Biller, Financial Ledger, Notification Service
5. **Description:** Automatically releases a customer's held balance back to their available balance when an external utility biller refuses or rejects a payment request.
6. **Preconditions:**
   * Payment is in `SentToBiller` status.
   * Funds equal to bill amount + fee reside in `held_balance`.
7. **Trigger:** External Biller Adapter returns an explicit refusal, error code, or rejection payload (e.g., AquaCo error code: "Payment exceeds bill amount").
8. **Main Success Flow:**
   1. Payment orchestrator receives explicit refusal code and error description from Biller Adapter.
   2. System transitions payment state from `SentToBiller` $\to$ `Failed`.
   3. System triggers immediate automated hold release: transitions payment from `Failed` $\to$ `Refunded`.
   4. Ledger engine writes reversing journal entries: debits `Held Balance Account` and credits `Customer Available Balance` for the exact held amount (352.50 EGP).
   5. Customer's `held_balance` decreases by 352.50 EGP; `available_balance` increases by 352.50 EGP.
   6. System logs audit entry recording the biller failure reason and financial hold release.
   7. System dispatches SMS notification to customer detailing that payment failed and funds have been restored.
9. **Alternative Flows:** None (Automated deterministic recovery).
10. **Exception Flows:**
    * *4a. Ledger Reversal Failure:* If a database lock occurs during reversal, transaction is placed in high-priority retry queue with immediate critical alert to system support.
11. **Postconditions:**
    * Customer wallet available balance restored completely.
    * Held balance zeroed out for this transaction.
    * Final payment state is `Refunded`.
    * No double charge or retained funds exist.
12. **Related Functional Requirements:** `FR-11`, `FR-12`, `FR-22`, `FR-25`.

---

#### Use Case UC-05: Handle Timeout & Asynchronous Payment Settlement (`Unknown` State)
1. **Use Case ID:** `UC-05`
2. **Name:** Handle Timeout & Asynchronous Payment Settlement
3. **Primary Actor:** System (Automated Retry & Scheduling Engine)
4. **Supporting Actors:** Customer, External Biller Adapter, Financial Ledger, Support Employee
5. **Description:** Manages payments when an external biller takes longer than 10 seconds to respond, preventing customer double-spending while awaiting asynchronous resolution.
6. **Preconditions:**
   * Payment was dispatched to a live biller (e.g., ElectroCo).
   * 10.0 seconds have elapsed with zero network response or socket timeout.
7. **Trigger:** Timer threshold (10 seconds) expires on active biller HTTP request.
8. **Main Success Flow:**
   1. Timeout interceptor halts synchronous waiting.
   2. System transitions payment state from `SentToBiller` $\to$ `Unknown`.
   3. Funds remain locked in `held_balance` (money is NOT returned while outcome is uncertain).
   4. System returns response to client: `HTTP 202 Accepted` ("Payment is processing. Final status pending.").
   5. System schedules 3 automated status re-query jobs at intervals of 1 minute ($T+1$), 5 minutes ($T+5$), and 15 minutes ($T+15$).
   6. At $T+1\text{m}$, retry worker calls biller query endpoint with the payment's unique reference.
   7. Biller responds: `Status: CONFIRMED_PAID`.
   8. System transitions payment from `Unknown` $\to$ `Completed`.
   9. System converts hold to final settled debit, allocates fee income, and logs audit record.
   10. System dispatches SMS and Push notifications to customer confirming successful settlement.
9. **Alternative Flows:**
   * *7a. Biller Confirms Refusal during Retry:*
     1. Biller responds indicating payment was never processed or rejected.
     2. System transitions payment from `Unknown` $\to$ `Failed` $\to$ `Refunded`.
     3. Held funds are released back to available balance; customer is notified via SMS.
   * *7b. TopUpNet Asynchronous Webhook Callback:*
     1. Instead of a poll retry, TopUpNet invokes the PayLink webhook callback URL with transaction status.
     2. System verifies webhook signature, transitions `Unknown` $\to$ `Completed` or `Failed`, and releases/settles funds accordingly.
10. **Exception Flows:**
    * *7c. All 3 Retries Exhausted without Resolution:*
      1. Re-queries at 1, 5, and 15 minutes all timeout or return indeterminate status.
      2. Payment remains in `Unknown` status; funds remain held.
      3. System flags payment for resolution during nightly settlement reconciliation (`UC-07`).
11. **Postconditions:**
    * Customer funds protected from double-charging or premature refund.
    * Payment resolves to either `Completed` or `Refunded` upon verified external confirmation.
12. **Related Functional Requirements:** `FR-11`, `FR-13`, `FR-14`, `FR-22`, `FR-25`, `FR-26`.

---

#### Use Case UC-06: Customer Refund Request for Completed Bill & Support Approval
1. **Use Case ID:** `UC-06`
2. **Name:** Customer Refund Request for Completed Bill & Support Approval
3. **Primary Actor:** Customer & Support Employee
4. **Supporting Actors:** Utility Biller Adapter, Financial Ledger, Audit Logger
5. **Description:** Allows a customer to submit a dispute/refund request for an already completed bill payment. Upon support investigation and approval, the bill amount is credited to the customer wallet, while fees and commissions are retained.
6. **Preconditions:**
   * Original payment has status `Completed`.
   * Payment occurred within permitted dispute timeframe (e.g., within 30 days).
7. **Trigger:** Customer submits refund request via mobile app or call center; Support opens dispute ticket.
8. **Main Success Flow:**
   1. Customer submits refund request with transaction reference and reason (e.g., wrong meter number paid).
   2. System registers a `DisputeTicket` in `Pending_Support_Review` status; original payment remains `Completed`.
   3. Support Employee logs into support console, reviews transaction audit trail, and contacts biller if necessary.
   4. Support Employee approves refund request via admin endpoint.
   5. System creates a distinct, linked `RefundTransaction` record.
   6. System calculates refund amount: **Bill Amount only** (e.g., 350.00 EGP). The service fee (2.50 EGP) is non-refundable.
   7. Agent commission (if applicable) is **not** clawed back; agent retains earned commission.
   8. System dispatches a cancellation/reversal notification to the Utility Biller Adapter.
   9. Financial ledger writes double-entry journal: `Debit: Biller Settlement Clearing / PayLink Refund Expense (350 EGP), Credit: Customer Wallet (350 EGP)`.
   10. Customer available balance increases by 350.00 EGP.
   11. System logs audit record capturing Support Employee ID, approval timestamp, and reason.
   12. System dispatches SMS notification to customer confirming refund credit.
9. **Alternative Flows:**
   * *4a. Support Employee Rejects Refund:*
     1. Support determines dispute is invalid.
     2. Dispute ticket marked `Rejected`; customer notified; zero ledger movements.
10. **Exception Flows:**
    * *8a. Biller Rejects Cancellation Request:*
      1. Biller informs support that utility credit was already consumed/locked.
      2. System alerts support supervisor for manual settlement or commercial review.
11. **Postconditions:**
    * Original payment record remains `Completed` (preserving state machine immutability).
    * Linked `RefundTransaction` created and settled.
    * Customer wallet credited with bill amount.
    * Service fees and agent commissions remain intact.
12. **Related Functional Requirements:** `FR-05`, `FR-20`, `FR-25`, `FR-27`.

---

#### Use Case UC-07: Daily Settlement Reconciliation Batch Processing
1. **Use Case ID:** `UC-07`
2. **Name:** Daily Settlement Reconciliation Batch Processing
3. **Primary Actor:** System (Automated Nightly Batch Scheduler)
4. **Supporting Actors:** Support Employee, External Billers (ElectroCo, AquaCo, NetCo), Financial Ledger
5. **Description:** Ingests daily settlement files provided by utility billers, matches every listed payment against PayLink internal database records, resolves lingering `Unknown` transactions, and generates an exception discrepancy report.
6. **Preconditions:**
   * Biller daily settlement file is placed in secure ingestion storage.
   * System time has reached scheduled reconciliation window (e.g., 02:00 Cairo Time).
7. **Trigger:** Scheduled cron job triggers reconciliation orchestrator.
8. **Main Success Flow:**
   1. Reconciliation service ingests and parses biller settlement CSV/text file.
   2. For each record in the settlement file, system looks up PayLink payment by unique reference.
   3. Record Matching:
      * *Case 1 (Match):* Biller records `PAID` and PayLink has `Completed` for identical amount $\to$ Marked `Reconciled`.
      * *Case 2 (Late Settlement of `Unknown`):* Biller records `PAID` and PayLink has `Unknown` $\to$ Payment automatically transitions `Unknown` $\to$ `Completed`, hold is converted to final debit, and marked `Reconciled_Late`.
      * *Case 3 (Late Rejection of `Unknown`):* Settlement file omits `Unknown` payment and confirms non-receipt $\to$ Payment transitions `Unknown` $\to$ `Failed` $\to$ `Refunded`, held funds released, marked `Reconciled_Refunded`.
   4. Discrepancy Identification:
      * *Hard Case 7:* Settlement file lists a payment that PayLink has marked as `Failed` or `Refunded`.
      * System flags record as `CRITICAL_DISCREPANCY` (Biller collected funds that PayLink refunded to customer).
   5. System compiles comprehensive daily reconciliation report detailing total counts, total matched sums, and itemized discrepancy lists.
   6. System sends alert to Support and Finance teams with the discrepancy report.
9. **Alternative Flows:**
   * *1a. NetCo Batch Processing Result File:*
     1. Ingests NetCo morning result CSV file for batch internet payments submitted the previous day.
     2. Updates all queued NetCo payments to `Completed` or `Failed` based on batch results.
10. **Exception Flows:**
    * *1b. Corrupt or Unreadable Settlement File:*
      1. Parser fails due to malformed header or missing fields.
      2. Reconciliation job aborts; urgent incident notification dispatched to on-call engineering.
11. **Postconditions:**
    * Reconciled records updated with reconciliation batch ID and timestamp.
    * Lingering `Unknown` payments resolved deterministically.
    * Discrepancy exceptions stored for support investigation.
12. **Related Functional Requirements:** `FR-11`, `FR-13`, `FR-15`, `FR-20`, `FR-25`, `FR-26`.

---

## 8. Business Rules and Constraints

Every business rule is uniquely identified, categorized, and linked to its governing functional requirements.

| ID | Business Rule / Constraint | Category | Related FRs |
| :--- | :--- | :--- | :--- |
| **BR-FIN-01** | **Decimal Arithmetic Rule:** All financial calculations, fee evaluations, and wallet ledger operations must strictly employ exact fixed-point decimal arithmetic (`numeric/decimal` in PostgreSQL). IEEE floating-point types (`float`, `double`) are strictly prohibited in code and database schema. | Financial & Ledger | FR-03, FR-05, FR-16 |
| **BR-FIN-02** | **Double-Entry Ledger Principle:** No wallet balance may ever be updated via direct row overwrite. Every balance change must be derived as the mathematical sum of its immutable ledger credit and debit entries. Total debits across all system accounts must equal total credits for every transaction. | Financial & Ledger | FR-04, FR-05, FR-12 |
| **BR-FIN-03** | **Zero Negative Balance Invariant:** Concurrency control (database row locking or transactional serializability) must strictly prevent a wallet balance from ever dropping below 0.00 EGP under any race condition. | Financial & Ledger | FR-05, FR-09, FR-12 |
| **BR-PAY-01** | **Single Payment Limits:** Every single bill payment transaction must have a minimum value of 5.00 EGP and a maximum value of 10,000.00 EGP. Any payment outside this boundary must be rejected immediately during validation. | Payment Limits | FR-18 |
| **BR-PAY-02** | **Tiered Daily Rolling Limits:** The total volume of payments initiated by an account across any rolling 24-hour window must not exceed **5,000.00 EGP for Basic accounts** or **30,000.00 EGP for Verified accounts**. Daily limit calculations aggregate settled payments, active holds, and pending unknown payments. | Payment Limits | FR-01, FR-02, FR-18 |
| **BR-PAY-03** | **Idempotent Payment Handling:** Every payment request must supply an `Idempotency-Key` header. If a duplicate request arrives with an identical key, the system must return the exact cached result of the original execution without re-executing business logic or charging funds. | Payment Rules | FR-10 |
| **BR-PAY-04** | **Two-Phase Funds Reservation (Hold):** Money must be transferred from `available_balance` to `held_balance` prior to invoking an external biller adapter. Funds are never deducted permanently until positive confirmation is received from the biller. | Payment Rules | FR-11, FR-12 |
| **BR-PAY-05** | **State Lifecycle Immutability:** Payments may only transition according to the formal state diagram. Once a payment reaches `Completed`, `Rejected`, or `Refunded`, it is in a permanent terminal state. Payments in `Unknown` are never refunded automatically; funds remain held until external verification. | Payment Rules | FR-11, FR-12, FR-13 |
| **BR-FEE-01** | **Electricity & Water Fee Rule:** Payments for electricity (ElectroCo) and water (AquaCo) incur a flat service fee of exactly **2.50 EGP**. | Fee Calculation | FR-16 |
| **BR-FEE-02** | **Mobile Top-Up Fee Rule:** Payments for mobile telecom recharge (TopUpNet) incur a proportional fee of **1.5% of the bill amount, subject to a minimum fee of 1.00 EGP**. | Fee Calculation | FR-16 |
| **BR-FEE-03** | **Internet Tiered Fee Rule:** Payments for internet service providers (NetCo) incur a tiered fee: **2.00 EGP for bill amounts $\le 200.00$ EGP**, and **4.00 EGP for bill amounts $> 200.00$ EGP**. | Fee Calculation | FR-16 |
| **BR-FEE-04** | **Promotional Zero-Fee Override:** An administrator can configure a promotional date range for a designated biller during which the calculated service fee is overridden to **0.00 EGP**. | Fee Calculation | FR-16, FR-24 |
| **BR-FEE-05** | **Agent Commission Split:** For all payments initiated through an authorized retail agent, exactly **40% of the collected service fee** is credited to the agent's PayLink wallet upon payment completion. If service fee is 0 EGP (promotion), commission is 0 EGP. | Commission Rules | FR-17 |
| **BR-FRD-01** | **Velocity Abuse Rule:** If an account initiates more than 5 payment attempts within any 60-second moving window, the system must automatically block the account from executing payments for exactly **10 minutes**. Login, balance inquiry, and wallet top-ups remain accessible. Account unblocks automatically upon timer expiry. | Fraud & Security | FR-19, FR-21 |
| **BR-BIL-01** | **Live Biller Timeout Rule:** Synchronous calls to live biller adapters (ElectroCo, AquaCo) must enforce a hard timeout threshold of **10.0 seconds**. Exceeding 10.0 seconds immediately transitions the payment to `Unknown` state. | Biller Integration | FR-13 |
| **BR-BIL-02** | **Unknown State Retry Schedule:** Payments in `Unknown` state must be re-queried by automated background retry workers up to 3 times, scheduled at **1 minute, 5 minutes, and 15 minutes** post-timeout, before pausing to await nightly settlement reconciliation. | Biller Integration | FR-13 |
| **BR-BIL-03** | **AquaCo Amount Validation Rule:** AquaCo strictly rejects any payment where the submitted payment amount exceeds the outstanding balance returned by bill inquiry. | Biller Integration | FR-08, FR-15 |
| **BR-BIL-04** | **TopUpNet Webhook Deduplication:** Asynchronous completion webhooks from TopUpNet must be processed idempotently. A duplicate callback reporting success or failure must be logged and ignored without re-triggering ledger movements. | Biller Integration | FR-14 |
| **BR-NOT-01** | **Notification Retry Policy:** Outbound customer notifications (SMS, Push, or Email) that fail due to external gateway errors must be retried up to **3 times** with exponential backoff before being marked as `undelivered`. Notification failures must never roll back or fail a financial payment. | Operational Rule | FR-22, FR-23 |
| **BR-REF-01** | **Completed Bill Refund Policy:** When support approves a refund for an already `Completed` bill payment, the customer receives a refund of the **Bill Amount only**. The service fee is non-refundable, and agent commissions are not clawed back. PayLink must notify the external biller to cancel the bill. | Dispute & Refund | FR-27 |

---

## 9. Assumptions and Dependencies

### 9.1 Labeled Assumptions
| ID | Assumption | Reason for Assumption | Architectural / System Impact | Status |
| :--- | :--- | :--- | :--- | :--- |
| **ASM-01** | **Language & Framework Choice:** PayLink backend is implemented using Node.js with the NestJS modular architecture framework, utilizing TypeScript for strong static typing. | Formally selected by the engineering team in response to Section 3.4 of the Student Brief. | Drives repository structure, dependency management, ORM selection, and NestJS module boundaries. | **Confirmed** (Team Decision) |
| **ASM-02** | **Relational Database Choice:** PostgreSQL (version 15+) is adopted as the sole persistent data store, using TypeORM or Prisma with explicit migration files. | Selected by engineering team to satisfy the requirement for at least 10 relational tables, ACID transactions, and decimal precision. | Requires PostgreSQL container in Docker Compose; enforces row-level locking (`SELECT ... FOR UPDATE`) for concurrency. | **Confirmed** (Team Decision) |
| **ASM-03** | **NetCo Batch Integration Scope:** NetCo batch processing is included in active scope as a simulated daily CSV export/import workflow rather than excluded. | Formally elected by team to deliver maximum architectural completeness across all 4 specified billers. | Requires implementation of daily CSV batch generator, file parser, and scheduled cron worker in NestJS. | **Confirmed** (Team Decision) |
| **ASM-04** | **Simulated Card Top-Up Mechanics:** Simulated card top-ups validate standard 16-digit Luhn formatting; test card `4111-1111-1111-1111` succeeds deterministically, while `4000-0000-0000-0002` simulates card failure. | Standardized mock interface required to test wallet liquidity without real financial gateway credentials. | Allows automated integration testing of wallet top-up and ledger crediting without external internet access. | **Proposed Baseline** |
| **ASM-05** | **Agent Cash Top-Up Liquidity:** When an agent performs a cash top-up for a customer, the system transfers funds from the Agent's wallet to the Customer's wallet, keeping total system money conserved. | Aligns with commercial retail agent network practices (e.g., Fawry) and preserves closed-loop double-entry accounting. | Agents must maintain positive wallet balances; agent terminal displays liquidity warnings when funds run low. | **Confirmed** (`AMB-04`) |
| **ASM-06** | **Manual KYC Verification Workflow:** Customer upgrade from `basic` to `verified` requires uploading document metadata, which is reviewed and approved via an administrative/support REST endpoint. | Team decision to implement structured manual verification rather than integrating third-party automated identity APIs. | Establishes `KYC_PENDING` account status and requires support verification endpoint and audit logging. | **Confirmed** (`AMB-05`) |
| **ASM-07** | **Authentication Mechanism:** Authentication across all endpoints is governed by JWT (JSON Web Tokens) with cryptographic signing, conveying user ID and RBAC roles (`CUSTOMER`, `AGENT`, `SUPPORT`, `ADMIN`). | Standard software engineering best practice required to satisfy administrative and customer endpoint isolation. | Requires NestJS AuthModule, Passport JWT strategy, and Guard decorators across all controller routes. | **Confirmed** (`AMB-06`) |
| **ASM-08** | **Timezone Standardization:** All timestamps across the database, audit logs, ledger entries, and daily rolling limit windows are calculated and stored in **Coordinated Universal Time (UTC)**. | Prevents daylight saving or local server timezone discrepancies in financial ledger calculations. | UI and client responses format timestamps to Egypt Local Time (UTC+2); backend logic executes strictly in UTC. | **Proposed Baseline** |

### 9.2 System & Environmental Dependencies
| ID | Dependency | Description | Related Requirements |
| :--- | :--- | :--- | :--- |
| **DEP-01** | **Docker & Docker Compose:** Containerization engine required to orchestrate the NestJS backend, PostgreSQL database, and mock biller servers simultaneously. | All services must run seamlessly from a single `docker compose up` command. | All Requirements; NFR-PERF-01 |
| **DEP-02** | **GitHub Actions Infrastructure:** Automated CI/CD execution environment running on Ubuntu runners to execute linters, unit tests, and coverage checks. | Automated validation pipeline verifying $\ge 70\%$ test coverage on every git commit. | NFR-TEST-01 |
| **DEP-03** | **Mock Biller Servers:** Standalone mock server applications implementing the exact contracts for ElectroCo, AquaCo, TopUpNet, and NetCo. | External services with programmable latency, error codes, and asynchronous callback triggers. | FR-08, FR-13, FR-14, FR-15; NFR-RESI-01 |
| **DEP-04** | **Mock Notification Gateway:** Standalone mock service simulating SMS, Push, and Email dispatch with configurable failure rates. | Simulates third-party telecom gateway latency, 500 error spikes, and delivery receipt callbacks. | FR-22, FR-23; BR-NOT-01 |

---

## 10. Glossary

Terminology in this specification strictly preserves the definitions established in the Student Brief:

| Term | Official Definition within PayLink Project |
| :--- | :--- |
| **Biller** | A corporate entity or utility company that issues bills to consumers and receives settled payments (e.g., electricity, municipal water, mobile telecom operator, internet service provider). |
| **Bill Inquiry** | The operation of querying an external biller's API to retrieve the exact outstanding balance and invoice details owed by a customer before executing a payment. |
| **Wallet** | An electronic account owned by a customer or retail agent, denominated in Egyptian Pounds (EGP), maintaining two distinct balances: an **Available Balance** (spendable funds) and a **Held Balance** (funds reserved for in-flight payments). |
| **Ledger** | An append-only, immutable sequence of financial journal entries recording every money movement. A balance is dynamically computed as the sum of its settled ledger entries; balances are never overwritten directly. |
| **Hold** | Money temporarily reserved and sequestered from a customer's available balance for a payment that has been dispatched to a biller but is not yet confirmed. |
| **Service Fee** | A transactional surcharge charged by PayLink to the customer per bill payment, calculated as fixed, percentage, or tiered amounts. |
| **Commission** | The monetary compensation (exactly 40% of the collected service fee) credited by PayLink to an agent's wallet for a bill payment completed via the agent's terminal. |
| **Idempotency Key** | A unique client-generated UUID supplied in request headers to guarantee that retrying an identical network request will not result in duplicate transactions or charges. |
| **Settlement File** | A daily data file exported by an external biller listing every payment transaction successfully credited on their system during the previous operational day. |
| **Reconciliation** | The automated business process of comparing PayLink's internal transaction records against the biller's settlement file, identifying matches, and flagging discrepancies. |
| **Refund** | Returning held or charged money back to a customer's available wallet balance following a failed, cancelled, or support-disputed payment. |
| **Basic Account** | A standard unverified customer account subject to an aggregate daily payment limit of 5,000.00 EGP. |
| **Verified Account** | A customer account that has successfully completed identity document verification, elevating the daily payment limit to 30,000.00 EGP. |
| **Velocity Rule** | An automated anti-fraud constraint blocking an account from initiating payments for 10 minutes if more than 5 payments are attempted within a 60-second window. |

---

## 11. Requirements Traceability Matrix

The Requirements Traceability Matrix (RTM) links every Functional and Non-Functional Requirement to its User Stories, Use Cases, and Verification Method.

| Requirement ID | Related User Stories | Related Use Cases | Verification Method |
| :--- | :--- | :--- | :--- |
| **FR-01** | US-01 | UC-08 | Unit Test & Integration Test (Registration & Role assignment) |
| **FR-02** | US-02, US-03 | UC-08 | Integration Test (KYC approval & limit elevation) |
| **FR-03** | US-04, US-05 | UC-03, UC-12 | Integration Test (Ledger balance calculation) |
| **FR-04** | US-06, US-07 | UC-03 | Integration Test (Simulated card & Agent cash top-up) |
| **FR-05** | US-04, US-05, US-06 | UC-01, UC-03 | Automated Ledger Integrity & Invariant Tests |
| **FR-06** | US-08, US-09 | UC-10 | Integration Test (Catalog CRUD & status enforcement) |
| **FR-07** | US-10 | UC-10 | API Contract Test (Input schema validation) |
| **FR-08** | US-11, US-12 | UC-01, UC-02 | Mock Biller Integration Tests (ElectroCo & AquaCo inquiry) |
| **FR-09** | US-13 | UC-01 | End-to-End Test (Full payment orchestration flow) |
| **FR-10** | US-14 | UC-01 | Automated Hard Case 1 Test (Concurrent duplicate keys) |
| **FR-11** | US-13, US-15 | UC-01, UC-04, UC-05 | State Pattern Unit Tests (State transition matrix) |
| **FR-12** | US-15, US-16 | UC-01, UC-04 | Automated Hard Case 3 & 4 Tests (Hold & Release) |
| **FR-13** | US-17, US-18 | UC-05 | Automated Hard Case 2 Test (12-second timeout & retry) |
| **FR-14** | US-19 | UC-05 | Automated Hard Case 6 Test (Duplicate async callbacks) |
| **FR-15** | US-11, US-12, US-19, US-20 | UC-01, UC-05, UC-07 | Adapter Integration Tests (REST, SOAP, Async, Batch) |
| **FR-16** | US-11, US-13, US-31 | UC-01, UC-11 | Strategy Pattern Unit Tests (Fee formula & promotion verification) |
| **FR-17** | US-21, US-22 | UC-02 | Integration Test (Agent cash/assisted payment & 40% split) |
| **FR-18** | US-23 | UC-01, UC-09 | Boundary Value Tests (5 EGP, 10,000 EGP, 24h rolling total) |
| **FR-19** | US-24 | UC-09 | Automated Velocity Stress Test (6 requests in 60s) |
| **FR-20** | US-25 | UC-06, UC-12 | Integration Test (Payment search by reference & history) |
| **FR-21** | US-29 | UC-09 | Integration Test (Admin/Support account lock/unlock) |
| **FR-22** | US-26 | UC-01, UC-04, UC-05 | Observer Pattern Unit Tests (Notification dispatch) |
| **FR-23** | US-26 | UC-01 | Automated Hard Case 5 Test (SMS gateway retry & undelivered) |
| **FR-24** | US-30, US-31 | UC-11 | Integration Test (Dynamic fee, limit & promotion configuration update) |
| **FR-25** | US-25, US-29, US-30 | UC-01, UC-06, UC-12 | Audit Log Integrity Test (Assert 100% money & admin events logged) |
| **FR-26** | US-27 | UC-07 | Automated Hard Case 7 Test (Reconciliation discrepancy) |
| **FR-27** | US-28 | UC-06 | Integration Test (Support refund approval & bill amount credit) |
| **FR-28** | US-32 | UC-11 | Integration Test (Admin daily financial rollups) |
| **NFR-CORR-01** | US-13, US-14 | UC-01 | Concurrency Integration Test (Zero double charge / negative balance) |
| **NFR-PERF-01** | US-13 | UC-01 | Load Benchmark Test (100 payments/sec sustained 1 min) |
| **NFR-RESI-01** | US-11, US-12 | UC-01 | Chaos Outage Test (AquaCo down, ElectroCo operational) |
| **NFR-MOD-01** | US-08 | UC-10 | Git Diff Static Analysis (ElectroCo v2 change verification) |
| **NFR-AUD-01** | US-25, US-29 | UC-12 | Automated Audit Assertions (100% money & admin events matched) |
| **NFR-TEST-01** | All Stories | All Cases | Automated CI Pipeline Jest Coverage ($\ge 70\%$ domain logic) |
| **NFR-SEC-01** | US-01, US-08, US-25, US-29 | UC-08, UC-10, UC-12 | Automated API Security / RBAC Guard Test Suite |
| **NFR-NUM-01** | US-04, US-13, US-31 | UC-01, UC-03 | Property-Based Decimal Precision & Conservation Tests |

---

## 12. Ambiguities Resolved, AI Questions & Open Technical Gaps

### 12.1 Resolved Ambiguities, AI Clarification Questions & Team Decisions
During Phase 1 requirements analysis with our AI assistant, the following ambiguities in the Student Brief were identified and explicitly resolved by the team:

| ID | Ambiguity / Question Raised | Team Decision | Rationale & Impact | Related Items |
| :--- | :--- | :--- | :--- | :--- |
| **AMB-01** | **Completed Payment Refund vs. Terminal State:** Brief Section 2.5 states `Completed` is a final state, while `FR-27` allows a customer to request (and support to approve) a refund of a completed payment. Should `Completed` transition to `Refunded`? | Keep the original payment permanently in `Completed` and create a separate linked `RefundTransaction` crediting the **bill amount only** (service fee retained; agent commission not clawed back). | Preserves strict state-machine immutability (`BR-PAY-05`) and clean double-entry auditability (`UC-06`, `BR-REF-01`). | FR-11, FR-27, UC-06 |
| **AMB-02** | **Optional NetCo Batch Biller:** Brief `FR-15` marks NetCo daily batch CSV as optional and Phase 2 requires at least 3 mock billers. Should NetCo be included? | Include NetCo in the design and scope as a **`Should`** priority (`US-20`, `ASM-03`), while keeping ElectroCo, AquaCo, and TopUpNet as mandatory **`Must`** billers (`FR-15`). | Demonstrates full 4-protocol extensibility without risking Phase 2 core delivery if schedule tightens. | FR-15, US-20, ASM-03 |
| **AMB-03** | **Wallet Top-Up Limits:** Brief Section 2.6 specifies `5 EGP – 10,000 EGP` for single payments, but does not specify bounds for wallet top-ups (`FR-04`). | Apply the same `5.00 EGP – 10,000.00 EGP` per-transaction bounds to simulated card and agent cash top-ups. | Provides consistent anti-fraud boundaries and clear validation rules for automated testing (`US-06`, `UC-03`). | FR-04, US-06, UC-03 |
| **AMB-04** | **Agent Cash Top-Up Accounting:** When an agent accepts cash and tops up a customer's wallet (`FR-04`), does the system mint new money or debit the agent's wallet? | Transfer funds via double-entry ledger from the **Agent Wallet** to the **Customer Wallet** (`ASM-05`). | Mirrors real Egyptian agent networks (e.g., Fawry) and guarantees closed-loop financial conservation (`BR-FIN-02`). | FR-04, FR-05, ASM-05 |
| **AMB-05** | **KYC Verification Upgrade Flow:** Brief `FR-02` allows upgrading a customer from `basic` to `verified`, but does not define whether verification is automated or manual. | Implement a manual document-metadata submission (`pending_review`) approved by Support/Admin via a protected REST endpoint (`ASM-06`). | Avoids external third-party KYC dependencies while providing a testable, auditable workflow (`US-02`, `US-03`). | FR-02, US-02, US-03, ASM-06 |
| **AMB-06** | **Authentication & Role Enforcement:** The Brief defines 4 human roles (Customer, Agent, Support, Admin) without mandating a specific auth mechanism. | Use signed JWT tokens carrying user ID and RBAC role (`CUSTOMER`, `AGENT`, `SUPPORT`, `ADMIN`) enforced via NestJS Guards (`ASM-07`, `NFR-SEC-01`). | Industry-standard stateless protection for all 20+ REST endpoints. | NFR-SEC-01, ASM-07 |
| **AMB-07** | **Technology Stack & Database Selection:** Brief Section 3.4 requires declaring a fixed framework and relational database in Phase 1. | Standardize on **Node.js (NestJS + TypeScript)** and **PostgreSQL 15+** with TypeORM/Prisma migrations (`ASM-01`, `ASM-02`). | Strong TypeScript typing, native NestJS modularity for the modular monolith, and PostgreSQL `NUMERIC` + `SELECT FOR UPDATE` for ledger correctness. | ASM-01, ASM-02, Section 5.1 |

### 12.2 Remaining Open Questions (Phase 2 Sprint Refinement)
While all critical Phase 1 architectural and requirements ambiguities above are resolved, the following secondary implementation details remain logged for Phase 2 sprint planning:

| ID | Open Question | Why It Matters | Related Requirement | Priority | Status |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **OQ-01** | What exact file naming convention and timestamp format should be mandated for NetCo batch CSV files? | Standardizes the automated cron file ingestion parser and prevents directory scanning conflicts. | FR-15, FR-26 | Low | Open (Team Refinement) |
| **OQ-02** | Should customer notification preferences (opt out of email, prefer SMS) be configurable per user in Phase 1? | Determines if a dedicated `user_preferences` table is required in the initial database schema migration. | FR-22 | Low | Open (Deferred to Phase 2) |
| **OQ-03** | What is the exact cryptographic signing algorithm required for Phase 2 ElectroCo API v2 request signing (e.g., HMAC-SHA256 vs RSA-SHA256)? | Guides selection of Node.js crypto libraries and key storage approach for the Phase 2 change request. | NFR-MOD-01, FR-15 | Medium | Open (Phase 2 Dependency) |

---

## 13. Risk Management Register

The following risk register distinguishes between documented project risks and proposed analytical risks derived from software engineering evaluation:

| ID | Risk Description | Category | Cause | Potential Impact | Mitigation / Engineering Decision |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **RISK-01** | **Race Conditions on Wallet Balance Under Concurrent Demands** | Documented Risk | Simultaneous requests from identical wallets arriving within milliseconds. | Negative wallet balance or double-spend; financial loss to PayLink. | Implement PostgreSQL row-level pessimistic locking (`SELECT FOR UPDATE`) or atomic ledger balance validation transactions (`NFR-CORR-01`). |
| **RISK-02** | **External Biller Hanging Sockets & Connection Pool Exhaustion** | Documented Risk | Slow external biller endpoints (e.g., AquaCo taking 4s or timing out). | NestJS HTTP client thread/socket exhaustion, cascading system crash. | Configure strict 10.0-second Axios/HTTP client timeouts with dedicated connection pool limits per biller adapter (`NFR-RESI-01`). |
| **RISK-03** | **Discrepancies Between PayLink Records and Biller Settlement** | Documented Risk | Biller confirms payment on settlement file that PayLink marked as failed. | Unreconciled customer claims, financial imbalance, regulatory scrutiny. | Nightly automated settlement reconciliation engine flags discrepancies in automated support reports (`FR-26`). |
| **RISK-04** | **Uncontrolled Scope Inflation from Extra Features** | Analytical Risk | Attempting to build production UI or full cloud deployment during Phase 1. | Failure to meet academic deadlines for core requirements and design pack. | Strictly enforce out-of-scope boundaries; utilize mock servers and simple CLI/REST clients for Phase 1. |
| **RISK-05** | **Failure to Meet the 100 req/sec Sustained Load Benchmark** | Analytical Risk | Inefficient ORM queries, unindexed ledger tables, or un-pooled database connections. | Failure of `NFR-PERF-01` during evaluation load testing. | Add compound database indexes on `(wallet_id, created_at)` and `(idempotency_key)`; tune NestJS and PostgreSQL connection pools. |
| **RISK-06** | **Phase 2 Architecture Evolution Complexity** | Analytical Risk | Transitioning monolith modules (Notifications/Reconciliation) to event-driven style. | Broken dependencies or regressions in core payment flow. | Design clean hexagonal/ports-and-adapters architecture in Phase 1 with strict internal domain event interfaces. |

---

## 14. Final Review Summary

### 14.1 Production Metrics & Inventory
The PayLink Requirements Engineering Package has been fully authored and validated against the Student Brief and all team baseline decisions. The inventory of specified artifacts comprises:
* **Functional Requirements (FR):** **28** fully specified requirements (`FR-01` through `FR-28`) with comprehensive MoSCoW priorities and Given/When/Then acceptance criteria.
* **Non-Functional Requirements (NFR):** **8** measurable architectural quality requirements covering Correctness, Performance, Resilience, Modifiability, Auditability, Testability, Security, and Numerical Precision, plus the consolidated Section 3.4 Technical Requirements Baseline.
* **User Stories (US):** **32** fully articulated user stories (`US-01` through `US-32`) spanning Customer, Agent, Support, Administrator, and System roles, each with testable Given/When/Then acceptance criteria and full RTM coverage.
* **Use Cases (UC):** **12** identified use cases in the inventory, featuring **7 exhaustive 12-point detailed use case specifications** covering all critical, high-risk, and asynchronous workflows.
* **Business Rules (BR):** **20** structured rules spanning Financial, Ledger, Payment, Fee, Commission, Fraud, Biller, Notification, and Refund domains.
* **Ambiguities & Decisions (AMB):** **7** resolved ambiguities and AI clarification decisions (`AMB-01` through `AMB-07`).
* **Assumptions (ASM):** **8** explicitly labeled baseline assumptions formalizing framework, database, KYC, top-up, and authentication choices.
* **System Dependencies (DEP):** **4** environmental and infrastructure dependencies (Docker Compose, GitHub Actions, Mock Billers, Mock Notification Gateways).
* **Open Questions (OQ):** **3** secondary implementation refinements documented for Phase 2 sprint planning.
* **Project Risks (RISK):** **6** documented and analytical risks paired with concrete architectural mitigations.

### 14.2 Phase 1 Team Sign-Off
This Requirements Package has been reviewed against the PayLink Student Brief and approved by the team as the official **Phase 1 Requirements Baseline (`PAYLINK-REQ-SPEC-V1.0`)**:

| Team Member | Phase 1 Role | Approval Status |
| :--- | :--- | :--- |
| Osama | Quality & DevOps Lead | Approved |
| Mohamed | Requirements & Product Lead | Approved |
| Shimaa | Architecture Lead | Approved |
| Ahmed | Design & Data Contributor | Approved |
