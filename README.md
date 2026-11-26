# PayLink

**Digital wallet and utility bill-payment backend**

PayLink is a team software project for a backend service that will let customers
pay utility bills using a digital wallet. The project is designed around
reliable payment processing, accurate financial records, and integrations with
external billers.

> [!IMPORTANT]
> **Implementation status:** The current backend is a NestJS starter
> application. Its only API route is `GET /`, which returns `Hello World!`.
> Wallets, bill payments, authentication, and database access are not
> implemented yet. The feature descriptions below explain the approved project
> design; they are not features you can use in the current application.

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
| Current backend | Node.js 26, NestJS 12, JavaScript ES modules |
| Planned data store | PostgreSQL; the current backend is not connected to it |
| Local development | npm scripts in `backend/` |
| Container setup | Docker Compose starts the backend and PostgreSQL |
| Current API | `GET /` returns the plain-text response `Hello World!` |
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
| `npm run build` | Compile the backend to `dist/` |
| `npm run start:prod` | Start the compiled backend |
| `npm run lint` | Lint backend source and tests |
| `npm test -- --runInBand` | Run unit tests in one process, as CI does |
| `npm run test:e2e` | Run end-to-end tests |
| `npm run test:cov` | Run tests and generate coverage |

Before opening a pull request, run the build, linter, and relevant tests:

```powershell
npm run build
npm run lint
npm test -- --runInBand
npm run test:e2e
```

The GitHub Actions workflow runs the build, lint, and unit tests on pushes and
pull requests targeting `main`. End-to-end tests are available as a local
command but are not currently part of that workflow.

## How the backend currently works

The active application lives in `backend/`:

1. `backend/src/main.js` creates the NestJS application and starts the HTTP
   server.
2. `backend/src/app.module.js` registers the application controller and
   service.
3. `backend/src/app.controller.js` handles `GET /`.
4. `backend/src/app.service.js` returns the current `Hello World!` response.

There are no wallet, payment, authentication, or database modules in the
current backend yet. The architecture and requirements documents describe the
intended design as the team builds those capabilities.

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
- [Class diagrams](docs/design/class_diagram.md) and
  [updated class diagram](docs/design/class_diagram_v02.md).
- [Bill-payment sequence](docs/design/pay_bill_sequence_diagram.md) and
  [refund sequence](docs/design/refund_sequence_diagram.md).
- [Design documents](docs/design/) — all system diagrams and design notes.
- [Prompt log](docs/prompt-log.md) — project AI prompts and evaluations.
