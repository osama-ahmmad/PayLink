# PayLink

**Digital wallet and utility bill-payment backend**

PayLink is a team software project for a backend service that will let customers
pay utility bills using a digital wallet. The project is designed around
reliable payment processing, accurate financial records, and integrations with
external billers.

> [!IMPORTANT]
> **Implementation status:** The backend foundation is complete and ready for parallel
> Core Module development on NestJS 12, TypeScript (ESM), and Prisma 7 with PostgreSQL 17.
> The finalized 25-table Prisma schema, initial PostgreSQL migration, shared validation/error/transaction
> contracts, 16 organized domain modules (4 ownership groups + supporting), and Postman Native Git
> collections are in place. Two HTTP endpoints are currently live (`GET /` and `GET /health/db`), while all new business endpoints mount under `/api/v1` with standard success/error envelopes;
> see [docs/backend/TEAM_START_GUIDE.md](docs/backend/TEAM_START_GUIDE.md) and [docs/backend/API_STANDARDS.md](docs/backend/API_STANDARDS.md) to begin implementing your assigned module.

## Contents

- [Project at a glance](#project-at-a-glance)
- [How the designed system works](#how-the-designed-system-works)
- [Get started](#get-started)
- [Run with Docker Compose](#run-with-docker-compose)
- [Development and testing](#development-and-testing)
- [How the backend currently works](#how-the-backend-currently-works)
- [Repository map](#repository-map)
- [Team workflow](#team-workflow)
- [Project documentation](#project-documentation)

## Project at a glance

| Area | Details |
|---|---|
| Product | Backend API for digital wallets and utility bill payments |
| Current backend | Node.js 26, NestJS 12, TypeScript (ESM), Vitest 5 |
| Data store | PostgreSQL 17 via Prisma 7 (`@prisma/adapter-pg`); live probe at `GET /health/db` |
| Local development | npm scripts in `backend/` |
| Container setup | Docker Compose starts the backend (`:3000`) and PostgreSQL 17 (`:5433`) |
| Current API | `GET /` (`Hello World!`) and `GET /health/db` (`{ status, database }`) |
| Client applications | Mobile, agent, and admin user interfaces are outside the current backend project scope |

### Designed user roles

The requirements describe four main human roles. These workflows are planned;
they are not available through the current API.

| Role | Intended responsibilities |
|---|---|
| Customer | Register, manage a wallet, top up funds, inquire about and pay bills, view payment history, and request a refund |
| Agent | Assist customers with bill payments and accept cash for wallet top-ups |
| Support employee | Review account verification, investigate payment issues, search payment history, and approve eligible refunds |
| Administrator | Manage billers, service information, fees, promotions, and operational settings |

## How the designed system works

The following describes the target payment workflow in the requirements and
design documents—not implemented application behavior.

1. A customer or agent selects a biller and submits the details needed to
   inquire about a bill.
2. PayLink is intended to validate the request, retrieve the bill amount, and
   calculate the applicable service fee.
3. When payment is requested, the system is intended to validate the wallet
   balance and payment limits, prevent duplicate requests with an idempotency
   key, and place the total amount on hold.
4. PayLink sends the payment to the selected biller adapter. A confirmed
   payment is finalized in the ledger and marked complete.
5. If the biller rejects the payment, the held funds are intended to be
   released. If the biller times out, the payment becomes `Unknown` and funds
   remain held until a callback or reconciliation can confirm its outcome.
6. Payment events are intended to be auditable and to trigger customer
   notifications. Support can investigate exceptions and handle eligible
   refund requests.

The wider planned scope includes wallet top-ups, biller catalog management,
fee and agent commission calculation, fraud and transaction limits, refunds,
notifications, and daily settlement reconciliation. See the [requirements
document](docs/requirements.md) for acceptance criteria and priorities.

## Get started

### Prerequisites

- Git
- Node.js `26.13.1` and npm (the version used by CI)
- Docker Desktop with Docker Compose, if you want to run the container setup

### Install and run the backend

Clone the team's repository, open a terminal at the repository root, then run:

```powershell
Set-Location backend
npm ci
npm run start:dev
```

`npm ci` installs the exact dependency versions recorded in
`backend/package-lock.json`. The development server watches for code changes
and listens on port `3000` by default.

Open [http://localhost:3000/](http://localhost:3000/) to check the current
endpoint. It should return:

```text
Hello World!
```

To stop the development server, press `Ctrl+C` in its terminal.

## Run with Docker Compose

Docker Compose starts two services:

- `app`: the NestJS backend, exposed on `localhost:3000` by default.
- `db`: PostgreSQL 17, exposed on `localhost:5433` by default.

The current backend does not connect to the database; the database service is
provided for the project setup as it develops.

From the repository root, create a local `.env` file:

```powershell
Copy-Item .env.example .env
```

On macOS or Linux, use `cp .env.example .env` instead. Set
`POSTGRES_PASSWORD` in `.env` to a local development password, then start the
services from the repository root:

```powershell
docker compose up --build
```

To stop the services:

```powershell
docker compose down
```

The PostgreSQL data volume is retained when the services stop. The `.env` file
is ignored by Git; do not commit local environment files or credentials.

### Docker Compose environment variables

| Variable | Default | Purpose |
|---|---:|---|
| `APP_PORT` | `3000` | Host port for the API; the application listens on port `3000` inside its container |
| `POSTGRES_HOST_PORT` | `5433` | Host port mapped to PostgreSQL's container port `5432` |
| `POSTGRES_DB` | `paylink` | PostgreSQL database name |
| `POSTGRES_USER` | `paylink_user` | PostgreSQL username |
| `POSTGRES_PASSWORD` | Required | PostgreSQL password; set this in your local `.env` file |

For local development without Docker, the backend reads `PORT` and defaults to
`3000`. `APP_PORT` is the Compose host-port setting; it does not change the
backend's internal listening port.

## Development and testing

Run these commands from the `backend` directory:

| Command | Description |
|---|---|
| `npm run start` | Start the backend |
| `npm run start:dev` | Start the backend in watch mode |
| `npm run typecheck` | Run TypeScript type checking (`tsc --noEmit`) |
| `npm run build` | Generate Prisma Client and compile backend to `dist/` |
| `npm run start:prod` | Start the compiled backend |
| `npm run lint` | Lint backend source and tests |
| `npm test` | Run Vitest unit tests |
| `npm run test:e2e` | Run end-to-end tests against PostgreSQL |
| `npm run test:cov` | Run unit tests with coverage |
| `npm run db:validate` | Validate `prisma/schema.prisma` |
| `npm run db:generate` | Generate Prisma Client into `src/generated/prisma/` |

Before opening a pull request, run the database validation, typecheck, build, linter, and tests:

```powershell
npm run db:validate
npm run typecheck
npm run build
npm run lint
npm test
npm run test:e2e
```

The GitHub Actions workflow runs Prisma generation/validation, typecheck, build, lint,
unit tests, E2E tests against PostgreSQL 17, and Docker build verification.

## How the backend currently works

The active application lives in `backend/`:

1. `backend/src/main.ts` creates the NestJS application, enables shutdown hooks, registers `SafeHttpExceptionFilter`, and listens on `PORT` (`3000` by default).
2. `backend/src/app.module.ts` registers shared infrastructure (`ConfigModule`, `PrismaModule`, `HealthModule`) and 17 domain modules organized under `backend/src/modules/` into four team ownership groups plus a supporting cross-cutting group:
   - `identity-administration/` (**Shimaa**): `auth`, `users`, `kyc`, `limits`
   - `biller-management/` (**Ahmed**): `billers`, `bill-inquiries`
   - `wallet-financial/` (**Mohammed**): `wallets`, `ledger`, `fees`, `reconciliation` *(provisional)*
   - `payment-processing/` (**Osama**): `payments`, `refunds`, `disputes`
   - `supporting/` *(ownership pending)*: `audit`, `fraud`, `notifications`, `promotions`
3. `backend/src/app.controller.ts` handles `GET /` (`Hello World!`).
4. `backend/src/health/health.controller.ts` handles `GET /health/db` (executes `SELECT 1` via `PrismaService`).
5. `backend/prisma/schema.prisma` and `backend/prisma/migrations/` define and deploy the finalized 25-table data model (29 enums, 39 FKs, 11 domain `CHECK` constraints).
6. `backend/postman/` and `backend/.postman/` contain Postman Native Git v3 collections organized by system health and the four team ownership groups.

## Repository map

```text
PayLink/
├── .github/
│   ├── workflows/ci.yml          # Build, lint, and unit-test workflow
│   └── PULL_REQUEST_TEMPLATE.md  # Pull request checklist
├── backend/
│   ├── src/                      # Active NestJS application and unit tests
│   ├── test/                     # End-to-end tests
│   ├── Dockerfile                # Backend container image
│   └── package.json              # Backend scripts and dependencies
├── docs/
│   ├── adr/                      # Reserved for architecture decisions
│   ├── design/                   # Architecture and domain diagrams
│   ├── prompt-log.md             # AI prompt and evaluation log
│   └── requirements.md           # Scope, use cases, and acceptance criteria
├── src/                          # Reserved for project source
├── tests/                        # Reserved for project tests
├── .env.example                  # Docker Compose environment template
├── docker-compose.yml            # Backend and PostgreSQL services
└── README.md
```

## Team workflow

1. Sync with `main` and create a branch for one issue or focused change.
2. Make backend changes in `backend/src/`; add or update unit tests alongside
   the code, and end-to-end tests in `backend/test/` when appropriate.
3. Update the requirements or design documentation when the intended behavior
   changes.
4. Run the relevant checks from the `backend/` directory.
5. Open a pull request linked to the issue, complete the
   [pull request template](.github/PULL_REQUEST_TEMPLATE.md), and request a
   teammate review.

Keep changes focused, avoid committing `.env` files, and make sure pull request
descriptions explain what changed and how it was verified.

## Project documentation

- [Requirements and use cases](docs/requirements.md) — project scope, user
  roles, priorities, and acceptance criteria.
- [Architecture overview](docs/design/architecture.md) — target system layers
  and integrations.
- [Use-case diagram](docs/design/use_case.md) — actors and system interactions.
- [Payment state machine](docs/design/payment-state-machine.md) — intended
  payment lifecycle.
- [Database ERD](docs/design/paylink-erd.md) — planned data model.
- [Class diagram](docs/design/class_diagram.md).
- [Bill-payment sequence](docs/design/pay_bill_sequence_diagram.md) and
  [refund sequence](docs/design/refund_sequence_diagram.md).
- [Design documents](docs/design/) — all system diagrams and design notes.
- [Database design](docs/database/DATABASE_DESIGN.md), [data dictionary](docs/database/DATA_DICTIONARY.md), and [decision register](docs/database/DECISION_REGISTER.md) — reconciled 25-table schema, referential actions, and open sign-offs.
- [Team start guide](docs/backend/TEAM_START_GUIDE.md), [API standards](docs/backend/API_STANDARDS.md), [module contracts](docs/backend/MODULE_CONTRACTS.md), [backend architecture](docs/backend/BACKEND_ARCHITECTURE.md), [module catalog](docs/backend/MODULE_CATALOG.md), and [dependency map](docs/backend/MODULE_DEPENDENCY_MAP.md) — module boundaries, shared contracts, ownership matrix, and sprint start guides.
- [API endpoint inventory](docs/testing/API_ENDPOINT_INVENTORY.md), [Postman Native Git setup](docs/testing/POSTMAN_SETUP.md), and [bug report template](docs/testing/BUG_REPORT_TEMPLATE.md) — API testing workflow on Postman Free + GitHub.
- [Prompt log](docs/prompt-log.md) — project AI prompts and evaluations.
