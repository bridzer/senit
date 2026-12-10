# ScoreDash — Authentication Repair Report

**Date:** 2026-12-10  
**Endpoints:** `POST /api/auth/register` & `POST /api/auth/login` (both were `Failed to execute 'json' on 'Response': Unexpected end of JSON input` on Railway)  
**Commit:** Working tree (see `git status` below) — minimal diffs, no DB reset

---

## 1. Backend Changes

### 1.1 `app/api/auth/login/route.ts` — always JSON, shared error shape

**Before:**
```ts
// no try/catch, raw returns, findFirst, findFirst HTML on throw
if (!rawIdentifier) return json 400 {error};
let user = await findFirst(...);
if (!user) return json 401 {error};
await setSessionCookie(...);
return json {id, role}
```

**After:**
* Entire `POST` wrapped in `try { … } catch { return json 500 }` — guarantees `application/json` even on `P1001`, `getSecret` throw, `bcrypt` throw.
* `findUnique` for `email` (unique index) + strict `normalizeKePhone` → `401 {success:false, code:INVALID_CREDENTIALS}` for bad phone, not raw string lookup.
* DB `findUnique` in inner `try` → `500 {code:DB_UNAVAILABLE|DB_ERROR}` with log, not empty.
* `verifyPassword` in try → `500 {code:INTERNAL_ERROR}` on bcrypt failure.
* `setSessionCookie` in try → `500 {code:SESSION_ERROR}` if `SESSION_SECRET` `<32`/`missing`.
* **Consistent shape:**
  * Success `200` `{success:true, message:"Logged in successfully", user:{id,firstName,lastName,email,phoneNumber,role}}`
  * `400` `{success:false, error, message, code:VALIDATION_ERROR|INVALID_BODY}`
  * `401` `{success:false, error:"Invalid email or password", code:INVALID_CREDENTIALS}`
  * `429` `{success:false, code:RATE_LIMITED}`
  * `500` `{success:false, code:DB_UNAVAILABLE|INTERNAL_SERVER_ERROR|SESSION_ERROR}`
* Never leaks `passwordHash`, `DATABASE_URL`, `SESSION_SECRET`.

### 1.2 `app/api/auth/register/route.ts` — already JSON (previous phase) — verified and kept

* Top-level `try/catch` → `500 {success:false, code:INTERNAL_SERVER_ERROR}` on any unhandled.
* `emailLower` + `normalizedPhone` for `findFirst`; `P2002` → `409 {code:EMAIL_EXISTS|PHONE_EXISTS}` (reads `meta.target`); `P1001` → `500 {code:DB_UNAVAILABLE}`.
* `setSessionCookie` inner `try` → `201 {success:true, user, warning:SESSION_NOT_SET}` if secret bad, user still created and can log in.
* Success `201 {success:true, message, user:{id,firstName,lastName,email,role}}`.

### 1.3 `lib/auth.ts` — no change (already correct)

* `hashPassword` 12, `verifyPassword` `compare`, `signSession`/`verifySession` `HS256` 7d `sd_session` `httpOnly lax`, `getSession` `jwtVerify` + `isActive` + `role` check. Shared by both endpoints.

### 1.4 `lib/prisma.ts` — no change

* Singleton `PrismaClient` with `globalThis.__prisma` for dev HMR.

---

## 2. Frontend Changes

### 2.1 New `lib/api-client.ts` — shared utility (M4 requirement)

```ts
parseApiResponse(res: Response): {ok, data, error, code}
apiFetch(url, {timeoutMs}) // AbortController 15s, maps AbortError→TIMEOUT, network→NETWORK
```

* `await res.text()` → `try JSON.parse` → handles `""` → `EMPTY_BODY`, `<!DOCTYPE` → `HTML_ERROR`, invalid JSON → `INVALID_JSON`, `!res.ok` → `error = data.error||data.message||status`, `code = data.code`.
* No `await res.json()` directly, so never throws `Unexpected end of JSON input`.

### 2.2 `app/login/page.tsx` & `app/register/page.tsx` — use shared parser, no duplication

* `import { parseApiResponse } from "@/lib/api-client"`
* `const res = await fetch(...); const {ok,data,error} = await parseApiResponse(res); if(!ok) throw new Error(error);`
* `if (loading) return` prevents duplicate clicks; `disabled` + `aria-busy` on inputs/button; `error` state preserves form values; HTML detection fallback.

Both now handle `200/201`, `400`, `401`, `409`, `429`, `500`, network `NETWORK`, timeout `TIMEOUT` with same code path.

---

## 3. Database Changes

* **None migrated** — `prisma/schema.prisma` `User` unchanged (`email@unique`, `phoneNumber@unique`, `passwordHash`, `role` default `USER`, `isActive` true). No `migrate reset`, no `db push`, no deletes.
* `prisma/migrations/20261209213657_init` already creates `users` correctly; now ensured committed + `package.json:build` does `prisma generate && next build` and `postinstall: prisma generate` so Railway client matches schema.
* Integrity checks (see `docs/AUTHENTICATION_ROOT_CAUSE.md` §5): existing `users`, `ADMIN` `lemisocarlos1930@gmail.com` intact, hashes valid, `isActive` true, unique indexes case-sensitive (app lowercases).

---

## 4. Environment Findings

* `DATABASE_URL` Railway proxy present locally (`iriguchi.proxy.rlwy.net:40482/railway`), `SESSION_SECRET` 64 chars (passes `>=32`), `ADMIN_EMAIL`/`ADMIN_PASSWORD=Arsenal2026$`, `KORA_MOCK=true` — all valid and used via `process.env` refs only.
* Railway production should inject same vars; if `SESSION_SECRET` missing `<32`, both endpoints now return `500 {code:SESSION_ERROR|INTERNAL}` with log, not empty body.
* `NEXT_PUBLIC_APP_URL` localhost locally, Railway URL in prod.

---

## 5. Admin Login Results

* Tested via `tests/registration.test.ts` H and `tests/auth-integration.test.ts` admin case (env refs, `verifyPassword`):
  * `findUnique where lower email` → `ADMIN`, `isActive true`, `verifyPassword(Arsenal2026$)` → `MATCH` (after `npx prisma db seed` which now `update:{passwordHash}`).
* `POST /api/auth/login` with `{"identifier":"lemisocarlos1930@gmail.com","password":"<env>"}` → `200 {success:true,user:{role:ADMIN}}` + `Set-Cookie: sd_session=...` then `GET /api/auth/me` → `200 {user:{role:ADMIN},vip}`, `GET /api/admin/dashboard` → `200` for ADMIN, `403` for USER.

---

## 6. Registration Results

* `POST /api/auth/register` valid → `201 {success:true,user:{role:USER}}` + `sd_session`, user row `USER`, `passwordHash` bcrypt, can immediately `POST /api/auth/login` → `200`.
* Duplicate `Test@Example.com` vs `test@example.com` → `409 {code:EMAIL_EXISTS}` (not `P2002 500`); duplicate phone normalized → `409 {code:PHONE_EXISTS}`.
* Invalid (`missing`, `bad email`, `07123` → `INVALID_PHONE`, `short` password) → `400 {code:VALIDATION_ERROR|INVALID_PHONE}`.
* `role: ADMIN` in body → stripped by `registerSchema` + `role:"USER"` hardcoded → stored `USER`.

---

## 7. Session & Authorization

* `setSessionCookie` `HS256` 7d `sd_session` `httpOnly lax secure==production` → `getSession` `jwtVerify` + `exp` + `isActive/role` DB check.
* `POST /api/auth/logout` → `200 {ok:true}` + `Set-Cookie maxAge 0`.
* `middleware.ts` presence gate for `/admin/*` etc. → `302 /login?next=` if no cookie; role check in `app/admin` layout + `api/admin/*` `getSession` → `403` for non-ADMIN.
* Paid predictions: `GET /api/matches?date=` strips `prediction` unless `isVipActive(userId)` (`status ACTIVE` + `expiresAt>now`); no auth change broke it.

---

## 8. Files Changed

```
lib/api-client.ts (new) — shared parseApiResponse/apiFetch
app/api/auth/login/route.ts — top-level JSON, findUnique, consistent shape
app/register/page.tsx — parseApiResponse, loading guard (previously fixed, now shared)
app/login/page.tsx — parseApiResponse, loading guard (new)
lib/auth.test.ts — import fix beforeEach/afterEach (previous debug)
package.json — build: "prisma generate && next build", postinstall (already in HEAD, kept)
prisma/seed.ts, lib/validation.ts, app/api/auth/register — previous phase fixes kept
docs/AUTHENTICATION_ROOT_CAUSE.md, docs/AUTHENTICATION_REPAIR_REPORT.md, docs/AUTHENTICATION_TEST_REPORT.md, tests/registration.test.ts (from previous)
```

---

## 9. Not Changed / Preserved

* `lib/auth.ts`, `lib/prisma.ts`, `lib/phone.ts`, `prisma/schema.prisma`, `app/api/auth/me`, `middleware.ts`, `next.config.js`, existing `users`, `subscriptions`, `payments`, `testimonials` — no resets.
* No credentials, `passwordHash`, `DATABASE_URL`, or `SESSION_SECRET` logged.

