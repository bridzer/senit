import { describe, it, expect } from "vitest";
import { registerSchema, loginSchema } from "./validation";

describe("registerSchema", () => {
  it("accepts valid input and lowercases email", () => {
    const parsed = registerSchema.safeParse({
      firstName: "John",
      lastName: "Doe",
      email: "Test@Example.COM",
      phoneNumber: "0712345678",
      password: "StrongPass123!",
    });
    expect(parsed.success).toBe(true);
    if (parsed.success) expect(parsed.data.email).toBe("test@example.com");
  });

  it("rejects missing fields", () => {
    expect(registerSchema.safeParse({}).success).toBe(false);
  });

  it("rejects invalid email", () => {
    const r = registerSchema.safeParse({
      firstName: "John",
      lastName: "Doe",
      email: "not-an-email",
      phoneNumber: "0712345678",
      password: "password123",
    });
    expect(r.success).toBe(false);
  });

  it("rejects short password", () => {
    const r = registerSchema.safeParse({
      firstName: "John",
      lastName: "Doe",
      email: "john@example.com",
      phoneNumber: "0712345678",
      password: "short",
    });
    expect(r.success).toBe(false);
  });

  it("rejects excessively long names", () => {
    const r = registerSchema.safeParse({
      firstName: "A".repeat(51),
      lastName: "Doe",
      email: "john@example.com",
      phoneNumber: "0712345678",
      password: "password123",
    });
    expect(r.success).toBe(false);
  });

  it("does not allow role injection (schema has no role)", () => {
    const parsed = registerSchema.safeParse({
      firstName: "John",
      lastName: "Doe",
      email: "john@example.com",
      phoneNumber: "0712345678",
      password: "password123",
      // @ts-ignore attempt role injection
      role: "ADMIN",
    } as any);
    // Zod strips unknown keys by default; parsing succeeds but role not present
    expect(parsed.success).toBe(true);
    if (parsed.success) expect((parsed.data as any).role).toBeUndefined();
  });
});

describe("loginSchema", () => {
  it("requires identifier or email/phone", () => {
    expect(loginSchema.safeParse({ password: "pass" }).success).toBe(false);
  });
  it("accepts identifier", () => {
    expect(loginSchema.safeParse({ identifier: "test@example.com", password: "pass" }).success).toBe(true);
  });
  it("accepts email", () => {
    expect(loginSchema.safeParse({ email: "test@example.com", password: "pass" }).success).toBe(true);
  });
});
