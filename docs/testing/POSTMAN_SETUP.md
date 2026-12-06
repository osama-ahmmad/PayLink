# PayLink — Postman Native Git Setup & Team API Testing Guide

**Document date:** 2026-12-06  
**Postman Root Directory (Monorepo):** `PayLink/backend/`  
**Plan Compatibility:** Postman **Free** plan + **GitHub Free** (no paid Postman Team subscription or shared Postman Cloud workspace required)

---

## 1. Collaboration Model (Postman Free + GitHub)

Under Postman's Free plan, **Native Git** local file workflows are supported, while shared Postman Cloud team workspaces are **not** included. PayLink therefore collaborates through **GitHub**:

- Every teammate clones the **existing** `PayLink` GitHub repository and uses their own local Postman Desktop installation/account.
- Postman reads and writes human-readable **Collection Schema v3.0 YAML** files directly inside `backend/postman/` and tracks local config in `backend/.postman/resources.yaml`.
- Shared collections and non-sensitive environment defaults (`baseUrl`) are version-controlled in Git and reviewed via GitHub Pull Requests.
- Personal credentials, tokens, passwords, and secrets **never** enter Git — keep them exclusively in Postman **local/current values** or **Postman Vault**.

Official Postman references:
- https://learning.postman.com/docs/administration/free-and-solo/
- https://learning.postman.com/docs/use/native-git/overview
- https://learning.postman.com/docs/use/native-git/setup/
- https://learning.postman.com/docs/use/native-git/develop-locally/
- https://learning.postman.com/docs/use/native-git/collaborate/

---

## 2. Repository Structure (`PayLink/backend/`)

```text
backend/
├── .postman/
│   └── resources.yaml                                  # Local Native Git manifest (all 5 collections, workspace.id empty)
└── postman/
    ├── README.md
    ├── collections/
    │   ├── paylink-system/                             # Implemented System & Health endpoints (GET /, GET /health/db)
    │   ├── paylink-identity-administration/            # Group 1 (Shimaa): Auth, Users, KYC, Admin Limits folders
    │   ├── paylink-biller-management/                  # Group 2 (Ahmed): Billers, Bill Inquiries folders
    │   ├── paylink-wallet-financial/                   # Group 3 (Mohammed): Wallets, Ledger, Fees, Reconciliation folders
    │   └── paylink-payment-processing/                 # Group 4 (Osama): Payments, Refunds, Disputes folders
    └── environments/
        └── PayLink Local.environment.yaml              # Shared non-sensitive defaults (baseUrl) + empty secret placeholders
```

> [!IMPORTANT]
> Only **implemented** endpoints belong in `backend/postman/collections/`. Do not add requests for planned endpoints listed in `docs/testing/API_ENDPOINT_INVENTORY.md` until their controllers are implemented.

---

## 3. Step-by-Step Setup for Teammates

### Step 1 — Install Postman Desktop (and Optional Postman CLI)
1. Download and install **Postman Desktop** (v12+ with Native Git support) and sign in with your personal Free account.
2. *(Optional)* Install Postman CLI (`postman --version`) if you want to lint and execute collections from your terminal.

### Step 2 — Verify Git in Your Shell
Open PowerShell (Windows) or Terminal (macOS/Linux) and verify Git is installed and configured:

```powershell
git --version
git config user.name
git config user.email
```

### Step 3 — Clone or Pull the Existing PayLink Repository
```powershell
git clone <existing-paylink-repo-url>
Set-Location PayLink
git fetch origin
git checkout main
git pull origin main
```

### Step 4 — Connect `PayLink/backend/` in Postman Desktop (Native Git Local Workflow)
1. Open **Postman Desktop** in your personal workspace.
2. Open the **Native Git / Local View** setup (`Open Repository` / `Connect Local Folder` in Postman Desktop).
3. Select the **`PayLink/backend/`** subdirectory — **not** the repository root (`PayLink/`).
4. Verify Postman detects `backend/.postman/resources.yaml`, the `paylink-system` collection, and the `PayLink Local` environment.
5. Keep `workspace.id: ''` (do **not** commit personal Cloud workspace IDs into `.postman/resources.yaml`).

### Step 5 — Select Your Local Branch
Always work on a focused Git branch (never directly on `main` or the shared integration branch):

```powershell
# Feature implementation + its Postman collection
git switch -c feat/<module-name>

# API testing-only changes
git switch -c test/postman/<module-name>
```

### Step 6 — Open Local Collections and Environment Files
1. In Postman Desktop **Local View**, open **`paylink-system`** under `Collections`.
2. Select **`PayLink Local`** in the environment selector (sets `baseUrl = http://localhost:3000`).

### Step 7 — Set Personal Local Values & Secrets Safely (Never Commit)
When future authenticated modules (e.g., `auth`, `payments`, `wallets`) are added:
- Store **access tokens**, **refresh tokens**, **passwords**, **API keys**, **test account credentials**, and **database credentials** ONLY in:
  - **Postman Vault** (recommended), or
  - Local **Current Value** fields that are never persisted to `PayLink Local.environment.yaml`.
- **Never** commit real customer data, financial records, JWTs, or `.env` values to any YAML/JSON file, doc, screenshot, or bug report.

### Step 8 — Start PostgreSQL and the Backend Locally
1. Create local `.env` files (both are git-ignored):
   ```powershell
   # From repository root (for Docker Compose PostgreSQL)
   Copy-Item .env.example .env
   # Set POSTGRES_PASSWORD in .env

   # From backend/ (for local NestJS + Prisma)
   Copy-Item backend/.env.example backend/.env
   # Ensure DATABASE_URL matches your local PostgreSQL password on port 5433
   ```
2. Start PostgreSQL via Docker Compose (from repo root):
   ```powershell
   docker compose up -d db
   ```
3. Install dependencies, generate Prisma Client, and start the backend (from `backend/`):
   ```powershell
   Set-Location backend
   npm ci
   npm run db:generate
   npm run start:dev
   ```
   The API listens on `http://localhost:3000`.

### Step 9 — Run Requests and Tests
- **In Postman Desktop:** Select `PayLink Local`, open `paylink-system`, and run individual requests or click **Run** to execute all JavaScript `pm.test` assertions.
- **Via Postman CLI (from `backend/`):**
  ```powershell
  postman collection lint postman/collections/paylink-system
  postman environment lint "postman/environments/PayLink Local.environment.yaml"
  postman collection run postman/collections/paylink-system -e "postman/environments/PayLink Local.environment.yaml"
  ```

### Step 10 — Branch, Commit Intended Files Only, Push, and Open a GitHub PR
1. Check modified files before committing:
   ```powershell
   git status --short
   git diff backend/postman backend/.postman
   ```
2. Verify **no secrets**, **no personal Cloud workspace IDs**, and **no Frontend files** are staged.
3. Commit only your module's backend code and/or Postman files:
   ```powershell
   git add backend/postman/collections/<your-module>
   git commit -m "test(postman): add <module> API collection"
   git push -u origin <your-branch-name>
   ```
4. Open a Pull Request on GitHub targeting `main` (CI must pass before merge).

### Step 11 — Pull Latest Changes & Resolve Conflicts
Before starting work or opening a PR:
```powershell
git fetch origin
git rebase origin/<integration-branch>
```
Because Collection v3.0 stores each request in its own `.request.yaml` file, merge conflicts are rare when each teammate works on their assigned module's collection. If two teammates edit the same file:
1. Resolve conflicts in your Git editor (inspect YAML syntax carefully).
2. Re-run `postman collection lint` and `postman environment lint`.
3. Re-run requests against your local backend before pushing.

---

## 4. Team Git Branching Conventions

| Purpose | Branch Pattern |
| :--- | :--- |
| Module backend feature | `feat/<module-name>` |
| Postman API test suite | `test/postman/<module-name>` |
| Bug fix | `fix/<module-name>-<issue>` |
| Documentation update | `docs/<topic>` |

### Coordination Rule for Shared Contracts
Do **not** let two teammates independently redesign shared files without team review:
- `backend/prisma/schema.prisma` and `backend/prisma/migrations/`
- `backend/src/common/` (enums, guards, pipes, filters, principal types)
- `backend/postman/environments/PayLink Local.environment.yaml`
- `backend/.postman/resources.yaml`
