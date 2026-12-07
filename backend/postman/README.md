# PayLink Backend — Postman Native Git Assets

This folder holds Postman Native Git (Collection Schema v3.0 YAML) artifacts for `PayLink/backend/` compatible with **Postman Free + GitHub**.

## Collections
- `collections/paylink-system/` — **Implemented endpoints** (`GET /`, `GET /health/db`, plus verified negative 404 probe) with JavaScript `pm.test` assertions and example responses.
- `collections/paylink-identity-administration/` — **Group 1 (Shimaa) — Implemented endpoints:** Complete request suites with JavaScript `pm.test` assertions for `Auth`, `Users`, `KYC`, and `Admin Limits` (plus safe negative tests).
- `collections/paylink-biller-management/` — **Group 2 (Ahmed) — Implemented endpoints:** Request suites with JavaScript `pm.test` assertions for `Billers`, `Service Schemas`, and `Bill Inquiries` (plus negative 400/403/404 tests).
- `collections/paylink-wallet-financial/` — **Group 3 (Mohammed):** Folders for `Wallets`, `Ledger`, `Fees`, `Reconciliation` *(requests to be added during implementation)*.
- `collections/paylink-payment-processing/` — **Group 4 (Osama):** Folders for `Payments`, `Refunds`, `Disputes` *(requests to be added during implementation)*.

## Shared Local Environment
- `environments/PayLink Local.environment.yaml` — Safe non-sensitive defaults (`baseUrl = http://localhost:3000`) plus empty placeholders (`accessToken`, `adminAccessToken`, `customerPassword`, `targetPassword` marked `secret`, plus non-secret IDs/phone variables). **Never commit tokens, passwords, or credentials.**

See `../../docs/testing/POSTMAN_SETUP.md`, `../../docs/backend/API_STANDARDS.md`, and `../../docs/backend/TEAM_START_GUIDE.md` for setup, API contracts, and PR workflows.
