/** 5 Dec 2026: the trader's OWN broker connections and live trading through the REAL relay handlers with a fetch double for the backend. SYNTHETIC values. The relay forwards the session
 *  token only, strips anything undeclared (a token, secret or api key in a backend answer never reaches the browser), refuses an out-of-contract answer, and admits only strict write bodies. */
import { describe, expect, it } from "vitest";
import { relay, relayWrite } from "./handlers";
import { matchRoute } from "./allowlist";
import { WindowCounter } from "./throttle";
import { CSRF, ORIGIN, TOKEN, cfgHost, fakeFetch, get, sessionCookie } from "@/test/helpers";

const ID = "11111111-1111-4111-8111-111111111111", T = "2026-12-07T05:00:00.000Z";
const seg = (p: string) => p.split("/").filter(Boolean);
const HDR = { cookie: sessionCookie, origin: ORIGIN, "content-type": "application/json", "x-csrf-token": CSRF, "sec-fetch-site": "same-origin" };
const read = (path: string, answer: () => { status: number; body?: unknown }) => { const f = fakeFetch(answer); return relay(get(`/api/session${path}`, { cookie: sessionCookie }), seg(path), { cfg: cfgHost(), fetcher: f.fetcher }).then((res) => ({ res, f })); };
const write = (path: string, body: unknown, answer: () => { status: number; body?: unknown }) => { const f = fakeFetch(answer); return relayWrite(new Request(`${ORIGIN}/api/session${path}`, { method: "POST", headers: HDR, body: JSON.stringify(body) }), seg(path), { cfg: cfgHost(), fetcher: f.fetcher, writes: new WindowCounter({ max: 1000, windowMs: 60_000 }) }).then((res) => ({ res, f })); };
const CONN = { id: ID, broker: "kite", name: "Zerodha Kite Connect", label: "My Kite", status: "VERIFIED", accountRef: "***4321", sessionExpiresAt: T, verifiedAt: T, lastErrorCode: null, createdAt: T, updatedAt: T, disconnectedAt: null, hasAppCredentials: true, hasSession: true, supportsStopOrders: true, marketOrdersAllowedByBroker: true };
const ACT = { effective: "PAPER", requested: "LIVE", conditions: [{ id: "MASTER_SWITCH", met: false }], unmet: ["MASTER_SWITCH"] };
const BROKERS = { brokers: [{ id: "kite", name: "Zerodha Kite Connect", signIn: ["REDIRECT"], appFields: [{ key: "apiKey", label: "API key", secret: false, pattern: "^x$" }], sessionFields: [], supportsStopOrders: true, marketOrdersAllowedByBroker: true, notes: ["n"], docs: ["https://kite.trade/docs/connect/v3/user/"] }],
  masterSwitch: false, vaultConfigured: true, killSwitchActive: false, confirmationPhrase: "I UNDERSTAND LIVE ORDERS USE REAL MONEY", mode: { version: 1, requested: "LIVE", connectionId: ID, selectedAt: T }, activation: ACT, connections: [CONN], limits: null };

describe("broker routes through the relay", () => {
  it("are all relayed (reads GET, writes POST) and nothing else", () => {
    for (const p of ["/brokers", "/live/limits", "/live/orders", "/live/positions", "/live/funds"]) expect(matchRoute("GET", p), p).not.toBeNull();
    expect(matchRoute("GET", `/brokers/connections/${ID}`)).toBeNull();
  });
  it("GET /brokers: session token only; a stray secret, token or api key in the answer never reaches the browser", async () => {
    const leaky = { ...BROKERS, connections: [{ ...CONN, accessToken: "kat_TOPSECRET", apiSecret: "SEC_TOPSECRET", apiKey: "KEY_TOPSECRET" }], api_secret: "TOPSECRET" };
    const { res, f } = await read("/brokers", () => ({ status: 200, body: leaky }));
    expect(res.status).toBe(200); expect(f.seen[0]?.headers["authorization"]).toBe(`Bearer ${TOKEN}`);
    const text = await res.text(); for (const s of ["TOPSECRET"]) expect(text).not.toContain(s);
    expect(JSON.parse(text)).toMatchObject({ connections: [{ id: ID, accountRef: "***4321" }], activation: { effective: "PAPER" } });
  });
  it("an out-of-contract answer is refused (a raw account id in place of the masked one)", async () => {
    expect((await read("/brokers", () => ({ status: 200, body: { ...BROKERS, connections: [{ ...CONN, accountRef: "ZX4321" }] } }))).res.status).toBe(502);
  });
  it("writes: strict bodies; connect carries credentials IN, the answer carries none back", async () => {
    const ok = await write("/brokers/connections", { broker: "kite", label: "My Kite", app: { apiKey: "kitekey1", apiSecret: "SECRET_VALUE" } }, () => ({ status: 200, body: { connection: { ...CONN, apiSecret: "SECRET_VALUE" } } }));
    expect(ok.res.status).toBe(200); expect(await ok.res.text()).not.toContain("SECRET_VALUE"); expect(JSON.parse(String(ok.f.seen[0]?.body))).toMatchObject({ app: { apiSecret: "SECRET_VALUE" } });
    expect((await write("/brokers/connections", { broker: "kite", label: "x", userId: ID }, () => ({ status: 200, body: {} }))).res.status).toBe(422);
    expect((await write("/brokers/mode", { mode: "LIVE", expectedVersion: 1, connectionId: ID, confirmation: "I UNDERSTAND LIVE ORDERS USE REAL MONEY" }, () => ({ status: 200, body: { requested: "LIVE", version: 2, activation: ACT } }))).res.status).toBe(200);
    expect((await write(`/live/orders/${ID}/confirm`, { termsHash: "x" }, () => ({ status: 200, body: {} }))).res.status).toBe(422);
    expect((await write("/live/orders/cancel-all", {}, () => ({ status: 200, body: { attempted: 1, cancelled: 1, failed: [] } }))).res.status).toBe(200);
    expect((await write(`/brokers/connections/${ID}/sign-in`, {}, () => ({ status: 200, body: { loginUrl: "http://evil.invalid/" } }))).res.status).toBe(502); // https only
  });
});
