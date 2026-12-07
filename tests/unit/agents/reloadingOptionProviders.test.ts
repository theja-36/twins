import { mkdtempSync, renameSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { AgentUnavailableError } from "../../../packages/agents/src/contract";
import { loadAgentRulesConfig, reloadingInstrumentReference, reloadingOptionsChainProvider, reloadingOptionsQuoteProvider, reloadingQuoteProvider, resolveInstrumentReference, resolveQuoteProviders } from "../../../packages/agents/src/index";
import { buildSnapshotDocuments, type KiteInstrument } from "../../../packages/kite/src/index";
import { catalog, rest, WIRING } from "../kite/helpers";

/**
 * `reload:` sources for the instrument reference, quotes, option quotes and the option chain (master roadmap WS-11): what lets a RUNNING worker read option data that an owner's refresh wrote after it
 * started. The documents here are the ones the Kite export builds from its SYNTHETIC fixtures (the same documents such a refresh would write), so the readers are tested on the real shapes.
 * Rules: no file yet is "nothing" for quotes and chain and UNAVAILABLE (never "not listed") for the reference; a replaced file is read again; a broken file is an error every time, never the old snapshot.
 */
const NOW = new Date("2026-11-02T10:16:30.000Z"), cat = catalog();
async function documents(edit?: NonNullable<Parameters<typeof rest>[0]>["edit"]): Promise<Record<string, Record<string, unknown>>> {
  const r = buildSnapshotDocuments({ catalog: cat, source: await rest({ now: NOW.getTime(), ...(edit ? { edit } : {}) }), generationId: "gen-1", now: NOW, referenceAsOf: "2026-11-02T10:00:00.000Z", quoteInstruments: cat.instruments as readonly KiteInstrument[], chains: [{ underlying: "NIFTY", expiry: "2026-11-26" }], candleKeys: [], candles: new Map(), strikesEachSide: WIRING.chainStrikesEachSide, underlyingToleranceMs: WIRING.underlyingWindowMs });
  return r.documents as Record<string, Record<string, unknown>>;
}
const dir = (): string => mkdtempSync(join(tmpdir(), "twins-reload-opt-"));
const put = (path: string, doc: unknown | string): void => { const tmp = `${path}.${Math.random().toString(36).slice(2)}.tmp`; writeFileSync(tmp, typeof doc === "string" ? doc : JSON.stringify(doc)); renameSync(tmp, path); };
const opt = cat.instruments.find((i) => i.kind === "option" && i.underlying === "NIFTY" && i.expiry === "2026-11-26")!;
const OQ = { market: "NSE", symbol: "NIFTY", instrumentType: "option" as const, expiry: opt.expiry, strike: opt.strike, optionType: opt.optionType }, IQ = { market: "NSE", symbol: "NIFTY", instrumentType: "equity" as const, expiry: null, strike: null, optionType: null };

describe("re-reading option-data sources", () => {
  it("no file yet: quotes, option quotes and chain have nothing to offer; the instrument reference is UNAVAILABLE, never 'not listed'", async () => {
    const d = dir(), q = reloadingQuoteProvider(join(d, "q.json")), oq = reloadingOptionsQuoteProvider(join(d, "oq.json")), ch = reloadingOptionsChainProvider(join(d, "c.json")), ref = reloadingInstrumentReference(join(d, "r.json"));
    expect(await q.quote(IQ as never)).toBeNull(); expect(await oq.quote(OQ as never)).toBeNull(); expect(await ch.chain({ market: "NSE", underlying: "NIFTY", expiry: "2026-11-26" })).toBeNull();
    expect([q.name, oq.name, ch.name, ref.name, ref.asOf]).toEqual(["reload:none", "reload:none", "reload:none", "reload:none", null]);
    for (const call of [() => ref.supportsMarket("NSE"), () => ref.underlyingKnown("NSE", "NIFTY"), () => ref.lookup({ market: "NSE", underlying: "NIFTY", instrumentType: "option", expiry: "2026-11-26", strike: 1, optionType: "CE" }), () => ref.listedExpiries("NSE", "NIFTY", "option")]) {
      const e = await call().then(() => null, (x: unknown) => x); expect(e).toBeInstanceOf(AgentUnavailableError); expect((e as { code: string }).code).toBe("INSTRUMENT_REFERENCE_NOT_LOADED");
    }
  });
  it("files written after the sources were created are read by the SAME objects, and a replaced file is read again", async () => {
    const d = dir(), paths = { q: join(d, "q.json"), oq: join(d, "oq.json"), c: join(d, "c.json"), r: join(d, "r.json") };
    const q = reloadingQuoteProvider(paths.q), oq = reloadingOptionsQuoteProvider(paths.oq), ch = reloadingOptionsChainProvider(paths.c), ref = reloadingInstrumentReference(paths.r);
    const docs = await documents();
    put(paths.q, docs["quotes"]); put(paths.oq, docs["option-quotes"]); put(paths.c, docs["option-chain"]); put(paths.r, docs["instrument-reference"]);
    expect(await q.quote(IQ as never)).not.toBeNull(); const first = await oq.quote(OQ as never); expect(first).not.toBeNull();
    const chain = await ch.chain({ market: "NSE", underlying: "NIFTY", expiry: "2026-11-26" }); expect(chain?.rows.length).toBeGreaterThan(0); expect(chain?.rows.some((r) => r.openInterest !== null)).toBe(true);
    expect(await ref.supportsMarket("NSE")).toBe(true); expect(await ref.underlyingKnown("NSE", "NIFTY")).toBe(true); expect(await ref.listedExpiries("NSE", "NIFTY", "option")).toContain("2026-11-26"); expect(ref.asOf).toBe("2026-11-02T10:00:00.000Z");
    expect((await ref.lookup({ market: "NSE", underlying: "NIFTY", instrumentType: "option", expiry: opt.expiry, strike: opt.strike, optionType: opt.optionType }))?.lotSize).toBe(opt.lotSize);
    // the next refresh replaces the option-quote file: the same provider object now serves the new premium
    const changed = JSON.parse(JSON.stringify(docs["option-quotes"])) as { quotes: Record<string, { premium: number | null }> }, key = Object.keys(changed.quotes).find((k) => k.includes(`:${opt.strike}:${opt.optionType}`))!;
    changed.quotes[key]!.premium = (first!.premium ?? 0) + 7.5; put(paths.oq, changed);
    expect((await oq.quote(OQ as never))?.premium).toBe((first!.premium ?? 0) + 7.5);
  });
  it("a file that does not load is an error on EVERY call, and the snapshot it replaced is never served in its place", async () => {
    const d = dir(), path = join(d, "c.json"), ch = reloadingOptionsChainProvider(path), docs = await documents(), Q = { market: "NSE", underlying: "NIFTY", expiry: "2026-11-26" };
    put(path, docs["option-chain"]); expect(await ch.chain(Q)).not.toBeNull();
    put(path, "{ not json"); await expect(ch.chain(Q)).rejects.toThrow(); await expect(ch.chain(Q)).rejects.toThrow();
    put(path, { format: "twins-option-chain-v1", chains: "wrong" }); await expect(ch.chain(Q)).rejects.toThrow();
    put(path, docs["option-chain"]); expect(await ch.chain(Q)).not.toBeNull(); // a good file again is read again
  });
  it("the settings accept `reload:` for all four sources, and still refuse anything that is not none, file: or reload:", () => {
    const d = dir(), env = { TWINS_AGENT_INSTRUMENT_REFERENCE: `reload:${join(d, "r.json")}`, TWINS_AGENT_QUOTE_PROVIDER: `reload:${join(d, "q.json")}`, TWINS_AGENT_OPTION_QUOTE_PROVIDER: `reload:${join(d, "oq.json")}`, TWINS_AGENT_OPTION_CHAIN_PROVIDER: `reload:${join(d, "c.json")}` };
    const rules = loadAgentRulesConfig(env), p = resolveQuoteProviders(rules), ref = resolveInstrumentReference(rules.instrument.referenceSource);
    expect([p.quoteProvider?.name, p.optionsQuoteProvider?.name, p.optionsChainProvider?.name, ref?.name]).toEqual(["reload:none", "reload:none", "reload:none", "reload:none"]); // nothing is read, and nothing fails, at start-up
    for (const bad of ["http://example.com/x.json", "reload:", "live", "kite"]) for (const k of Object.keys(env)) expect(() => loadAgentRulesConfig({ [k]: bad }), `${k}=${bad}`).toThrow();
    expect(resolveQuoteProviders(loadAgentRulesConfig({}))).toEqual({ quoteProvider: null, optionsQuoteProvider: null, optionsChainProvider: null }); expect(resolveInstrumentReference("none")).toBeNull();
  });
});
