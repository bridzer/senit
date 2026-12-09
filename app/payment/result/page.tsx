"use client";
import { useEffect, useState } from "react";
import { useSearchParams, useRouter } from "next/navigation";
import Link from "next/link";

export default function PaymentResultPage() {
  const sp = useSearchParams();
  const router = useRouter();
  const ref = sp.get("ref");
  const [status, setStatus] = useState<string>("PENDING");
  const [detail, setDetail] = useState<any>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!ref) return;
    const refValue: string = ref;
    let timer: any;
    let tries = 0;
    async function poll() {
      tries++;
      try {
        const r = await fetch(`/api/payments/${encodeURIComponent(refValue)}/status`);
        const j = await r.json();
        if (!r.ok) throw new Error(j.error || "Failed to fetch status");
        setStatus(j.payment?.status || "PENDING");
        setDetail(j);
        if (j.payment?.status === "SUCCESSFUL") return;
        if (j.payment?.status === "FAILED" || j.payment?.status === "CANCELLED") return;
      } catch (e: any) { setError(e.message); }
      if (tries < 60) timer = setTimeout(poll, 3000);
    }
    poll();
    return () => clearTimeout(timer);
  }, [ref]);

  if (!ref) return <div className="max-w-md mx-auto px-4 py-10 text-sm">Missing reference.</div>;

  const isSuccess = status === "SUCCESSFUL";
  const isFailed = status === "FAILED" || status === "CANCELLED";

  return (
    <div className="max-w-md mx-auto px-4 py-10">
      <h1 className="text-2xl font-black">Payment status</h1>
      <p className="text-sm text-sd-muted break-all">Reference: {ref}</p>

      <div className={`mt-6 rounded-2xl border p-6 text-center ${isSuccess ? "bg-emerald-500/10 border-emerald-500/20" : isFailed ? "bg-red-500/10 border-red-500/20" : "bg-sd-card border-sd-border"}`}>
        {isSuccess ? (
          <>
            <div className="text-4xl">✓</div>
            <div className="font-black mt-2 text-emerald-400">Payment successful</div>
            <p className="text-sm text-sd-muted mt-1">VIP activated. Your predictions are now unlocked.</p>
            <Link href="/" className="mt-4 inline-block bg-sd-green text-sd-bg font-bold px-6 py-2 rounded-full">View predictions</Link>
            {detail?.subscription && <div className="text-xs text-sd-muted mt-2">Expires: {new Date(detail.subscription.expiresAt).toLocaleString("en-KE", { timeZone: "Africa/Nairobi" })}</div>}
          </>
        ) : isFailed ? (
          <>
            <div className="text-4xl">✕</div>
            <div className="font-black mt-2 text-red-400">Payment {status.toLowerCase()}</div>
            <p className="text-sm text-sd-muted mt-1">No subscription was activated. You can retry.</p>
            <Link href="/checkout" className="mt-4 inline-block bg-white text-sd-bg font-bold px-6 py-2 rounded-full">Try again</Link>
          </>
        ) : (
          <>
            <div className="animate-pulse text-4xl">⏳</div>
            <div className="font-bold mt-2">Awaiting confirmation</div>
            <p className="text-sm text-sd-muted mt-1">Complete the prompt on your phone. This page will update automatically.</p>
            <div className="text-xs text-sd-muted mt-2">Status: {status}</div>
          </>
        )}
        {error && <div className="text-xs text-red-400 mt-3">{error}</div>}
      </div>

      <div className="text-xs text-sd-muted mt-4 text-center">Do not pay twice — refresh is safe and will not create a duplicate transaction.</div>
    </div>
  );
}
