# PayLink — Phase 2 Final Submission Checklist

**Deadline:** Friday 18 December (60 pts Phase 2 + 10 pts Individual Discussion starting Saturday 19 December)
**Active Branch Audited:** `feat/paylink-qa-automation` (merged with `feat/phase2-ci-cd-deployment`)

---

## 1. Automated & Technical Deliverables Checklist

| # | Phase 2 Requirement | Status | Repository Evidence |
|---|---|---|---|
| 1 | Working system (all modules + 3 mock billers + OpenAPI) | **VERIFIED** | 17 modules, 78 endpoints, `docs/openapi.json`, `/api/docs`, `docker-compose.yml` (9 services) |
| 2 | TDD commit evidence (≥3 features) + >70% coverage in CI + 8 Hard Cases | **VERIFIED** | `git log` RED→GREEN→REFACTOR commits; **74.69% lines** (`vitest.config.ts` `lines: 70` gate + `ci.yml`); **557/557 tests passing** |
| 3 | Five Design Patterns Catalogue + AI Refactoring Critique + Folder Mapping | **VERIFIED** | `docs/submission/DESIGN_PATTERNS_CATALOGUE.md` (Adapter, Factory, Strategy, State, Chain of Responsibility + Observer bonus) |
| 4 | Architecture: ≥3 ADRs + 1-page Quality Analysis + Broker Evolution | **VERIFIED** | `docs/adr/ADR-001..003`, `docs/QUALITY_ANALYSIS.md`, Redis Streams + `notification-worker` & `reconciliation-worker` |
| 5 | ElectroCo API v2 Change Request (isolated diff) | **VERIFIED** | `PR #56` (`git diff --stat 9bd599c..9c8197f`: 15 files, 0 lines changed in Payments/Wallets/Ledger/Fees/other adapters) |
| 6 | CI/CD Pipeline, All Image Builds, Migrations, Local Deploy, Health Check & Rollback | **VERIFIED** | `.github/workflows/{ci,deploy-local,performance-manual,performance-scheduled}.yml`, `scripts/{deploy-local,health-check,rollback-local,coverage-summary,verify-upgrade-rollback}.mjs`, `docs/DEPLOYMENT_ROLLBACK.md` (all 8 live scenarios passed) |
| 7 | Deployment Comparison (1 Page: Local vs VM vs Managed Containers) | **VERIFIED** | `docs/submission/DEPLOYMENT_COMPARISON.md` (cited AWS `us-east-1` pricing) |
| 8 | Final Report Markdown & PDF (≤15 pages) | **VERIFIED** | `docs/submission/FINAL_REPORT.md` & `docs/submission/FINAL_REPORT.pdf` (validated ≤15 pages) |
| 9 | Demo Recording Preparation Guide (8-Minute Timeline) | **VERIFIED** | `docs/submission/DEMO_RECORDING_GUIDE.md` *(video itself recorded manually by students)* |
| 10 | Prompt Log (≥5 new Phase 2 entries with fixes) & 2-Command Root README | **VERIFIED** | `docs/prompt-log.md` (12 Phase 2 entries, all `Fixed`); `README.md` (`cp .env.example .env && docker compose up --build -d`) |

---

## 2. Manual Student Actions Required Before Submission

1. **Review & Complete Team Role Rotation:** Check Section 10 of `docs/submission/FINAL_REPORT.md` and confirm Phase 1 vs Phase 2 role leads (`Requirements/Product`, `Quality/DevOps`, `Architecture`); re-run `node scripts/export-final-report-pdf.mjs` if edited.
2. **Record the 8-Minute Demo Video:** Follow `docs/submission/DEMO_RECORDING_GUIDE.md`.
3. **Open PR & Merge to `main`:** Review and merge `feat/paylink-qa-automation` into `main` via Pull Request and confirm GitHub Actions CI is green on `main`.
4. **Create & Push the `final` Git Tag (ONLY AFTER `main` IS MERGED & VERIFIED):**
   ```bash
   git checkout main
   git pull origin main
   git status   # verify clean working tree
   git tag -a final -m "PayLink Phase 2 Final Submission"
   git push origin final
   ```
5. **Upload to Course Page:** Upload `docs/submission/FINAL_REPORT.pdf` and submit the link/recording of the 8-minute demo video before the Friday 18 December deadline.
