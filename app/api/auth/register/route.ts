import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { hashPassword, setSessionCookie } from "@/lib/auth";
import { registerSchema } from "@/lib/validation";
import { normalizeKePhone } from "@/lib/phone";
import { rateLimit, getClientIp } from "@/lib/rate-limit";

export async function POST(req: NextRequest) {
  try {
    const ip = getClientIp(req);
    const rl = rateLimit(`register:${ip}`, 10, 60_000);
    if (!rl.allowed) {
      return NextResponse.json({ success: false, error: "Too many attempts, try later", code: "RATE_LIMITED" }, { status: 429 });
    }

    const body = await req.json().catch(() => null);
    if (!body || typeof body !== "object") {
      return NextResponse.json({ success: false, error: "Invalid request body", code: "INVALID_BODY" }, { status: 400 });
    }

    const parsed = registerSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ success: false, error: parsed.error.errors[0]?.message || "Invalid input", code: "VALIDATION_ERROR" }, { status: 400 });
    }

    const { firstName, lastName, email, phoneNumber, password } = parsed.data;
    const normalizedPhone = normalizeKePhone(phoneNumber);
    if (!normalizedPhone) {
      return NextResponse.json({ success: false, error: "Invalid Kenyan phone number", code: "INVALID_PHONE" }, { status: 400 });
    }

    const emailLower = email.toLowerCase().trim();

    // Duplicate check (case-insensitive for email via lower, phone via normalized)
    const existing = await prisma.user.findFirst({
      where: { OR: [{ email: emailLower }, { phoneNumber: normalizedPhone }] },
    });
    if (existing) {
      const isEmailDup = existing.email.toLowerCase() === emailLower;
      return NextResponse.json(
        { success: false, error: "Account with this email or phone already exists", code: isEmailDup ? "EMAIL_EXISTS" : "PHONE_EXISTS" },
        { status: 409 }
      );
    }

    const passwordHash = await hashPassword(password);

    let user;
    try {
      user = await prisma.user.create({
        data: { firstName, lastName, email: emailLower, phoneNumber: normalizedPhone, passwordHash, role: "USER" },
      });
    } catch (e: any) {
      // Race condition: unique violation between findFirst and create
      if (e?.code === "P2002") {
        const target = e?.meta?.target;
        const isEmail = Array.isArray(target) ? target.includes("email") : String(target || "").includes("email");
        return NextResponse.json(
          { success: false, error: "Account with this email or phone already exists", code: isEmail ? "EMAIL_EXISTS" : "PHONE_EXISTS" },
          { status: 409 }
        );
      }
      // DB connectivity / schema mismatch
      console.error("[register] prisma.create failed:", e?.code, e?.message?.slice(0, 500));
      return NextResponse.json({ success: false, error: "Unable to create account. Please try again.", code: "DB_ERROR" }, { status: 500 });
    }

    // Session creation — if this fails, user still exists and can log in; don't orphan
    try {
      await setSessionCookie(user.id, user.role as any);
    } catch (e: any) {
      console.error("[register] setSessionCookie failed (SESSION_SECRET?):", e?.message?.slice(0, 300));
      // Still return success for the account, but indicate session issue — frontend will redirect to login
      return NextResponse.json(
        {
          success: true,
          message: "Account created successfully. Please log in.",
          user: { id: user.id, firstName: user.firstName, lastName: user.lastName, email: user.email, role: user.role },
          warning: "SESSION_NOT_SET",
        },
        { status: 201 }
      );
    }

    return NextResponse.json(
      {
        success: true,
        message: "Account created successfully",
        user: { id: user.id, firstName: user.firstName, lastName: user.lastName, email: user.email, role: user.role },
      },
      { status: 201 }
    );
  } catch (e: any) {
    // Top-level: ensure JSON always, never empty body that causes frontend "Unexpected end of JSON input"
    console.error("[register] unhandled error:", e?.message?.slice(0, 800), e?.stack?.slice(0, 800));
    // Don't leak sensitive details
    const isPrismaConnect = e?.code === "P1001" || String(e?.message || "").includes("Can't reach database");
    if (isPrismaConnect) {
      return NextResponse.json({ success: false, error: "Database unavailable. Please try again in a moment.", code: "DB_UNAVAILABLE" }, { status: 500 });
    }
    return NextResponse.json({ success: false, error: "Internal server error. Please try again.", code: "INTERNAL_ERROR" }, { status: 500 });
  }
}
