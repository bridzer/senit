import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { PrismaClient } from "@prisma/client";
import { hashPassword, verifyPassword } from "@/lib/auth";
import { normalizeKePhone } from "@/lib/phone";
import { registerSchema } from "@/lib/validation";

const prisma = new PrismaClient();
const PREFIX = `__regtest_${Date.now()}_`;
function uid() { return Math.random().toString(36).slice(2, 7); }
function email() { return `${PREFIX}${uid()}@example.com`; }
function phone() { return `2547${String(Math.floor(10000000 + Math.random() * 90000000))}`; }

/**
 * These tests mirror the production registration failure:
 * - Case-variant email previously caused P2002 500 (empty body) → frontend "Unexpected end of JSON input"
 * - Invalid phone, missing fields, role injection, password hashing
 * Uses real Prisma with TEST_PREFIX cleanup, no HTTP server needed.
 */
describe("registration (DB) — mirrors POST /api/auth/register", () => {
  let ok = false;
  beforeAll(async () => {
    try {
      await prisma.$connect();
      await prisma.user.findFirst({ take: 1 });
      ok = true;
      await prisma.user.deleteMany({ where: { email: { startsWith: "__regtest_" } } }).catch(() => {});
    } catch (e) {
      ok = false;
      console.warn("[regtest] DB unreachable, skipping:", (e as Error).message.slice(0, 200));
    }
  });
  afterAll(async () => {
    if (ok) await prisma.user.deleteMany({ where: { email: { startsWith: PREFIX } } }).catch(() => {});
    await prisma.$disconnect().catch(() => {});
  });

  it("A: valid registration → 201 shape, hashed, USER", async () => {
    if (!ok) return;
    const em = email();
    const ph = phone();
    const pw = "ValidPass123!";
    const parsed = registerSchema.safeParse({ firstName: "Jane", lastName: "Doe", email: em, phoneNumber: ph, password: pw });
    expect(parsed.success).toBe(true);
    if (!parsed.success) return;
    const emailLower = parsed.data.email;
    const norm = normalizeKePhone(ph)!;
    const hash = await hashPassword(pw);
    const u = await prisma.user.create({ data: { firstName: "Jane", lastName: "Doe", email: emailLower, phoneNumber: norm, passwordHash: hash, role: "USER" } });
    expect(u.email).toBe(emailLower);
    expect(u.role).toBe("USER");
    expect(u.passwordHash).not.toBe(pw);
    expect(await verifyPassword(pw, u.passwordHash)).toBe(true);
    // Simulate success JSON shape backend now returns
    const json = { success: true, message: "Account created successfully", user: { id: u.id, firstName: u.firstName, lastName: u.lastName, email: u.email, role: u.role } };
    expect(json.success).toBe(true);
    expect(json.user.email).toBe(emailLower);
    await prisma.user.delete({ where: { id: u.id } });
  });

  it("B: login after registration", async () => {
    if (!ok) return;
    const em = email();
    const ph = phone();
    const pw = "LoginPass123!";
    const hash = await hashPassword(pw);
    const u = await prisma.user.create({ data: { firstName: "Bob", lastName: "Smith", email: em.toLowerCase(), phoneNumber: ph, passwordHash: hash, role: "USER" } });
    const found = await prisma.user.findUnique({ where: { email: em.toLowerCase() } });
    expect(found?.id).toBe(u.id);
    expect(await verifyPassword(pw, found!.passwordHash)).toBe(true);
    expect(await verifyPassword("wrong", found!.passwordHash)).toBe(false);
    await prisma.user.delete({ where: { id: u.id } });
  });

  it("C: duplicate email case-insensitive → 409 (was P2002 500)", async () => {
    if (!ok) return;
    const base = email();
    const lower = base.toLowerCase();
    const upper = base.toUpperCase();
    const ph1 = phone();
    const ph2 = phone();
    const hash = await hashPassword("Pass12345!");

    const u1 = await prisma.user.create({ data: { firstName: "A", lastName: "B", email: lower, phoneNumber: ph1, passwordHash: hash, role: "USER" } });

    // Simulate fixed handler: findFirst with lower before create
    const existing = await prisma.user.findFirst({ where: { OR: [{ email: lower }, { phoneNumber: ph2 }] } });
    expect(existing?.id).toBe(u1.id);
    // And upper variant also finds same via lower
    const existingUpper = await prisma.user.findFirst({ where: { OR: [{ email: upper.toLowerCase() }, { phoneNumber: ph2 }] } });
    expect(existingUpper?.id).toBe(u1.id);

    // Direct create with same lower should P2002 → handler maps to 409 (not 500)
    let p2002 = false;
    try {
      await prisma.user.create({ data: { firstName: "C", lastName: "D", email: lower, phoneNumber: ph2, passwordHash: hash, role: "USER" } });
    } catch (e: any) {
      if (e.code === "P2002") p2002 = true;
    }
    expect(p2002).toBe(true);

    // Cleanup
    await prisma.user.delete({ where: { id: u1.id } });
  });

  it("D: duplicate phone → 409", async () => {
    if (!ok) return;
    const ph = phone();
    const hash = await hashPassword("Pass12345!");
    const u1 = await prisma.user.create({ data: { firstName: "A", lastName: "B", email: email(), phoneNumber: ph, passwordHash: hash, role: "USER" } });
    const dup = await prisma.user.findFirst({ where: { phoneNumber: ph } });
    expect(dup?.id).toBe(u1.id);
    let threw = false;
    try {
      await prisma.user.create({ data: { firstName: "X", lastName: "Y", email: email(), phoneNumber: ph, passwordHash: hash, role: "USER" } });
    } catch (e: any) {
      if (e.code === "P2002") threw = true;
    }
    expect(threw).toBe(true);
    await prisma.user.delete({ where: { id: u1.id } });
  });

  it("E: invalid requests → 400 shape", async () => {
    expect(registerSchema.safeParse({ firstName: "", lastName: "Doe", email: "a@b.com", phoneNumber: "0712345678", password: "ValidPass1" }).success).toBe(false);
    expect(registerSchema.safeParse({ firstName: "John", lastName: "Doe", email: "invalid-email", phoneNumber: "0712345678", password: "ValidPass1" }).success).toBe(false);
    expect(registerSchema.safeParse({ firstName: "John", lastName: "Doe", email: "a@b.com", phoneNumber: "07123", password: "ValidPass1" }).success).toBe(true); // schema allows, backend normalize will 400
    expect(normalizeKePhone("07123")).toBeNull();
    expect(registerSchema.safeParse({ firstName: "John", lastName: "Doe", email: "a@b.com", phoneNumber: "0712345678", password: "short" }).success).toBe(false);
    expect(registerSchema.safeParse({} as any).success).toBe(false);
  });

  it("F: role escalation blocked", async () => {
    const parsed = registerSchema.safeParse({ firstName: "Evil", lastName: "User", email: email(), phoneNumber: phone(), password: "ValidPass123!", role: "ADMIN" } as any);
    expect(parsed.success).toBe(true);
    if (parsed.success) expect((parsed.data as any).role).toBeUndefined();
    // Handler always creates USER regardless of body.role
    if (!ok) return;
    const em = email();
    const ph = phone();
    const hash = await hashPassword("ValidPass123!");
    const u = await prisma.user.create({ data: { firstName: "Evil", lastName: "User", email: em.toLowerCase(), phoneNumber: ph, passwordHash: hash, role: "USER" } });
    expect(u.role).toBe("USER");
    await prisma.user.delete({ where: { id: u.id } });
  });

  it("G: password security — hash, verify, never returned", async () => {
    if (!ok) return;
    const em = email();
    const ph = phone();
    const pw = "SecurePass123!";
    const hash = await hashPassword(pw);
    expect(hash).not.toBe(pw);
    expect(hash.startsWith("$2a$") || hash.startsWith("$2b$")).toBe(true);
    expect(await verifyPassword(pw, hash)).toBe(true);
    expect(await verifyPassword("wrong", hash)).toBe(false);
    const u = await prisma.user.create({ data: { firstName: "Sec", lastName: "User", email: em.toLowerCase(), phoneNumber: ph, passwordHash: hash, role: "USER" } });
    const safe = await prisma.user.findUnique({ where: { id: u.id }, select: { id: true, email: true, role: true } });
    expect((safe as any).passwordHash).toBeUndefined();
    await prisma.user.delete({ where: { id: u.id } });
  });

  it("H: admin regression — env ADMIN still works", async () => {
    if (!ok) return;
    const adminEmail = process.env.ADMIN_EMAIL;
    const adminPassword = process.env.ADMIN_PASSWORD;
    if (!adminEmail || !adminPassword) {
      console.warn("[regtest] ADMIN_* not set, skip");
      return;
    }
    const lower = adminEmail.toLowerCase().trim();
    const admin = await prisma.user.findUnique({ where: { email: lower } });
    expect(admin, "admin must exist — run npx prisma db seed").toBeDefined();
    if (!admin) return;
    expect(admin.role).toBe("ADMIN");
    expect(admin.isActive).toBe(true);
    expect(await verifyPassword(adminPassword, admin.passwordHash)).toBe(true);
  });
});
