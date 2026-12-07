/** 26 Nov 2026: MY ZERODHA ACCOUNT through the REAL relay handler with a fetch double for the backend. SYNTHETIC values. The relay forwards the session token only, strips anything undeclared
 *  (a stray token, e-mail or name never reaches the browser) and refuses an out-of-contract answer. */
import { describe, expect, it } from "vitest";
import { relay } from "./handlers";
import { matchRoute } from "./allowlist";
import { cfgHost, fakeFetch, get, sessionCookie, TOKEN } from "@/test/helpers";

const ID = "11111111-1111-4111-8111-111111111111", PATH = `/integrations/instances/${ID}/broker-account`;
const rel = (path: string, headers: Record<string, string> = { cookie: sessionCookie }) => get(`/api/session${path}`, headers);
const run = (answer: () => { status: number; body: unknown }) => { const f = fakeFetch(answer); return relay(rel(PATH), PATH.split("/").filter(Boolean), { cfg: cfgHost(), fetcher: f.fetcher }).then((res) => ({ res, f })); };
const SNAP = { provenance: "BROKER_ACCOUNT_READ", fetchedAt: "2026-11-26T04:00:00.000Z", note: "Read-only broker account snapshot.",
  profile: { ok: true, value: { accountRef: "0123456789ab", userType: "individual", broker: "ZERODHA", exchanges: ["NSE"], products: ["CNC"], orderTypes: ["LIMIT"], dematConsent: "consent" } },
  margins: { ok: true, value: { equity: { enabled: true, net: "1111.5", available: { cash: "1" }, utilised: { debits: "0" }, missing: [] }, commodity: null } },
  holdings: { ok: true, value: { holdings: [{ tradingSymbol: "ABCDEF", exchange: "NSE", instrumentToken: 779521, isin: null, product: "CNC", quantity: 3, t1Quantity: null, usedQuantity: null, authorisedQuantity: null, openingQuantity: null, collateralQuantity: null, averagePrice: "100.5", lastPrice: "101", closePrice: null, pnl: "1.5", dayChange: null, dayChangePercentage: null, authorisedDate: null, discrepancy: null }], rejected: [] } },
  positions: { ok: false, code: "SESSION_INVALID" } };

describe("my broker account through the relay", () => {
  it("is a relayed GET of the caller's own connection: session token only, no service key", async () => {
    expect(matchRoute("GET", PATH)?.entry.id).toBe("integrations.brokerAccount");
    expect(matchRoute("POST", PATH)).toBeNull();
    const { res, f } = await run(() => ({ status: 200, body: { account: SNAP, errorCode: null, latencyMs: 12 } }));
    expect(res.status).toBe(200); const u = f.seen[0]!; expect(u.method).toBe("GET"); expect(u.headers["authorization"]).toBe(`Bearer ${TOKEN}`); expect(u.headers["x-api-key"]).toBeUndefined();
    expect(await res.json()).toMatchObject({ account: { margins: { ok: true, value: { equity: { net: "1111.5" } } }, positions: { ok: false, code: "SESSION_INVALID" } } });
  });
  it("a stray token, e-mail or name in the backend answer never reaches the browser", async () => {
    const leaky = { account: { ...SNAP, accessToken: "kat_TOPSECRET", profile: { ok: true, value: { ...SNAP.profile.value, email: "someone@example.invalid", userName: "Some Person", userId: "AB1234" } } }, errorCode: null, latencyMs: 1, api_secret: "TOPSECRET" };
    const { res } = await run(() => ({ status: 200, body: leaky }));
    const text = await res.text();
    for (const s of ["TOPSECRET", "someone@example.invalid", "Some Person", "AB1234"]) expect(text).not.toContain(s);
  });
  it("an out-of-contract answer is refused, not forwarded", async () => {
    expect((await run(() => ({ status: 200, body: { account: { ...SNAP, provenance: "LIVE" }, errorCode: null, latencyMs: 1 } }))).res.status).toBe(502);
    expect((await run(() => ({ status: 200, body: { account: { ...SNAP, profile: { ok: true, value: { ...SNAP.profile.value, accountRef: "AB1234" } } }, errorCode: null, latencyMs: 1 } }))).res.status).toBe(502); // a raw user id in place of the hash
  });
  it("another user's connection: the backend's 404 passes through as a code, nothing else", async () => {
    const { res } = await run(() => ({ status: 404, body: { error: "NOT_FOUND", message: "not found", reasons: [] } }));
    expect(res.status).toBe(404);
  });
});
