import "./globals.css";
import type { Metadata } from "next";
import Navbar from "@/components/Navbar";
import Footer from "@/components/Footer";
import { getSession } from "@/lib/auth";
import { isVipActive } from "@/lib/subscription";

export const metadata: Metadata = {
  title: "ScoreDash — Football Predictions | VIP Tips",
  description: "Daily football predictions. Free tips and VIP predictions. Subscribe for full access. Kenya's trusted prediction platform.",
};

export const dynamic = "force-dynamic";

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  let session: Awaited<ReturnType<typeof getSession>> = null;
  let vip: Awaited<ReturnType<typeof isVipActive>> | null = null;
  try {
    session = await getSession();
    vip = session ? await isVipActive(session.userId) : null;
  } catch (e: any) {
    // Never swallow Next.js dynamic-rendering signals (thrown by cookies()/headers())
    if (e?.digest === "DYNAMIC_SERVER_USAGE" || e?.digest === "NEXT_REDIRECT" || e?.digest === "NEXT_NOT_FOUND") throw e;
    console.warn("[layout] session DB error:", e?.message?.slice(0, 300));
    session = null;
    vip = null;
  }

  return (
    <html lang="en">
      <body className="min-h-screen flex flex-col">
        <Navbar session={session} vip={vip} />
        <main className="flex-1">{children}</main>
        <Footer />
      </body>
    </html>
  );
}
