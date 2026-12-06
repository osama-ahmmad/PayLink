# PayLink — API Bug Report Template

Copy this template when opening a GitHub Issue or logging a defect found via Postman or automated tests.

> [!CAUTION]
> **Security Rule:** Strip all JWTs, `Authorization` headers, passwords, OTPs, `DATABASE_URL` credentials, and personal customer data from payloads, responses, logs, and screenshots before submitting.

---

## Bug Summary

- **Bug ID:** `BUG-YYYYMMDD-XXX` *(or GitHub Issue `#`)*
- **Title:** `<Concise summary of the defect>`
- **Module:** `<e.g., health | auth | users | kyc | wallets | ledger | billers | bill-inquiries | fees | promotions | fraud | payments | disputes | refunds | reconciliation | audit | notifications>`
- **Endpoint & Method:** `<e.g., GET /health/db>`
- **Severity:** `<Critical | High | Medium | Low>`
- **Priority:** `<P0-Blocker | P1-High | P2-Medium | P3-Low>`

---

## Environment & Preconditions

- **Git Branch & Commit SHA:** `<e.g., feat/paylink-foundation @ 4c72667>`
- **Runtime Environment:** `<Local Node.js 26 + Docker PostgreSQL 17 | Docker Compose | CI>`
- **Postman Collection & Environment:** `<e.g., paylink-system / PayLink Local>`
- **Preconditions:**
  1. `<e.g., PostgreSQL container stopped / running>`
  2. `<e.g., Authenticated user role (CUSTOMER / AGENT / SUPPORT / ADMIN)>`
  3. `<Relevant account tier, balance state, or biller status>`

---

## Steps to Reproduce

1. `<Step 1>`
2. `<Step 2>`
3. `<Step 3>`

- **Reproducibility:** `<Always | Intermittent (X/10) | Once>`

---

## Expected vs. Actual Result

- **Expected Result:** `<Reference FR / BR / UC / API_ENDPOINT_INVENTORY.md contract>`
- **Actual Result:** `<Exact observed behavior>`
- **HTTP Status Code:** `<Expected: XXX | Actual: YYY>`

---

## Sanitized Request & Response

### Request Payload *(Secrets & PII Removed)*
```http
<METHOD> <PATH>
Content-Type: application/json
Authorization: Bearer <REDACTED>
Idempotency-Key: <UUID-OR-REDACTED>
```
```json
{
  "example": "<sanitized-body-or-none>"
}
```

### Response Body *(Secrets & PII Removed)*
```json
{
  "statusCode": 500,
  "message": "<sanitized-response>"
}
```

---

## Evidence & Redacted Screenshots

- Attach redacted Postman response screenshots, sanitized terminal logs, or failing `pm.test` output.
- Confirm all tokens, passwords, phone numbers, and connection strings are masked.

---

## Resolution Tracking

- **Assigned Developer:** `<GitHub handle or Unassigned>`
- **Fix Status:** `<Open | In Progress | Fixed in PR # | Won't Fix | Duplicate>`
- **Fix Commit / PR:** `<Link>`
- **Retest Result:** `<Not Retested | Passed on <branch/commit> | Failed>`
- **Retested By / Date:** `<Name / YYYY-MM-DD>`
