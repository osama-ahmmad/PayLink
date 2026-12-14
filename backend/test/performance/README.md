# PayLink Performance Testing Suite (k6 + Apache JMeter)

Automated performance, concurrency, and resilience testing suites aligned with
`docs/requirements.md` (`NFR-PERF-01`, `NFR-CORR-01`, `NFR-RESI-01`).

## Directory Structure

```text
backend/test/performance/
├── fixtures/
│   ├── seed-perf-pool.mjs          # Seeds N funded users -> exports k6 JSON + JMeter CSV
│   └── test-step.fixture.ts        # Dynamic step logger for Vitest perf unit tests
├── resources/test-data/
│   ├── perf-config.json            # Shared SLA thresholds & VU profiles
│   ├── performance-thresholds.data.ts
│   └── jmeter-users.sample.csv
├── k6/
│   ├── helpers/                    # Reusable k6 config, HTTP client & step logger
│   └── suites/
│       ├── 01-smoke/               # 3 VUs / 20s smoke check
│       ├── 02-read-baseline/       # 25 VUs / 30s indexed read latency baseline
│       ├── 03-payments-throughput/ # NFR-PERF-01: 100 req/s for 60s (p95 <= 200ms)
│       ├── 04-concurrency-stress/  # NFR-CORR-01: duplicate idempotency + shared wallet burst
│       └── 05-resilience-chaos/    # NFR-RESI-01: ElectroCo isolation while AquaCo is stopped
├── jmeter/
│   ├── suites/
│   │   ├── 01-smoke/paylink-smoke.jmx
│   │   ├── 02-load-nfr-perf-01/paylink-load-100rps.jmx
│   │   └── 03-stress-concurrency/paylink-concurrency-stress.jmx
│   └── reports/                    # Generated HTML dashboards (gitignored)
└── unit/                           # Fast Vitest static & XML validation suites
```

---

## Quick Interactive Mode (Recommended)

From `backend/` (with PayLink running on port `3000`):

```cmd
:: Interactive Grafana k6 wizard (pick suite, VUs/RPS, duration, auto-seed users)
npm run perf:k6

:: Interactive Apache JMeter wizard (pick suite, Desktop UI or CLI HTML Report, users, ramp-up, loops/duration, auto-seed users)
npm run perf:jmeter
```

---

## Step 1: Start the Full Stack & Seed the User Pool

From the repo root (`PayLink`):

```cmd
docker compose up -d --build
```

Then from `backend/`, seed a pool of funded users (generates both `generated-perf-users.json` for k6 and `generated-jmeter-users.csv` for JMeter):

```cmd
cd backend
:: Default 20 users (use PERF_USER_COUNT=100 for full NFR-PERF-01 100 req/s runs)
npm run perf:seed
```

---

## Step 2: Run k6 Performance Suites

Install k6 on Windows (`winget install GrafanaLabs.k6`), then from `backend/`:

```cmd
npm run perf:k6:smoke
npm run perf:k6:reads
npm run perf:k6:payments
npm run perf:k6:concurrency
npm run perf:k6:resilience
```

### Zero-Install Alternative (k6 via Docker)

```cmd
docker run --rm -v "%cd%\test\performance:/perf" grafana/k6 run -e BASE_URL=http://host.docker.internal:3000 /perf/k6/suites/01-smoke/health-auth-wallet-smoke.k6.js
```

---

## Step 3: Run Apache JMeter (Desktop UI & HTML Dashboard Reports)

Apache JMeter 5.6.3 is pre-wired via `fixtures/run-tool.mjs` (`JMETER_HOME` or `C:\Users\<user>\tools\apache-jmeter-5.6.3`):

- **Desktop GUI Mode (open JMeter UI with any PayLink plan pre-loaded):**
  ```cmd
  cd backend
  npm run perf:jmeter:gui
  npm run perf:jmeter:gui:smoke
  npm run perf:jmeter:gui:load
  npm run perf:jmeter:gui:stress
  ```
- **CLI Mode (accurate load metrics + auto-generated HTML Dashboard):**
  ```cmd
  cd backend
  npm run perf:jmeter:smoke
  npm run perf:jmeter:load
  npm run perf:jmeter:stress
  ```
  Open `test/performance/jmeter/reports/<run>-html/index.html` in your browser to inspect graphs, p95/p99 latency, and throughput.

---

## Step 4: Validate Performance Config, k6 Scripts & JMeter XML in CI

No running server or DB required:

```cmd
cd backend
npm run test:perf:unit
```
