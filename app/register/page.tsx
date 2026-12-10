"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { parseApiResponse } from "@/lib/api-client";

export default function RegisterPage() {
  const router = useRouter();
  const [form, setForm] = useState({ firstName: "", lastName: "", email: "", phoneNumber: "", password: "" });
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  function upd(k: string, v: string) { setForm((s) => ({ ...s, [k]: v })); }

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (loading) return;
    setError(null);
    setLoading(true);
    try {
      const res = await fetch("/api/auth/register", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(form),
      });
      const { ok, data, error: msg } = await parseApiResponse(res);
      if (!ok) throw new Error(msg || "Registration failed");
      router.push("/login?registered=1");
    } catch (err: any) {
      const m = err?.message || "Registration failed. Please try again.";
      if (m.includes("<!DOCTYPE") || m.includes("<html")) setError("Server error. Please try again in a moment.");
      else setError(m);
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="max-w-md mx-auto px-4 py-10">
      <h1 className="text-2xl font-black">Create account</h1>
      <p className="text-sm text-sd-muted mt-1">Join ScoreDash for VIP predictions.</p>
      <form onSubmit={onSubmit} className="mt-6 space-y-4 bg-sd-card border border-sd-border rounded-2xl p-6">
        {error && <div className="bg-red-500/15 text-red-400 text-sm p-3 rounded-xl border border-red-500/20">{error}</div>}
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="text-sm font-semibold">First name</label>
            <input value={form.firstName} onChange={(e) => upd("firstName", e.target.value)} required disabled={loading} className="mt-1 w-full rounded-xl bg-sd-bg border border-sd-border px-3 py-3 text-sm outline-none focus:border-sd-green disabled:opacity-60" />
          </div>
          <div>
            <label className="text-sm font-semibold">Last name</label>
            <input value={form.lastName} onChange={(e) => upd("lastName", e.target.value)} required disabled={loading} className="mt-1 w-full rounded-xl bg-sd-bg border border-sd-border px-3 py-3 text-sm outline-none focus:border-sd-green disabled:opacity-60" />
          </div>
        </div>
        <div>
          <label className="text-sm font-semibold">Email</label>
          <input type="email" value={form.email} onChange={(e) => upd("email", e.target.value)} required disabled={loading} className="mt-1 w-full rounded-xl bg-sd-bg border border-sd-border px-3 py-3 text-sm outline-none focus:border-sd-green disabled:opacity-60" />
        </div>
        <div>
          <label className="text-sm font-semibold">Phone (KE)</label>
          <input value={form.phoneNumber} onChange={(e) => upd("phoneNumber", e.target.value)} required placeholder="0712345678" disabled={loading} className="mt-1 w-full rounded-xl bg-sd-bg border border-sd-border px-3 py-3 text-sm outline-none focus:border-sd-green disabled:opacity-60" />
        </div>
        <div>
          <label className="text-sm font-semibold">Password (min 8)</label>
          <input type="password" value={form.password} onChange={(e) => upd("password", e.target.value)} required disabled={loading} className="mt-1 w-full rounded-xl bg-sd-bg border border-sd-border px-3 py-3 text-sm outline-none focus:border-sd-green disabled:opacity-60" />
        </div>
        <button disabled={loading} aria-busy={loading} className="w-full bg-sd-green hover:bg-sd-greenHover text-sd-bg font-bold py-3 rounded-full disabled:opacity-60">
          {loading ? "Creating…" : "Create account"}
        </button>
        <div className="text-sm text-center text-sd-muted">Have an account? <Link href="/login" className="text-sd-green font-semibold">Login</Link></div>
      </form>
    </div>
  );
}
