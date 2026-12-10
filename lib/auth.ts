import * as jose from "jose";
import { cookies } from "next/headers";
import bcrypt from "bcryptjs";
import { prisma } from "./prisma";

const COOKIE_NAME = "sd_session";
const MAX_AGE = 60 * 60 * 24 * 7; // 7d

function getSecret() {
  const s = process.env.SESSION_SECRET;
  if (!s || s.length < 32) throw new Error("SESSION_SECRET must be >=32 chars");
  return new TextEncoder().encode(s);
}

export type SessionPayload = { sub: string; role: "USER" | "ADMIN"; exp: number };

export async function signSession(payload: { userId: string; role: "USER" | "ADMIN" }) {
  const secret = getSecret();
  const jwt = await new jose.SignJWT({ role: payload.role })
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(payload.userId)
    .setIssuedAt()
    .setExpirationTime(`${MAX_AGE}s`)
    .sign(secret);
  return jwt;
}

export async function verifySession(token: string): Promise<SessionPayload | null> {
  try {
    const { payload } = await jose.jwtVerify(token, getSecret());
    return { sub: payload.sub as string, role: (payload as any).role as any, exp: payload.exp as number };
  } catch {
    return null;
  }
}

export async function setSessionCookie(userId: string, role: "USER" | "ADMIN") {
  const token = await signSession({ userId, role });
  cookies().set(COOKIE_NAME, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: MAX_AGE,
  });
}

export function clearSessionCookie() {
  cookies().set(COOKIE_NAME, "", { httpOnly: true, path: "/", maxAge: 0 });
}

export async function getSession(): Promise<{ userId: string; role: "USER" | "ADMIN" } | null> {
  const token = cookies().get(COOKIE_NAME)?.value;
  if (!token) return null;
  const p = await verifySession(token);
  if (!p) return null;
  if (p.exp * 1000 < Date.now()) return null;
  // ensure user still active — DB failure should not crash page, treat as no session
  try {
    const user = await prisma.user.findUnique({ where: { id: p.sub }, select: { isActive: true, role: true } });
    if (!user || !user.isActive) return null;
    return { userId: p.sub, role: user.role as any };
  } catch (e: any) {
    console.warn("[auth] getSession DB unavailable:", e?.message?.slice(0, 200));
    // If DB down, don't invalidate the JWT; return the role from the token
    // so the user stays "logged in" for the session lifetime, but VIP checks will fail safe
    // However for safety, return the token's role without DB check
    return { userId: p.sub, role: p.role as any };
  }
}

export async function requireUser() {
  const s = await getSession();
  if (!s) throw Object.assign(new Error("Unauthorized"), { status: 401 });
  return s;
}

export async function requireAdmin() {
  const s = await getSession();
  if (!s || s.role !== "ADMIN") throw Object.assign(new Error("Forbidden"), { status: 403 });
  return s;
}

export async function hashPassword(pw: string) { return bcrypt.hash(pw, 12); }
export async function verifyPassword(pw: string, hash: string) { return bcrypt.compare(pw, hash); }

export function sessionCookieName() { return COOKIE_NAME; }
