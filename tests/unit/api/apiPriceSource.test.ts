import { mkdtempSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { apiPriceSource } from "../../../apps/api/src/userOps";

/** The API's paper-price source. SYNTHETIC files only: these tests pin WHEN a file is read and how it is labelled, not any real price. */
const dir = mkdtempSync(join(tmpdir(), "twins-api-prices-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
let n = 0;
/** Replaces a file the way the owner feed does: a temporary file, then a rename. */
const put = (name: string, doc: unknown): string => { const p = join(dir, name), t = `${p}.${++n}.tmp`; writeFileSync(t, JSON.stringify(doc), { mode: 0o600 }); renameSync(t, p); return p; };
const lastPrice = (source: string, price: number, asOf = "2031-01-06T05:00:00.000Z") => ({ format: "twins-last-price-v1", source, as_of: asOf, prices: { "NSE:NIFTY": { price, as_of: asOf } } });
const optionQuotes = (bid: number, ask: number, asOf = "2031-01-06T05:00:10.000Z") => ({ format: "twins-option-quotes-v1", source: "kite-rest", as_of: asOf,
  quotes: { "NSE:NIFTY:2031-01-30:24500:CE": { premium: (bid + ask) / 2 + 3, bid, ask, iv: null, iv_previous: null, delta: null, gamma: null, theta: null, vega: null, open_interest: 1000, volume: 1000, underlying_price: 24480, as_of: asOf } } });
const env = (o: Record<string, string>): NodeJS.ProcessEnv => o as NodeJS.ProcessEnv;
const INDEX = { exchange: "NSE", symbol: "NIFTY" }, OPTION = { exchange: "NSE", symbol: "NIFTY", contract: { expiry: "2031-01-30", strike: 24500, optionType: "CE" as const } };

describe("with nothing configured there is no price source", () => {
  it("neither setting: null (nothing is filled, marked or exited on a guess)", () => { expect(apiPriceSource(env({}))).toBeNull(); });
  it("the agents' read-once form of the setting is not picked up by the API: only `reload:` is", () => { expect(apiPriceSource(env({ TWINS_AGENT_LAST_PRICE_PROVIDER: `file:${join(dir, "nope.json")}` }))).toBeNull(); expect(apiPriceSource(env({ TWINS_AGENT_LAST_PRICE_PROVIDER: "none" }))).toBeNull(); });
});

describe("`reload:` sees each refresh without a restart", () => {
  it("no file yet: a source exists, prices nothing, and is labelled FIXTURE (never LIVE)", async () => {
    const p = apiPriceSource(env({ TWINS_AGENT_LAST_PRICE_PROVIDER: `reload:${join(dir, "not-yet.json")}` }))!;
    expect(p).not.toBeNull(); expect(await p.price(INDEX)).toBeNull(); expect(p.dataSource).toBe("FIXTURE");
  });
  it("a file written AFTER the source was built is served, and a replacement replaces it", async () => {
    const path = join(dir, "a.last-price.json"), p = apiPriceSource(env({ TWINS_AGENT_LAST_PRICE_PROVIDER: `reload:${path}` }))!;
    expect(await p.price(INDEX)).toBeNull(); expect(p.name).toBe("reload:none");
    put("a.last-price.json", lastPrice("kite-rest", 24_480));
    expect(await p.price(INDEX)).toEqual({ price: 24_480, asOf: "2031-01-06T05:00:00.000Z" }); expect(p.name).toContain("kite-rest"); // the name a fill would record is the served snapshot's, not "none"
    put("a.last-price.json", lastPrice("kite-rest", 24_512.5, "2031-01-06T05:15:00.000Z"));
    expect(await p.price(INDEX)).toEqual({ price: 24_512.5, asOf: "2031-01-06T05:15:00.000Z" });
  });
  it("the label follows the snapshot being served: LIVE only for a registered real price source", async () => {
    const path = join(dir, "b.last-price.json"), p = apiPriceSource(env({ TWINS_AGENT_LAST_PRICE_PROVIDER: `reload:${path}` }))!;
    put("b.last-price.json", lastPrice("kite-rest", 100)); expect(p.dataSource).toBe("LIVE");
    put("b.last-price.json", lastPrice("fixture-demo", 100)); expect(p.dataSource).toBe("FIXTURE");
    put("b.last-price.json", lastPrice("some-unregistered-source", 100)); expect(p.dataSource).toBe("FIXTURE");
  });
  it("a replaced file that does not parse is an ERROR on every call; the previous snapshot is never served in its place", async () => {
    const path = join(dir, "c.last-price.json"), p = apiPriceSource(env({ TWINS_AGENT_LAST_PRICE_PROVIDER: `reload:${path}` }))!;
    put("c.last-price.json", lastPrice("kite-rest", 100)); expect(await p.price(INDEX)).toMatchObject({ price: 100 });
    put("c.last-price.json", { format: "twins-last-price-v1", source: "kite-rest" });
    await expect(p.price(INDEX)).rejects.toThrow(); await expect(p.price(INDEX)).rejects.toThrow();
    put("c.last-price.json", lastPrice("kite-rest", 101)); expect(await p.price(INDEX)).toMatchObject({ price: 101 });
  });
});

describe("an option is priced on its own contract's premium, from a source that also reloads", () => {
  it("no option source: an option has no price, whatever the index price is", async () => {
    const path = put("d.last-price.json", lastPrice("kite-rest", 24_480)), p = apiPriceSource(env({ TWINS_AGENT_LAST_PRICE_PROVIDER: `reload:${path}` }))!;
    expect(await p.price(OPTION)).toBeNull(); expect(await p.price(INDEX)).toMatchObject({ price: 24_480 });
  });
  it("`reload:` option quotes: nothing before the first refresh, the mid of the two-sided quote after it, the new mid after the next", async () => {
    const lp = put("e.last-price.json", lastPrice("kite-rest", 24_480)), oq = join(dir, "e.option-quotes.json");
    const p = apiPriceSource(env({ TWINS_AGENT_LAST_PRICE_PROVIDER: `reload:${lp}`, TWINS_AGENT_OPTION_QUOTE_PROVIDER: `reload:${oq}` }))!;
    expect(await p.price(OPTION)).toBeNull();
    put("e.option-quotes.json", optionQuotes(119, 121)); expect(await p.price(OPTION)).toEqual({ price: 120, asOf: "2031-01-06T05:00:10.000Z" });
    put("e.option-quotes.json", optionQuotes(130, 131, "2031-01-06T05:20:00.000Z")); expect(await p.price(OPTION)).toEqual({ price: 130.5, asOf: "2031-01-06T05:20:00.000Z" });
    expect(await p.price({ ...OPTION, contract: { ...OPTION.contract, strike: 24600 } })).toBeNull(); // a contract the snapshot does not hold is not priced from a neighbour
  });
});

describe("the older read-once setting is unchanged and still wins", () => {
  it("`TWINS_AGENT_LAST_PRICE_FILE` is read at start and keeps serving that snapshot after the file is replaced", async () => {
    const once = put("f.once.json", lastPrice("kite-rest", 200)), again = put("f.again.json", lastPrice("kite-rest", 999));
    const p = apiPriceSource(env({ TWINS_AGENT_LAST_PRICE_FILE: once, TWINS_AGENT_LAST_PRICE_PROVIDER: `reload:${again}` }))!;
    expect(await p.price(INDEX)).toMatchObject({ price: 200 }); expect(p.dataSource).toBe("LIVE");
    put("f.once.json", lastPrice("kite-rest", 201)); expect(await p.price(INDEX)).toMatchObject({ price: 200 });
  });
  it("a missing read-once file still stops start-up (fail closed), as before", () => { expect(() => apiPriceSource(env({ TWINS_AGENT_LAST_PRICE_FILE: join(dir, "absent.json") }))).toThrow(); });
});
