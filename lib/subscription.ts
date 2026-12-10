import { prisma } from "./prisma";

export function addHours(date: Date, hours: number) {
  return new Date(date.getTime() + hours * 3600_000);
}

export async function getActiveSubscription(userId: string) {
  const now = new Date();
  try {
    // lazy expiry: mark stale ACTIVE as EXPIRED
    await prisma.subscription.updateMany({
      where: { userId, status: "ACTIVE", expiresAt: { lt: now } },
      data: { status: "EXPIRED" },
    });
    const sub = await prisma.subscription.findFirst({
      where: { userId, status: "ACTIVE", expiresAt: { gt: now } },
      orderBy: { expiresAt: "desc" },
      include: { plan: true },
    });
    return sub;
  } catch (e: any) {
    console.warn("[subscription] DB unavailable in getActiveSubscription:", e?.message?.slice(0, 200));
    return null;
  }
}

export async function isVipActive(userId: string) {
  try {
    const sub = await getActiveSubscription(userId);
    return sub ? { active: true as const, subscription: sub } : { active: false as const, subscription: null };
  } catch (e: any) {
    console.warn("[subscription] isVipActive error:", e?.message?.slice(0, 200));
    return { active: false as const, subscription: null };
  }
}

export function calculateExpiry(startsAt: Date, durationHours: number) {
  return addHours(startsAt, durationHours);
}

/** Renewal policy: extend from existing expiry if still active, else from now */
export function renewalStartsAt(existingExpiresAt: Date | null, now: Date) {
  if (existingExpiresAt && existingExpiresAt > now) return existingExpiresAt;
  return now;
}
