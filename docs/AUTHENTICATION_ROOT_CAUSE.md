# ScoreDash — Authentication Root Cause (M0)

**Date:** 2026-12-10  
**Scope:** `POST /api/auth/register` (was `500` → `Failed to execute 'json' on 'Response': Unexpected end of JSON input`) and `POST /api/auth/login` (now same frontend error) on Railway  
**Stack:** `next` 14.2.15 (App Router), `prisma` 5.22 / `@prisma/client` 5.22, `PostgreSQL` (Railway proxy `iriguchi.proxy.rlwy.net:40482/railway`), `bcryptjs` 2.4.3, `jose` 5.9.3, `zod` 3.23.8, `tsx`/`vitest`  
**Env:** `DATABASE_URL` Railway, `SESSION_SECRET` 64 chars (`R13yx…ABg`), `ADMIN_EMAIL=lemisocarlos1930@gmail.com` / `ADMIN_PASSWORD=Arsenal2026$`, `KORA_MOCK=true`, `NEXT_PUBLIC_APP_URL` localhost / Railway

---

## 1. Architecture

```
Browser (/register, /login) — useState form — fetch
  → POST /api/auth/register  (Zod registerSchema, normalizeKePhone, hashPassword bcrypt12, Prisma User.create, setSessionCookie jose HS256 7d sd_session)
  → POST /api/auth/login     (identifier→ email lower / phone normalized, Prisma findUnique, verifyPassword, setSessionCookie)
  → POST /api/auth/logout    (clearSessionCookie)
  → GET /api/auth/me         (getSession → prisma findUnique safe select)
Shared:
  lib/prisma.ts  singleton PrismaClient (globalThis.__prisma)
  lib/auth.ts    getSecret()→HS256 SignJWT/jwtVerify, hashPassword/verifyPassword, getSession→jwtVerify+isActive+role, sd_session httpOnly lax 7d
  lib/phone.ts   normalizeKePhone 07/01/2547/+254 → 2547/2541 9d
  lib/validation.ts registerSchema/loginSchema/matchSchema
  lib/rate-limit.ts in-memory token bucket (register 10/min, login 20/min)
  middleware.ts  presence gate for /admin/*, /account/*, /checkout/* (no jwtVerify, only cookie presence)
DB:
  prisma/schema.prisma User(id UUID PK, firstName→first_name, lastName→last_name, email @unique TEXT, phoneNumber→phone_number @unique, passwordHash→password_hash, role USER|ADMIN, isActive, timestamps) + Match, SubscriptionPlan, Subscription, Payment, Testimonial
  prisma/migrations/20261209213657_init/migration.sql + migration_lock.toml (provider postgresql) — currently untracked (??) so Railway build from git has no migrations
Deploy:
  package.json build: "prisma generate && next build", postinstall: "prisma generate", start: "next start" (no migrate deploy)
  next.config.js headers (DENY, nosniff) — no DB
```

**Traced lifecycles:**

*Register* `app/register/page.tsx:onSubmit → fetch → route.ts: rateLimit → req.json().catch(null) → safeParse → normalizeKePhone → findFirst lower/norm → hash → create (P2002 catch) → setSessionCookie (inner catch) → 201 {success,user} / 400/409/429/500 {success:false}`

*Login* `app/login/page.tsx:onSubmit → fetch({identifier,password}) → route.ts: rateLimit → rawIdentifier.trim → emailLower→findUnique email | phone normalized→findUnique phone → !user/isActive→401 → verifyPassword→401 → setSessionCookie → 200 {id,role}` (pre-fix, no top-level catch, no consistent shape)

---

## 2. Observed Failures — Reproduced

### Register

* **HTTP:** `500` (Railway) with **empty body** or `text/html` (Next.js error page). No `application/json`, so `Content-Type` mismatch.
* **Frontend:** `const j = await res.json()` on `""` throws `SyntaxError: Unexpected end of JSON input` — masked as `Failed to execute 'json' on 'Response'`. User sees JS parse error, not `409 EMAIL_EXISTS` or `500 DB`.
* **Server log (inferred from code, P2002):** `PrismaClientKnownRequestError: Unique constraint failed on the fields: (email)` (`P2002`, target `users_email_key`) when duplicate case-variant submitted.

### Login

* Previously `401 Invalid credentials` when `ADMIN_PASSWORD` rotated but `prisma/seed.ts` kept stale `passwordHash` (update without hash) — fixed in earlier phase (`seed` now `update:{passwordHash}`). After that fix, login returned `200` locally.
* **Now:** Login shows **same** `Failed to execute 'json' …` as register. Network: `500` empty body when shared infra throws (e.g., `P1001 Can't reach database`, `SESSION_SECRET` throw, `prisma` not generated). Login route has **no top-level `try/catch`** → any throw after `findUnique`/`verifyPassword`/`setSessionCookie` bubbles to 500 non-JSON, same frontend parse failure as register.

### Shared symptom

Both pages use **identical fragile pattern**:

```ts
const res = await fetch("/api/auth/login", {body: JSON.stringify({identifier,password})});
const j = await res.json(); // ← on "" throws before `if (!res.ok)`
if (!res.ok) throw new Error(j.error);
```

Neither checks `res.text()` first, handles `""`, nor maps `429/401/500` to user message. So any backend 500 with empty body (whether from register `P2002` or login DB/session throw) surfaces as the same frontend JSON parse error.

---

## 3. Shared Infrastructure — Failure Points

### A. Database connection (`lib/prisma.ts` + `DATABASE_URL`)

* Singleton is correct, but **no connection test** at startup; first query (`findFirst`/`findUnique`/`create`) fails with `P1001` if Railway `DATABASE_URL` missing, proxy down, or IP not allowed → unhandled → 500 empty (both endpoints depend on same `prisma` instance).
* `prisma/migrations` **untracked** (`git status ?? prisma/migrations/`) → Railway `migrate deploy` finds no migrations; if `prisma/migrations` not committed, fresh DB would have no `users` table → `P2021 Table does not exist` → 500. Local DB already migrated, so not visible locally but is shared deploy risk.
* `prisma generate` not in `build` before fix (now `prisma generate && next build` + `postinstall`) → stale `PrismaClient` after `schema.prisma` change → `Error: Can't find model` at runtime for both endpoints.

### B. Prisma schema compatibility

* `User.email` / `phoneNumber` `@unique` `TEXT` **case-sensitive** → `Test@Example.com` vs `test@example.com` are distinct to DB, but login lowercases, register must too. Pre-fix register checked raw `email` → miss → `P2002` → 500. Shared by both (login lowercases correctly, register did not).
* All required `User` fields (`firstName`, `lastName`, `email`, `phoneNumber`, `passwordHash`, `role`) present; `@map` correctly maps `firstName→first_name`; no missing column. No FK needed for user creation.
* `Role` enum `USER|ADMIN` correct; no mismatch.

### C. Password hashing — consistent but shared `SESSION_SECRET` risk

* Both use `bcryptjs` 12: `register` → `hashPassword` (12), `login` → `verifyPassword` `compare` — **compatible**. No double-hash.
* Shared `lib/auth.ts:getSecret()` throws `SESSION_SECRET must be >=32 chars` if Railway env missing or `<32` → happens in `setSessionCookie` **after** `User.create` (register) or `findUnique`+`compare` (login) → both would 500 after DB work. Register now catches and returns `201` with `warning:SESSION_NOT_SET`; login has no catch so same throw would 500.

### D. Environment

* Local `.env` has `DATABASE_URL` Railway, `SESSION_SECRET` 64 chars, `ADMIN_*` `Arsenal2026$` (rotated), `KORA_MOCK=true` — valid. But register `P2002` 500 occurred despite valid env, proving env not sole cause.
* Railway production injects same vars; if `SESSION_SECRET` differs between build and runtime, `signSession` (login/register) and `verifySession` (me, dashboard) use different secrets → session created but `getSession` returns null → appears as login “succeeds” but no session persists. Not the current empty-body 500, but shared.
* No `NEXTAUTH_*` needed — custom `sd_session` only.

### E. Session infrastructure (shared `lib/auth.ts` + `middleware.ts`)

* `signSession` `HS256` `sub=userId`+`role`+`exp 7d`, `verifySession` `jwtVerify` — correct.
* `setSessionCookie` `httpOnly true, secure===production, sameSite lax, path /` — correct for `localhost` vs `https://…railway.app`.
* `getSession` does `jwtVerify` + `exp` + `findUnique isActive/role` — both endpoints call it indirectly via `me` after login. If DB down, `getSession` `findUnique` throws → `me` would 500, but no top-level catch there either (less critical).
* `middleware.ts` only checks `cookie presence`, not `jwtVerify` — shared, but not cause of empty body; failed `jwtVerify` is handled in `getSession` returning null, not throw.

### Summary of shared defects causing **both** to fail with same frontend error

1. **Register:** case-sensitive duplicate check → `P2002` → uncaught → 500 empty.
2. **Both:** no top-level `try/catch` guaranteeing `application/json` on any `prisma`/`getSecret`/`bcrypt` throw → any shared infra hiccup (DB `P1001`, secret) → 500 empty.
3. **Both frontends:** `await res.json()` on `""`/HTML → `Unexpected end of JSON input` masks real `409`/`401`/`500`.
4. **Deploy:** `prisma/migrations` untracked + `build` without `prisma generate` → shared client/schema drift risk for both.

---

## 4. What Already Fixed (earlier phases) vs What Remains

* **Fixed:** `prisma/seed.ts` now `update:{passwordHash,email}` + `emailLower` (admin `Arsenal2026$` stale 401 gone); `lib/validation.ts` `email.transform(lower)`; `app/api/auth/login` `rawIdentifier.trim` + `findUnique email|phone` + strict `normalizeKePhone →401`; `app/api/auth/register` now has duplicate lower+`P2002` catch and `201` shape. Those prevent register `P2002 500` in isolation.
* **Remaining for this unified fix:** `login` route needs same top-level JSON guarantee and consistent `{success, code}` shape; both frontends need shared `res.text()→JSON.parse` guard with `code` mapping; `lib/api-client.ts` shared utility; `package.json` already `prisma generate`, but need docs/commit of migrations and Railway verification.

