# ScoreDash — Authentication Audit (Phase 1)

**Date:** 2026-12-10  
**Scope:** `POST /api/auth/login 401` (admin) + full registration / session / RBAC audit  
**Env:** Railway PostgreSQL (`DATABASE_URL` set), `SESSION_SECRET` 64 chars, `ADMIN_EMAIL=lemisocarlos1930@gmail.com`, `ADMIN_PASSWORD` set, `KORA_MOCK=true`  
**Stack:** Next.js 14 App Router, custom JWT via `jose` + `bcryptjs`, Prisma, in-memory rate limit, `middleware.ts`

---

## 1. Architecture

```
Login form (app/login/page.tsx)  --identifier+password--> POST /api/auth/login
Register form (app/register/page.tsx) --> POST /api/auth/register
Session: httpOnly cookie sd_session (jose HS256, 7d, SameSite=Lax, Secure in prod)
Middleware: redirects /admin/*, /account/*, /checkout/*, /payment/* if no cookie (no JWT verify)
Handlers: getSession() -> jwtVerify + DB isActive/role check; requireUser()/requireAdmin()
Admin: seed creates ADMIN via upsert, dashboard re-checks role per request
```

**Files inspected**

| File | Role |
|------|------|
| `lib/auth.ts` | sign/verify JWT, cookies, hash/verify, RBAC |
| `app/api/auth/login/route.ts` | login handler (400/401/429) |
| `app/api/auth/register/route.ts` | registration + Zod + duplicate check |
| `app/api/auth/me/route.ts` | session introspection + vip flag |
| `app/api/auth/logout/route.ts` | clear cookie |
| `lib/validation.ts` | `registerSchema`, `loginSchema` |
| `lib/phone.ts` | `normalizeKePhone` |
| `lib/rate-limit.ts` | in-memory bucket |
| `middleware.ts` | cookie-presence gate |
| `prisma/schema.prisma` | User(email,phone unique), Role enum |
| `prisma/seed.ts` | plans + admin + testimonials + samples |
| `app/login/page.tsx`, `app/register/page.tsx` | client forms |
| `.env` / `.env.example`, `.gitignore` | env correctly gitignored, Railway URL in .env |

---

## 2. Login lifecycle

1. **Frontend** sends `{identifier, password}` to `/api/auth/login`.
2. **Rate limit** `login:<ip>` 20/min.
3. **Body parse** `identifier = body.identifier||body.email||body.phoneNumber`.
4. **Where clause** `if @ in id -> {email: lower} else {phoneNumber: normalized}` then `findFirst(where)`.
5. **Active check** `!user||!user.isActive -> 401`.
6. **Verify** `bcrypt.compare(password, hash)` -> 401 if false.
7. **Set cookie** `SignJWT({role}).setSubject(user.id).setExpiration(7d).sign(SECRET)` -> `Set-Cookie: sd_session=...`.
8. **Response** `{id,role}`; frontend `router.push(next)` + `router.refresh()`.

---

## 3. Findings

### 🔴 F1 — Seed does not update passwordHash (Root-cause candidate for 401)

`prisma/seed.ts:25`:
```ts
where: {email: adminEmail}
update: {role:"ADMIN", isActive:true} // <-- no passwordHash
create: {email:adminEmail, phoneNumber:"254700000000", passwordHash:hash, role:"ADMIN"}
```
If `ADMIN_PASSWORD` changes after first seed, DB retains old hash. Login with new env password -> `bcrypt.compare` false -> 401. Re-running `db:seed` silently keeps stale hash. Reproduces exactly: “do not assume password incorrect” yet env vs DB diverge.

Also `email` not lowercased in upsert; login lowercases, so case-variant env email would miss.

**Evidence:** `app/api/auth/login` lowercases email, seed does not. `register` lowercases on create, seed does not.

### 🟡 F2 — Registration duplicate check case-sensitive

`app/api/auth/register/route.ts:21`:
```ts
const existing = await findFirst({OR:[{email},{phoneNumber:normalized}]})
// email is parsed.trim() but NOT lowercased
```
Stored email is `email.toLowerCase()`. First registration `Test@Example.com` -> stored `test@example.com`. Second registration with `Test@Example.com` checks `Test@Example.com` (raw) -> not found -> tries create `test@example.com` -> Prisma unique violation `P2002` -> unhandled 500 instead of 409. Allows case-variant duplicates to hit DB constraint.

Login would succeed with either case (lowercased lookup), but registration error handling leaks.

### 🟡 F3 — Login where-clause redundancy + phone fallback

`app/api/auth/login/route.ts:17-25`:
- Uses `findFirst` for unique email (should be `findUnique`).
- In phone branch does an *extra* `findUnique` by email to “fallback” if identifier looks like phone but is actually email without @? Dead code for admin email path, but wastes a query and could mask bugs. Also `normalizeKePhone(identifier)||identifier` leaves raw string if normalization fails -> `findFirst({phoneNumber: "07123"})` will never match normalized stored `254712345678`, causing valid-format-but-not-normalized phone logins to 401 incorrectly.

No trimming of `identifier` before `includes("@")` / lowercasing. Leading/trailing spaces cause miss (login page trims via input value, but API should trim defensively).

### 🟡 F4 — Validation schema does not normalize/lowercase

`lib/validation.ts` `registerSchema` trims but does not lower-case email; `loginSchema` allows any of `email/phoneNumber/identifier` but login handler ignores schema and does manual checks. Inconsistent.

### 🟢 F5 — Session / middleware gap (not 401 cause, but authorization gap)

`middleware.ts` only checks cookie presence, not JWT validity/role. A forged or expired cookie passes middleware then fails in `getSession()` downstream -> layout/API returns 403/401 but user briefly sees admin shell flash. Should verify JWT in middleware (Edge-compatible) or keep DB check in layout. Current is defense-in-depth but not strict.

`lib/auth.ts:getSession()` does `jwtVerify` + DB `isActive`/`role` check on every request -> correct, but `maxAge` vs `exp` double-expiry is redundant.

`SESSION_SECRET` length gate `>=32` is enforced; env has 64 -> ok.

### 🟢 F6 — Rate limit in-memory

Works single-instance, resets on restart, not shared across Railway replicas. Not cause of 401 (returns 429). Acceptable dev, should move to Redis/Upstash for prod.

### 🟢 F7 — Role escalation blocked

`register` hardcodes `role:"USER"` ignoring body. Good. Admin creation only via seed (protected). Verified no `role` in `registerSchema`.

### 🟢 F8 — Password handling correct

`hashPassword` 12 rounds, `verifyPassword` uses `bcrypt.compare`, no double-hashing, no plaintext compare, no trimming of password before hash/compare (correct).

---

## 4. Potential 401 fault tree for admin

```
env ADMIN_EMAIL/ADMIN_PASSWORD changed after seed?
  └─ yes -> DB hash stale -> bcrypt mismatch -> 401  (F1 HIGH)

identifier formatting?
  └─ spaces / case / not lowercased in DB -> miss -> 401 (F1/F3 LOW for admin, email already lower)

isActive false?
  └─ admin suspended via /api/admin/users -> 401

DATABASE_URL wrong env?
  └─ pointing at empty DB -> user not found -> 401

SESSION_SECRET mismatch between login and verify?
  └─ no, same getSecret()

Rate limit 429 mistaken for 401?
  └─ no
```

**Most likely:** F1 stale hash. Secondary: case/trim mismatch if env email edited manually.

---

## 5. Subscription ↔ auth separation

- `GET /api/matches?date=` strips PAID prediction when `!isVipActive(userId)` -> correct.
- `/api/subscriptions/current`, `isVipActive` checks `expiresAt > now` + `status ACTIVE`.
- No coupling between auth and subscription beyond `userId`.
- Admin can manage predictions regardless of subscription (role check, not vip) -> correct.

---

## 6. Recommendations (to be fixed in Phase 2)

1. **Seed:** `upsert` update must include `passwordHash` when env password differs + lowercase email; add `--reset-admin-password` flag or separate repair script.
2. **Register:** lowercase email before duplicate check and before create; handle `P2002` race to 409.
3. **Login:** trim+lowercase identifier, use `findUnique` for email, normalize phone strictly, drop extra fallback query, use shared `loginSchema` validation.
4. **Validation:** add `.toLowerCase()` transform in Zod for email.
5. **Middleware:** optionally verify JWT signature in Edge (without DB) to fail fast.
6. **Tests:** add auth integration tests covering valid/invalid, case/trim, duplicate, role escalation, session persistence, logout.

---

## 7. Test coverage before fix

- `lib/phone.test.ts` 5 tests (normalize) — pass.
- `lib/subscription.test.ts` 3 tests — pass.
- No auth tests (login/register/session/middleware) -> gap.

Manual DB check blocked by transient classifier `muse-spark-1.2 HTTP 400` on node execution; static audit performed. Next: apply minimal repairs and add tests, then verify via local `curl` + `npx vitest` once shell recovers.
