# PayLink – AI Prompt Log

## 1. Prompt Log

| Date | Author | Stage | Tool and Model | Prompt | Summary of Answer | Verdict and Why |
|---|---|---|---|---|---|---|
| 2026-11-22 | Mohamed | Requirements | Antigravity – paid | [Requirements Prompt](#prompt-01) | Successfully completed the requirements analysis and asked 10 clarification questions. | Fixed |
| 2026-11-22 | Shimaa | Design / DevOps | Claude - free | [Use_Case_Diagram Prompt](#prompt-02) | Generated a comprehensive Mermaid Use Case Diagram covering all 12 specified use cases, primary and secondary actors, system boundaries, and supporting relationships. Included assumptions, requirements traceability notes, design trade-offs, and a verification checklist. | Accepted |
| 2026-11-22 | Shimaa | Design | Claude - free | [Class_Diagram Prompt](#prompt-03) | Generated a comprehensive Mermaid Class Diagram covering the main domain entities, services, enums, and external adapters. Defined class responsibilities, attributes, methods, relationships, and multiplicities, while addressing design patterns, double-entry accounting, payment states, and requirements traceability. | Fixed |
| 2026-11-22 | Mohamed | Design | ChatGPT – free | [State_Diagram Prompt](#prompt-04) | Generated PlantUML payment state machine diagram covering all lifecycle transitions from section 2.5. | Accepted |
| 2026-11-23 | Ahmed | Design | Gemini 3 Flash – paid | [Pay_Bill_Sequence_Diagram Prompt](#prompt-05) | Generated a complete Mermaid UML sequence diagram for the "Pay a Bill" workflow covering idempotency, fee calculations, fraud check chain, wallet holds, multi-protocol biller dispatch, and success/failure/timeout paths. | Accepted |
| 2026-11-23 | Ahmed | Design | Gemini 3 Flash – paid | [Refund_Sequence_Diagram Prompt](#prompt-06) | Generated a Mermaid UML sequence diagram for refunding failed payments, illustrating auto-release on rejection, reconciliation triggers for `UNKNOWN` status, atomic ledger release, and conflict handling. | Accepted |
| 2026-11-23 | Ahmed | Design | Gemini 3 Flash – paid | [ER_Diagram Prompt](#prompt-07) | Database entity-relationship diagram covering PostgreSQL tables, relational constraints, ledger entry types, and keys. | Accepted |
| 2026-12-11 | Shimaa | Phase 2 Implementation (AuditModule) | Antigravity – Gemini (High) | [AuditModule TDD Implementation Prompt](#prompt-08) | Inspected repository, schema, migrations, and all 10 caller services; implemented `AuditModule` using strict Red → Green → Refactor TDD (`AuditService`, `AuditController`, `ListAuditLogsQueryDto`, `audit-sanitizer.util`), additive PostgreSQL `trg_audit_logs_immutable` migration, `IdentityAuditBridge` direct propagation, and real PostgreSQL 17 E2E tests. | Fixed |
| 2026-12-12 | Ahmed | Phase 2 Implementation (ReconciliationModule) | Antigravity – Gemini | [ReconciliationModule TDD Implementation Prompt](#prompt-reconciliation) | Inspected schema/migrations, `ReconciliationModule` stubs, `PaymentsService`/`PaymentStateMachine`, `NetCoAdapter`, and Support RBAC; applied strict Red → Green → Refactor TDD for Hard Case #7 (PAID vs FAILED), extracted provider-boundary CSV parsers, pure matching/classification engine, safe storage port, event consumer/outbox contracts, Support/Admin REST API, and PostgreSQL 17 E2E tests (91.44% line coverage). | Fixed |
| 2026-12-12 | Ahmed | Phase 2 Implementation (Biller Runtime & Mock Servers) | Antigravity – Gemini (Medium) | [Biller Runtime & Mock Servers TDD Prompt](#prompt-09) | Inspected `main` (verifying existing adapters, factory, DEF-02, DEF-03, and DEF-07), applied Red → Green → Refactor TDD for transient 5xx/network normalization, AquaCo SOAP/XML fields & fault codes, TopUpNet `PENDING`/callbackUrl, and biller env validation; built runnable deterministic ElectroCo/AquaCo/TopUpNet mock servers with Docker Compose healthchecks and real PostgreSQL 17 E2E tests. | Fixed |
| 2026-12-12 | Shimaa | Phase 2 Implementation (FraudModule) | Antigravity – Gemini (High) | [FraudModule TDD Implementation Prompt](#prompt-10) | Inspected schema, `UsersService`, `LimitsService`, `PaymentsService`, `WalletsService`, `LedgerService`, and `FraudModule` stubs; applied strict Red → Green → Refactor TDD for 5-in-60s velocity blocking, refactored into a concurrency-safe 4-step Chain of Responsibility (`AccountStatus` → `SinglePaymentLimit` → `RollingDailyLimit` → `VelocityLimit`), wired `PaymentsService` inside wallet-locked `tx`, and verified 91.11% line coverage plus 10/10 PostgreSQL 17 E2E suites (77 tests). | Fixed |
| 2026-12-13 | Osama | Phase 2 Implementation (NotificationsModule) | Antigravity – Gemini (Medium) | [NotificationsModule TDD Implementation Prompt](#prompt-11) | Inspected schema (`notifications`, `outbox_events`), `PaymentsService`/`RefundsService`/`DisputesService`, `docker-compose.yml`, and `NotificationsModule` stubs; applied strict Red → Green → Refactor TDD for Hard Case #5 (SMS down → payment remains `COMPLETED`, 1 initial + 3 automatic retries → `UNDELIVERED`), extracted Observer Pattern, SMS/Push/Email adapters, safe template engine, Redis Streams broker (`ADR-002`), standalone worker in Docker Compose, and verified 50/50 unit/broker test files (292 tests, 85.31% coverage), `typecheck`, `lint`, and `build`. | Fixed |
| 2026-12-17 | Shimaa | Phase 2 Implementation (Swagger / OpenAPI) | Antigravity – Gemini (High) | [Swagger / OpenAPI Integration Prompt](#prompt-12) | Inspected all 17 controllers (78 HTTP endpoints), 18 DTO files, response envelopes, and existing contract tests; installed NestJS 12-compatible `@nestjs/swagger@^12.1.3`, mounted Swagger UI (`/api/docs`) and OpenAPI 3.0 JSON (`/api/docs-json`) in `app.setup.ts`, added wire-format response models and DTO/controller decorators, built reproducible `docs:openapi` generator producing `docs/openapi.json` (78 operations, 65 paths, 104 schemas, 0 broken refs), and verified 66/66 unit suites (335 tests), 43/43 PostgreSQL 17 E2E suites (145 tests), `typecheck`, `lint`, and `build`. | Fixed |
| 2026-12-17 | Shimaa | Phase 2 Implementation (Reconciliation Broker Evolution) | Antigravity – Gemini (High) | [Reconciliation Broker Evolution Prompt](#prompt-13) | Inspected `ReconciliationModule`, `NotificationsModule` Redis Streams broker/worker, `docker-compose.yml`, and `ADR-002`; extracted a domain-agnostic `RedisStreamsClient` (`common/broker/`), implemented `RedisStreamsReconciliationBroker`, `InMemoryReconciliationBroker`, `BrokerReconciliationEventPublisher`, `ReconciliationOutboxRelayService`, enhanced `ReconciliationEventConsumer`, standalone `reconciliation.worker.ts`, and `reconciliation-worker` Docker Compose service using RED → GREEN → WORKER/COMPOSE → E2E TDD; verified 69/69 unit suites (348 tests, 88.38% broker+reconciliation line coverage), 44/44 PostgreSQL 17 + live Redis 7 E2E suites (151 tests), `typecheck`, `lint`, `build`, and live 8-container Docker Compose smoke test. | Fixed |
| 2026-12-17 | Osama | Phase 2 Bugfix (DEF-13 Refund & Dispute SMS Destinations) | Antigravity – Gemini (High) | [DEF-13 Refund & Dispute SMS Destinations Prompt](#prompt-14) | Inspected `RefundsService`, `DisputesService`, `UsersService`, `NotificationsService`, `schema.prisma`, and module contracts; wired `UsersModule` / `UsersService.findById()` into `RefundsModule` and `DisputesModule`, added shared `enqueueUserSmsNotification` helper reusing `validateNotificationDestination` without logging raw phone numbers or reversing financial transactions, added unit & PostgreSQL 17 E2E regression tests, updated module docs, and verified unit tests (69/69, 356 tests), PostgreSQL E2E tests, `typecheck`, `lint`, and `build`. | Fixed |
| 2026-12-17 | Ahmed | Phase 2 Change Request (ElectroCo API v2) | Antigravity – Gemini (High) | [ElectroCo API v2 Change Request Prompt](#prompt-15) | Inspected `ElectroCoAdapter`, `mock-billers/electroco/server.mjs`, `env.validation.ts`, `docker-compose.yml`, and E2E suites; documented v1→v2 contract diff & `OQ-03`/`DEC-16` resolution; implemented ElectroCo API v2 (renamed fields, exact `BigInt` EGP↔integer piaster conversion, HMAC-SHA256 signing via `X-ElectroCo-Timestamp`/`X-ElectroCo-Signature` & `ELECTROCO_SIGNING_SECRET` with constant-time verification) using strict RED → GREEN → REFACTOR TDD; verified 70/70 unit suites (371 tests, 84.73% ElectroCo coverage), 44/44 PostgreSQL 17 E2E suites (152+ tests), `mock-electroco` Docker image build + live smoke test, `typecheck`, `lint`, `build`, and `NFR-MOD-01` isolation via `git diff --stat main`. | Fixed |
| 2026-12-17 | Ahmed | Phase 2 Architecture Deliverables (ADRs, Quality Analysis, Catalog & API Inventory) | Antigravity – Gemini (High) | [Phase 2 Architecture Deliverables Prompt](#prompt-16) | Audited all 17 NestJS domain modules, `*.module.ts` DI imports, Prisma schema/migrations (25 tables, 7 triggers, 11 CHECKs), worker entrypoints, `docs/openapi.json` (17 controllers, 65 paths, 78 operations, 104 schemas), and performance test artifacts; authored `ADR-001` (Architecture Style), `ADR-003` (Data Ownership & Double-Entry Ledger), and one-page `docs/QUALITY_ANALYSIS.md`; aligned `ADR-002`, `docs/backend/MODULE_CATALOG.md`, and `docs/testing/API_ENDPOINT_INVENTORY.md` with actual code and OpenAPI parity without claiming unmeasured SLAs or fictional module isolation. | Fixed |
| 2026-12-17 | Osama | Phase 2 DevOps (CI/CD Coverage, Docker Migrations, Health Checks & Rollback) | Antigravity – Gemini (High) | [Phase 2 CI/CD, Docker Deployment & Rollback Prompt](#prompt-17) | Inspected CI workflow, Dockerfiles, `docker-compose.yml`, `GET /health/db`, `prisma7.config.ts`, Vitest config, and `.env.example`; enforced `>= 70%` V8 line coverage (`74.39%` full / `74.51%` domain, zero artificial exclusions) with CI summary & artifact upload; added Redis 7 service (`REQUIRE_LIVE_REDIS=true`) and all 5 Docker build targets to CI; added one-shot `migrate` service (`prisma migrate deploy`) + `/health/db` & worker health checks + `PAYLINK_IMAGE_TAG` versioning; implemented validated local deploy/rollback/health/8-scenario verification scripts with 11 unit/static tests, honest self-hosted CD workflow, `docs/DEPLOYMENT_ROLLBACK.md`, `docs/testing/TEAMMATE_DOCKER_VERIFICATION_GUIDE.md`, and 2-command `README.md`; honestly marked remaining Docker-daemon-dependent checks as pending external verification after local Docker Desktop BuildKit/bbolt panic. | Fixed |
| 2026-12-17 | Osama | Phase 2 Bugfix (CI Post-Upgrade `fetch failed` Readiness & Retry) | Antigravity – Gemini (High) | [Fix GitHub Actions Post-Upgrade Verification Failure Prompt](#prompt-18) | Diagnosed `[verify] FAILED: fetch failed` during Scenario 6 (`Post-Upgrade v2` persisted-customer check) as stale Node.js `undici` Keep-Alive socket reuse across `spawnSync` container recreation plus missing post-upgrade readiness probe and opaque `fetch` diagnostics; created `scripts/lib/verify-client.mjs` (`Connection: close`, bounded `waitForApiReady`, transient-network-only `apiRequestWithRetry`, credential-safe diagnostics with method/URL/phase/`cause.code`, strict baseline customer/wallet equality assertions, and pre-teardown Compose log capture), added 8 RED → GREEN regression tests (`scripts/verify-client.test.mjs`), wired into CI/CD workflows, and updated runbook & verification docs. | Fixed |

---

## 2. Full Prompts

### Prompt 01 — Initial Requirements Analysis
<a id="prompt-01"></a>
<details>
<summary>Show Prompt 01 — Initial Requirements Analysis</summary>

PayLink – Complete Requirements Engineering Package
Act as a Senior Requirements Engineer with experience in software requirements analysis, specification, validation, and traceability.

Your task is to help our four-member team produce a professional, complete, and academically accurate Requirements Package for the PayLink project.

The final document must be suitable for university submission and must be ready to save as docs/requirements.md in our GitHub repository.

1. PROJECT CONTEXT
Project Name: PayLink

Project Description:

PayLink is a bill-payment and digital wallet backend system.

The system's actual functionality, stakeholders, business processes, integrations, constraints, and technical requirements must be extracted from the provided Student Brief.

Do not rely on assumptions about how digital wallet or bill-payment systems normally work.

Source of Truth
The primary source is the uploaded PayLink Student Brief.

Additional sources may include:

Assignment instructions.
Instructor clarifications.
Stakeholder notes.
Team decisions explicitly provided during this conversation.
Apply the following source hierarchy:

Explicit instructor requirements and official project brief.
Explicit stakeholder information.
Confirmed team decisions.
Clearly labeled assumptions, only when necessary.
Never replace project-specific information with general industry practices.

2. STRICT ACCURACY RULES
These rules are mandatory.

Do not invent features, actors, business rules, workflows, numbers, integrations, or technical constraints.
Every requirement must be supported by a source.
If information is missing, place it under Open Questions.
Clearly label every assumption using the word Assumption.
Distinguish explicit requirements from derived requirements and proposed decisions.
Preserve the original terminology used in the Student Brief.
Do not silently resolve contradictions between sources.
Identify conflicting statements and request clarification.
Do not introduce requirements simply because they are common in similar systems.
Do not claim that a requirement is measurable unless its acceptance criteria can actually be verified.
Preserve all explicit priorities and constraints from the source.
Never fabricate source page numbers or section references.
If a requirement cannot be traced to a source, do not present it as an approved requirement.

3. REQUIRED WORKING PROCESS
You MUST follow these three steps in order.

STEP 1 – Clarification Questions
Before writing anything, carefully inspect the uploaded Student Brief.

Identify missing information, ambiguities, conflicting statements, and decisions that require team clarification.

Ask a maximum of 10 essential clarification questions.

Rules:

Do not ask questions already answered by the source.
Avoid unnecessary questions.
Group related questions where appropriate.
Explain briefly why each question matters.
Prioritize questions that affect requirements, business rules, scope, and system behavior.
Do not generate the Requirements Package yet.
After asking the questions, STOP and wait for my answers.

STEP 2 – Requirements Package Plan
After receiving my answers:

Present a short, organized outline of the proposed Requirements Package.

Include:

Sections and subsections.
Expected tables.
Requirement ID conventions.
Traceability approach.
Identified unresolved questions.
Any remaining assumptions.
Explain how the package will cover the assignment requirements.

Do not generate the complete document yet.

STOP and wait for my explicit approval.

STEP 3 – Produce the Complete Package
Only after I approve the plan, generate the complete Requirements Package.

Do not skip sections.

Do not replace detailed requirements with brief summaries.

Do not omit important information to make the document shorter.

4. REQUIRED CONTENT
The final Requirements Package must contain the following sections.

4.1 Project Overview
Include:

Project purpose.
Problem statement.
Project objectives.
System description.
System boundaries.
Intended users.
Delivery context.
Clearly distinguish source-supported facts from assumptions.

4.2 Stakeholders and User Roles
Create a table:

| ID | Stakeholder / Role | Description | Responsibilities | Source |

Include only stakeholders and roles supported by the source.

Do not invent actors or assign responsibilities without evidence.

4.3 Scope Definition
Separate:

In Scope

Features and capabilities explicitly included in the project.
Out of Scope

Features explicitly excluded by the source.
Features not included in the agreed project scope.
Do not classify unspecified features as officially out of scope without clarification.

4.4 Functional Requirements
Create a comprehensive table:

| ID | Requirement Description | Priority | Source | Acceptance Criteria |

Use IDs:

FR-01, FR-02, FR-03, ...

Rules:

Extract all functional requirements from the Student Brief.
Do not omit any explicit requirement.
Use simple, precise, testable language.
Give each requirement one unique ID.
Preserve the original priority whenever provided.
Use MoSCoW: Must, Should, Could, Won't.
If priority is missing, mark it as Proposed and require team confirmation.
Include testable acceptance criteria.
Use Given / When / Then format where appropriate.
Link every requirement to its exact source section and page.
Group requirements into logical functional areas only when supported by the source.

4.5 Non-Functional Requirements
Create a separate table:

| ID | Quality Attribute | Requirement | Measurable Target | Verification Method | Source |

Use IDs:

NFR-01, NFR-02, ...

Analyze relevant quality attributes, including:

Performance.
Correctness.
Security.
Reliability.
Resilience.
Auditability.
Modifiability.
Testability.
Usability.
Compliance.
Important rules:

Extract all explicit quality requirements and targets from the Student Brief.
Do not invent numerical targets.
Do not invent security standards, encryption algorithms, compliance regulations, or performance thresholds.
Every measurable target must be supported by the source.
If a target is missing, identify it as an Open Question.
Do not convert general aspirations into measurable requirements without evidence.
Include a suitable verification method when supported.
If the assignment requires at least six NFRs, ensure that at least six source-supported requirements are documented. If the source does not support six measurable requirements, explicitly report the gap instead of fabricating targets.

4.6 User Stories
Create at least 25 user stories, if supported by the project requirements.

Use this format:

| ID | User Story | Related FR | Priority | Acceptance Criteria |

Format:

As a [role], I want [capability], so that [benefit].

Use IDs:

US-01, US-02, US-03, ...

Rules:

Cover all relevant functional requirements.
Every user story must reference its related FR IDs.
Include Given / When / Then acceptance criteria.
Preserve actual user roles.
Do not create unsupported features to reach a numerical target.
Avoid duplicate or redundant user stories.
Ensure each story describes a meaningful user goal.
If the required minimum cannot be achieved using the source material, explain why.

4.7 Use Case List
Create a complete use case inventory.

| ID | Use Case Name | Primary Actor | Related FRs | Priority |

Use IDs:

UC-01, UC-02, ...

Then provide detailed descriptions for the main use cases.

Each detailed use case must include:

Use Case ID.
Name.
Primary Actor.
Supporting Actors.
Description.
Preconditions.
Trigger.
Main Success Flow.
Alternative Flows.
Exception Flows.
Postconditions.
Related Functional Requirements.
Important:

Keep the use cases consistent with the functional requirements.
Do not invent interactions or workflows.
Clearly identify unspecified behavior.
Do not merge distinct business processes into one use case.
For example, if the source describes both automatic release of held funds after a failed payment and customer-requested refunds of completed payments, document them as separate workflows.

Only include these workflows if supported by the source.

4.8 Business Rules and Constraints
Create a structured table:

| ID | Business Rule / Constraint | Category | Source | Related FRs |

Use IDs:

BR-01, BR-02, ...

Identify:

Financial rules.
Wallet rules.
Payment rules.
Transaction rules.
Fee rules.
Refund rules.
Validation rules.
Operational constraints.
Technical constraints.
Include only rules explicitly supported by the source.

Do not infer financial behavior or transaction conditions.

4.9 Assumptions and Dependencies
Separate the content into:

Assumptions
| ID | Assumption | Reason | Impact | Status |

Use IDs:

ASM-01, ASM-02, ...

Every assumption must be clearly labeled and must not be presented as a confirmed business rule.

Dependencies
| ID | Dependency | Description | Related Requirements | Source |

Include external services, integrations, infrastructure, or organizational dependencies only when supported by the source.

4.10 Glossary
Create a glossary:

| Term | Definition | Source |

Use the terminology of the Student Brief.

Explain technical and business terms consistently.

Do not introduce unsupported definitions.

4.11 Requirements Traceability Matrix
Create a traceability matrix:

| Requirement ID | Source Reference | Related User Stories | Related Use Cases | Verification |

Ensure that:

Every FR has a source reference.
Every NFR has a source reference.
Every user story maps to at least one FR.
Every relevant use case maps to its related FRs.
Every requirement has an appropriate verification approach.
No orphan requirements or unexplained user stories remain.
Use exact source page numbers and section numbers whenever available.

4.12 Open Questions
Create a prioritized list:

| ID | Question | Why It Matters | Related Requirement | Priority | Status |

Use IDs:

OQ-01, OQ-02, ...

Include:

Missing business rules.
Ambiguous workflows.
Missing acceptance criteria.
Unspecified numerical targets.
Conflicting source statements.
Missing technical decisions.
Unclear stakeholder responsibilities.
Do not silently answer these questions.

4.13 Risks
Create a risk register:

| ID | Risk | Cause | Potential Impact | Mitigation / Required Decision |

Use IDs:

RISK-01, RISK-02, ...

Distinguish documented risks from risks identified through analysis.

Clearly label analytical risks as proposed risks rather than confirmed facts.

5. REQUIREMENT QUALITY STANDARDS
Before finalizing the document, validate every requirement against these characteristics:

Correct: Supported by an authoritative source.
Unambiguous: Has one clear interpretation.
Complete: Contains enough information to understand the expected behavior.
Consistent: Does not contradict other requirements.
Verifiable: Can be tested or inspected.
Traceable: Has a unique ID and source reference.
Feasible: Does not require unsupported technical assumptions.
Avoid vague expressions such as:

Fast.
Easy.
User-friendly.
Secure.
Reliable.
Efficient.
Unless they are accompanied by measurable, source-supported criteria.

Use consistent terminology throughout the document.

6. PROJECT PHASE AWARENESS
The Requirements Package describes the complete system within the scope of the official Student Brief.

However, distinguish between:

Requirements and documentation prepared during Phase 1.
Design and DevOps deliverables required during Phase 1.
Implementation and other deliverables assigned to later phases.
Do not confuse documentation requirements with implementation requirements.

Do not move features between phases without source evidence.

Where phase ownership is unclear, raise an Open Question.

7. OUTPUT AND FORMATTING REQUIREMENTS
The final package must:

Be written entirely in professional, simple English.
Use Markdown.
Use clear headings and numbered sections.
Use tables wherever they improve readability.
Use unique and consistent IDs.
Include source references throughout.
Avoid unnecessary repetition.
Be suitable for university submission.
Be ready to save as docs/requirements.md.
Keep the document detailed enough to serve as the team's requirements baseline.

Do not create diagrams at this stage unless explicitly requested. The package should provide the information needed to create the design diagrams later.

8. FINAL VALIDATION
Before presenting the completed package, perform a consistency review.

Check:

All source-supported functional requirements are included.
All source-supported non-functional requirements are included.
The required minimum of user stories is satisfied where supported.
Every requirement has a unique ID.
Priorities are correctly represented.
Acceptance criteria are testable.
User stories map to functional requirements.
Use cases are consistent with the requirements.
Business rules do not contradict the source.
Assumptions are explicitly labeled.
Open questions contain unresolved information.
Traceability references are accurate.
No unsupported features or numerical targets have been introduced.
Phase boundaries are respected.
If any validation item fails, report it clearly instead of pretending the package is complete.

9. FINAL RESPONSE
At the end of the completed package, include a section titled:

Final Review Summary
Summarize:

What was produced.
Number of functional requirements.
Number of non-functional requirements.
Number of user stories.
Number of use cases.
Number of business rules.
Number of assumptions.
Number of open questions.
Any incomplete or unsupported sections.
Any decisions requiring team or instructor approval.
Conclude with this statement:

"This Requirements Package is a draft based on the available project source material. It requires review and approval by all four team members before being treated as the official PayLink Requirements Baseline."

FINAL INSTRUCTION
Start with STEP 1 only.

Read the uploaded Student Brief carefully, identify essential gaps, and ask your clarification questions.

Do not generate the Requirements Package until I have answered your questions, approved your proposed plan, and explicitly authorized STEP 3.
</details>

### Prompt 02 — Use Case Diagrams
<a id="prompt-02"></a>
<details>
<summary>Show Prompt 02 — Use Case Diagrams</summary>

Act as a Principal Software Architect and UML Designer working on the **PayLink** project (Bill Payment & Digital Wallet Platform).
Follow all permanent engineering and UML design rules strictly:
- Treat the provided requirements.md as the single source of truth; do not invent features or omit requirements.
- Identify responsibilities and relationships accurately using proper UML Use Case notation (`<<include>>` and `<<extend>>` where justified by the requirements).
- Keep the diagram clear, well-structured, modular, and easy to read in valid **Mermaid** syntax (flowchart LR / subgraph system boundary).
- State any assumptions or ambiguities explicitly instead of silently guessing.

**Task**
Generate valid **Mermaid** code for a comprehensive **Use Case Diagram** covering the entire PayLink system based on requirements.md, including:
1. **System Boundary:** PayLink Platform (Backend Core).
2. **Primary & Secondary Actors:**
   - Human actors: Customer, Retail Agent, Support Employee, System Administrator.
   - External systems / automated triggers: ElectroCo Adapter (REST Sync), AquaCo Adapter (SOAP/XML), TopUpNet Adapter (REST Async/Webhook), NetCo Adapter (Daily Batch CSV), Mock Card Gateway, Notification Gateways (SMS/Push/Email), and Automated Scheduler / System (for timeouts, 1/5/15m retries, velocity freeze/unblock, and nightly reconciliation).
3. **All 12 Use Cases (UC-01 to UC-12) & Supporting Flows from requirements.md:**
   - UC-01: Pay Utility Bill from Personal Wallet.
   - UC-02: Agent Pays Bill on Behalf of Customer.
   - UC-03: Wallet Top-Up.
   - UC-04: Release Held Funds on Biller Refusal.
   - UC-05: Handle Timeout & Asynchronous Payment Settlement.
   - UC-06: Request and Approve Refund of Completed Payment.
   - UC-07: Daily Settlement Reconciliation Batch Processing.
   - UC-08: Customer Registration & Account Verification Upgrade.
   - UC-09: Enforce Velocity Control & Automated Unblocking.
   - UC-10: Manage Biller Catalog & Dynamic Service Schemas.
   - UC-11: Configure Fees, Daily Limits, and Promotions.
   - UC-12: Inspect Transaction Audit Trail and Payment History.

**Output Format**
1. **Assumptions & Traceability Notes:** Brief mapping of use cases to FRs/BRs and any design notes.
2. **Mermaid Code Block:** Clean, syntactically valid Mermaid code for the Use Case Diagram.
3. **Design Trade-offs & Verification Checklist:** How `<<include>>` / `<<extend>>` and actor boundaries were modeled and verified against requirements.md.

</details>

### Prompt 03 — Class Diagrams
<a id="prompt-03"></a>
<details>
<summary>Show Prompt 03 — Class Diagrams</summary>

Act as a Senior Backend & Software Design Architect designing the **PayLink** system (NestJS / TypeScript / PostgreSQL domain & service design as specified in requirements.md).
Adhere strictly to all permanent rules and UML class design standards:
- Every class, attribute, method, enum, and relationship must be traceable to requirements.md—no invented features or unnecessary overengineering/bloat.
- Define responsibilities first; apply Single Responsibility Principle (SRP), Separation of Concerns, and clean modular boundaries (referencing design patterns naturally where justified by requirements, such as Adapter for the 4 billers, State for payment lifecycle, Strategy for fee/commission rules, and Observer/Domain Events for notifications/audit).
- Use accurate UML Class Diagram notation in valid **Mermaid** (classDiagram): visibility (+, -, #), typed attributes and methods, explicit relationships (`<|--`, `*--`, `o--`, `-->`, `..>`), and multiplicities (`"1"`, `"0..*"`, `"1..*"`, `"0..1"`).
- Note that all monetary values use exact fixed-point decimal types (Decimal / numeric in PostgreSQL)—never float/double.

**Task**
Produce a comprehensive **Mermaid Class Diagram** covering all domain entities, value objects/enums, services/orchestrators, and adapters required by requirements.md:
1. **Accounts, Wallets & Double-Entry Ledger:**
   - User / Account (roles: CUSTOMER, AGENT, SUPPORT, ADMIN; verification tiers: BASIC [5,000 EGP/day], VERIFIED [30,000 EGP/day]; KYC status; account status including VELOCITY_BLOCKED & manual lock).
   - Wallet (tracks availableBalance, heldBalance via Decimal; derived from immutable ledger entries—no direct balance overwrite).
   - LedgerEntry & JournalTransaction (double-entry debit/credit records, immutable append-only).
   - AuditLog (immutable record for money movements & admin/support actions: actor, action, before/after state, timestamp, rationale).
2. **Biller Catalog, Inquiry & Multi-Protocol Adapters:**
   - Biller & BillerServiceSchema (active/disabled status, required input fields, endpoint/protocol config).
   - BillInquiry (outstanding bill amount, fee, total due).
   - BillerAdapter interface/abstraction and concrete adapters: ElectroCoAdapter (REST sync, 10s timeout), AquaCoAdapter (SOAP/XML, strict amount check), TopUpNetAdapter (REST async + webhook deduplication), NetCoAdapter (daily batch CSV export/import).
3. **Payment Orchestration, State Machine, Refunds & Reconciliation:**
   - Payment (idempotency key, reference, amounts, state, timestamps) & PaymentState hierarchy/enum (Initiated, FundsHeld, SentToBiller, Completed, Failed, Unknown, Refunded, Rejected).
   - PaymentOrchestrator & RetryScheduler (10s timeout -> Unknown, retries at 1m, 5m, 15m).
   - RefundTransaction / DisputeTicket (refunds bill amount only upon support approval; retains fees and agent commissions; notifies biller).
   - ReconciliationService & ReconciliationReport (daily settlement matching, resolving Unknown, NetCo morning results, flagging CRITICAL_DISCREPANCY).
4. **Fees, Commissions, Fraud Controls & Notifications:**
   - FeeCalculationService / FeeStrategy (ElectroCo/AquaCo 2.50 EGP fixed; TopUpNet 1.5% min 1 EGP; NetCo tiered 2 EGP <=200 / 4 EGP >200; active promotion 0.00 EGP override; dynamic config updates; 40% agent commission).
   - FraudGuardService (single payment limits 5–10,000 EGP, rolling 24h tier limits, >5 payments in 60s -> 10-min VELOCITY_BLOCKED with auto-unblock).
   - NotificationService & NotificationMessage (SMS, Push, Email; up to 3 retries; undelivered status without failing payment).

**Output Format**
1. **Design Decisions & Trade-offs:** Concise explanation of key classes, patterns, ledger/state invariants, and assumptions from requirements.md.
2. **Mermaid Class Diagram Code Block:** Valid, well-organized classDiagram code with attributes, key methods, multiplicities, and relationships.
3. **Requirements Coverage & Verification Summary:** Mapping of key classes/flows to FRs, BRs, and NFRs.

</details>

### Prompt 04 — State Diagrams
<a id="prompt-04"></a>
<details>
<summary>Show Prompt 04 — State Diagrams</summary>

Act as a Senior Software Architect and Requirements Engineer with expertise in UML State Machine Diagrams and PlantUML.

I need you to create a professional, academically accurate **UML State Machine Diagram for the PayLink Payment Lifecycle**, based primarily on Section 2.5 (Payment States) of the uploaded PayLink Student Brief.

### 1. Source of Truth
- Carefully inspect the PayLink Student Brief, especially Section 2.5.
- Follow the uploaded Requirements Engineering Markdown instructions regarding accuracy, terminology, and source traceability.
- Use explicitly confirmed team decisions only as supplementary information.
- Do not invent payment states, transitions, triggers, conditions, or business rules.
- If information is missing, ambiguous, or contradictory, identify it and ask clarification questions before generating the diagram.

### 2. Diagram Scope
Create ONLY the Payment State Machine Diagram.

The diagram must represent the complete payment lifecycle supported by the source, including:
- Initial payment state.
- Payment processing.
- Successful payment.
- Rejected payments.
- Failed payments.
- Unknown payment outcome due to biller timeout, if supported.
- Held funds and their release or settlement, where relevant to state transitions.
- Refund processing, where supported.
- Final states.

### 3. State Transition Requirements
For every transition, clearly identify:
- Source state.
- Destination state.
- Trigger or event.
- Guard condition, if applicable.
- Relevant action, if supported.

Pay special attention to:
- Normal payment processing.
- Biller acceptance and rejection.
- Timeout after the specified threshold.
- Asynchronous payment confirmation.
- Webhook callbacks, if supported.
- Retry and reconciliation outcomes.
- Failed payment and refund handling.

Do not assume that `Failed`, `Rejected`, and `Refunded` are interchangeable states. Preserve the exact state definitions and transitions specified by the source.

### 4. UML and PlantUML Requirements
- Use valid PlantUML State Machine Diagram syntax.
- Use `[*]` for initial and final pseudostates.
- Use clear, descriptive state names.
- Label transitions with meaningful events and conditions.
- Use nested states only when justified by the requirements.
- Avoid unnecessary complexity and duplicated transitions.
- Ensure that the diagram is readable and suitable for university submission.
- Do not create sequence diagrams, class diagrams, or ER diagrams.

### 5. Validation
Before producing the diagram, verify that:
1. Every state is supported by the Student Brief or explicitly confirmed decisions.
2. Every transition has a justified trigger.
3. No contradictory or impossible transitions exist.
4. Timeout does not automatically imply payment failure unless explicitly specified.
5. Held funds are not released prematurely when payment status is uncertain.
6. Asynchronous confirmations are represented correctly.
7. The diagram is consistent with the payment lifecycle in Section 2.5 and the relevant use cases.

### 6. Expected Output
If clarification is required, ask the essential questions first and STOP.

Otherwise, provide:

1. A complete PlantUML code block containing ONLY the Payment State Machine Diagram.
2. A short explanation of each state.
3. A short explanation of the main transitions.
4. A list of any assumptions or unresolved questions.

The final diagram must accurately represent PayLink's documented payment behavior, not a generic digital wallet payment lifecycle.

</details>

### Prompt 05 — Pay a Bill Sequence Diagram
<a id="prompt-05"></a>
<details>
<summary>Show Prompt 05 — Pay a Bill Sequence Diagram</summary>

I want you to do a pay bill sequnce diagram

Objective
Model the Pay a Bill workflow.

Tasks
- Identify participating components.
- Model the payment sequence.
- Include wallet hold and biller interaction.
- Include success and failure scenarios.

give me a mermaid UML in md file

</details>

### Prompt 06 — Refund Sequence Diagram
<a id="prompt-06"></a>
<details>
<summary>Show Prompt 06 — Refund Sequence Diagram</summary>

now i want a Refund sequence diagram

Objective
Model the refund of a failed payment.

Tasks
- Identify participating components.
- Model the refund sequence.
- Show how held funds are released.
- Show relevant failure handling.

give me a mermaid UML in md file

</details>

### Prompt 07 — ER Diagram
<a id="prompt-07"></a>
<details>
<summary>Show Prompt 07 — ER Diagram</summary>

now i want ERD Diagram

Objective
Design the PayLink relational database schema.

Tasks
- Identify entities.
- Define attributes and primary keys.
- Define foreign keys and relationships.
- Verify consistency with requirements.

give me a mermaid UML in md file

</details>

---

## 3. Prompt Improvement Records

For incorrect or incomplete initial AI responses, document the improvement process.

### Record 01 — Initial Requirements Analysis
- **Related Entry:** Prompt Log Entry 01.
- **Initial Prompt:** Prompt 01 — Initial Requirements Analysis.
- **Initial Problem:** The first step correctly identified areas requiring clarification and asked 10 questions. The requirements package could not be finalized until the team answered them.
- **Improved Prompt:** The original prompt was continued with the team's answers to the 10 clarification questions.
#### Answers
**Question 1 →**
- Node.js NestJS
- Relational Database → PostgreSQL
**Question 2 →** In Scope.
**Question 3 → Manual Verification**
1. The customer submits identity verification documents.
2. An admin or support representative reviews the documents.
3. If approved, the account status changes to “Verified.”
**Question 4 → Support the 2 options**
**Agent Wallet**
- The customer went to the agent to pay a bill for 500 pounds.
- The customer paid the agent in cash.
- The agent used his PayLink wallet to pay the bill.
- The 500 pounds plus fees were deducted from the agent’s wallet.
- The agent receives a commission.
**Customer Wallet**
- The customer has a wallet on PayLink.
- The agent initiates the payment on the customer’s behalf.
- The funds are deducted from the customer’s wallet.
- We may need the customer’s approval or an OTP.
**Question 5 → Apply the 2 options**
**Simulated Card**
This means topping up the wallet using a virtual card within the project—not an actual payment from a bank.
For example:
- The customer selects “Top Up.”
- Enters an amount of 1,000 pounds.
- Enters test card details.
- The system simulates a successful top-up.
- The wallet balance increases by 1,000 EGP.
**Agent Cash**
For example, the customer goes to an agent and pays them 1,000 EGP in cash.
- How does the 1,000 EGP get into the customer’s wallet? System adds it directly as a cash deposit.
**Question 6 →** Keep original "Completed" transaction and create a new "Refund" transaction.
1. Invoice amount only refunded (fees retained).
2. Agent commission retained.
3. PayLink issues a cancellation notice to the biller.
**Question 7 →** Velocity lock >5 payments in 60s locks payments for 10 minutes.
1. Auto-unblocks after 10 minutes.
2. Login, balance check, and top-ups remain active during lock.
**Question 8 →** Rolling 24 Hours window for daily limit calculation.
**Question 9 →** Double-Entry Accounting enforced.
**Question 10 →** Admin creates employee accounts with RBAC permissions.

- **Final Result:** Updated requirements baseline with team-confirmed answers.
- **Final Verdict:** Fixed.

### Record 02 — Pay a Bill Sequence Diagram (VS Code Compatibility & Dark Theme)
- **Related Entry:** Prompt Log Entry 05.
- **Initial Prompt:** Prompt 05 — Pay a Bill Sequence Diagram.
- **Initial Problem:** The initial Mermaid sequence diagram failed to render inside VS Code's Markdown preview. It contained unquoted special comparison characters (`> 5 payments`), broken activation blocks across `alt`/`else` tags, and used standard light colors that rendered with low contrast in dark theme editors.
- **Improved Prompt:** Requested syntax fixes and explicitly specified dark-themed styling (`%%{init: {'theme': 'dark'}}%%`).
- **Final Result:** Sanitized all text labels (replaced `>` with word descriptions like `over 5`), balanced activation tags across branches, and applied slate/dark green/purple RGB container block themes compatible with VS Code dark mode.
- **Final Verdict:** Fixed.

### Record 03 — Refund Sequence Diagram (VS Code Dark Theme Alignment)
- **Related Entry:** Prompt Log Entry 06.
- **Initial Prompt:** Prompt 06 — Refund Sequence Diagram.
- **Initial Problem:** Default sequence diagram light background made text unreadable when viewed in VS Code's dark mode preview.
- **Improved Prompt:** Asked to update diagram colors to dark mode.
- **Final Result:** Added `%%{init: {'theme': 'dark'}}%%` directive and dark background containers (`rgb(30, 41, 59)`, `rgb(55, 35, 30)`, `rgb(20, 50, 35)`).
- **Final Verdict:** Fixed.

---

### Prompt 08 — AuditModule TDD Implementation
<a id="prompt-08"></a>
<details>
<summary>Show Prompt 08 — AuditModule TDD Implementation</summary>

Implement only PayLink's `AuditModule` for Shimaa strictly according to the Student Project Brief, `SHIMAA_AUDIT_MODULE_GUIDE.md`, `PROJECT_STATUS_AND_ENHANCEMENTS.md`, `docs/requirements.md` (`FR-25`, `NFR-AUD-01`), `docs/backend/MODULE_CONTRACTS.md`, and `backend/prisma/schema.prisma`.
Requirements:
- Inspect `audit_logs` schema/migrations, existing `AuditModule`/`AuditService` stubs, `IdentityAuditBridge`, and all audit callers before editing.
- Do not invent Prisma fields, enum values, method signatures, routes, or actor identifiers.
- Persist immutable audit records atomically inside caller transactions (`tx`), implement `findByEntity` and an Admin query endpoint with pagination and RBAC, and sanitize payloads (passwords, JWTs, OTPs, provider secrets, raw sensitive KYC documents/references).
- Preserve immutability, no-cascade deletion, and restricted PK updates via an additive migration only.
- Apply strict TDD (RED → GREEN → REFACTOR with separate commits) and verify unit, real PostgreSQL integration/E2E, typecheck, lint, and build.

</details>

### Record 04 — AuditModule Integration, TypeScript 6 Narrowing, DEC-06 Refund Actor & Immutability E2E Fixes
- **Related Entry:** Prompt Log Entry 08.
- **Initial Prompt:** Prompt 08 — AuditModule TDD Implementation.
- **Actual Decisions & Fixes Made During Implementation:**
  1. **Fixed (TypeScript 6 type-guard narrowing):** The initial `isDecimalLike(value): value is { toString(): string }` guard in `audit.service.ts` caused `tsc --noEmit` to fail (`TS2488`) because every JS object has `toString()`, narrowing `Array` out of the remaining branch. Fixed by defining an explicit `DecimalLike` structural interface (`d`, `e`, `s`, `toString`) matching `serialization.util.ts`.
  2. **Fixed (Latent `DEC-06` cross-module bug uncovered by real PostgreSQL E2E):** Running the full 7-suite E2E test suite with live `AuditService` revealed that `LedgerService.postCompletedPaymentRefund` defaulted `actorType` to human `ActorType.SUPPORT` even when `actorUserId` was `null`, violating `audit_logs_actor_user_chk` (`DEC-06`) and causing `wallet-financial.e2e-spec.ts` and `core-integration.e2e-spec.ts` (`DEF-05/06`) to fail. Fixed minimally by defaulting `actorType` to `ActorType.SYSTEM` when `actorUserId` is null/omitted while preserving `ActorType.SUPPORT` when `actorUserId` is supplied.
  3. **Fixed (Legacy E2E cleanup hooks vs `trg_audit_logs_immutable` & `ON DELETE RESTRICT`):** Three pre-existing E2E suites (`identity-admin`, `biller-management`, `payment-processing`) deleted `auditLog`/`user` rows in `afterAll` (which only worked while `AuditService.record` was a stub). Updated their `afterAll` blocks to match `wallet-financial.e2e-spec.ts` and `core-integration.e2e-spec.ts`, preserving immutable `audit_logs` and FK-referenced `users`.
  4. **Rejected (Breaking `RecordAuditLogInput` or bulk-editing other owners' bridge utilities):** Kept `RecordAuditLogInput` and `AuditService.record(input, tx)` 100% backward-compatible so all 10 existing caller services persisted durably with zero signature churn; removed `NotImplementedException` swallowing only from Shimaa's `IdentityAuditBridge` and deferred cleanup of Ahmed/Mohammed/Osama's bridge catches to their owners.
- **Final Result:** `db:validate`, `typecheck`, `lint`, `build`, 36/36 unit test files (206 tests), and 7/7 real PostgreSQL 17 E2E suites (56 tests) all passed with separate RED/GREEN/REFACTOR/integration commits.
- **Final Verdict:** Fixed.

---

### Prompt — ReconciliationModule TDD Implementation
<a id="prompt-reconciliation"></a>
<details>
<summary>Show Prompt — ReconciliationModule TDD Implementation</summary>

Implement PayLink's `ReconciliationModule` for Ahmed strictly according to the Student Project Brief, `AHMED_RECONCILIATION_GUIDE.md`, `PROJECT_STATUS_AND_ENHANCEMENTS.md`, `docs/requirements.md` (`FR-26`, `US-27`, `UC-07`, Hard Case #7), `docs/backend/MODULE_CONTRACTS.md`, and `backend/prisma/schema.prisma`.
Requirements:
- Inspect existing `settlement_files`, `reconciliation_reports`, `reconciliation_entries` models/migrations, `ReconciliationModule` stubs, `PaymentsService` / `PaymentStateMachine`, `BillersModule` contracts (`NetCoAdapter`), and Support RBAC before editing; reuse existing models with zero migration edits.
- Do not hardcode undocumented vendor CSV formats or bypass `PaymentStateMachine`; keep provider parsing at the boundary, call `PaymentsService` public contracts for payment lookup and eligible `UNKNOWN` state resolution, and never automatically refund `UNKNOWN` merely because a settlement row has not arrived.
- Apply genuine RED → GREEN → REFACTOR TDD with separate Git commits for Hard Case #7 (PAID vs FAILED mismatch), add parser/matcher/storage/event unit tests, duplicate-file protection, Support RBAC API, and real PostgreSQL 17 integration/E2E tests.

</details>

### Record 05 — ReconciliationModule TDD, Acyclic DI, TypeScript 6 Narrowing & Cross-Module E2E Fixes
- **Related Entry:** ReconciliationModule TDD Implementation (`2026-12-12`, Ahmed).
- **Actual Decisions & Fixes Made During Implementation:**
  1. **Rejected (Schema modification or inventing proprietary biller CSV specs):** Verified existing `SettlementFile` (`fileChecksum @unique`), `ReconciliationReport`, `ReconciliationEntry`, and `OutboxEvent` models satisfy all requirements with zero migrations; reused `NetCoAdapter.parseBatchResultCsv` for `NETCO`/`BATCH_CSV` and isolated non-NetCo parsing behind `SettlementParserRegistry` while recording `OQ-01` vendor CSV format and Cairo-vs-UTC cutoff as explicit open decisions.
  2. **Fixed (TypeScript 6 strict narrowing & `AuthenticatedUser` shape):** Initial GREEN draft referenced `actor.email` (not present on `AuthenticatedUser`, which exposes `userId`, `role`, `phoneNumber`) and passed un-narrowed `payment.status` to `applyBillerExecutionOutcome`. Fixed to dispatch Support alert notifications via `NotificationChannel.SMS` (`actor.phoneNumber`) and explicitly narrow `fromStatus` to `PaymentStatus.UNKNOWN | PaymentStatus.SENT_TO_BILLER`.
  3. **Fixed (ESM circular import caught by `app.module.spec.ts`):** Placing `OutboxOnlyReconciliationEventPublisher` inside `events/reconciliation-event.consumer.ts` created a circular import with `reconciliation.service.ts`, causing NestJS DI resolution failure for `ReconciliationEventConsumer`. Extracted `events/outbox-reconciliation-event.publisher.ts` to keep the module dependency graph strictly acyclic.
  4. **Fixed (Cross-module E2E regression caught by `payment-processing.e2e-spec.ts`):** Running all 8 E2E suites revealed `payment-processing.e2e-spec.ts` overrides `BillerAdapterFactory` without a `NETCO` adapter, causing `NetCoSettlementParser`'s constructor to throw during `AppModule` bootstrap. Wrapped `billerAdapterFactory.resolveAdapter` lookup in `NetCoSettlementParser` with a safe fallback to `new NetCoAdapter()`.
  5. **Fixed (ESLint `no-unexpected-multiline` in E2E RBAC loop):** Corrected multiline indexed method invocation on `request(server)[route.method](route.path)` in `backend/test/reconciliation.e2e-spec.ts`.
- **Final Result:** `db:validate`, `db:migrate:deploy`, `typecheck`, `lint`, `build`, 42/42 unit test files (244 tests, 91.44% line coverage on `ReconciliationModule`), and 8/8 real PostgreSQL 17 E2E suites (64 tests) all passed with separate RED/GREEN/REFACTOR/integration commits.

### Prompt 09 — Biller Runtime & Mock Servers TDD Implementation
<a id="prompt-09"></a>
<details>
<summary>Show Prompt 09 — Biller Runtime & Mock Servers TDD Implementation</summary>

Implement PayLink's Biller Runtime and External Integration work for Ahmed strictly according to the Student Project Brief, `AHMED_BILLER_INTEGRATION_GUIDE.md`, `PROJECT_STATUS_AND_ENHANCEMENTS.md`, `CORE_MODULE_DEPENDENCY_AUDIT.md`, and existing module contracts.
Requirements:
- Inspect existing `ElectroCoAdapter`, `AquaCoAdapter`, `TopUpNetAdapter`, `NetCoAdapter`, `BillerAdapterFactory`, `DefaultPaymentBillerGateway`, `BillInquiriesService`, `docker-compose.yml`, and env validation before editing; reuse existing code and do not recreate adapters.
- Apply strict Red → Green → Refactor TDD with separate Git commits for transient 5xx/network error normalization, AquaCo SOAP/XML provider fields & fault error codes, TopUpNet async acceptance/callback handling, and biller environment URL validation.
- Build runnable deterministic mock servers for ElectroCo (REST/JSON), AquaCo (SOAP/XML), and TopUpNet (REST/JSON async + signed HMAC callbacks, duplicate callback, callback delivery retry) with per-component Dockerfiles and `docker-compose.yml` healthchecks, keeping failure toggles disabled in production mode.
- Add real mock-server and cross-module PostgreSQL E2E tests without mocking gateways. Keep ElectroCo v2 as a separate stage without inventing signing rules or field names.

</details>

### Record 05 — Biller Runtime Integration, E2E DTO Alignment, Velocity Rule & Mock Server Decisions
- **Related Entry:** Prompt Log Entry 09.
- **Initial Prompt:** Prompt 09 — Biller Runtime & Mock Servers TDD Implementation.
- **Actual Decisions & Fixes Made During Implementation:**
  1. **Accepted (Reuse of PR #43 wiring):** Pre-implementation inspection confirmed `DefaultPaymentBillerGateway` (DEF-02), `BillInquiriesService` consumption/ownership/zero-amount (DEF-03), and `DefaultPaymentCallbackSignatureVerifier` (DEF-07) were already merged on `main`; avoided duplicating or modifying `PaymentsModule` contracts.
  2. **Rejected (Inventing ElectroCo API v2 contract):** Deferred ElectroCo v2 field renames, piaster conversion, and signing format because `OQ-03` / `DEC-16` remains open and no v2 signing spec exists in the Brief or repository.
  3. **Fixed (E2E test DTOs & real velocity protection):** Initial `biller-mock-servers.e2e-spec.ts` draft used non-whitelisted DTO fields (`cardExpiry`, `displayOrder`, `reason` instead of `rationale`) and ran 7 payments under one customer account, tripping PayLink's real 5-payments-per-60s velocity rule (`FR-19`). Fixed DTO payloads to match existing contracts (`CreateBillInquiryDto.billReference`, `UpdateBillerStatusDto.rationale`, `percentageRate: '1.50'`) and used a second customer account for the async TopUpNet + Hard Case #8 flows.
  4. **Fixed (TypeScript `rootDir` isolation for `mock-billers/`):** Used runtime `pathToFileURL` dynamic imports in `biller-mock-servers.e2e-spec.ts` instead of static relative imports outside `backend/` so `backend/tsconfig.json` (`rootDir: "."`) compiles cleanly with zero errors.
- **Final Result:** `db:validate`, `typecheck`, `lint`, `build`, 36/36 unit test files (211 tests), 8/8 real PostgreSQL 17 E2E suites (63 tests), and `docker compose config` all passed with separate RED/GREEN/REFACTOR commits.
- **Final Verdict:** Fixed.

---

### Prompt 10 — FraudModule TDD Implementation
<a id="prompt-10"></a>
<details>
<summary>Show Prompt 10 — FraudModule TDD Implementation</summary>

Implement only PayLink's `FraudModule` for Shimaa strictly according to the Student Project Brief, `SHIMAA_FRAUD_MODULE_GUIDE.md`, `PROJECT_STATUS_AND_ENHANCEMENTS.md`, `docs/requirements.md` (`FR-18`, `FR-19`, `UC-09`, `BR-PAY-01..02`, `BR-FRD-01`), `docs/backend/MODULE_CONTRACTS.md`, and `backend/prisma/schema.prisma`.
Requirements:
- Inspect schema, `UsersService`, `LimitsService`, `PaymentsService`, `WalletsService`, `LedgerService` wallet locking, and existing `FraudModule` stubs before coding; do not invent schema fields, enums, or scheduler logic.
- Implement checks in exact order: Account Status -> Single-Payment Limit -> Rolling 24-hour Tier Limit -> Velocity 5-in-60s (`VELOCITY_BLOCKED` for 10 minutes with safe automatic expiry that never clears `MANUALLY_BLOCKED`).
- Apply Chain of Responsibility if justified, preserve Ledger ascending wallet lock order and transactional atomicity so concurrent requests cannot bypass limits or leave `INITIATED` payments/holds.
- Follow genuine RED -> GREEN -> REFACTOR TDD with separate Git commits for velocity blocking, add boundary and PostgreSQL concurrency tests, and update documentation and TDD evidence.

</details>

### Record 06 — FraudModule TDD, Concurrency Velocity Counting, Singleton Chain Safety & Atomic User Status Decisions
- **Related Entry:** Prompt Log Entry 10 (`2026-12-12`, Shimaa).
- **Initial Prompt:** Prompt 10 — FraudModule TDD Implementation.
- **Actual Decisions & Fixes Made During Implementation:**
  1. **Accepted (Zero schema migrations):** Pre-implementation inspection confirmed `users.status` (`ACTIVE`, `VELOCITY_BLOCKED`, `MANUALLY_BLOCKED`, `DEACTIVATED`), `users.velocity_blocked_until`, `limit_configurations`, `payments` indexes, and `audit_logs` already support all FR-18/FR-19 requirements safely without modifying or adding migrations.
  2. **Rejected (Counting sibling `INITIATED` rows via `id < currentPaymentId` under concurrency):** Osama's temporary fallback counted `{ id: { lt: paymentId } }` alongside non-`INITIATED` rows. Analysis showed that if 6 concurrent requests acquire the payer wallet `FOR UPDATE` lock in reverse ID order (`106` first), counting sibling `INITIATED` rows would prematurely velocity-block all 6 requests (0 succeed instead of 5). Fixed in `VelocityLimitFraudCheck` to count strictly evaluated attempts (`status != INITIATED`) inside the wallet-locked transaction so 7 concurrent requests deterministically yield 5 `COMPLETED` and 2 `VELOCITY_BLOCKED` (`REJECTED`) regardless of lock order.
  3. **Rejected (Mutating `setNext()` on singleton handlers per request):** Re-wiring a shared `AccountStatusFraudCheck` singleton between `evaluatePaymentEligibility` (4-step chain) and `evaluateVelocityWindow` (2-step chain) per request would race under concurrent traffic. Fixed by wiring two immutable handler pipelines once in `FraudService`'s constructor.
  4. **Fixed (Preventing `MANUALLY_BLOCKED` clobbering & preserving atomic audit logs):** Routed velocity block application and expiry through conditional `UsersService.applyVelocityBlock` (`WHERE status IN ('ACTIVE', 'VELOCITY_BLOCKED')`) and `UsersService.clearExpiredVelocityBlock` (`WHERE status = 'VELOCITY_BLOCKED' AND (velocity_blocked_until IS NULL OR velocity_blocked_until <= now)`) inside `tx`, writing `USER_VELOCITY_BLOCKED` / `USER_VELOCITY_BLOCK_EXPIRED` audit logs atomically while guaranteeing velocity expiry can never clear `MANUALLY_BLOCKED` or `DEACTIVATED`.
  5. **Fixed (Vitest timeout on `app.module.spec.ts` in Docker bind-mount):** Running `app.module.spec.ts` with the default 5s timeout timed out at 5018ms when dynamically importing the full NestJS DI graph inside `node:26-alpine`; verified cleanly with `--testTimeout=15000` / `--testTimeout=20000` matching `AUDIT_MODULE_TDD_EVIDENCE.md`.
- **Final Result:** `db:validate`, `db:migrate:deploy`, `typecheck`, `lint`, `build`, 44/44 unit test files (271 tests, 91.11% line coverage on `FraudModule`), and 10/10 real PostgreSQL 17 E2E suites (77 tests, including 6/6 in `test/fraud.e2e-spec.ts`) all passed with separate RED/GREEN/REFACTOR/integration commits.
- **Final Verdict:** Fixed.

---

### Prompt 11 — NotificationsModule TDD Implementation
<a id="prompt-11"></a>
<details>
<summary>Show Prompt 11 — NotificationsModule TDD Implementation</summary>

Implement PayLink's `NotificationsModule` for Osama strictly according to the Student Project Brief, `OSAMA_NOTIFICATIONS_MODULE_GUIDE.md`, `PROJECT_STATUS_AND_ENHANCEMENTS.md`, `docs/requirements.md` (`FR-22`, `FR-23`, `BR-NOT-01`, Hard Case #5), `docs/backend/MODULE_CONTRACTS.md`, and `backend/prisma/schema.prisma`.
Requirements:
- Inspect schema (`notifications`, `outbox_events`), Payment state transitions, event contracts, user contact fields, Docker Compose, and tests before coding; do not modify applied migrations.
- Support SMS, Push, Email, safe templates, durable transactional outbox written in the same DB transaction as payment outcomes, automatic retries up to 3 times with exponential backoff, and `UNDELIVERED` after exhaustion without blocking or rolling back payment.
- Isolate provider adapters, normalize errors, make duplicate event delivery idempotent, ensure worker restart does not lose pending work, select broker/worker architecture in an ADR, and run broker/worker in Docker Compose.
- Follow strict RED → GREEN → REFACTOR TDD commits for Hard Case #5 and record actual executed verification results honestly.

</details>

### Record 07 — NotificationsModule TDD, Transactional Outbox, Redis Streams Broker & Deterministic Clock Fixes
- **Related Entry:** Prompt Log Entry 11 (`2026-12-13`, Osama).
- **Initial Prompt:** Prompt 11 — NotificationsModule TDD Implementation.
- **Actual Decisions & Fixes Made During Implementation:**
  1. **Accepted (Zero schema migrations):** Verified `outbox_events` (`status`, `retry_count`, `next_attempt_at`, `published_at`) and `notifications` (`channel`, `destination`, `message_body`, `status`, `retry_count`, `next_retry_at`, `last_error`, `sent_at`, optional `outbox_event_id`) already support all `FR-22`/`FR-23`/`BR-NOT-01` requirements without schema or migration changes.
  2. **Accepted (Redis Streams over RabbitMQ in `ADR-002`):** Selected `redis:7-alpine` + zero-dependency RESP2 TCP `RedisStreamsNotificationBroker` behind `NOTIFICATION_EVENT_BROKER` (with `InMemoryNotificationBroker` fallback for unit tests) to keep Docker Compose and CI lightweight while providing durable consumer groups and crash recovery (`XREADGROUP ... 0` + `XACK`).
  3. **Fixed (Non-deterministic clock in `OutboxRelayService.consumeBrokerEvents`):** Initial refactor omitted passing `now` from `runWorkerCycle(now)` into `consumeBrokerEvents` / `observer.handle(message, now)`, causing `outbox-relay.service.spec.ts` worker-restart retry test to fail because `nextRetryAt` used wall-clock time instead of the test clock. Fixed by threading optional `now?: Date` through `NotificationEventObserver.handle` and `OutboxRelayService.consumeBrokerEvents`.
  4. **Fixed (TypeScript 6 enum-as-namespace & ESLint `no-control-regex` / `no-useless-assignment`):** `tsc` flagged `NotificationStatus.FAILED` as a type-namespace error (`TS2702`, fixed via `typeof NotificationStatus.FAILED`) and `eslint` flagged control-char regex in `NotificationTemplateEngine` (replaced with character-code sanitization) and redundant `delivered = false` assignment in `NotificationsService`.
  5. **Honest Local Verification Note:** All 50 unit/broker test files (292 tests, 85.31% line coverage on `NotificationsModule`), `db:validate`, `typecheck`, `lint`, and `build` passed locally. Running `test/notifications.e2e-spec.ts` against PostgreSQL 17 was attempted and failed at DB connection (`P1001: localhost:5433`) because Docker Desktop was not running on the local host; recorded honestly as blocked locally rather than claiming it passed.
- **Final Result:** 4 separate TDD/feature commits on `feat/notifications-module` (RED `d900496`, GREEN `64ab7c3`, REFACTOR `01af569`, WORKER/ADR/E2E `347f34e`); `db:validate`, `typecheck`, `lint`, `build`, and 50/50 unit & broker tests (292/292) passed.
- **Final Verdict:** Fixed.

---

### Prompt 12 — Swagger / OpenAPI Integration
<a id="prompt-12"></a>
<details>
<summary>Show Prompt 12 — Swagger / OpenAPI Integration</summary>

Implement complete OpenAPI 3.0 / Swagger documentation for the PayLink REST API for Shimaa on branch `feat/openapi-swagger` strictly according to the Student Brief (`Section 3.4` / `Section 5.1`), `docs/backend/API_STANDARDS.md`, `docs/testing/API_ENDPOINT_INVENTORY.md`, and live backend controllers/DTOs.
Requirements:
- Inspect `backend/package.json`, `backend/src/main.ts`, `backend/src/app.setup.ts`, all controllers, and all DTOs first; verify actual controller and endpoint counts from source code before implementing.
- Install a NestJS 12-compatible `@nestjs/swagger` and serve Swagger UI at `/api/docs` and OpenAPI JSON at `/api/docs-json` with Bearer JWT authentication, controller tags, operation descriptions, parameters, headers, request schemas, and wire-format response models.
- Annotate all live HTTP endpoints and DTOs without altering business logic, payment behavior, database schema, DTO validation rules, or existing API response contracts, and without documenting internal worker methods as HTTP routes.
- Generate `docs/openapi.json` programmatically from the live Swagger document with a reproducible script (`npm run docs:openapi`).
- Verify with unit and PostgreSQL E2E tests (route parity, UI, JSON validity, JWT security, schemas, snapshot parity, and zero regressions) and update official docs.

</details>

### Record 08 — Swagger / OpenAPI Integration, NestJS 12 Compatibility & Enum Example Alignment
- **Related Entry:** Prompt Log Entry 12 (`2026-12-17`, Shimaa).
- **Initial Prompt:** Prompt 12 — Swagger / OpenAPI Integration.
- **Actual Decisions & Fixes Made During Implementation:**
  1. **Accepted (Dedicated wire-format Swagger response models):** Existing response DTOs are TypeScript interfaces containing `bigint` and `Date` properties serialized at runtime by `ApiResponseInterceptor` into base-10 strings and ISO-8601 UTC strings wrapped in `{ success: true, data, meta? }`. Added `backend/src/common/swagger/api-envelope.dto.ts` and `response-models.dto.ts` so OpenAPI reflects exact wire-format payloads without altering any service return types or runtime contracts.
  2. **Accepted (Preserving 17-controller contract test):** `backend/test/api/unit/contract/api-routes-catalog.spec.ts` asserts exactly 17 `*.controller.ts` files. Mounting Swagger via `SwaggerModule.setup('api/docs', ...)` inside `app.setup.ts` exposes `/api/docs` and `/api/docs-json` without adding an 18th controller file or triggering `BearerAuthGuard` / `ApiResponseInterceptor`.
  3. **Fixed (5 Prisma enum example typos caught by TypeScript 6 `nest build`):** Initial `response-models.dto.ts` used `KycStatus.NOT_SUBMITTED`, `KycSubmissionStatus.PENDING_REVIEW`, `JournalTransactionType.WALLET_TOPUP_CARD`, and `BillerCancellationStatus.NOTIFIED`. Corrected to the actual Prisma schema enum members `KycStatus.UNVERIFIED`, `KycSubmissionStatus.PENDING`, `JournalTransactionType.TOP_UP_CARD`, and `BillerCancellationStatus.SENT`, and aligned `KycController` operation descriptions accordingly.
  4. **Accepted (Offline-safe deterministic snapshot generator):** Added `backend/src/common/swagger/generate-openapi.ts` (`npm run docs:openapi`) which creates the NestJS app without opening a DB connection and writes `docs/openapi.json` directly from `createSwaggerDocument(app)`.
- **Final Result:** Generated `docs/openapi.json` (OpenAPI `3.0.0`, 17 controllers, 78 HTTP operations across 65 paths, 104 component schemas, 0 broken `$ref` links). Verified `db:validate`, `typecheck`, `lint`, `build`, 66/66 unit test suites (335/335 tests), and 43/43 PostgreSQL 17 E2E suites (145/145 tests, including `test/openapi.e2e-spec.ts`) all passing.
- **Final Verdict:** Fixed.

---

### Prompt 13 — Reconciliation Event-Driven Broker Evolution
<a id="prompt-13"></a>
<details>
<summary>Show Prompt 13 — Reconciliation Event-Driven Broker Evolution</summary>

Evolve PayLink's `ReconciliationModule` for Shimaa on branch `feat/reconciliation-broker-evolution` to complete the Phase 2 event-driven architecture requirement using Redis Streams and a standalone worker without coupling Reconciliation to notification-specific business logic.
Requirements:
- Inspect Reconciliation's outbox publisher, event interfaces, consumer, service, module, Notifications' Redis Streams broker/worker, `docker-compose.yml`, and `ADR-002`; document the current flow, missing integration points, and target architecture in `agent-workplans/RECONCILIATION-BROKER/INSTRUCTIONS.md`.
- Reuse Redis Streams transport cleanly via a shared abstraction without coupling Reconciliation to Notifications; support durable publishing, real broker consumption, consumer groups, safe acknowledgement (`XACK` only after handling), duplicate event protection, retry/failure handling, worker restart recovery, and structured logging while preserving strict transactional outbox guarantees (never mark `PUBLISHED` before broker publish succeeds).
- Integrate `reconciliation-worker` into `docker-compose.yml` reusing the existing `redis` container without breaking `notification-worker` or introducing circular NestJS dependencies.
- Write unit and real PostgreSQL 17 + Redis 7 E2E tests covering publishing, broker failure, consumption, duplicate delivery, retries, worker restart recovery, outbox persistence, and end-to-end Redis flow; update `ADR-002`, `MODULE_CONTRACTS.md`, `MODULE_CATALOG.md`, `RECONCILIATION_MODULE_TDD_EVIDENCE.md`, and `docs/prompt-log.md`; verify with typecheck, lint, build, tests, and live Docker Compose smoke test.

</details>

### Record 09 — Reconciliation Redis Streams Broker, Shared Transport Abstraction & Standalone Worker
- **Related Entry:** Prompt Log Entry 13 (`2026-12-17`, Shimaa).
- **Initial Prompt:** Prompt 13 — Reconciliation Event-Driven Broker Evolution.
- **Actual Decisions & Fixes Made During Implementation:**
  1. **Accepted (Domain-agnostic `common/broker/redis-streams.client.ts`):** Extracted RESP2/TCP Redis Streams primitives (`PING`, `AUTH`, `XADD`, `XGROUP CREATE ... MKSTREAM`, `XREADGROUP`, `XAUTOCLAIM`, `XACK`) into `common/broker/redis-streams.client.ts` and refactored `RedisStreamsNotificationBroker` onto it. Both `NotificationsModule` and `ReconciliationModule` depend downward on `common/broker/` with zero cross-module coupling and isolated streams (`paylink:notifications:events` vs. `paylink:reconciliation:events`) and consumer groups (`paylink-notification-workers` vs. `paylink-reconciliation-workers`).
  2. **Fixed (Preventing post-commit dual-publish race in `ReconciliationService`):** Previously, `ReconciliationService.ingestAndReconcile` persisted `outbox_events (PENDING)` in `tx` and then invoked `eventPublisher.publish(event)` post-commit (which was a log-only stub). Wiring a live Redis publisher directly into that post-commit call would have raced with `ReconciliationOutboxRelayService` and risked publishing before marking `outbox_events` `PUBLISHED`. Preserved strict Transactional Outbox semantics: `ReconciliationService` commits `PENDING` rows atomically in `tx`, and `ReconciliationOutboxRelayService` is the single authoritative publisher marking rows `PUBLISHED` only after Redis `XADD` succeeds.
  3. **Accepted (Safe `XACK`, bounded retries, and `XAUTOCLAIM` crash recovery):** Left transient consumer failures unacknowledged in Redis PEL (`continueOnError` prevents head-of-line blocking) up to `RECONCILIATION_MAX_CONSUME_RETRIES` (default `3`) before dead-letter logging/acknowledgement, while immediately acknowledging non-retryable 4xx validation/conflict errors and malformed JSON frames. Added optional `XAUTOCLAIM` support in `RedisStreamsClient` alongside `XREADGROUP ... 0` so both restarted identical consumers and replacement consumers recover pending PEL entries.
  4. **Fixed (E2E isolation & CI compatibility):** Verified `.github/workflows/ci.yml` provisions PostgreSQL 17 without Redis; structured `test/reconciliation-broker.e2e-spec.ts` so PostgreSQL transactional outbox tests always run under `AppModule` with `InMemoryReconciliationBroker` override, while live Redis 7 Streams tests probe Redis reachability and enforce hard failure when `REQUIRE_LIVE_REDIS=true`. Fixed an accidental duplicate env replacement in `docker-compose.yml`'s `notification-worker` block before committing.
- **Final Result:** 4 clean TDD commits on `feat/reconciliation-broker-evolution` (RED `4d5a520`, GREEN `6afe6cd`, WORKER/COMPOSE `5a38e54`, E2E `9c54af6`, plus docs commit). Verified `db:validate`, `typecheck`, `lint`, `build`, 69/69 unit suites (348/348 tests, 88.38% line coverage across `common/broker` + `reconciliation`), 44/44 PostgreSQL 17 + live Redis 7 E2E suites (151/151 tests with `REQUIRE_LIVE_REDIS=true`), and a live 8-container Docker Compose smoke test confirming `paylink-reconciliation-worker-1` processed an inbound Redis event, persisted report `#35` in PostgreSQL, relayed & marked outbox events `#426`/`#427` `PUBLISHED`, and achieved `pending=0, lag=0` alongside a healthy `notification-worker`.
- **Final Verdict:** Fixed.

---

### Prompt 14 — Fix DEF-13 Refund and Dispute SMS Destinations
<a id="prompt-14"></a>
<details>
<summary>Show Prompt 14 — Fix DEF-13 Refund and Dispute SMS Destinations</summary>

Fix defect DEF-13 for Osama on branch `fix/refund-dispute-notification-phone` where `RefundsService` and `DisputesService` pass a numeric `userId` string as the SMS `destination` instead of the customer's registered phone number.
Requirements:
- Inspect `refunds.service.ts`, `disputes.service.ts`, `users.service.ts`, `notifications.service.ts`, relevant modules, and existing tests; verify user-to-payment/dispute relationships and phone storage/normalization; document plan in `agent-workplans/DEF-13/INSTRUCTIONS.md`.
- Resolve the real customer phone number via the appropriate approved cross-module service (`UsersService.findById`), never pass `userId` as an SMS destination, preserve refund and dispute business logic, avoid unnecessary module dependencies, handle missing or invalid phone numbers safely, avoid logging sensitive phone information, and never bypass `NotificationsModule` validation.
- Add regression unit and PostgreSQL E2E tests for successful refund SMS destination, successful dispute-rejection SMS destination, missing phone number, invalid phone number, and notification failure not reversing a committed financial transaction.
- Run unit tests, PostgreSQL E2E tests, typecheck, lint, and build.

</details>

### Record 10 — DEF-13 Phone Resolution, PII-Safe Logging & TypeScript 6 Mock Narrowing
- **Related Entry:** Prompt Log Entry 14 (`2026-12-17`, Osama).
- **Initial Prompt:** Prompt 14 — Fix DEF-13 Refund and Dispute SMS Destinations.
- **Actual Decisions & Fixes Made During Implementation:**
  1. **Accepted (Approved `UsersModule` / `UsersService.findById()` contract over raw `prisma.user` queries):** Importing `UsersModule` into `RefundsModule` and `DisputesModule` honors `docs/backend/MODULE_CONTRACTS.md` Rule 1, keeps the NestJS DI graph strictly acyclic (`app.module.spec.ts` verified), and avoids coupling `RefundsService` or `DisputesService` to `users` table internals or modifying `PaymentsService`.
  2. **Fixed (Preventing sensitive phone leakage in warning logs):** Reused `validateNotificationDestination(NotificationChannel.SMS, destination)` from `NotificationsModule` so destination validation is never bypassed or duplicated. Because `validateNotificationDestination` embeds the raw trimmed destination string inside its error message (`Invalid SMS phone destination: "..."`), logged only a static reason referencing `User#<id>` rather than the raw error string, verified via `Logger` spy assertions in unit tests.
  3. **Fixed (TypeScript 6 `vi.fn()` 0-arg tuple narrowing in unit tests):** Initial `vi.fn(async () => undefined)` mock inferred a 0-argument tuple, causing `tsc --noEmit` (`TS2493`) when inspecting `mock.calls[0]?.[0]`. Explicitly typed mock parameters `(payload: { destination: string }, tx?: unknown)` so `typecheck` passed with zero errors.
  4. **Accepted (Preserving `NotificationsModule` & `UsersService` boundaries):** Left `UsersService` registration phone validation and `SmsNotificationAdapter` mock debug logging untouched to stay strictly scoped to DEF-13, and documented them as remaining limitations in the PR handoff.
- **Final Result:** Verified `typecheck`, `lint`, `build`, 69/69 unit suites (356/356 tests), and real PostgreSQL 17 E2E suites (`payment-processing.e2e-spec.ts`, `notifications.e2e-spec.ts`, `core-integration.e2e-spec.ts` — 18/18 tests) all passing.
- **Final Verdict:** Fixed.

---

### Prompt 15 — ElectroCo API v2 Change Request
<a id="prompt-15"></a>
<details>
<summary>Show Prompt 15 — ElectroCo API v2 Change Request</summary>

Implement the Phase 2 ElectroCo API v2 Change Request (Student Brief §2.4 & Phase 2 Deliverable #5, `NFR-MOD-01`) for Ahmed on branch `feat/electroco-v2` as a strictly isolated integration-layer change without modifying any core business module (`PaymentsModule`, `WalletsModule`, `LedgerModule`, `FeesModule`, `BillInquiriesModule`, AquaCo/TopUpNet/NetCo adapters, or supporting modules).
Requirements:
- Inspect `electroco.adapter.ts`, `biller-adapters.spec.ts`, `mock-billers/electroco/server.mjs`, `env.validation.ts`, `biller-mock-servers.e2e-spec.ts`, and `docker-compose.yml`; create `agent-workplans/ELECTROCO-V2/INSTRUCTIONS.md` (kept out of the PR) documenting exact v1 vs v2 differences and source-of-truth distinctions.
- Implement v2 renamed request/response fields, exact EGP ↔ integer piaster conversion without IEEE 754 floats (rejecting fractional piasters and non-integers), HMAC-SHA256 request signing (`X-ElectroCo-Timestamp`, `X-ElectroCo-Signature`, `ELECTROCO_SIGNING_SECRET`, constant-time verification, timestamp skew validation, rejecting missing/invalid/expired signatures, never logging secrets), and preserve timeout & 5xx error normalization.
- Follow strict RED → GREEN → REFACTOR TDD commits, verify unit + live PostgreSQL 17 E2E + typecheck + lint + build, prove isolation via `git diff --stat main`, and update documentation and TDD evidence.

</details>

### Record 11 — ElectroCo API v2 Integration Isolation, Exact BigInt Piaster Conversion & HMAC Verification
- **Related Entry:** Prompt Log Entry 15 (`2026-12-17`, Ahmed).
- **Initial Prompt:** Prompt 15 — ElectroCo API v2 Change Request.
- **Actual Decisions & Fixes Made During Implementation:**
  1. **Flagged Missing Standalone Brief PDF & Formally Resolved `OQ-03` / `DEC-16`:** Pre-implementation inspection confirmed only the team's Phase 1 package (`docs/PayLink-Requirement.pdf`) was in the repository and `OQ-03` / `DEC-16` left exact wire field names and signing headers open. Distinguished explicit requirements (field renaming, integer piaster conversion, request signing, `NFR-MOD-01` isolation) from adopted Phase 2 technical decisions (`/v2/*` routes, snake_case v2 payload fields, HMAC-SHA256 over `${ts}.${METHOD}.${pathAndQuery}.${rawBody}` with `X-ElectroCo-Timestamp`, `X-ElectroCo-Signature`, `ELECTROCO_SIGNING_SECRET`, and ±300s skew check).
  2. **Accepted (Exact `BigInt` Piaster Arithmetic — Zero Floating-Point Drift):** Implemented `egpToPositivePiasters` and `piastersToEgp` using strict regex + `BigInt` integer arithmetic (zero IEEE 754 floats), explicitly verifying classic float traps (`"19.99"` → `1999`, `"0.29"` → `29`) and rejecting fractional-piaster strings (`"350.125"`, `"0.001"`) before making any HTTP call.
  3. **Fixed (E2E Prisma Relation Names & Real `FR-19` Velocity Protection):** Initial E2E assertion draft referenced `feeAmount` / `entries` / `side` instead of the actual Prisma schema fields `serviceFee` / `ledgerEntries` / `entrySide`, and added 2 payments to the shared `customerToken` account which legitimately tripped PayLink's real 5-payments-in-60s velocity freeze (`FR-19`) on the subsequent AquaCo test. Corrected Prisma assertions to match `schema.prisma` and provisioned a dedicated funded `electroV2CustomerToken` account in `biller-mock-servers.e2e-spec.ts`.
  4. **Fixed (Docker Volume DevDependencies Sync & Rebase onto Latest `main` `9bd599c`):** Synced `paylink_backend_node_modules` with `-e NODE_ENV=development` (`npm ci --include=dev && npm run db:generate`), verified full 44-suite PostgreSQL 17 E2E and rebuilt `paylink-mock-electroco:latest` image + live v2 HMAC smoke test, and rebased cleanly onto latest `main` (`9bd599c`, PR #55) to keep `docs/prompt-log.md` conflict-free.
- **Final Result:** Strict TDD commit sequence on `feat/electroco-v2` (RED `5b618c0`, GREEN `359ea44`, REFACTOR `37ac000`, plus docs commit). Verified `db:validate`, `typecheck`, `lint`, `build`, full unit test suite, full PostgreSQL 17 E2E suite, `docker compose config --quiet`, rebuilt `paylink-mock-electroco:latest` image + live v2 HMAC smoke test, and `git diff --stat main` confirming zero modifications outside the ElectroCo integration layer, config, tests, and docs.
- **Final Verdict:** Fixed.

---

### Prompt 16 — Phase 2 Architecture Deliverables (ADRs, Quality Analysis, Catalog & API Inventory)
<a id="prompt-16"></a>
<details>
<summary>Show Prompt 16 — Phase 2 Architecture Deliverables (ADRs, Quality Analysis, Catalog & API Inventory)</summary>

Complete the Phase 2 architecture documentation deliverables for Ahmed on branch `docs/phase2-architecture-deliverables` strictly grounded in the actual codebase on `main` (`9c8197f`):
- Inspect `docs/design/architecture.md`, `docs/design/class_diagram.md`, `docs/backend/MODULE_CONTRACTS.md`, `docs/backend/MODULE_CATALOG.md`, `docs/adr/ADR-002-notification-broker-and-outbox-worker.md`, `backend/prisma/schema.prisma`, applied migrations, `docs/openapi.json`, and the actual implementation of Wallet, Ledger, Payments, Audit, Notifications, and Reconciliation; record findings in `agent-workplans/ARCHITECTURE-DOCUMENTATION/INSTRUCTIONS.md` (kept out of PR).
- Author `docs/adr/ADR-001-architecture-style.md` and `docs/adr/ADR-003-data-ownership-and-ledger.md` comparing ≥2 realistic options with trade-offs and honest dependency/ownership boundaries.
- Author a ~1-page `docs/QUALITY_ANALYSIS.md` covering Performance, Availability, and Modifiability while explicitly distinguishing measured evidence from design expectations.
- Review and align `docs/adr/ADR-002-notification-broker-and-outbox-worker.md`, `docs/backend/MODULE_CATALOG.md`, and `docs/testing/API_ENDPOINT_INVENTORY.md` with Promotions, Notifications, Reconciliation broker integration, ElectroCo v2, and exact `docs/openapi.json` endpoint counts.

</details>

### Record 12 — Ground-Truth Architecture Audit, Honest Data Boundaries & OpenAPI Documentation Parity
- **Related Entry:** Prompt Log Entry 16 (`2026-12-17`, Ahmed).
- **Initial Prompt:** Prompt 16 — Phase 2 Architecture Deliverables (ADRs, Quality Analysis, Catalog & API Inventory).
- **Actual Decisions & Fixes Made During Implementation:**
  1. **Audited Actual Module Imports & Worker Bootstraps (No Fictional Independence):** Verified all `*.module.ts` files and both worker entrypoints (`notifications.worker.ts`, `reconciliation.worker.ts`). Explicitly documented in `ADR-001` and `ADR-002` that there are **17 bounded domain modules** (not 16), that only `AuditModule` and `NotificationsModule` are pure leaf modules, that `ReconciliationModule` directly imports `PaymentsModule` and `BillersModule`, and that both workers currently boot `AppModule` against the shared PostgreSQL database rather than operating as database-isolated microservices.
  2. **Audited Exact Prisma Model Accesses for `ADR-003`:** Ran static inspection across `backend/src/modules/` to distinguish strict centralized write ownership (`LedgerService` for `journal_transactions`/`ledger_entries`, `AuditService` for `audit_logs`) from documented read-only cross-table queries (`PaymentsService` → `wallets`, `FraudModule` → `payments`, `WalletsService` → `ledger_entries`, `LedgerService` → `payments`, `RefundsService` → `dispute_tickets`) and initial wallet/ledger bootstrap in `UsersService`.
  3. **Honest Measurement vs. Target Separation in `docs/QUALITY_ANALYSIS.md`:** Inspected `backend/test/performance/jmeter/reports/` (contains only `.gitkeep`), so `QUALITY_ANALYSIS.md` explicitly labels `NFR-PERF-01` (100 req/s, p95 ≤ 200 ms) as a prepared but **not yet executed/recorded** benchmark and refuses to fabricate an uptime SLA percentage, while citing actual executed evidence (70/70 unit suites, 44/44 PostgreSQL 17 E2E suites, and ElectroCo API v2 `git diff --stat` isolation proof).
  4. **Cleaned Stale Phase-1 Drift in `MODULE_CATALOG.md` & `API_ENDPOINT_INVENTORY.md`:** Fixed outdated `"Ready for Sprint"` rows for `wallets`/`ledger`/`fees`, removed stale Phase-1 notes claiming `AuditService.record`, `FeesModule`, and payment gateways were unimplemented stubs, corrected module count (`17` bounded domain modules), and reconciled exact counts programmatically against `docs/openapi.json` (17 controllers, 65 paths, 78 operations, 104 schemas).
- **Final Result:** 3 cross-referenced ADRs (`ADR-001`, `ADR-002`, `ADR-003`), concise one-page `docs/QUALITY_ANALYSIS.md`, synchronized `MODULE_CATALOG.md` & `API_ENDPOINT_INVENTORY.md`, verified against `app.module.spec.ts`, `swagger.config.spec.ts`, `api-routes-catalog.spec.ts`, and `git diff --check main` with zero runtime code modified.
- **Final Verdict:** Fixed.

---

### Prompt 17 — Phase 2 CI/CD, Docker Deployment, Health Checks & Rollback
<a id="prompt-17"></a>
<details>
<summary>Show Prompt 17 — Phase 2 CI/CD, Docker Deployment, Health Checks & Rollback</summary>

Complete Osama's Phase 2 CI/CD, Docker deployment, health verification, migration startup, rollback runbook, automated upgrade/rollback tooling, teammate verification guide, and root `README.md` quickstart on branch `feat/phase2-ci-cd-deployment` strictly grounded in the Student Brief and actual repository:
- Inspect `.github/workflows/ci.yml`, `backend/Dockerfile`, `docker-compose.yml`, `backend/package.json`, `backend/src/main.ts`, `backend/src/app.setup.ts`, `GET /health/db`, `backend/prisma7.config.ts`, `.env.example`, and `README.md`.
- Enforce the official `>= 70%` line coverage requirement in Vitest and GitHub Actions without manipulating exclusions, publish readable coverage summaries/artifacts, add Redis 7 + `REQUIRE_LIVE_REDIS=true` to CI E2E, and build all backend + mock biller Docker images.
- Add a safe one-shot `migrate` service (`prisma migrate deploy`, never `prisma migrate reset` or `docker compose down -v`), upgrade Compose health checks (`GET /health/db` + worker checks), and implement an honest local CD workflow (`.github/workflows/deploy-local.yml`) plus cross-platform deploy/health/rollback/8-scenario verification scripts with automated unit/static tests.
- Rewrite `README.md` with a two-command quickstart, write `docs/DEPLOYMENT_ROLLBACK.md` (with strict financial immutability & migration compatibility rules), create `docs/testing/TEAMMATE_DOCKER_VERIFICATION_GUIDE.md`, and honestly separate locally executed checks from Docker-dependent checks awaiting teammate verification due to a local Docker Desktop BuildKit/bbolt panic.

</details>

### Record 13 — Coverage Enforcement, Compose Migration Ordering, Non-Destructive Rollback & Honest Docker Blocker Reporting
- **Related Entry:** Prompt Log Entry 17 (`2026-12-17`, Osama).
- **Initial Prompt:** Prompt 17 — Phase 2 CI/CD, Docker Deployment, Health Checks & Rollback.
- **Actual Decisions, Fixes & Critiques Made During Implementation:**
  1. **Accepted (Honest Coverage Scope Without Exclusion Manipulation):** Baseline V8 coverage on `main` (`92c3221`) already measured **74.39% lines** across all `src/**/*.ts` (excluding only `*.spec.ts` and `src/generated/**`) and **74.51% lines** across `src/modules/**/*.ts`. Enforced `thresholds: { lines: 70 }` natively in `backend/vitest.config.ts` and added `scripts/coverage-summary.mjs` to report both scopes to `$GITHUB_STEP_SUMMARY` and upload `backend/coverage` artifacts.
  2. **Fixed (Silent Redis E2E Skip & Unbounded E2E Parallelism):** Inspection of `test/reconciliation-broker.e2e-spec.ts` revealed live Redis Streams tests silently skipped when `REDIS_URL` was unreachable and `REQUIRE_LIVE_REDIS` was unset, and `vitest.config.e2e.ts` spawned unbounded parallel workers that could exhaust PostgreSQL `max_connections`. Added `redis:7-alpine` + `REQUIRE_LIVE_REDIS: "true"` to `.github/workflows/ci.yml` and configured `testTimeout: 30_000`, `hookTimeout: 30_000`, `maxWorkers: 2` in `backend/vitest.config.e2e.ts`.
  3. **Fixed (Removed Destructive `down -v` & Hardened Container Shutdown / Recreate):** Replaced an initial ephemeral CI teardown `docker compose down -v` in `.github/workflows/deploy-local.yml` with non-destructive `docker compose down` (enforced via static test in `scripts/devops-scripts.test.mjs`), added `init: true` and `stop_grace_period: 5s` to all Node services in `docker-compose.yml`, and updated `scripts/deploy-local.mjs` to run `docker compose build` and clear exited `migrate` before `docker compose up -d --no-build` to avoid Compose v5 in-place `migrate` recreate conflicts.
  4. **Fixed (`.env` Secret Validation vs. Dry-Run Compatibility):** Initial `verify-upgrade-rollback.mjs --dry-run` failed against an older Phase 1 `.env` missing Phase 2 secrets; updated `--dry-run` to validate `.env.example` (unless `--env-file` is passed) while keeping strict secret-length validation on live deploys without ever echoing raw secret values.
  5. **Honest Blocker Handling (Local Docker Desktop BuildKit/bbolt Panic):** Initial clean `v1-smoke` 9-service boot (`migrate` applying all 4 migrations + all 8 services healthy + live `/health/db`, `/api/docs-json`, mock `/health`, user registration, and restart check) passed before local Docker Desktop suffered a persistent BuildKit/bbolt daemon panic. Rather than claiming unexecuted upgrade/rollback/E2E runs, built `scripts/verify-upgrade-rollback.mjs` (all 8 scenarios), `scripts/devops-scripts.test.mjs` (11 unit/static tests), and `docs/testing/TEAMMATE_DOCKER_VERIFICATION_GUIDE.md`, and marked Docker-dependent verification explicitly as `PENDING EXTERNAL VERIFICATION`.
- **Final Result:** Verified locally with exit `0`: `db:validate`, `lint`, `typecheck`, `build`, `test:cov` (70/70 unit files, 371/371 tests, 74.39% full / 74.51% domain lines), `scripts/coverage-summary.mjs`, `node --test scripts/devops-scripts.test.mjs` (11/11), and `scripts/verify-upgrade-rollback.mjs --dry-run`. Docker-dependent E2E, upgrade, rollback, and auto-recovery execution prepared for teammates and GitHub Actions.
- **Final Verdict:** Fixed.

---

### Prompt 18 — Fix GitHub Actions Post-Upgrade Verification Failure
<a id="prompt-18"></a>
<details>
<summary>Show Prompt 18 — Fix GitHub Actions Post-Upgrade Verification Failure</summary>

Diagnose and fix `[verify] FAILED: fetch failed` observed in GitHub Actions deployment verification during the post-upgrade persisted-customer check:
- Inspect `scripts/verify-upgrade-rollback.mjs`, `scripts/deploy-local.mjs`, `scripts/health-check.mjs`, and `.github/workflows/deploy-local.yml`.
- Identify the failing API request, improve error diagnostics (HTTP method, target URL without credentials, verification phase, original error message, `error.cause.code`), add a bounded post-upgrade readiness check, retry only transient network errors with bounded count/timeout, never retry assertion or HTTP status failures, and preserve exact persisted-customer identity/wallet assertions.
- Add regression tests for temporary connection refusal, readiness-delay recovery, permanent connection failure, incorrect customer response, and live persistence across server restart; update documentation and create focused commits without claiming GitHub Actions passed until a new workflow run confirms it.

</details>

### Record 14 — Post-Upgrade `fetch failed` Root Cause (Stale Undici Keep-Alive Socket & Readiness), Bounded Retries & Regression Tests
- **Related Entry:** Prompt Log Entry 18 (`2026-12-17`, Osama).
- **Initial Prompt:** Prompt 18 — Fix GitHub Actions Post-Upgrade Verification Failure.
- **Actual Decisions & Fixes Made During Implementation:**
  1. **Root Cause Identified:** In `scripts/verify-upgrade-rollback.mjs`, `Baseline v1` opened pooled HTTP/1.1 Keep-Alive sockets via Node 26 `undici` `fetch()` to `http://127.0.0.1:13000`. During Scenario 6 (`Upgrade`), `spawnSync('node', ['deploy-local.mjs', ...])` blocked the parent event loop while recreating the `app` container; immediately after `spawnSync` returned, `POST /api/v1/auth/login` attempted to reuse the stale/closed socket (or hit a brief port-rebind readiness window) without `Connection: close`, without a parent-process `/health/db` readiness probe, and without transient retries, throwing an opaque `TypeError: fetch failed`.
  2. **Fixed (Socket Isolation, Bounded Readiness & Transient-Only Retries):** Created `scripts/lib/verify-client.mjs` with `Connection: close` on every request, `waitForApiReady` (`GET /health/db` expecting HTTP `200 { status: "ok", database: "up" }`), `apiRequestWithRetry` (retrying only `ECONNREFUSED`/`ECONNRESET`/`UND_ERR_SOCKET`/timeout errors; returning HTTP 4xx/5xx immediately with zero retries), credential-safe diagnostic formatting (phase, method, sanitized URL, original message, `cause.code`), and strict persisted-customer identity + wallet equality checks (`customerId`, `phoneNumber`, `email`, `fullName`, `walletId`, `currency`, `availableBalance`, `heldBalance`). Also added `Connection: close` + `cause.code` diagnostics to `scripts/health-check.mjs` and pre-teardown `docker compose ps -a` / `app` log capture in `scripts/verify-upgrade-rollback.mjs`.
  3. **Added Strict RED → GREEN Regression Tests:** Added `scripts/verify-client.test.mjs` (8 tests across 6 suites, including a live local `node:http` server shutdown/restart + 503 warmup persistence test) and wired it into both `.github/workflows/ci.yml` and `.github/workflows/deploy-local.yml`.
- **Final Result:** Verified locally (`19/19` DevOps & verify-client tests, `--dry-run`, `docker compose config --quiet`, and backend static/unit/coverage suite). New GitHub Actions run pending push.
- **Final Verdict:** Fixed.