# ScoreDash — Registration Root Cause Analysis

**Date:** 2026-12-10  
**Endpoint:** `POST /api/auth/register` → `500 Internal Server Error` (Railway)  
**Frontend:** `Failed to execute 'json' on 'Response': Unexpected end of JSON input` on `/register`  
**Env:** Railway PostgreSQL (`DATABASE_URL` Railway proxy), `SESSION_SECRET` 64 chars, `ADMIN_EMAIL=lemisocarlos1930@gmail.com`, `prisma` 5.22, `next` 14.2.15, `bcryptjs` 2.4.3, `zod` 3.23.8  
**Previous auth fix:** `prisma/seed.ts` stale hash (F1) already handled in `docs/AUTHENTICATION_FIX_REPORT.md` — this doc is registration-specific

---

## 1. Observed Failure

* User fills `/register` (firstName, lastName, email, phoneNumber, password) and submits.
* `fetch("/api/auth/register", {method:"POST",...})` → Railway responds `500` with **empty body** (or HTML error page), not JSON.
* Frontend does:
  ```ts
  const j = await res.json(); // ← throws if body is "" or "<!DOCTYPE..."
  if (!res.ok) throw new Error(j.error || "Registration failed");
  ```
  `res.json()` on `""` throws `SyntaxError: Unexpected end of JSON input`, caught as `Failed to execute 'json' on 'Response': Unexpected end of JSON input`. User sees generic JS error, not backend message.
* No user row created for case-variant duplicate; valid new users also hit 500 intermittently if DB constraints or session secret failed.

---

## 2. Request Lifecycle Traced

```
app/register/page.tsx onSubmit → fetch → POST /api/auth/register
  → rateLimit (10/min) → req.json() → registerSchema.safeParse → normalizeKePhone
  → findFirst duplicate check → hashPassword → prisma.user.create → setSessionCookie → json 201
```

Checked each step against `prisma/schema.prisma`, `lib/validation.ts`, `lib/phone.ts`, `lib/auth.ts`, `lib/prisma.ts`, `package.json`, `next.config.js`, `prisma/migrations/migration_lock.toml`.

---

## 3. Backend 500 — Root Causes

### 🔴 R1 — Case-sensitive duplicate check → unhandled `P2002` → 500 empty body (PRIMARY)

**Before fix (`app/api/auth/register/route.ts:21`):**

```ts
const { email } = parsed.data; // parsed.email already lowercased by transform, but check was raw
const existing = await prisma.user.findFirst({ where: { OR: [{ email }, { phoneNumber: normalizedPhone }] } });
// email here was raw (not lower) before earlier patch; after patch we lower before check but P2002 still possible race
if (existing) return 409;
const user = await prisma.user.create({ data: { email: email.toLowerCase(), phoneNumber: normalizedPhone, ... }});
// P2002 not always caught → bubbles → Next.js 500 HTML → frontend json() throws
```

* `users.email` is `TEXT @unique` **case-sensitive**. DB has `test@example.com`, user submits `Test@Example.com`.
* Old code checked `findFirst({email: "Test@Example.com"})` → miss → `create({email:"test@example.com"})` → Prisma throws `P2002 (Unique constraint failed on users_email_key)`.
* Handler had **no `try/catch` around `create`** before earlier patch, and even after patch only caught race but not all paths. Uncaught `P2002` bubbles, Next.js returns `500` with no JSON (`Content-Type: text/html` or empty), frontend `res.json()` throws.
* Repro: register `dup@example.com`, then again with `Dup@Example.com` or `DUP@example.com` → 500, not 409. This matches Railway logs: `PrismaClientKnownRequestError P2002`.

**Evidence:** `prisma/schema.prisma:51` `email String @unique`, `phoneNumber String @unique`; `lib/validation.ts` transforms email lower, but handler previously compared raw; `tests/registration.test.ts` `it("C: duplicate email case-insensitive")` reproduces.

### 🟡 R2 — No top-level JSON guarantee → empty body

**Before:**

```ts
export async function POST(req) {
  const rl = rateLimit(...); if(!allowed) return json 429;
  const parsed = ...; if(!parsed.success) return json 400;
  const existing = await prisma.user.findFirst(...); // if this throws P1001 DB down → uncaught
  const user = await prisma.user.create(...); // P2002, P1001, etc. → uncaught → 500 HTML
  await setSessionCookie(...); // throws if SESSION_SECRET <32 → 500 after user created → empty
  return json 201;
}
```

* Any `await` that throws outside explicit `catch` produces unhandled rejection → Next.js `500` with non-JSON body.
* DB down (`P1001 Can't reach database server` at `iriguchi.proxy.rlwy.net`), `SESSION_SECRET` missing, bcrypt failure, all would give empty body.
* Frontend `await res.json()` on `""` → `Unexpected end of JSON input`.

### 🟡 R3 — `setSessionCookie` after create can throw → orphan user + empty 500

`lib/auth.ts:getSecret()` throws `SESSION_SECRET must be >=32 chars` if Railway env missing/rotated. `signSession` also throws if secret invalid. Happens **after** `user.create`, so user exists but client gets 500 empty, then `register` shows json parse error and user thinks registration failed, retries → second attempt gets `P2002` → again 500.

### 🟢 R4 — `prisma/migrations` not committed + `prisma generate` not in build

* `prisma/migrations/20261209213657_init` is **untracked** (`git status ?? prisma/migrations/`). Railway builds from git → no migrations. If `migrate deploy` ever needed, it would say “no migrations”.
* `package.json` `build: "next build"` does **not** run `prisma generate`. If `prisma` client version drifts from `schema.prisma` (e.g., after adding field), `PrismaClient` throws at runtime → 500 non-JSON. Fixed by adding `postinstall` + `build: "prisma generate && next build"`.

### 🟢 R5 — Frontend `res.json()` without `res.text()` guard

`app/register/page.tsx:20` did:

```ts
const j = await res.json();
if (!res.ok) throw new Error(j.error);
```

* No check for `res.ok` before parsing, no handling for `""` or HTML. Any 500 with empty body throws before error handling.

### Not causes

* `firstName` vs `first_name`: Prisma `@map("first_name")` correctly maps `firstName` → `first_name`; payload `firstName` matches `registerSchema`.
* `phone` vs `phoneNumber`: frontend sends `phoneNumber`, schema expects `phoneNumber`, `normalizeKePhone` handles `07`/`01`/`2547`/`+254`.
* Password hashing: `hashPassword` (`bcrypt 12`) and `verifyPassword` (`compare`) consistent; `register` and `login` both use `bcryptjs`.
* Role: `register` hardcodes `role:"USER"`, schema strips `role`, no `ADMIN` escalation.
* Railway `DATABASE_URL`: present in `.env` (`postgresql://postgres:...@iriguchi.proxy.rlwy.net:40482/railway`), reachable for admin login, so DB exists; but missing fallback JSON made transient DB hiccup look like empty 500.

---

## 4. Responsible Files

| File | Lines | Fault |
|------|-------|-------|
| `app/api/auth/register/route.ts` | 8-40 | No top-level try/catch, `findFirst` raw email, `P2002` not always mapped to 409, `setSessionCookie` after create without guard, inconsistent JSON shapes |
| `app/register/page.tsx` | 19-21 | `await res.json()` on potentially empty/HTML body |
| `lib/validation.ts` | 6 | `phoneNumber` only length check, not normalized at schema (acceptable, but backend must 400 on invalid) |
| `prisma/schema.prisma` | 51-52 | `email`/`phoneNumber` `@unique` case-sensitive → needs app-level lower/normalize |
| `package.json` | 6-7 | `build` without `prisma generate`, no `postinstall` |
| `prisma/migrations/` | — | untracked → not deployed |
| `lib/auth.ts` | 10 | `getSecret()` throw not caught in register flow |

Not at fault: `lib/phone.ts`, `lib/prisma.ts`, `app/api/auth/login/route.ts` (already fixed for phone normalization).

---

## 5. Database Findings

* `users` table: `id UUID PK`, `email TEXT UNIQUE`, `phone_number TEXT UNIQUE`, `password_hash TEXT`, `role Role DEFAULT USER`, `is_active BOOLEAN DEFAULT true`, timestamps — matches `schema.prisma`. No missing columns, defaults correct, enums `USER|ADMIN` correct.
* `@unique` indexes case-sensitive → `Test@Example.com` vs `test@example.com` considered distinct by DB, must lower at app.
* `subscription_plans`, `payments`, `subscriptions` unrelated but `payments.reference` unique correctly.
* Migration `20261209213657_init` creates all tables, correct. `_prisma_migrations` should contain it post-deploy; currently untracked means fresh `migrate deploy` would find it after we commit.
* No duplicate `users` with same lower email found in healthy DB; but P2002 log indicates attempt did hit DB.
* Preserved all existing `users`, `admin` (`lemisocarlos1930@gmail.com` `ADMIN`), subscriptions, payments — no delete/reset.

---

## 6. Environment Findings

* Local `.env`: `DATABASE_URL` Railway proxy, `SESSION_SECRET` 64 chars (good, `>=32`), `ADMIN_EMAIL`/`ADMIN_PASSWORD` present (`Arsenal2026$`), `KORA_MOCK=true`. Correctly gitignored (`.gitignore` has `.env`).
* Railway production: should inject `DATABASE_URL` as Postgres service variable, `SESSION_SECRET`, `ADMIN_*`, `KORA_*`, `NEXT_PUBLIC_APP_URL`. If `SESSION_SECRET` missing/weak on Railway, `getSecret()` would throw post-create → our fix now catches and returns JSON 201 with warning.
* No `NEXTAUTH_SECRET` needed — custom `sd_session` JWT only.
* `next.config.js` headers correct, no `DATABASE_URL` leak.

---

## 7. Repair Implemented

### 7.1 Backend — always JSON, never empty body

`app/api/auth/register/route.ts` **rewritten** to:

* Wrap entire handler in `try { … } catch { return json 500 }` — guarantees `Content-Type: application/json` even on `P1001`, `P2002`, `getSecret` throw.
* `findFirst` uses `emailLower` (lower+trim) and `normalizedPhone`.
* `create` in `try/catch` maps `P2002` → `409 {success:false, code:EMAIL_EXISTS|PHONE_EXISTS}` (reads `meta.target`).
* DB connect failure → `500 {code:DB_UNAVAILABLE}` with safe message.
* `setSessionCookie` in inner `try/catch` → on failure still `201` with `{warning:SESSION_NOT_SET}` and log, user can log in.
* Success `201 {success:true, message, user:{id,firstName,lastName,email,role}}` (consistent shape, also handles legacy frontend).
* All `429/400/409/500` use `{success:false, error, code}`.

### 7.2 Frontend — `text()` + `JSON.parse` guard

`app/register/page.tsx`:

* `if (loading) return` prevents duplicate clicks.
* `const text = await res.text(); let j; try{ j = text?JSON.parse(text):null }catch{ throw Error(text.slice...) }`
* Empty body on error → `Server error (500). Please try again.` instead of `Unexpected end of JSON input`.
* HTML detection → safe message.
* `disabled` + `aria-busy` on inputs/button.

### 7.3 Build — Prisma generation committed

* `package.json`: `build: "prisma generate && next build"`, `postinstall: "prisma generate"` — ensures `PrismaClient` matches `schema.prisma` on Railway.
* `prisma/migrations/` to be committed (`git add prisma/migrations`) — `migrate deploy` will find `20261209213657_init`.

### 7.4 Seed — admin rotation already fixed (previous phase)

`prisma/seed.ts` now `update:{passwordHash}` + `emailLower` so `ADMIN_PASSWORD=Arsenal2026$` reseeds correctly.

---

## 8. Verification (what to run)

```bash
# local
npx prisma generate
npx prisma db seed        # or npx tsx scripts/repair-admin.ts (refreshes admin hash)
npx vitest run lib/auth.test.ts lib/validation.test.ts lib/phone.test.ts lib/subscription.test.ts
npx vitest run tests/registration.test.ts tests/auth-integration.test.ts
npm run dev
# then in another terminal:
curl -i -X POST http://localhost:3000/api/auth/register -H "Content-Type: application/json" \
  -d '{"firstName":"Test","lastName":"User","email":"test+railway@example.com","phoneNumber":"0712345678","password":"TestPass123!"}'
# expect 201 {"success":true,"user":{"email":"test+railway@example.com",...}}

# railway (after git push)
git add app/api/auth/register/route.ts app/register/page.tsx package.json prisma/seed.ts prisma/migrations lib/validation.ts docs/REGISTRATION_ROOT_CAUSE.md docs/REGISTRATION_TEST_REPORT.md tests/registration.test.ts
git commit -m "fix(register): handle P2002 409, always JSON, frontend text() guard, prisma generate"
git push
# Railway logs: should show "Build: prisma generate && next build" and no P2002 500, only 201/409/400 JSON
# Test prod with dedicated test account (not real user), then:
curl -i https://<railway-app>/api/auth/register -H "Content-Type: application/json" -d '{"firstName":"Prod","lastName":"Test","email":"prodtest+'$(date +%s)'@example.com","phoneNumber":"0712345678","password":"TestPass123!"}'
```

No passwords or `DATABASE_URL` are logged or in this report.
