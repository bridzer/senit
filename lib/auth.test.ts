import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { hashPassword, verifyPassword, signSession, verifySession } from "./auth";

describe("hashPassword / verifyPassword", () => {
  it("hashes and verifies correctly", async () => {
    const pw = "Admin123!";
    const hash = await hashPassword(pw);
    expect(hash).not.toBe(pw);
    expect(hash.startsWith("$2a$") || hash.startsWith("$2b$")).toBe(true);
    expect(await verifyPassword(pw, hash)).toBe(true);
    expect(await verifyPassword("wrong", hash)).toBe(false);
  });

  it("different passwords produce different hashes (salt)", async () => {
    const h1 = await hashPassword("SamePassword123");
    const h2 = await hashPassword("SamePassword123");
    expect(h1).not.toBe(h2);
    expect(await verifyPassword("SamePassword123", h1)).toBe(true);
    expect(await verifyPassword("SamePassword123", h2)).toBe(true);
  });

  it("is case-sensitive and whitespace-sensitive", async () => {
    const hash = await hashPassword("Secret123!");
    expect(await verifyPassword("secret123!", hash)).toBe(false);
    expect(await verifyPassword("Secret123! ", hash)).toBe(false);
    expect(await verifyPassword(" Secret123!", hash)).toBe(false);
  });
});

describe("signSession / verifySession", () => {
  const OLD_ENV = process.env.SESSION_SECRET;
  beforeEach(() => {
    // ensure secret >=32 for test
    process.env.SESSION_SECRET = "test-secret-must-be-at-least-32-chars-long!!";
  });
  afterEach(() => {
    process.env.SESSION_SECRET = OLD_ENV;
  });

  it("signs and verifies a valid session", async () => {
    const token = await signSession({ userId: "00000000-0000-0000-0000-000000000001", role: "ADMIN" });
    expect(typeof token).toBe("string");
    expect(token.split(".").length).toBe(3);
    const payload = await verifySession(token);
    expect(payload).not.toBeNull();
    expect(payload?.sub).toBe("00000000-0000-0000-0000-000000000001");
    expect(payload?.role).toBe("ADMIN");
    expect(payload?.exp).toBeGreaterThan(Date.now() / 1000);
  });

  it("rejects tampered token", async () => {
    const token = await signSession({ userId: "00000000-0000-0000-0000-000000000001", role: "USER" });
    const tampered = token.slice(0, -1) + (token.slice(-1) === "a" ? "b" : "a");
    expect(await verifySession(tampered)).toBeNull();
  });

  it("rejects token signed with wrong secret", async () => {
    const token = await signSession({ userId: "00000000-0000-0000-0000-000000000001", role: "USER" });
    process.env.SESSION_SECRET = "different-secret-must-be-at-least-32-chars!!";
    expect(await verifySession(token)).toBeNull();
  });

  it("rejects garbage", async () => {
    expect(await verifySession("not-a-jwt")).toBeNull();
    expect(await verifySession("")).toBeNull();
  });
});
