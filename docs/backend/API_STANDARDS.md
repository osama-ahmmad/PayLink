# PayLink — Shared Backend API Standards

**Document date:** 2026-12-06  
**Enforced in code:** `backend/src/app.setup.ts`, `backend/src/common/`

Every controller and DTO added by **Shimaa**, **Ahmed**, **Mohammed**, and **Osama** must follow these shared API contracts.

---

## 1. Routing & Versioning (`app.setup.ts`)
- **Business API prefix:** `/api/v1` (configured globally via `app.setGlobalPrefix('api/v1', ...)`).
- **Preserved infrastructure endpoints (excluded from prefix):**
  - `GET /` → plain text `'Hello World!'` (Docker Compose healthcheck)
  - `GET /health/db` → `{ "status": "ok", "database": "up" }` or HTTP `503` `{ "status": "error", "database": "down" }`
- **Resource naming:** Plural kebab-case nouns (e.g., `/api/v1/users`, `/api/v1/billers`, `/api/v1/bill-inquiries`, `/api/v1/wallets`, `/api/v1/payments`, `/api/v1/disputes`, `/api/v1/refunds`).
- **HTTP methods:** `GET` (safe read), `POST` (create / state-changing command), `PATCH` (partial update), `PUT` (full replace), `DELETE` (soft-deactivate only where appropriate).

---

## 2. Request Validation & DTO Standards (`createAppValidationPipe`)
Configured globally in `backend/src/common/pipes/app-validation.pipe.ts`:
```ts
new ValidationPipe({
  whitelist: true,
  forbidNonWhitelisted: true,
  transform: true,
})
```
- **Every module defines its own request DTOs** inside `<module>/dto/` using `class-validator` and `class-transformer`.
- **Shared DTOs (`common/dto/`)** hold only cross-module contracts (`PaginationQueryDto`).
- **Path IDs:** Always validate with `ParseBigIntPipe` (`@Param('id', ParseBigIntPipe) id: bigint`).
- **Body IDs:** Accept positive integer strings validated against `POSITIVE_BIGINT_STRING_PATTERN` (`^[1-9]\d*$`), never JS `number`.
- **Unknown properties:** Automatically rejected with HTTP `400` and `error.code = "VALIDATION_ERROR"`.

---

## 3. Success Response Envelope (`ApiResponseInterceptor`)
Automatically applied to all `/api/v1/...` routes by `backend/src/common/interceptors/api-response.interceptor.ts`:

```json
{
  "success": true,
  "data": {
    "id": "101",
    "totalAmount": "352.50",
    "createdAt": "2026-12-06T21:00:00.000Z"
  }
}
```

For paginated endpoints returning `PaginatedResult<T>` (`buildPaginatedResult(items, totalItems, page, limit)`), `meta` is hoisted automatically:

```json
{
  "success": true,
  "data": [],
  "meta": {
    "page": 1,
    "limit": 20,
    "totalItems": 45,
    "totalPages": 3
  }
}
```
- `meta` is omitted when not applicable.
- Infrastructure endpoints outside `/api/v1` (`GET /`, `GET /health/db`) pass through unmodified.

---

## 4. Error Response Envelope (`SafeHttpExceptionFilter` & `DomainException`)
Applied globally by `backend/src/common/filters/http-exception.filter.ts`:

```json
{
  "success": false,
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "Validation failed",
    "details": ["billAmount must be a valid decimal with up to 2 decimal places"]
  },
  "timestamp": "2026-12-06T21:00:00.000Z",
  "path": "/api/v1/payments"
}
```
- Throw `DomainException(DomainErrorCode.<CODE>, message, HttpStatus.<STATUS>)` for domain rule violations (`INSUFFICIENT_FUNDS`, `LIMIT_EXCEEDED`, `VELOCITY_BLOCKED`, `BILLER_DISABLED`, `INVALID_STATE_TRANSITION`, etc.).
- Known Prisma errors map automatically: `P2002` / `P2003` / `P2034` → `409 DATABASE_CONFLICT`; `P2025` → `404 RESOURCE_NOT_FOUND`.
- Unexpected errors return `500 INTERNAL_ERROR` with **zero** stack traces, SQL, or connection strings.

---

## 5. BigInt, Decimal, and UTC Date Serialization (`serialization.util.ts`)
- **BigInt IDs:** Always serialized as base-10 strings (`42n` → `"42"`). Never cast to JS `Number`.
- **Monetary Decimals (`DECIMAL(18, 2)`):** Always validated as decimal strings (`DECIMAL_AMOUNT_PATTERN`) and computed via `Prisma.Decimal` helpers (`toMoneyString`, `sumMoneyAmounts`, `applyPercentagePoints`) using `ROUND_HALF_UP` to 2 decimal places (`0.01 EGP`). Never use JS floats (`number`) for money.
- **Percentage Rates (`DECIMAL(5, 2)`):** Stored and passed as explicit percentage points (`"1.50"` = `1.5%`, `"40.00"` = `40%`; validated by `PERCENTAGE_POINTS_PATTERN`).
- **Dates & Timestamps:** Stored in UTC `TIMESTAMPTZ(6)` and serialized as ISO-8601 UTC strings (`YYYY-MM-DDTHH:mm:ss.sssZ`).

---

## 6. Pagination Standard (`PaginationQueryDto`)
- Query parameters: `page` (default `1`, min `1`), `limit` (default `20`, min `1`, max `100`).
- Return `buildPaginatedResult(items, totalItems, query.page, query.limit)` from services so `ApiResponseInterceptor` formats `{ success: true, data, meta }` consistently.

---

## 7. Authentication & Authorization (`BearerAuthGuard`, `RolesGuard`)
- **Authentication:** `Authorization: Bearer <token>` verified via `BearerAuthGuard` (`common/guards/bearer-auth.guard.ts`), which delegates to `TOKEN_VERIFIER` (`common/interfaces/token-verifier.interface.ts`) exported by `AuthModule` (Shimaa).
- **Public routes:** Annotate explicitly with `@Public()` (`common/decorators/public.decorator.ts`).
- **RBAC:** Annotate with `@Roles(UserRole.ADMIN, ...)` + `RolesGuard` (`common/guards/roles.guard.ts`). Only the four approved roles exist (`CUSTOMER`, `AGENT`, `SUPPORT`, `ADMIN`).
- **Principal extraction:** Always use `@CurrentUser() user: AuthenticatedUser` — never trust client-supplied `userId` fields.

---

## 8. Standard HTTP Status Codes

| Status | Meaning | Typical PayLink Usage |
| :--- | :--- | :--- |
| `200 OK` | Request succeeded | Queries, updates, idempotent payment replay, sync bill payment |
| `201 Created` | New resource created | Customer registration, biller creation, KYC/dispute submission |
| `202 Accepted` | Async processing | Payment transitioned to `UNKNOWN` (10s timeout) or async TopUpNet acceptance |
| `400 Bad Request` | Validation failure | Invalid DTO, unknown property, invalid `ParseBigIntPipe` ID |
| `401 Unauthorized` | Unauthenticated | Missing/malformed/expired Bearer token |
| `403 Forbidden` | Unauthorized role / blocked | Role mismatch (`RolesGuard`), self-review KYC, blocked account |
| `404 Not Found` | Resource missing | Unknown route, missing user/biller/payment/ticket (`P2025`) |
| `409 Conflict` | State / uniqueness conflict | Illegal payment state transition, duplicate phone/biller/idempotency conflict (`P2002`) |
| `422 Unprocessable Entity` | Business rule violation | `INSUFFICIENT_FUNDS`, `LIMIT_EXCEEDED`, `VELOCITY_BLOCKED`, `BILLER_DISABLED` |
| `503 Service Unavailable` | Dependency down | `GET /health/db` when PostgreSQL is unreachable |
