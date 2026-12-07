import { createHash } from "node:crypto";
import { mkdtempSync, readdirSync, readFileSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Fastify from "fastify";
import { describe, expect, it } from "vitest";
import { AuthService, memoryAuthStore } from "@twins/auth";
import { registerAuthRoutes } from "../../../apps/api/src/authApi";
import { createKiteAdapter } from "../../../apps/api/src/integrations/adapters/kite";
import type { OptionDataQuery, OptionDataResult } from "../../../apps/api/src/integrations/contract";
import { OPTION_SNAPSHOT_FILES, atomicOptionSnapshotWriter, refreshOwnerOptionFeed, type OwnerOptionSource } from "../../../apps/api/src/integrations/ownerOptionFeed";
import { OPTION_FEED_UNDERLYINGS, optionFeedQuery, registerIntegrationRoutes } from "../../../apps/api/src/integrationsApi";
import { SNAPSHOT_SPECS, reloadingInstrumentReference, reloadingOptionsChainProvider, reloadingOptionsQuoteProvider, reloadingQuoteProvider } from "../../../packages/agents/src/index";
import { MAX_FULL_QUOTES, optionRequestCeiling } from "../../../packages/kite/src/index";
import type { MarketFeedScope } from "../../../packages/shared/src/index";
import { fakeKiteFetch, syntheticInstruments, type FakeKiteOptions } from "../../support/kiteOptionFixture";
import { traderSession } from "../../support/traderSession";

/**
 * Master roadmap WS-11, owner decision D15 ("yes, as a separate button"): option data through the feed owner's OWN broker connection. NO PROVIDER IS CONTACTED: Kite is a fake HTTP layer serving a
 * hand-made instrument list and hand-made quotes. What is proven: at most three read-only requests, to the documented addresses, for the supported indices only and never more than one option request;
 * the strike window follows the index; nothing stale, malformed or untimed is written, whatever the source claims; the gate is checked before any connection is touched; the read is audited before it is made.
 */
const NOW = new Date("2026-11-02T05:00:00Z"); // Monday 10:30 IST
const FRESH = "2026-11-02 10:29:50", OLD = "2026-11-02 09:40:00"; // quote times are IST with no zone marker; OLD is 50 minutes before NOW (the limit is 30)
const Q: OptionDataQuery = optionFeedQuery({});
const ctx = (o: { signal?: AbortSignal; plan?: string; secret?: Record<string, string> } = {}) => ({ config: { plan: o.plan ?? "connect" }, secret: o.secret ?? { api_key: "abcdefghij", access_token: "acc_token_0123456789abcdef" }, now: () => NOW, signal: o.signal ?? new AbortController().signal });

const LIST = syntheticInstruments();
/** The fake Kite (tests/support/kiteOptionFixture.ts): the instrument list, then quotes for exactly the keys asked for. `edit` changes or removes one quote; `fail` answers one request (by its order) with an error. */
function kite(o: Partial<FakeKiteOptions> = {}) { const k = fakeKiteFetch({ list: LIST, stamp: () => FRESH, ...o }); return { calls: k.calls, adapter: createKiteAdapter({ fetch: k.fetch }) }; }
const kiteError = (status: number, error_type: string) => new Response(JSON.stringify({ status: "error", error_type, message: "SECRET provider detail acc_token_0123456789abcdef" }), { status, headers: { "content-type": "application/json" } });
const good = async (): Promise<Extract<OptionDataResult, { ok: true }>> => { const r = await kite().adapter.optionData(ctx(), Q); if (!r.ok) throw new Error(`${r.stage}:${r.errorCode}`); return r; };

describe("the request the feed makes (fixed on the server)", () => {
  it("is the two scanned indices, two expiries, 15 strikes each side, the agents' own freshness limits, and always fits ONE quote request", () => {
    expect(Q).toEqual({ underlyings: ["NIFTY", "BANKNIFTY"], optionExpiries: 2, quoteStrikesEachSide: 15, chainStrikesEachSide: 5, underlyingWindowMs: 60_000, maxQuoteAgeMs: 30 * 60_000, futureToleranceMs: 2 * 60_000 });
    expect(OPTION_FEED_UNDERLYINGS).toEqual(["NIFTY", "BANKNIFTY"]); expect(optionRequestCeiling(2, 2, 15)).toBe(252); expect(optionRequestCeiling(3, 2, 20)).toBeLessThanOrEqual(MAX_FULL_QUOTES);
    expect(optionFeedQuery({ TWINS_KITE_CHAIN_STRIKES_EACH_SIDE: "18" })).toMatchObject({ chainStrikesEachSide: 18, quoteStrikesEachSide: 18 }); // the quote window is never narrower than the chain it must fill
    expect(() => optionFeedQuery({ TWINS_KITE_CHAIN_STRIKES_EACH_SIDE: "many" })).toThrow(); expect(() => optionFeedQuery({ TWINS_KITE_QUOTE_MAX_AGE_SECONDS: "7200" })).toThrow(); // never looser than the agents' own limit
  });
});

describe("Kite option data for the owner feed (fake HTTP)", () => {
  it("three GETs to the documented addresses with the user's own token: the instrument list, the two indices, then ONE request for the near-the-money contracts", async () => {
    const k = kite(), r = await k.adapter.optionData(ctx(), Q);
    if (!r.ok) throw new Error(`${r.stage}:${r.errorCode}`);
    expect(k.calls.map((c) => [c.method, c.path])).toEqual([["GET", "/instruments"], ["GET", "/quote"], ["GET", "/quote"]]); expect(r.requests).toBe(3);
    for (const c of k.calls) expect(c.auth).toBe("token abcdefghij:acc_token_0123456789abcdef");
    expect(k.calls[1]?.keys.sort()).toEqual(["NSE:NIFTY 50", "NSE:NIFTY BANK"]);
    const asked = k.calls[2]!.keys; expect(asked).toHaveLength(252); expect(new Set(asked).size).toBe(252);
    expect(asked).toEqual(expect.arrayContaining(["NSE:NIFTY 50", "NSE:NIFTY BANK", "NFO:NIFTY26NOVFUT", "NFO:BANKNIFTY26NOVFUT"])); // the indices are read again, so an option and its index come from one response
    expect(asked.some((x) => x.includes("SENSEX") || x.includes("FINNIFTY") || x.includes("RELIANCE"))).toBe(false);
    expect(asked.some((x) => x.includes("NIFTY261027"))).toBe(false); // an expiry already past is never requested
    expect(asked.some((x) => x.startsWith("NFO:NIFTY261126") && !x.endsWith("FUT"))).toBe(false); // only the two nearest expiries
    // the window follows the index: NIFTY at 24 350.5 -> 23 600 .. 25 100; BANKNIFTY at 52 010 -> 50 500 .. 53 500
    const strikes = (prefix: string) => [...new Set(asked.filter((x) => x.startsWith(prefix)).map((x) => Number(x.slice(prefix.length, -2))))].sort((a, b) => a - b);
    expect([strikes("NFO:NIFTY261103")[0], strikes("NFO:NIFTY261103").at(-1), strikes("NFO:NIFTY261103").length]).toEqual([23_600, 25_100, 31]);
    expect([strikes("NFO:BANKNIFTY261126")[0], strikes("NFO:BANKNIFTY261126").at(-1), strikes("NFO:BANKNIFTY261231").length]).toEqual([50_500, 53_500, 31]);
    expect(r.underlyings).toEqual([{ underlying: "NIFTY", status: "OK", detail: null, expiries: ["2026-11-03", "2026-11-10"], contracts: 124 }, { underlying: "BANKNIFTY", status: "OK", detail: null, expiries: ["2026-11-26", "2026-12-31"], contracts: 124 }]);
  });
  it("returns the four documents the agents read, each accepted by the engines' own parser; nothing is derived and no other document is produced", async () => {
    const r = await good();
    expect(Object.keys(r.documents).sort()).toEqual(["instrument-reference", "option-chain", "option-quotes", "quotes"]); // no price bars and no last-price file: that is the other button
    for (const [kind, doc] of Object.entries(r.documents)) expect(() => SNAPSHOT_SPECS.find((s) => s.kind === kind)!.parse(doc), kind).not.toThrow();
    expect(r.kinds.map((k) => [k.kind, k.status, k.included, k.requested, k.missing])).toEqual([["instrument-reference", "included", LIST.inScope - 3, LIST.inScope - 3, []], ["quotes", "included", 252, 252, []], ["option-quotes", "included", 248, 248, []], ["option-chain", "included", 4, 4, []]]);
    expect(r.instruments).toEqual({ inScope: LIST.inScope, rejected: 0 });
    const ref = r.documents["instrument-reference"] as { as_of: string; instruments: Array<Record<string, unknown>> };
    expect(ref.as_of).toBe(NOW.toISOString()); expect(r.referenceAsOf).toBe(NOW.toISOString()); // the list carries no time of its own: it is stamped as read now
    expect(ref.instruments.some((i) => i["underlying"] === "SENSEX")).toBe(true); expect(ref.instruments.some((i) => i["underlying"] === "FINNIFTY" || i["underlying"] === "RELIANCE")).toBe(false);
    expect(ref.instruments.find((i) => i["underlying"] === "NIFTY" && i["strike"] === 24_350 && i["option_type"] === "CE" && i["expiry"] === "2026-11-03")).toMatchObject({ market: "NSE", instrument_type: "option", lot_size: 75 });
    const oq = (r.documents["option-quotes"] as { quotes: Record<string, Record<string, unknown>> }).quotes["NSE:NIFTY:2026-11-03:24350:CE"];
    expect(oq).toMatchObject({ premium: 120.5, bid: 120.25, ask: 120.75, open_interest: 61_500, volume: 4_200, underlying_price: 24_350.5, iv: null, iv_previous: null, delta: null, gamma: null, theta: null, vega: null }); // Kite sends no IV or greeks: null, never computed here
    const chains = (r.documents["option-chain"] as { chains: Record<string, { underlying_price: number; rows: Array<Record<string, unknown>> }> }).chains;
    expect(Object.keys(chains).sort()).toEqual(["NSE:BANKNIFTY:2026-11-26", "NSE:BANKNIFTY:2026-12-31", "NSE:NIFTY:2026-11-03", "NSE:NIFTY:2026-11-10"]);
    expect(chains["NSE:NIFTY:2026-11-03"]?.rows).toHaveLength(22); expect(chains["NSE:NIFTY:2026-11-03"]?.rows.every((x) => x["open_interest"] === 61_500 && x["iv"] === null)).toBe(true); expect(chains["NSE:NIFTY:2026-11-03"]?.underlying_price).toBe(24_350.5);
    expect(JSON.stringify(r)).not.toMatch(/acc_token|abcdefghij|api_key|access_token/);
  });
  it("without a usable index quote there is no 'near the money': that underlying's options are not requested, and with none usable the third request is never sent", async () => {
    const one = kite({ edit: (key, q) => (key === "NSE:NIFTY BANK" ? { ...q, timestamp: OLD } : q) }), r = await one.adapter.optionData(ctx(), Q);
    if (!r.ok) throw new Error(r.errorCode);
    expect(r.underlyings.map((u) => [u.underlying, u.status, u.detail, u.contracts])).toEqual([["NIFTY", "OK", null, 124], ["BANKNIFTY", "NO_INDEX_QUOTE", "stale", 0]]);
    expect(one.calls[2]?.keys).toHaveLength(126); expect(one.calls[2]?.keys.some((x) => x.includes("BANK"))).toBe(false);
    const none = kite({ edit: (_k, q) => ({ ...q, timestamp: OLD }) }), n = await none.adapter.optionData(ctx(), Q);
    if (!n.ok) throw new Error(n.errorCode);
    expect(none.calls.map((c) => c.path)).toEqual(["/instruments", "/quote"]); expect(n.requests).toBe(2);
    expect(Object.keys(n.documents)).toEqual(["instrument-reference"]); // the list itself was read and is true; no quote of any kind is handed on
    expect(n.kinds.filter((k) => k.kind !== "instrument-reference").map((k) => k.status)).toEqual(["not_requested", "not_requested", "not_requested"]);
    const untimed = await kite({ edit: (key, q) => (key === "NSE:NIFTY 50" ? { ...q, timestamp: undefined } : q) }).adapter.optionData(ctx(), Q);
    expect(untimed.ok && untimed.underlyings[0]).toMatchObject({ status: "NO_INDEX_QUOTE", detail: "no_upstream_timestamp" }); // a quote with no exchange time is not given the clock's time
  });
  it("a stale, missing or untimed option quote is left out and counted; a chain with a hole is left out WHOLE, and the other chains are unaffected", async () => {
    const HOLE = "NFO:NIFTY26110324350CE", FAR = "NFO:NIFTY26111025100PE", GONE = "NFO:BANKNIFTY26123150500CE";
    const k = kite({ edit: (key, q, call) => (call < 2 ? q : key === HOLE ? { ...q, timestamp: OLD } : key === FAR ? { ...q, timestamp: null } : key === GONE ? null : q) }), r = await k.adapter.optionData(ctx(), Q);
    if (!r.ok) throw new Error(r.errorCode);
    const by = Object.fromEntries(r.kinds.map((x) => [x.kind, x]));
    expect([by["option-quotes"]?.status, by["option-quotes"]?.included, by["option-quotes"]?.requested]).toEqual(["included", 245, 248]);
    expect(by["option-quotes"]?.missing).toEqual([{ reason: "missing_in_response", count: 1 }, { reason: "no_upstream_timestamp", count: 1 }, { reason: "stale", count: 1 }]);
    expect([by["option-chain"]?.included, by["option-chain"]?.requested, by["option-chain"]?.missing]).toEqual([3, 4, [{ reason: "row_stale", count: 1 }]]); // only the near-the-money hole breaks a chain; the far strikes are outside its width
    const chains = Object.keys((r.documents["option-chain"] as { chains: Record<string, unknown> }).chains);
    expect(chains).not.toContain("NSE:NIFTY:2026-11-03"); expect(chains).toHaveLength(3);
    expect((r.documents["option-quotes"] as { quotes: Record<string, unknown> }).quotes["NSE:NIFTY:2026-11-03:24350:CE"]).toBeUndefined();
  });
  it("a failure names the stage and a fixed class, stops there, and never carries the provider's text or the credential", async () => {
    const cases: Array<[Parameters<typeof kite>[0], string, string, number]> = [
      [{ fail: { 0: kiteError(403, "TokenException") } }, "INSTRUMENTS", "CREDENTIAL_EXPIRED", 1], [{ csv: "this is not an instrument list" }, "INSTRUMENTS", "BAD_RESPONSE", 1],
      [{ csv: LIST.csv.replace("265,1,SENSEX,SENSEX,0,,0,0,0,EQ,INDICES,BSE\n", "") }, "INSTRUMENTS", "BAD_RESPONSE", 1], // a list without one of its index references is not trusted
      [{ fail: { 1: kiteError(429, "NetworkException") } }, "INDEX_QUOTES", "RATE_LIMITED", 2], [{ fail: { 2: kiteError(500, "GeneralException") } }, "OPTION_QUOTES", "SERVER_ERROR", 3],
      [{ fail: { 2: new Response("<html>gateway</html>", { status: 200 }) } }, "OPTION_QUOTES", "BAD_RESPONSE", 3],
    ];
    for (const [setup, stage, errorCode, sent] of cases) {
      const k = kite(setup), r = await k.adapter.optionData(ctx(), Q);
      expect(r, `${stage} ${errorCode}`).toMatchObject({ ok: false, stage, errorCode }); expect(k.calls, `${stage} ${errorCode}`).toHaveLength(sent); // one attempt each: nothing is retried
      expect(JSON.stringify(r)).not.toMatch(/SECRET|acc_token|abcdefghij|gateway/); expect((r as { documents?: unknown }).documents).toBeUndefined();
    }
  });
  it("refuses before anything is sent: another underlying, no token, an aborted call, a plan without market data, or a window that would not fit one request", async () => {
    const k = kite(), a = k.adapter;
    for (const u of [["RELIANCE"], ["NIFTY", "FINNIFTY"], []]) expect(await a.optionData(ctx(), { ...Q, underlyings: u })).toMatchObject({ ok: false, errorCode: "NOT_SUPPORTED", stage: "REQUEST" });
    expect(await a.optionData(ctx({ secret: { api_key: "abcdefghij" } }), Q)).toMatchObject({ ok: false, errorCode: "AUTH_FAILED", stage: "REQUEST" });
    const ac = new AbortController(); ac.abort(); expect(await a.optionData(ctx({ signal: ac.signal }), Q)).toMatchObject({ ok: false, errorCode: "TIMEOUT", stage: "REQUEST" });
    expect(await a.optionData(ctx({ plan: "personal" }), Q)).toMatchObject({ ok: false, errorCode: "PERMISSION_DENIED", stage: "INSTRUMENTS" });
    for (const bad of [{ optionExpiries: 3 }, { optionExpiries: 0 }, { quoteStrikesEachSide: 4 }, { quoteStrikesEachSide: 21 }, { underlyings: ["NIFTY", "NIFTY"] }]) expect(await a.optionData(ctx(), { ...Q, ...bad }), JSON.stringify(bad)).toMatchObject({ ok: false, errorCode: "NOT_SUPPORTED", stage: "REQUEST" });
    expect(k.calls).toEqual([]);
  });
});

describe("the option feed itself (it contacts nothing; the source is a double)", () => {
  const OWNER = "11111111-1111-4111-8111-111111111111", OTHER = "22222222-2222-4222-8222-222222222222", scope: MarketFeedScope = { mode: "OWNER_ONLY", ownerUserId: OWNER };
  function run(answer: OptionDataResult | (() => never), o: { scope?: MarketFeedScope; userId?: string; source?: null; query?: OptionDataQuery } = {}) {
    const reads: OptionDataQuery[] = [], written: Array<{ kind: string; json: string }> = [];
    const source: OwnerOptionSource = { provider: "kite", read: async (q) => { reads.push(q); return typeof answer === "function" ? answer() : answer; } };
    const p = refreshOwnerOptionFeed({ scope: o.scope ?? scope, userId: o.userId ?? OWNER, source: o.source === null ? null : source, query: o.query ?? Q, now: NOW, write: async (kind, json) => { written.push({ kind, json }); } });
    return p.then((result) => ({ result, reads, written }));
  }
  const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;
  it("only under the gate: no feed owner, another account, no source or a malformed request is refused BEFORE the source is read, and nothing is written", async () => {
    const g = await good();
    for (const [o, reason] of [[{ scope: { mode: "UNSCOPED", ownerUserId: null } as MarketFeedScope }, "NO_FEED_OWNER"], [{ userId: OTHER }, "NOT_THE_FEED_OWNER"], [{ source: null }, "NO_SOURCE"], [{ query: { ...Q, underlyings: [] } }, "BAD_REQUEST"], [{ query: { ...Q, underlyings: ["nifty; drop"] } }, "BAD_REQUEST"], [{ query: { ...Q, optionExpiries: 9 } }, "BAD_REQUEST"], [{ query: { ...Q, quoteStrikesEachSide: 2 } }, "BAD_REQUEST"], [{ query: { ...Q, maxQuoteAgeMs: 0 } }, "BAD_REQUEST"]] as const) {
      const r = await run(g, o as never); expect(r.result, reason).toEqual({ status: "REFUSED", reason, version: "owner-option-feed-v1" }); expect(r.reads).toEqual([]); expect(r.written).toEqual([]);
    }
  });
  it("ONE read; the four documents are written in a fixed order and their hashes are of the text exactly as written", async () => {
    const r = await run(await good());
    expect(r.reads).toEqual([Q]); expect(r.written.map((w) => w.kind)).toEqual(["instrument-reference", "quotes", "option-quotes", "option-chain"]);
    if (r.result.status !== "WRITTEN") throw new Error(r.result.status);
    expect(r.result).toMatchObject({ version: "owner-option-feed-v1", provider: "kite", asOf: NOW.toISOString(), requests: 3, referenceAsOf: NOW.toISOString(), written: ["instrument-reference", "quotes", "option-quotes", "option-chain"] });
    expect(r.result.snapshots).toEqual(Object.fromEntries(r.written.map((w) => [w.kind, createHash("sha256").update(w.json).digest("hex")])));
    expect(r.result.kinds.map((k) => k.status)).toEqual(["included", "included", "included", "included"]); expect(JSON.stringify(r.result)).not.toContain("120.5"); // the answer reports what was written, never a price
  });
  it("a provider failure, or a source that throws, writes nothing and keeps neither the provider's text nor the previous files' place", async () => {
    const failed = await run({ ok: false, errorCode: "CREDENTIAL_EXPIRED", stage: "OPTION_QUOTES", latencyMs: 5 });
    expect(failed.result).toEqual({ status: "PROVIDER_ERROR", version: "owner-option-feed-v1", provider: "kite", asOf: NOW.toISOString(), stage: "OPTION_QUOTES", errorCode: "CREDENTIAL_EXPIRED", written: [] }); expect(failed.written).toEqual([]);
    const thrown = await run(() => { throw new Error("socket hang up: token=acc_token_0123456789abcdef"); });
    expect(thrown.result).toMatchObject({ status: "PROVIDER_ERROR", stage: "REQUEST", errorCode: "NETWORK" }); expect(JSON.stringify(thrown.result)).not.toContain("acc_token"); expect(thrown.written).toEqual([]);
  });
  it("does not take the source's word: a document the engines would refuse, an old or future-dated quote document, or one reported but not supplied is NOT written; the rest still is", async () => {
    const g = await good();
    const invalid = clone(g); (invalid.documents["quotes"] as Record<string, unknown>)["format"] = "something-else";
    const a = await run(invalid); expect(a.written.map((w) => w.kind)).toEqual(["instrument-reference", "option-quotes", "option-chain"]);
    expect(a.result.status === "WRITTEN" && a.result.kinds.find((k) => k.kind === "quotes")).toMatchObject({ status: "omitted", included: 0, asOf: null, missing: [{ reason: "INVALID_DOCUMENT", count: 1 }] });
    const stale = clone(g); (stale.documents["option-quotes"] as Record<string, unknown>)["as_of"] = new Date(NOW.getTime() - 31 * 60_000).toISOString(); (stale.documents["option-chain"] as Record<string, unknown>)["as_of"] = new Date(NOW.getTime() + 3 * 60_000).toISOString();
    (stale.documents["instrument-reference"] as Record<string, unknown>)["as_of"] = new Date(NOW.getTime() - 6 * 3_600_000).toISOString(); // a reference read hours ago is still a reference: only quotes go stale in minutes
    const b = await run(stale); expect(b.written.map((w) => w.kind)).toEqual(["instrument-reference", "quotes"]);
    expect(b.result.status === "WRITTEN" && b.result.kinds.filter((k) => k.status === "omitted").map((k) => [k.kind, k.missing[0]?.reason])).toEqual([["option-quotes", "STALE_DOCUMENT"], ["option-chain", "DOCUMENT_TIME_IN_FUTURE"]]);
    const absent = clone(g); delete absent.documents["option-chain"];
    const c = await run(absent); expect(c.result.status === "WRITTEN" && c.result.kinds.find((k) => k.kind === "option-chain")).toMatchObject({ status: "omitted", included: 0 }); expect(c.written.map((w) => w.kind)).not.toContain("option-chain");
    const nothing = clone(g); nothing.documents = { quotes: { format: "twins-quotes-v1", quotes: "wrong" } };
    const d = await run(nothing); expect(d.result).toMatchObject({ status: "NOTHING_USABLE", written: [], snapshots: {} }); expect(d.written).toEqual([]);
  });
  it("the files it writes are the ones a RUNNING worker's `reload:` sources read: listed contract and lot size, option premium, chain with open interest, index quote", async () => {
    const dir = join(mkdtempSync(join(tmpdir(), "twins-option-feed-")), "feed"), at = (k: keyof typeof OPTION_SNAPSHOT_FILES) => join(dir, OPTION_SNAPSHOT_FILES[k]);
    const ref = reloadingInstrumentReference(at("instrument-reference")), oq = reloadingOptionsQuoteProvider(at("option-quotes")), ch = reloadingOptionsChainProvider(at("option-chain")), qp = reloadingQuoteProvider(at("quotes")); // created BEFORE any file exists, as in a worker started earlier
    const contract = { market: "NSE", symbol: "NIFTY", instrumentType: "option" as const, expiry: "2026-11-03", strike: 24_350, optionType: "CE" as const };
    expect(await oq.quote(contract as never)).toBeNull(); expect(await ch.chain({ market: "NSE", underlying: "NIFTY", expiry: "2026-11-03" })).toBeNull();
    const out = await refreshOwnerOptionFeed({ scope, userId: OWNER, source: { provider: "kite", read: async () => good() }, query: Q, now: NOW, write: atomicOptionSnapshotWriter(dir) });
    expect(out.status).toBe("WRITTEN"); expect(readdirSync(dir).sort()).toEqual(Object.values(OPTION_SNAPSHOT_FILES).sort()); // exactly the four files: no temporary file is left, and the price-bar files are not touched
    for (const f of readdirSync(dir)) expect(statSync(join(dir, f)).mode & 0o777).toBe(0o600);
    if (out.status === "WRITTEN") for (const [k, h] of Object.entries(out.snapshots)) expect(createHash("sha256").update(readFileSync(at(k as keyof typeof OPTION_SNAPSHOT_FILES))).digest("hex")).toBe(h);
    expect((await ref.lookup({ market: "NSE", underlying: "NIFTY", instrumentType: "option", expiry: "2026-11-03", strike: 24_350, optionType: "CE" }))?.lotSize).toBe(75);
    expect(await ref.lookup({ market: "NSE", underlying: "NIFTY", instrumentType: "option", expiry: "2026-11-03", strike: 24_375, optionType: "CE" })).toBeNull(); // not listed is now a real answer
    expect(await oq.quote(contract as never)).toMatchObject({ premium: 120.5, openInterest: 61_500, iv: null, underlyingPrice: 24_350.5 });
    expect((await ch.chain({ market: "NSE", underlying: "BANKNIFTY", expiry: "2026-12-31" }))?.rows.filter((x) => x.openInterest === 61_500)).toHaveLength(22);
    expect(await qp.quote({ market: "NSE", symbol: "NIFTY", instrumentType: "equity", expiry: null, strike: null, optionType: null } as never)).toMatchObject({ last: 24_350.5 });
  });
});

describe("the option-data route: a SEPARATE action, the feed owner's own, and nobody else's", () => {
  const ID = "00000000-0000-4000-8000-000000000042"; // D47: traders have no password; sessions come from tests/support/traderSession
  async function build(o: { scope?: (owner: string) => MarketFeedScope; dir?: string | null; auditFails?: boolean; answer?: OptionDataResult; query?: () => OptionDataQuery } = {}) {
    const store = memoryAuthStore(), auth = new AuthService({ store, audit: async () => undefined, config: { scrypt: { N: 2 ** 10, r: 8, p: 1 } } });
    const mk = (email: string) => traderSession(store, email);
    const owner = await mk("owner@example.com"), other = await mk("other@example.com"), calls: string[] = [], recorded: Array<Record<string, unknown>> = [], answer = o.answer ?? (await good());
    const who = (u: string) => (u === owner.id ? "owner" : "other");
    const service = { optionFeedSource: async (u: string, id: string) => { calls.push(`optionFeedSource:${who(u)}:${id}`); return { provider: "kite", read: async (q: OptionDataQuery) => { calls.push(`read:${q.underlyings.join("+")}`); return answer; } }; },
      optionRefreshStarting: async (u: string, id: string) => { if (o.auditFails) throw new Error("audit store down"); calls.push(`audit:started:${who(u)}:${id}`); },
      optionRefreshFinished: async (u: string, id: string, r: Record<string, unknown>) => { calls.push(`audit:finished:${who(u)}:${id}`); recorded.push(r); },
      feedSource: async () => { calls.push("PRICE-BAR FEED TOUCHED"); throw new Error("the option button must not run the price-bar refresh"); } } as never;
    const dir = o.dir === undefined ? join(mkdtempSync(join(tmpdir(), "twins-option-route-")), "feed") : o.dir, scope = (o.scope ?? ((id) => ({ mode: "OWNER_ONLY", ownerUserId: id })))(owner.id);
    const app = Fastify(); registerAuthRoutes(app, { auth });
    registerIntegrationRoutes(app, { auth, service, catalogue: {} as never, cipher: {} as never, ownerFeed: { scope, dir, now: () => NOW, ...(o.query ? { optionQuery: o.query } : {}) } });
    return { owner, other, calls, recorded, dir, post: (t: string, body: unknown) => app.inject({ method: "POST", url: "/integrations/option-data/refresh", headers: { authorization: `Bearer ${t}` }, payload: body as never }) };
  }
  it("the owner's press: the connection is checked, the read is audited BEFORE it is made, ONE read, the four files, then what happened is recorded; the price-bar refresh is not run", async () => {
    const b = await build(), r = await b.post(b.owner.token, { instanceId: ID });
    expect(r.statusCode).toBe(200); expect(r.json()).toMatchObject({ status: "WRITTEN", provider: "kite", asOf: NOW.toISOString(), requests: 3, written: ["instrument-reference", "quotes", "option-quotes", "option-chain"] });
    expect(b.calls).toEqual([`optionFeedSource:owner:${ID}`, `audit:started:owner:${ID}`, "read:NIFTY+BANKNIFTY", `audit:finished:owner:${ID}`]);
    expect(readdirSync(b.dir as string).sort()).toEqual(Object.values(OPTION_SNAPSHOT_FILES).sort()); // and NOT owner-feed.ohlc.json / owner-feed.last-price.json
    const snap = (r.json() as { snapshots: Record<string, string> }).snapshots; expect(Object.keys(snap)).toHaveLength(4);
    for (const [k, h] of Object.entries(snap)) expect(createHash("sha256").update(readFileSync(join(b.dir as string, OPTION_SNAPSHOT_FILES[k as keyof typeof OPTION_SNAPSHOT_FILES]))).digest("hex")).toBe(h);
    expect(b.recorded).toHaveLength(1); expect(b.recorded[0]).toMatchObject({ status: "WRITTEN", snapshots: snap });
    expect(r.body).not.toMatch(/token|secret|api_key|120\.5|24350\.5/i); // no credential and no price in the answer
  });
  it("if the read cannot be audited it is not made: the provider is never contacted and nothing is written", async () => {
    const b = await build({ auditFails: true }), r = await b.post(b.owner.token, { instanceId: ID });
    expect(r.statusCode).toBe(500); expect(b.calls).toEqual([`optionFeedSource:owner:${ID}`]); expect(() => readdirSync(b.dir as string)).toThrow();
  });
  it("a provider failure is answered as such (200, nothing written) and is still recorded", async () => {
    const b = await build({ answer: { ok: false, errorCode: "TIMEOUT", stage: "INSTRUMENTS", latencyMs: 20_000 } }), r = await b.post(b.owner.token, { instanceId: ID });
    expect(r.statusCode).toBe(200); expect(r.json()).toEqual({ status: "PROVIDER_ERROR", version: "owner-option-feed-v1", provider: "kite", asOf: NOW.toISOString(), stage: "INSTRUMENTS", errorCode: "TIMEOUT", written: [] });
    expect(b.recorded).toEqual([expect.objectContaining({ status: "PROVIDER_ERROR", stage: "INSTRUMENTS", errorCode: "TIMEOUT" })]); expect(() => readdirSync(b.dir as string)).toThrow();
  });
  it("another user is refused BEFORE any connection is looked up, and nothing is written", async () => {
    const b = await build(), r = await b.post(b.other.token, { instanceId: ID });
    expect(r.statusCode).toBe(403); expect(r.json()).toMatchObject({ error: "FORBIDDEN", reasons: ["no_licensed_market_feed_for_this_account"] }); expect(b.calls).toEqual([]); expect(() => readdirSync(b.dir as string)).toThrow();
  });
  it.each([
    ["no feed owner is configured", { scope: () => ({ mode: "UNSCOPED", ownerUserId: null }) as MarketFeedScope }, 409, "no_feed_owner"],
    ["the feed directory is not configured", { dir: null }, 503, "feed_directory_not_configured"],
    ["the option feed's settings are not valid", { query: () => { throw new Error("TWINS_KITE_CHAIN_STRIKES_EACH_SIDE=many"); } }, 503, "option_feed_misconfigured"],
  ])("refuses when %s, without touching the connection", async (_n, o, status, reason) => {
    const b = await build(o as never), r = await b.post(b.owner.token, { instanceId: ID });
    expect(r.statusCode).toBe(status); expect((r.json() as { reasons: string[] }).reasons).toEqual([reason]); expect(b.calls).toEqual([]); expect(r.body).not.toContain("many");
  });
  it("needs a session and exactly one field, a connection id: the caller cannot choose underlyings, strikes or expiries, or act for someone else", async () => {
    const b = await build();
    expect((await b.post("not-a-token", { instanceId: ID })).statusCode).toBe(401);
    for (const body of [{}, { instanceId: "42" }, { instanceId: ID, underlyings: ["RELIANCE"] }, { instanceId: ID, strikes: 50 }, { instanceId: ID, optionExpiries: 9 }, { instanceId: ID, userId: b.other.id }]) expect((await b.post(b.owner.token, body)).statusCode, JSON.stringify(body)).toBe(422);
    expect(b.calls).toEqual([]);
  });
});
