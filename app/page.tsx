import { prisma } from "@/lib/prisma";
import { getSession } from "@/lib/auth";
import { isVipActive } from "@/lib/subscription";
import { nairobiDateRange, nairobiTodayISO } from "@/lib/utils";
import HomeClient from "@/components/HomeClient";

export const dynamic = "force-dynamic";

async function getMatchesForDate(dateISO: string, hasVip: boolean) {
  try {
    const matches = await prisma.match.findMany({
      where: { matchDate: new Date(dateISO), isPublished: true, isArchived: false },
      orderBy: [{ matchType: "asc" }, { kickoffTime: "asc" }],
    });
    return matches.map((m) => {
      const isPaidLocked = m.matchType === "PAID" && !hasVip;
      return {
        id: m.id,
        homeTeam: m.homeTeam,
        awayTeam: m.awayTeam,
        leagueName: m.leagueName,
        kickoffTime: m.kickoffTime,
        odds: m.odds.toString(),
        matchType: m.matchType as any,
        resultStatus: m.resultStatus as any,
        homeTeamScore: m.homeTeamScore,
        awayTeamScore: m.awayTeamScore,
        prediction: isPaidLocked ? null : m.prediction,
        isLocked: isPaidLocked,
      };
    });
  } catch (e: any) {
    console.warn("[page] getMatchesForDate DB unavailable:", e?.message?.slice(0, 300));
    return [];
  }
}

async function getPlansSafe() {
  try {
    const plans = await prisma.subscriptionPlan.findMany({ where: { isActive: true }, orderBy: { displayOrder: "asc" } });
    return plans.map((p) => ({ id: p.id, name: p.name, description: p.description, price: p.price.toString(), durationHours: p.durationHours }));
  } catch (e: any) {
    console.warn("[page] getPlans DB unavailable:", e?.message?.slice(0, 300));
    return [];
  }
}

async function getTestimonialsSafe() {
  try {
    const testimonials = await prisma.testimonial.findMany({ where: { isPublished: true }, orderBy: { displayOrder: "asc" } });
    return testimonials.map((t) => ({ id: t.id, userName: t.userName, testimonial: t.testimonial, rating: t.rating }));
  } catch (e: any) {
    console.warn("[page] getTestimonials DB unavailable:", e?.message?.slice(0, 300));
    return [];
  }
}

async function getWinningSafe() {
  try {
    const winning = await prisma.match.findMany({
      where: { isPublished: true, resultStatus: "WON", isArchived: false },
      orderBy: { matchDate: "desc" },
      take: 24,
    });
    return winning.map((m) => ({ ...m, odds: m.odds.toString(), matchDate: m.matchDate.toISOString() }));
  } catch (e: any) {
    console.warn("[page] getWinning DB unavailable:", e?.message?.slice(0, 300));
    return [];
  }
}

export default async function HomePage() {
  let session: Awaited<ReturnType<typeof getSession>> = null;
  let hasVip = false;
  try {
    session = await getSession();
    const vip = session ? await isVipActive(session.userId) : { active: false as const };
    hasVip = !!(vip as any).active;
  } catch (e: any) {
    console.warn("[page] session/vip DB error:", e?.message?.slice(0, 300));
  }

  const dates = nairobiDateRange(5);
  const active = nairobiTodayISO();

  // Run DB fetches in parallel but with individual fallbacks
  const [matches, plansPlain, testimonials, winning] = await Promise.all([
    getMatchesForDate(active, hasVip),
    getPlansSafe(),
    getTestimonialsSafe(),
    getWinningSafe(),
  ]);

  const dbDown = matches.length === 0 && plansPlain.length === 0 && testimonials.length === 0 && winning.length === 0;
  // Only treat as down if all are empty and we suspect DB issue (not just empty data)

  return (
    <>
      {dbDown && (
        <div className="mx-auto max-w-6xl px-4 pt-4">
          <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-sm text-amber-200">
            Matches are temporarily unavailable — database connection failed. Please try again in a moment. If you’re running locally, check that <code>DATABASE_URL</code> is reachable (Railway proxy or local Postgres).
          </div>
        </div>
      )}
      <HomeClient
        initialDates={dates}
        initialActive={active}
        initialMatches={matches as any}
        plans={plansPlain}
        testimonials={testimonials}
        winning={winning as any}
        isVip={hasVip}
      />
    </>
  );
}
