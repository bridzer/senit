"use client";
import { useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import Link from "next/link";
import { parseApiResponse } from "@/lib/api-client";

export default function LoginPage() {
  const router = useRouter();
  const sp = useSearchParams();
  const next = sp.get("next") || "/";
  const [identifier, setIdentifier] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (loading) return;
    setError(null);
    setLoading(true);
    try {
      const res = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ identifier, password }),
      });
      const { ok, data, error: msg, code } = await parseApiResponse(res);
      if (!ok) {
        // Map code to user-friendly if needed, but backend already gives safe message
        throw new Error(msg || "Login failed");
      }
      // Success: {success:true, user:{...}} — session cookie already set via Set-Cookie
      router.push(next);
      router.refresh();
    } catch (err: any) {
      const m = err?.message || "Login failed. Please try again.";
      if (m.includes("<!DOCTYPE") || m.includes("<html")) setError("Server error. Please try again in a moment.");
      else setError(m);
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="max-w-md mx-auto px-4 py-10">
      <h1 className="text-2xl font-black">Login to ScoreDash</h1>
      <p className="text-sm text-sd-muted mt-1">Use your email or phone number.</p>
      <form onSubmit={onSubmit} className="mt-6 space-y-4 bg-sd-card border border-sd-border rounded-2xl p-6">
        {error && <div className="bg-red-500/15 text-red-400 text-sm p-3 rounded-xl border border-red-500/20">{error}</div>}
        <div>
          <label className="text-sm font-semibold">Email or phone</label>
          <input value={identifier} onChange={(e) => setIdentifier(e.target.value)} required placeholder="email@example.com or 0712345678" disabled={loading} className="mt-1 w-full rounded-xl bg-sd-bg border border-sd-border px-3 py-3 text-sm outline-none focus:border-sd-green disabled:opacity-60" />
        </div>
        <div>
          <label className="text-sm font-semibold">Password</label>
          <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} required disabled={loading} className="mt-1 w-full rounded-xl bg-sd-bg border border-sd-border px-3 py-3 text-sm outline-none focus:border-sd-green disabled:opacity-60" />
        </div>
        <button disabled={loading} aria-busy={loading} className="w-full bg-sd-green hover:bg-sd-greenHover text-sd-bg font-bold py-3 rounded-full disabled:opacity-60">{loading ? "Signing in…" : "Login"}</button>
        <div className="text-sm text-center text-sd-muted">No account? <Link href="/register" className="text-sd-green font-semibold">Register</Link></div>
      </form>
    </div>
  );
}
