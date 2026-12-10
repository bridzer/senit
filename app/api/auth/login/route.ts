import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { setSessionCookie, verifyPassword } from "@/lib/auth";
import { normalizeKePhone } from "@/lib/phone";
import { rateLimit, getClientIp } from "@/lib/rate-limit";

export async function POST(req: NextRequest) {
  try {
    const ip = getClientIp(req);
    const rl = rateLimit(`login:${ip}`, 20, 60_000);
    if (!rl.allowed) {
      return NextResponse.json({ success: false, error: "Too many attempts. Please try again shortly.", message: "Too many attempts", code: "RATE_LIMITED" }, { status: 429 });
    }

    const body = await req.json().catch(() => null);
    if (!body || typeof body !== "object") {
      return NextResponse.json({ success: false, error: "Invalid request body", message: "Invalid request body", code: "INVALID_BODY" }, { status: 400 });
    }

    const rawIdentifier: string = (body?.identifier || body?.email || body?.phoneNumber || "").toString().trim();
    const password: string = (body?.password || "").toString();
    if (!rawIdentifier || !password) {
      return NextResponse.json({ success: false, error: "Email/phone and password required", message: "Email/phone and password required", code: "VALIDATION_ERROR" }, { status: 400 });
    }

    let user: any = null;
    try {
      if (rawIdentifier.includes("@")) {
        const emailLower = rawIdentifier.toLowerCase().trim();
        user = await prisma.user.findUnique({ where: { email: emailLower } });
      } else {
        const normalized = normalizeKePhone(rawIdentifier);
        if (!normalized) {
          return NextResponse.json({ success: false, error: "Invalid email or password", message: "Invalid email or password", code: "INVALID_CREDENTIALS" }, { status: 401 });
        }
        user = await prisma.user.findUnique({ where: { phoneNumber: normalized } });
      }
    } catch (e: any) {
      console.error("[login] prisma findUnique failed:", e?.code, e?.message?.slice(0, 500));
      const isUnavailable = e?.code === "P1001" || String(e?.message || "").includes("Can't reach database");
      return NextResponse.json(
        { success: false, error: isUnavailable ? "Database unavailable. Please try again in a moment." : "Unable to process login. Please try again.", code: isUnavailable ? "DB_UNAVAILABLE" : "DB_ERROR" },
        { status: 500 }
      );
    }

    if (!user || !user.isActive) {
      return NextResponse.json({ success: false, error: "Invalid email or password", message: "Invalid email or password", code: "INVALID_CREDENTIALS" }, { status: 401 });
    }

    let ok = false;
    try {
      ok = await verifyPassword(password, user.passwordHash);
    } catch (e: any) {
      console.error("[login] verifyPassword failed:", e?.message?.slice(0, 300));
      return NextResponse.json({ success: false, error: "Unable to process login. Please try again.", code: "INTERNAL_ERROR" }, { status: 500 });
    }
    if (!ok) {
      return NextResponse.json({ success: false, error: "Invalid email or password", message: "Invalid email or password", code: "INVALID_CREDENTIALS" }, { status: 401 });
    }

    try {
      await setSessionCookie(user.id, user.role as any);
    } catch (e: any) {
      console.error("[login] setSessionCookie failed (SESSION_SECRET?):", e?.message?.slice(0, 300));
      return NextResponse.json({ success: false, error: "Login succeeded but session could not be created. Please try again.", code: "SESSION_ERROR" }, { status: 500 });
    }

    return NextResponse.json({
      success: true,
      message: "Logged in successfully",
      user: { id: user.id, firstName: user.firstName, lastName: user.lastName, email: user.email, phoneNumber: user.phoneNumber, role: user.role },
    });
  } catch (e: any) {
    console.error("[login] unhandled error:", e?.message?.slice(0, 800), e?.stack?.slice(0, 800));
    const isUnavailable = e?.code === "P1001" || String(e?.message || "").includes("Can't reach database");
    if (isUnavailable) {
      return NextResponse.json({ success: false, error: "Database unavailable. Please try again in a moment.", code: "DB_UNAVAILABLE" }, { status: 500 });
    }
    return NextResponse.json({ success: false, error: "An unexpected error occurred", message: "An unexpected error occurred", code: "INTERNAL_SERVER_ERROR" }, { status: 500 });
  }
}
