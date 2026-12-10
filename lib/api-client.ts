/**
 * Shared API response handling for auth (register/login) — prevents
 * "Failed to execute 'json' on 'Response': Unexpected end of JSON input"
 * by always reading as text then safely parsing.
 *
 * Handles: 200/201 success, 400 validation, 401 invalid credentials,
 * 409 duplicate, 429 rate limit, 500 html/empty, network failures.
 */

export type ApiError = {
  status: number;
  code?: string;
  error?: string;
  message?: string;
  success?: boolean;
};

export async function parseApiResponse(res: Response): Promise<{ ok: boolean; data: any; error: string | null; code?: string }> {
  const text = await res.text().catch(() => "");
  let data: any = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      // HTML error page (Next.js 500) or empty — treat as server error
      if (text.trim().startsWith("<!DOCTYPE") || text.trim().startsWith("<html")) {
        return { ok: false, data: null, error: `Server error (${res.status}). Please try again.`, code: "HTML_ERROR" };
      }
      return { ok: false, data: null, error: text.slice(0, 300) || `Server error (${res.status})`, code: "INVALID_JSON" };
    }
  } else if (!res.ok) {
    return { ok: false, data: null, error: `Server error (${res.status}). Please try again.`, code: "EMPTY_BODY" };
  }

  if (!res.ok) {
    const msg = data?.error || data?.message || `Request failed (${res.status})`;
    return { ok: false, data, error: msg, code: data?.code };
  }

  return { ok: true, data, error: null, code: data?.code };
}

// Convenience helper for fetch with timeout (default 15s)
export async function apiFetch(url: string, init: RequestInit & { timeoutMs?: number } = {}) {
  const { timeoutMs = 15000, ...rest } = init;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { ...rest, signal: controller.signal });
    return await parseApiResponse(res);
  } catch (e: any) {
    if (e?.name === "AbortError") return { ok: false, data: null, error: "Request timed out. Please try again.", code: "TIMEOUT" };
    return { ok: false, data: null, error: e?.message || "Network error. Please check your connection.", code: "NETWORK" };
  } finally {
    clearTimeout(timer);
  }
}
