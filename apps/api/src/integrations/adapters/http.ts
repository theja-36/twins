import { readBoundedText } from "@twins/shared";
import type { ErrorCode } from "../contract.js";

export type HttpResult = { ok: true; status: number; body: unknown } | { ok: false; code: ErrorCode; status: number | null };
const MAX_BYTES = 1_000_000;

/** A bounded JSON GET for adapters: fixed error codes, size cap, abort-aware. Never logs or returns request headers. */
export async function safeFetchJson(url: string, o: { headers: Record<string, string>; signal: AbortSignal; fetch?: typeof fetch }): Promise<HttpResult> {
  if (!url.startsWith("https://")) return { ok: false, code: "BAD_RESPONSE", status: null };
  let res: Response;
  try { res = await (o.fetch ?? fetch)(url, { method: "GET", headers: o.headers, signal: o.signal, redirect: "error" }); }
  catch (e) { return { ok: false, code: o.signal.aborted || (e as { name?: string })?.name === "AbortError" ? "TIMEOUT" : "NETWORK", status: null }; }
  const s = res.status;
  if (s === 401) return { ok: false, code: "AUTH_FAILED", status: s };
  if (s === 403) return { ok: false, code: "PERMISSION_DENIED", status: s };
  if (s === 429) return { ok: false, code: "RATE_LIMITED", status: s };
  if (s >= 500) return { ok: false, code: "SERVER_ERROR", status: s };
  if (s < 200 || s >= 300) return { ok: false, code: "BAD_RESPONSE", status: s };
  const b = await readBoundedText(res, MAX_BYTES); // R4: the cap holds while reading, not after buffering everything
  if (!b.ok) return { ok: false, code: b.reason === "too_large" ? "BAD_RESPONSE" : "NETWORK", status: s };
  try { return { ok: true, status: s, body: JSON.parse(b.text) }; } catch { return { ok: false, code: "BAD_RESPONSE", status: s }; }
}
