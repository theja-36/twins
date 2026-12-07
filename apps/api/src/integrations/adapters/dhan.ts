import type { ErrorCode, ProviderAdapter, ProviderManifest, TestContext, TestResult } from "../contract.js";
import { safeFetchJson } from "./http.js";

/**
 * DhanHQ v2 adapter (Stage 10.3). Facts are taken from the official DhanHQ documentation: base https://api.dhan.co/v2, headers `access-token` and `client-id`, GET /profile for token validity and data-plan status.
 * Dhan's market-feed responses carry no documented exchange timestamp, so freshness cannot be proven from them: `receivingData` stays null (not measured) and its data is never treated as fresh by the router.
 * R4 (docs re-read 2026-11-15, https://dhanhq.co/docs/v2/market-quote/ and /authentication/): still true. Only /marketfeed/quote has `last_trade_time`; its format is not defined (the example is
 * "01/01/1980 00:00:00" and its description reads "Last traded quantity"), so the fail-closed rule stands. `tokenValidity` is shown only by example ("30/03/2025 15:37", no zone); it is read as
 * DD/MM/YYYY HH:MM[:SS] in IST, the EARLIEST plausible instant (Dhan documents its other expiry times "as per IST"), so a token is never treated as valid for longer than it can be. The profile's
 * `dataPlan` ("Active" / "Deactive") is reported as evidence: it is the provider's own statement of the Data API subscription, not proof that data flows.
 */
export function parseDhanValidity(v: unknown): number | null {
  if (typeof v !== "string") return null;
  const m = /^(\d{2})\/(\d{2})\/(\d{4}) (\d{2}):(\d{2})(?::(\d{2}))?$/.exec(v.trim());
  if (!m) return null;
  const [d, mo, y, h, mi, se] = [m[1], m[2], m[3], m[4], m[5], m[6] ?? "00"].map(Number) as [number, number, number, number, number, number];
  const ms = Date.UTC(y, mo - 1, d, h, mi, se), c = new Date(ms);
  if (c.getUTCFullYear() !== y || c.getUTCMonth() !== mo - 1 || c.getUTCDate() !== d || h > 23 || mi > 59 || se > 59) return null;
  return ms - 330 * 60_000; // IST -> UTC
}
export const DHAN_MANIFEST: ProviderManifest = {
  id: "dhan", version: "1", name: "DhanHQ", category: "MARKET_DATA", classification: "OFFICIAL_API", hubSupport: "FULL", authMethod: "API_KEY",
  docUrl: "https://dhanhq.co/docs/v2/",
  summary: "Official broker API; market quotes need the Data API plan. TWINS uses it for READ-ONLY market data and never places orders through it.",
  fields: [
    { key: "client_id", label: "Dhan client ID", type: "string", required: true, secret: false, pattern: "[0-9]{4,20}", maxLength: 20, help: "Your Dhan client identifier." },
    { key: "access_token", label: "Access token", type: "string", required: true, secret: true, maxLength: 2048, hint: "LAST4", help: "Generated from the Dhan web console; has a limited validity." },
  ],
  capabilities: ["API_KEY", "TEST_CONNECTION", "DISCONNECT", "CREDENTIAL_ROTATION", "POLLING"],
  licensingNote: "Market data requires Dhan's Data API plan; cost is set by Dhan and is not tracked here.",
};

export function createDhanAdapter(opts: { fetch?: typeof fetch } = {}): ProviderAdapter {
  return {
    manifest: DHAN_MANIFEST,
    async test(ctx: TestContext): Promise<TestResult> {
      const t0 = Date.now(), ms = () => Date.now() - t0;
      const fail = (errorCode: ErrorCode): TestResult => ({ ok: false, errorCode, latencyMs: ms(), authenticated: false, receivingData: null });
      const token = ctx.secret["access_token"], clientId = ctx.config["client_id"];
      if (!token || typeof clientId !== "string" || !clientId) return fail("AUTH_FAILED");
      const r = await safeFetchJson("https://api.dhan.co/v2/profile", { headers: { "access-token": token, "client-id": clientId, accept: "application/json" }, signal: ctx.signal, ...(opts.fetch ? { fetch: opts.fetch } : {}) });
      if (!r.ok) return fail(r.code === "AUTH_FAILED" && r.status === 401 ? "CREDENTIAL_EXPIRED" : r.code);
      const body = r.body as Record<string, unknown> | null;
      if (!body || typeof body !== "object" || typeof body["dhanClientId"] !== "string") return fail("BAD_RESPONSE");
      if (body["dhanClientId"] !== clientId) return fail("PERMISSION_DENIED"); // the token belongs to another account: never accept it
      const validity = parseDhanValidity(body["tokenValidity"]);
      if (validity !== null && validity <= ctx.now().getTime()) return fail("CREDENTIAL_EXPIRED");
      const plan = body["dataPlan"] === "Active" ? "ACTIVE" : body["dataPlan"] === "Deactive" ? "INACTIVE" : "UNKNOWN";
      return { ok: true, errorCode: null, latencyMs: ms(), authenticated: true, receivingData: null, evidence: { dataPlan: plan, tokenExpiry: validity === null ? "UNKNOWN" : "VALID" }, ...(validity === null ? {} : { credentialExpiresAt: new Date(validity).toISOString() }) }; // R4.1: the provider's own tokenValidity, read as IST (the earliest plausible instant)
    },
  };
}
