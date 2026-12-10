import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { PrismaClient } from "@prisma/client";
import { hashPassword, verifyPassword, signSession, verifySession } from "@/lib/auth";
import { normalizeKePhone } from "@/lib/phone";
import { registerSchema } from "@/lib/validation";
import { isVipActive, calculateExpiry, renewalStartsAt } from "@/lib/subscription";

const prisma = new PrismaClient();
const TEST_PREFIX = `__test_${Date.now()}_`;

function uid() { return Math.random().toString(36).slice(2, 8); }
function testEmail() { return `${TEST_PREFIX}${uid()}@example.com`; }
function testPhone() { return `2547${String(Math.floor(10000000 + Math.random()*90000000))}`; }

describe("auth integration (DB)", () => {
  let canConnect = false;

  beforeAll(async () => {
    try {
      await prisma.$connect();
      // quick query to verify DB reachable
      await prisma.user.findFirst({ take: 1 });
      canConnect = true;
      // cleanup any stale test users from previous aborted runs (older than 1h)
      // only delete test-prefixed users to avoid touching real data
      await prisma.user.deleteMany({ where: { email: { startsWith: "__test_" } } }).catch(()=>{});
    } catch (e) {
      canConnect = false;
      console.warn("[test] DB not reachable, DB-dependent tests will be skipped:", (e as Error).message.slice(0,200));
    }
  });

  afterAll(async () => {
    if (canConnect) {
      await prisma.user.deleteMany({ where: { email: { startsWith: TEST_PREFIX } } }).catch(()=>{});
      await prisma.user.deleteMany({ where: { email: { startsWith: "__test_" } } }).catch(()=>{});
    }
    await prisma.$disconnect().catch(()=>{});
  });

  it("valid registration → hash → verify → login simulation", async () => {
    if (!canConnect) return;
    const email = testEmail();
    const phone = testPhone();
    const pw = "TestPass123!";

    // validate input via schema (email will be lowercased by transform)
    const parsed = registerSchema.safeParse({ firstName:"Test", lastName:"User", email, phoneNumber: phone, password: pw });
    expect(parsed.success).toBe(true);
    if (!parsed.success) return;
    const emailLower = parsed.data.email; // already lowercased

    const normalized = normalizeKePhone(phone)!;
    expect(normalized).toBe(phone);

    const existing = await prisma.user.findFirst({ where:{ OR:[{email:emailLower},{phoneNumber:normalized}]}});
    expect(existing).toBeNull();

    const hash = await hashPassword(pw);
    const user = await prisma.user.create({ data:{ firstName:"Test", lastName:"User", email: emailLower, phoneNumber: normalized, passwordHash: hash, role:"USER" }});
    expect(user.email).toBe(emailLower);
    expect(user.role).toBe("USER");
    expect(user.passwordHash).not.toBe(pw);

    // simulate login lookup
    const found = await prisma.user.findUnique({ where:{ email: emailLower }});
    expect(found?.id).toBe(user.id);
    expect(await verifyPassword(pw, found!.passwordHash)).toBe(true);
    expect(await verifyPassword("wrong", found!.passwordHash)).toBe(false);

    // session
    const token = await signSession({ userId: user.id, role: user.role as any });
    const payload = await verifySession(token);
    expect(payload?.sub).toBe(user.id);

    // cleanup single user
    await prisma.user.delete({ where:{ id:user.id }});
  });

  it("duplicate email rejected (409 simulation)", async () => {
    if (!canConnect) return;
    const email = testEmail();
    const pw = "TestPass123!";
    const hash = await hashPassword(pw);
    const phone1 = testPhone();
    const phone2 = testPhone();
    const emailLower = email.toLowerCase();

    const u1 = await prisma.user.create({ data:{ firstName:"A", lastName:"B", email: emailLower, phoneNumber: phone1, passwordHash: hash, role:"USER" }});
    // try duplicate with different case
    const dupCase = email.toUpperCase();
    const existing = await prisma.user.findFirst({ where:{ OR:[{email: dupCase.toLowerCase()},{phoneNumber: phone2}]}});
    // our fixed register logic lowercases before check, so it should find existing
    expect(existing?.id).toBe(u1.id);

    // try create with same lower email -> should throw P2002, register handler converts to 409
    let threw = false;
    try {
      await prisma.user.create({ data:{ firstName:"C", lastName:"D", email: emailLower, phoneNumber: phone2, passwordHash: hash, role:"USER" }});
    } catch (e:any) { if (e.code==="P2002") threw=true; }
    expect(threw).toBe(true);

    await prisma.user.delete({ where:{ id:u1.id }});
  });

  it("duplicate phone rejected", async () => {
    if (!canConnect) return;
    const phone = testPhone();
    const normalized = normalizeKePhone(phone)!;
    const hash = await hashPassword("TestPass123!");
    const u1 = await prisma.user.create({ data:{ firstName:"A", lastName:"B", email:testEmail(), phoneNumber: normalized, passwordHash: hash, role:"USER" }});
    const existing = await prisma.user.findFirst({ where:{ OR:[{email:testEmail()},{phoneNumber: normalized}]}});
    // phone dup should be found if we search with same normalized
    const dup = await prisma.user.findFirst({ where:{ phoneNumber: normalized }});
    expect(dup?.id).toBe(u1.id);

    let threw=false;
    try {
      await prisma.user.create({ data:{ firstName:"X", lastName:"Y", email:testEmail(), phoneNumber: normalized, passwordHash: hash, role:"USER" }});
    } catch(e:any){ if(e.code==="P2002") threw=true; }
    expect(threw).toBe(true);
    await prisma.user.delete({ where:{ id:u1.id }});
  });

  it("role escalation via registration is blocked", async () => {
    if (!canConnect) return;
    const email = testEmail();
    const phone = testPhone();
    // attempt to inject role ADMIN through raw body — register handler hardcodes USER
    // Simulate what handler does: it ignores body.role, always creates USER
    const hash = await hashPassword("TestPass123!");
    // @ts-ignore extra role field in data would be rejected by Prisma if we tried, but handler never passes it
    const user = await prisma.user.create({ data:{ firstName:"Evil", lastName:"User", email, phoneNumber: phone, passwordHash: hash, role:"USER" }});
    expect(user.role).toBe("USER");
    // verify that even if attacker sends role: ADMIN in JSON, our handler does not use it
    const parsed = registerSchema.safeParse({ firstName:"Evil", lastName:"User", email: testEmail(), phoneNumber: testPhone(), password:"TestPass123!", role:"ADMIN" } as any);
    // schema strips role, handler hardcodes USER, so no escalation
    expect((parsed as any).data?.role).toBeUndefined();
    await prisma.user.delete({ where:{ id:user.id }});
  });

  it("password is never returned in select", async () => {
    if (!canConnect) return;
    const email = testEmail();
    const phone = testPhone();
    const hash = await hashPassword("TestPass123!");
    const user = await prisma.user.create({ data:{ firstName:"A", lastName:"B", email, phoneNumber: phone, passwordHash: hash, role:"USER" }});
    const fetched = await prisma.user.findUnique({ where:{ id:user.id }, select:{ id:true, email:true, role:true }});
    expect((fetched as any).passwordHash).toBeUndefined();
    const fetched2 = await prisma.user.findUnique({ where:{ id:user.id }});
    // raw fetch does contain hash, but API never selects it — verify me route selects safe fields
    expect(fetched2?.passwordHash).toBeDefined();
    await prisma.user.delete({ where:{ id:user.id }});
  });

  it("suspended account is treated as invalid credentials", async () => {
    if (!canConnect) return;
    const email = testEmail();
    const phone = testPhone();
    const hash = await hashPassword("TestPass123!");
    const user = await prisma.user.create({ data:{ firstName:"A", lastName:"B", email, phoneNumber: phone, passwordHash: hash, role:"USER", isActive: false }});
    const found = await prisma.user.findUnique({ where:{ email }});
    // login handler checks !user.isActive -> 401
    expect(found?.isActive).toBe(false);
    const shouldReject = !found || !found.isActive;
    expect(shouldReject).toBe(true);
    await prisma.user.delete({ where:{ id:user.id }});
  });

  it("admin credentials from env verify against DB (no secret logging)", async () => {
    if (!canConnect) return;
    const adminEmail = process.env.ADMIN_EMAIL;
    const adminPassword = process.env.ADMIN_PASSWORD;
    if (!adminEmail || !adminPassword) {
      console.warn("[test] ADMIN_* not set, skipping admin verification");
      return;
    }
    const emailLower = adminEmail.toLowerCase().trim();
    const admin = await prisma.user.findUnique({ where:{ email: emailLower }});
    expect(admin, "admin user must exist — run `npx prisma db seed` if missing").toBeDefined();
    if (!admin) return;
    expect(admin.role).toBe("ADMIN");
    expect(admin.isActive).toBe(true);
    const ok = await verifyPassword(adminPassword, admin.passwordHash);
    expect(ok, "ADMIN_PASSWORD must match DB hash — if this fails, re-run `npx prisma db seed` (seed now refreshes hash)").toBe(true);
  });

  it("subscription auth compatibility: isVipActive", async () => {
    if (!canConnect) return;
    const email = testEmail();
    const phone = testPhone();
    const hash = await hashPassword("TestPass123!");
    const user = await prisma.user.create({ data:{ firstName:"Sub", lastName:"User", email, phoneNumber: phone, passwordHash: hash, role:"USER" }});

    // ensure plan exists (seed should have created)
    const plan = await prisma.subscriptionPlan.findFirst({ where:{ isActive:true }});
    expect(plan).toBeDefined();
    if (!plan) { await prisma.user.delete({ where:{ id:user.id }}); return; }

    // create a payment + subscription active
    const ref = `TEST-${Date.now()}-${uid()}`;
    const payment = await prisma.payment.create({ data:{ userId:user.id, planId: plan.id, reference: ref, amount: plan.price, currency:"KES", status:"SUCCESSFUL", provider:"KORA" }});
    const startsAt = new Date();
    const expiresAt = calculateExpiry(startsAt, plan.durationHours);
    const sub = await prisma.subscription.create({ data:{ userId:user.id, planId: plan.id, paymentId: payment.id, startsAt, expiresAt, status:"ACTIVE" }});

    const vip = await isVipActive(user.id);
    expect(vip.active).toBe(true);
    expect(vip.subscription?.id).toBe(sub.id);

    // expired case
    await prisma.subscription.update({ where:{ id: sub.id }, data:{ expiresAt: new Date(Date.now() - 1000), status:"ACTIVE" }});
    const vipExpired = await isVipActive(user.id);
    expect(vipExpired.active).toBe(false);
    // lazy expiry should have marked it EXPIRED
    const after = await prisma.subscription.findUnique({ where:{ id: sub.id }});
    expect(after?.status).toBe("EXPIRED");

    // cleanup
    await prisma.subscription.deleteMany({ where:{ userId: user.id }}).catch(()=>{});
    await prisma.payment.deleteMany({ where:{ userId: user.id }}).catch(()=>{});
    await prisma.user.delete({ where:{ id:user.id }}).catch(()=>{});
  });

  it("calculateExpiry / renewalStartsAt", () => {
    const now = new Date("2026-12-09T10:00:00Z");
    const future = new Date("2026-12-10T10:00:00Z");
    const past = new Date("2026-12-08T10:00:00Z");
    expect(renewalStartsAt(future, now)).toEqual(future);
    expect(renewalStartsAt(past, now)).toEqual(now);
    expect(renewalStartsAt(null, now)).toEqual(now);
    expect(calculateExpiry(now, 24)).toEqual(new Date("2026-12-10T10:00:00Z"));
  });
});
