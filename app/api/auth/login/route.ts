import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { setSessionCookie, verifyPassword } from "@/lib/auth";
import { normalizeKePhone } from "@/lib/phone";
import { rateLimit, getClientIp } from "@/lib/rate-limit";

export async function POST(req: NextRequest) {
  const ip = getClientIp(req);
  const rl = rateLimit(`login:${ip}`, 20, 60_000);
  if (!rl.allowed) return NextResponse.json({ error: "Too many attempts" }, { status: 429 });

  const body = await req.json().catch(() => null);
  const rawIdentifier: string = (body?.identifier || body?.email || body?.phoneNumber || "").toString().trim();
  const password: string = (body?.password || "").toString();
  if (!rawIdentifier || !password) return NextResponse.json({ error: "Email/phone and password required" }, { status: 400 });

  let user: any = null;
  if (rawIdentifier.includes("@")) {
    const emailLower = rawIdentifier.toLowerCase().trim();
    user = await prisma.user.findUnique({ where: { email: emailLower } });
  } else {
    const normalized = normalizeKePhone(rawIdentifier);
    if (!normalized) return NextResponse.json({ error: "Invalid credentials" }, { status: 401 });
    user = await prisma.user.findUnique({ where: { phoneNumber: normalized } });
  }
  if (!user || !user.isActive) return NextResponse.json({ error: "Invalid credentials" }, { status: 401 });

  const ok = await verifyPassword(password, user.passwordHash);
  if (!ok) return NextResponse.json({ error: "Invalid credentials" }, { status: 401 });

  await setSessionCookie(user.id, user.role as any);
  return NextResponse.json({ id: user.id, role: user.role });
}
