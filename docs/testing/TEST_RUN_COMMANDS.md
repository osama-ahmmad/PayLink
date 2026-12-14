# PayLink — Complete Test Execution Reference (One-File Cheat Sheet)

All commands to run **Static Checks**, **Database Testing**, **API Testing**, **Performance Testing (k6 + Apache JMeter)**, and **Full Regression Suites** from one place.

> **Important:** Run all `npm run ...` commands from **`backend/`** (`cd backend`), and all `docker compose ...` commands from the **repository root** (`PayLink`).

---

## 0. Start Services (Required for E2E & Performance Only)

| What you want to run | Required services | Command (from repo root `PayLink`) |
|---|---|---|
| Any **Unit** suite (`test:db:unit`, `test:api:unit`, `test:perf:unit`, `npm test`) | **None** (runs offline) | — |
| **Database E2E** (`test:db:e2e`) or **API E2E** (`test:api:e2e`) | **PostgreSQL** only | `docker compose up -d db` |
| **Performance (k6 / JMeter)** or **Postman** | **PostgreSQL + PayLink Server** (`:3000`) | `docker compose up -d --build` *(or `docker compose up -d db` + `cd backend && npm run start:prod`)* |

Deploy database migrations before first E2E / server run:
```cmd
cd backend
npm run db:migrate:deploy
```

---

## 1. Static Validation, Build & Lint (from `backend/`)

```cmd
npm run db:validate      :: Validate Prisma schema
npm run db:generate      :: Regenerate Prisma Client
npm run typecheck        :: TypeScript strict check (0 errors)
npm run build            :: Compile NestJS backend into dist/
npm run lint             :: ESLint across src/**/*.ts and test/**/*.ts
```

---

## 2. Database Testing (`backend/test/database/`)

### Run All Database Suites (from `backend/`)
```cmd
npm run test:db:unit     :: 6 unit suites (20 tests) — NO PostgreSQL needed, live steps
npm run test:db:e2e      :: 15 E2E suites (31 tests) — requires PostgreSQL, live steps
npm run test:db          :: Runs test:db:unit + test:db:e2e
```

### Run Individual Database E2E Suite Folders (from `backend/`)
```cmd
npx vitest run test/database/e2e/schema-metadata --config ./vitest.config.e2e.ts --reporter=verbose --disable-console-intercept=true --no-file-parallelism
npx vitest run test/database/e2e/check-constraints --config ./vitest.config.e2e.ts --reporter=verbose --disable-console-intercept=true --no-file-parallelism
npx vitest run test/database/e2e/referential-and-uniqueness --config ./vitest.config.e2e.ts --reporter=verbose --disable-console-intercept=true --no-file-parallelism
npx vitest run test/database/e2e/immutability-triggers --config ./vitest.config.e2e.ts --reporter=verbose --disable-console-intercept=true --no-file-parallelism
npx vitest run test/database/e2e/acid-and-concurrency --config ./vitest.config.e2e.ts --reporter=verbose --disable-console-intercept=true --no-file-parallelism
npx vitest run test/database/e2e/precision-and-performance --config ./vitest.config.e2e.ts --reporter=verbose --disable-console-intercept=true --no-file-parallelism
```

### Open Database Visually / Manual `psql`
```cmd
:: Prisma Studio GUI (from backend/)
npm run db:studio

:: Interactive PostgreSQL shell (from repo root)
docker exec -it paylink-db-1 psql -U paylink_user -d paylink
```

---

## 3. API Testing (`backend/test/api/`)

### Run All API Suites (from `backend/`)
```cmd
npm run test:api:unit    :: 6 unit suites (14 tests) — NO PostgreSQL needed, live steps
npm run test:api:e2e     :: 15 E2E suites (26 tests) — requires PostgreSQL, live steps
npm run test:api         :: Runs test:api:unit + test:api:e2e
```

### Run Individual API E2E Suite Folders (from `backend/`)
```cmd
npx vitest run test/api/e2e/health-and-envelope --config ./vitest.config.e2e.ts --reporter=verbose --disable-console-intercept=true --no-file-parallelism
npx vitest run test/api/e2e/auth --config ./vitest.config.e2e.ts --reporter=verbose --disable-console-intercept=true --no-file-parallelism
npx vitest run test/api/e2e/users-and-kyc --config ./vitest.config.e2e.ts --reporter=verbose --disable-console-intercept=true --no-file-parallelism
npx vitest run test/api/e2e/billers-and-inquiries --config ./vitest.config.e2e.ts --reporter=verbose --disable-console-intercept=true --no-file-parallelism
npx vitest run test/api/e2e/wallets-and-funding --config ./vitest.config.e2e.ts --reporter=verbose --disable-console-intercept=true --no-file-parallelism
npx vitest run test/api/e2e/fees-and-promotions --config ./vitest.config.e2e.ts --reporter=verbose --disable-console-intercept=true --no-file-parallelism
npx vitest run test/api/e2e/ledger-and-audit --config ./vitest.config.e2e.ts --reporter=verbose --disable-console-intercept=true --no-file-parallelism
npx vitest run test/api/e2e/payments-disputes-refunds --config ./vitest.config.e2e.ts --reporter=verbose --disable-console-intercept=true --no-file-parallelism
npx vitest run test/api/e2e/reconciliation --config ./vitest.config.e2e.ts --reporter=verbose --disable-console-intercept=true --no-file-parallelism
npx vitest run test/api/e2e/security-owasp --config ./vitest.config.e2e.ts --reporter=verbose --disable-console-intercept=true --no-file-parallelism
```

---

## 4. Performance Testing — Grafana k6 & Apache JMeter (`backend/test/performance/`)

### A. Performance Config / XML / Script Unit Validation (offline, from `backend/`)
```cmd
npm run test:perf:unit   :: 3 unit suites (6 tests) — validates thresholds, k6 scripts & JMeter .jmx XML
```

### B. Seed Funded Test User Pool (feeds BOTH k6 & JMeter — requires server on `:3000`)
```cmd
npm run perf:seed                                    :: Seeds 20 funded users (5,000 EGP each)
set PERF_USER_COUNT=100 && npm run perf:seed         :: Seeds 100 funded users (for NFR-PERF-01 100 req/s)
```

### C. Interactive Wizards (Choose Suite, Users, Ramp-Up, Duration, Auto-Seed)
```cmd
npm run perf:k6          :: Interactive Grafana k6 wizard
npm run perf:jmeter      :: Interactive Apache JMeter wizard (Desktop UI or CLI HTML Report)
```

### D. Direct Grafana k6 Suites (from `backend/`)
```cmd
npm run perf:k6:smoke        :: 01 - Smoke (3 VUs, 20s, p95 <= 500ms, 0% errors)
npm run perf:k6:reads        :: 02 - Read Baseline (25 VUs, 30s, p95 <= 150ms)
npm run perf:k6:payments     :: 03 - NFR-PERF-01 Sustained Payments (100 req/s, 60s, p95 <= 200ms)
npm run perf:k6:concurrency  :: 04 - NFR-CORR-01 Idempotency Storm & Shared Wallet Burst
npm run perf:k6:resilience   :: 05 - NFR-RESI-01 Biller Fault Isolation (stop mock-aquaco during run)
```

Override VUs / RPS / duration on the fly:
```cmd
set VUS=10 && set DURATION=15s && npm run perf:k6:smoke
set TARGET_RPS=50 && set DURATION=30s && npm run perf:k6:payments
```

### E. Apache JMeter Desktop UI Launchers (from `backend/`)
```cmd
npm run perf:jmeter:gui          :: Opens blank Apache JMeter 5.6.3 UI
npm run perf:jmeter:gui:smoke    :: Opens paylink-smoke.jmx in JMeter UI
npm run perf:jmeter:gui:load     :: Opens paylink-load-100rps.jmx in JMeter UI
npm run perf:jmeter:gui:stress   :: Opens paylink-concurrency-stress.jmx in JMeter UI
```

### F. Apache JMeter CLI + Auto-Generated HTML Dashboard Reports (from `backend/`)
```cmd
npm run perf:jmeter:smoke        :: Report -> test/performance/jmeter/reports/smoke-html/index.html
npm run perf:jmeter:load         :: Report -> test/performance/jmeter/reports/load-100rps-html/index.html
npm run perf:jmeter:stress       :: Report -> test/performance/jmeter/reports/concurrency-html/index.html
```

Override JMeter users / ramp-up / duration from CLI:
```cmd
npm run perf:jmeter:load -- -Jthreads=30 -JrampUp=5 -Jduration=30
npm run perf:jmeter:stress -- -Jthreads=20
```

---

## 5. Full Project Regression & Coverage Runs (from `backend/`)

```cmd
npm test                 :: ALL unit suites (src/ + database/unit + api/unit + performance/unit)
npm run test:cov         :: Full unit test suite with V8 code coverage report
npm run test:e2e         :: ALL E2E suites across the entire project (requires PostgreSQL)
```
