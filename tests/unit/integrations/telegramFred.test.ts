/** Stage 10.5: Telegram Bot API client/adapter and FRED client/adapter/freshness against offline fakes (no network, no credentials: tokens and keys are generated). */
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { createTelegramAdapter, createTelegramClient, isBotToken } from "../../../apps/api/src/integrations/adapters/telegramBot";
import { FRED_KEY, SERIES_ID, classifyFreshness, createFredAdapter, createFredApi } from "../../../apps/api/src/integrations/adapters/fred";
import { buildCatalogue } from "../../../apps/api/src/integrations/catalogue";

const TOKEN = `123456789:${randomBytes(24).toString("base64url").slice(0, 35)}`, KEY = randomBytes(16).toString("hex");
const asF = (f: unknown) => f as typeof fetch;
const jr = (b: unknown, status = 200, h: Record<string, string> = {}) => new Response(JSON.stringify(b), { status, headers: { "content-type": "application/json", ...h } });
const ctx = (secret: Record<string, string>, config: Record<string, string | number> = {}, signal = new AbortController().signal) => ({ config, secret, now: () => new Date("2026-11-14T00:00:00Z"), signal });
const noSleep = async () => undefined;

describe("telegram client and adapter", () => {
  it("calls the fixed host with the token in the path only, returns a bot identity, and rejects non-bots", async () => {
    let url = ""; const c = createTelegramClient({ token: TOKEN, fetch: asF(async (u: string) => { url = u; return jr({ ok: true, result: { id: 7, is_bot: true, username: "b" } }); }) });
    expect(await c.me()).toEqual({ ok: true, value: { id: 7, username: "b", isBot: true } }); expect(url).toBe(`https://api.telegram.org/bot${TOKEN}/getMe`);
    expect(await createTelegramClient({ token: TOKEN, fetch: asF(async () => jr({ ok: true, result: { id: 7, is_bot: false } })) }).me()).toMatchObject({ ok: false, code: "BAD_RESPONSE" });
    expect(() => createTelegramClient({ token: "nope" })).toThrow(); expect(isBotToken(TOKEN)).toBe(true); expect(isBotToken("123:abc")).toBe(false);
  });
  it("maps failures to fixed codes, retries 429/5xx a bounded number of times honouring Retry-After, never retries a timeout, and never puts the token in a result", async () => {
    const t = (f: unknown, attempts = 1, sleeps?: number[]) => createTelegramClient({ token: TOKEN, fetch: asF(f), maxAttempts: attempts, sleep: async (ms) => { sleeps?.push(ms); } }).me();
    expect(await t(async () => jr({}, 401))).toMatchObject({ code: "CREDENTIAL_EXPIRED" }); expect(await t(async () => jr({}, 404))).toMatchObject({ code: "AUTH_FAILED" }); expect(await t(async () => jr({}, 403))).toMatchObject({ code: "PERMISSION_DENIED" });
    let n = 0; const sleeps: number[] = []; expect(await t(async () => { n++; return n < 3 ? jr({}, 429, { "retry-after": "2" }) : jr({ ok: true, result: { id: 1, is_bot: true } }); }, 3, sleeps)).toMatchObject({ ok: true }); expect(n).toBe(3); expect(sleeps).toEqual([2000, 2000]);
    let m = 0; expect(await t(async () => { m++; return jr({}, 500); }, 3, [])).toMatchObject({ ok: false, code: "SERVER_ERROR" }); expect(m).toBe(3);
    let k = 0; const ac = new AbortController(); ac.abort(); const r = await createTelegramClient({ token: TOKEN, signal: ac.signal, maxAttempts: 3, sleep: noSleep, fetch: asF(async () => { k++; const e = new Error("a"); e.name = "AbortError"; throw e; }) }).me(); expect(r).toMatchObject({ code: "TIMEOUT" }); expect(k).toBe(1);
    expect(await t(async () => new Response("<html>"))).toMatchObject({ code: "BAD_RESPONSE" }); expect(await t(async () => jr({ ok: false, description: "x" }, 200))).toMatchObject({ ok: false }); expect(await t(async () => { throw new TypeError("x"); })).toMatchObject({ code: "NETWORK" });
    expect(JSON.stringify([await t(async () => jr({}, 401)), await t(async () => { throw new TypeError(`fetch ${TOKEN} failed`); })])).not.toContain(TOKEN);
  });
  it("setWebhook validates the https url, the secret alphabet/length and max_connections BEFORE sending, and sends exactly the documented fields", async () => {
    let body: Record<string, unknown> = {}, calls = 0; const c = createTelegramClient({ token: TOKEN, fetch: asF(async (_u: string, i: RequestInit) => { calls++; body = JSON.parse(String(i.body)); return jr({ ok: true, result: true }); }) });
    const good = { url: "https://hooks.example.org/webhooks/telegram/c/abc", secret: "Abc_123-xyz", allowedUpdates: ["message"], maxConnections: 5 };
    expect(await c.setWebhook(good)).toEqual({ ok: true, value: true }); expect(body).toEqual({ url: good.url, secret_token: good.secret, allowed_updates: ["message"], max_connections: 5, drop_pending_updates: false });
    for (const bad of [{ ...good, url: "http://x.example.org/a" }, { ...good, secret: "has space" }, { ...good, secret: "" }, { ...good, secret: "a".repeat(257) }, { ...good, maxConnections: 0 }, { ...good, maxConnections: 101 }]) expect(await c.setWebhook(bad)).toMatchObject({ ok: false });
    expect(calls).toBe(1);
    expect(await createTelegramClient({ token: TOKEN, fetch: asF(async () => jr({ ok: true, result: { url: "https://h/x", pending_update_count: 4, last_error_date: 1_762_000_000, last_error_message: "boom", max_connections: 5, allowed_updates: ["message", 3] } })) }).webhookInfo()).toEqual({ ok: true, value: { url: "https://h/x", pendingUpdateCount: 4, lastErrorAt: "2025-11-01T12:26:40.000Z", lastErrorMessage: "boom", maxConnections: 5, allowedUpdates: ["message"] } });
    expect(await createTelegramClient({ token: TOKEN, fetch: asF(async () => jr({ ok: true, result: { url: 5 } })) }).webhookInfo()).toMatchObject({ code: "BAD_RESPONSE" });
  });
  it("the adapter authenticates but never claims data is arriving, and refuses an absent or malformed token without a request", async () => {
    let calls = 0; const ad = createTelegramAdapter({ fetch: asF(async () => { calls++; return jr({ ok: true, result: { id: 1, is_bot: true } }); }) });
    expect(await ad.test(ctx({ bot_token: TOKEN }))).toMatchObject({ ok: true, authenticated: true, receivingData: null }); expect((await ad.test(ctx({}))).errorCode).toBe("AUTH_FAILED"); expect((await ad.test(ctx({ bot_token: "12:ab" }))).errorCode).toBe("AUTH_FAILED"); expect(calls).toBe(1);
    expect(ad.manifest).toMatchObject({ id: "telegram-intake", authMethod: "API_KEY", category: "TELEGRAM" }); expect(ad.manifest.fields.filter((f) => f.secret).map((f) => f.key)).toEqual(["bot_token"]);
    expect(buildCatalogue({}, [ad]).manifests.filter((m) => m.id === "telegram-intake")).toHaveLength(1); // replaces the registry's status-only entry
  });
  it("the webhook module cannot reach execution, risk or decisions (static guard): it imports only the intake bridge, the credential store and the control plane", () => {
    const src = readFileSync(new URL("../../../apps/api/src/telegram/connectionService.ts", import.meta.url), "utf8"); const imports = [...src.matchAll(/from "([^"]+)"/g)].map((m) => m[1]);
    for (const i of imports) expect(i, i).not.toMatch(/execution|decision|risk|planning|paper|kite|orders/i); expect(imports).toEqual(expect.arrayContaining(["@twins/database", "../integrations/secretCipher.js", "../integrations/adapters/telegramBot.js"]));
  });
});

describe("FRED client, adapter and freshness", () => {
  const obs = (list: Array<[string, string]>) => ({ count: list.length, observations: list.map(([date, value]) => ({ realtime_start: "2026-11-14", realtime_end: "2026-11-14", date, value })) });
  it("requests the documented endpoints with the key only on the fixed host, parses string values, and keeps MISSING values missing (never filled, never zero)", async () => {
    let seen = ""; const api = createFredApi({ apiKey: KEY, fetch: asF(async (u: string) => { seen = u; return jr(obs([["2026-11-12", "4.25"], ["2026-11-11", "."], ["2026-11-10", ""], ["2026-11-09", "abc"], ["2026-11-08", "-0.5"], ["bad-date", "1"]])); }) });
    const r = await api.observations("DGS10", { limit: 6 }); expect(r).toMatchObject({ ok: true }); if (r.ok) expect(r.value.observations.map((o) => [o.date, o.value])).toEqual([["2026-11-12", 4.25], ["2026-11-11", null], ["2026-11-10", null], ["2026-11-09", null], ["2026-11-08", -0.5]]);
    const u = new URL(seen); expect(u.origin + u.pathname).toBe("https://api.stlouisfed.org/fred/series/observations"); expect(Object.fromEntries(u.searchParams)).toMatchObject({ series_id: "DGS10", sort_order: "desc", limit: "6", api_key: KEY, file_type: "json" });
    await api.observations("DGS10", { limit: 3, vintage: true, observationStart: "2026-01-01" }); expect(new URL(seen).searchParams.get("output_type")).toBe("4"); expect(new URL(seen).searchParams.get("observation_start")).toBe("2026-01-01");
  });
  it("validates every input before sending: key shape, series id, limits, dates, search text", async () => {
    let calls = 0; const f = asF(async () => { calls++; return jr(obs([])); });
    expect(() => createFredApi({ apiKey: "Short" })).toThrow(); expect(() => createFredApi({ apiKey: KEY.toUpperCase() })).toThrow(); expect(FRED_KEY.test(KEY)).toBe(true); const api = createFredApi({ apiKey: KEY, fetch: f });
    for (const id of ["dgs10", "A", "A B", "A;B", "../x", "A".repeat(31)]) { expect(SERIES_ID.test(id)).toBe(false); expect(await api.observations(id, { limit: 5 })).toMatchObject({ ok: false }); }
    expect(await api.observations("DGS10", { limit: 0 })).toMatchObject({ ok: false }); expect(await api.observations("DGS10", { limit: 5000 })).toMatchObject({ ok: false }); expect(await api.observations("DGS10", { limit: 5, observationStart: "2026-13-99x" })).toMatchObject({ ok: false });
    expect(await api.search("a", 5)).toMatchObject({ ok: false }); expect(await api.search("ok", 500)).toMatchObject({ ok: false }); expect(await api.search("bad\u0000text", 5)).toMatchObject({ ok: false }); expect(calls).toBe(0);
  });
  it("maps the documented error contract: 400 'api_key not registered' is an authentication failure, 429 is a rate limit (bounded retry), 5xx a server error, garbage a bad response; the key never appears in a result", async () => {
    const t = (f: unknown, attempts = 1, sleeps: number[] = []) => createFredApi({ apiKey: KEY, fetch: asF(f), maxAttempts: attempts, sleep: async (ms) => { sleeps.push(ms); } }).observations("DGS10", { limit: 1 });
    expect(await t(async () => jr({ error_code: 400, error_message: "Bad Request.  The value for variable api_key is not registered." }, 400))).toMatchObject({ code: "AUTH_FAILED" }); expect(await t(async () => jr({ error_code: 400, error_message: "The series does not exist." }, 400))).toMatchObject({ code: "BAD_RESPONSE" }); expect(await t(async () => jr({}, 404))).toMatchObject({ code: "NOT_SUPPORTED" });
    let n = 0; const sleeps: number[] = []; expect(await t(async () => { n++; return n < 3 ? jr({ error_code: 429 }, 429, { "retry-after": "1" }) : jr(obs([["2026-11-12", "1"]])); }, 3, sleeps)).toMatchObject({ ok: true }); expect(n).toBe(3); expect(sleeps).toEqual([1000, 1000]);
    expect(await t(async () => jr({}, 500), 2)).toMatchObject({ code: "SERVER_ERROR" }); expect(await t(async () => jr({}, 423))).toMatchObject({ code: "SERVER_ERROR" }); expect(await t(async () => new Response("<html>"))).toMatchObject({ code: "BAD_RESPONSE" }); expect(await t(async () => jr({ error_code: 500, error_message: "x" }, 200))).toMatchObject({ code: "BAD_RESPONSE" }); expect(await t(async () => jr({ observations: "no" }))).toMatchObject({ code: "BAD_RESPONSE" });
    expect(await t(async () => { throw new TypeError(`GET ${KEY}`); })).toMatchObject({ code: "NETWORK" }); const ac = new AbortController(); ac.abort(); expect(await createFredApi({ apiKey: KEY, signal: ac.signal, maxAttempts: 3, fetch: asF(async () => { const e = new Error("a"); e.name = "AbortError"; throw e; }) }).observations("DGS10", { limit: 1 })).toMatchObject({ code: "TIMEOUT" });
    expect(JSON.stringify(await t(async () => { throw new TypeError(`GET ${KEY}`); }))).not.toContain(KEY);
  });
  it("series metadata and search are parsed defensively (bad rows dropped, timestamps normalised, nothing invented)", async () => {
    const api = createFredApi({ apiKey: KEY, fetch: asF(async (u: string) => (u.includes("/series/search") ? jr({ count: 3, seriess: [{ id: "DGS10", title: "T", frequency: "Daily", units: "Percent", seasonal_adjustment: "NSA", observation_start: "1962-01-02", observation_end: "2026-11-12", last_updated: "2026-11-13 15:21:03-06", popularity: 98 }, { id: "bad id" }, { title: "no id" }] }) : jr({ seriess: [{ id: "OTHER" }] }))) });
    const s = await api.search("treasury", 10); expect(s).toMatchObject({ ok: true, value: { total: 3 } }); if (s.ok) { expect(s.value.series).toHaveLength(1); expect(s.value.series[0]).toMatchObject({ id: "DGS10", lastUpdated: "2026-11-13T21:21:03.000Z", popularity: 98 }); }
    expect(await api.series("DGS10")).toMatchObject({ ok: false, code: "BAD_RESPONSE" }); // the answer was for a different series: refused
  });
  it("freshness is judged on the observation date by frequency, with a tolerance and a DELAYED band; unknown frequencies and future dates are UNKNOWN, never FRESH", () => {
    const now = new Date("2026-11-14T12:00:00Z"), at = (d: number) => new Date(now.getTime() - d * 86_400_000).toISOString().slice(0, 10);
    expect(classifyFreshness("Daily", at(1), now)).toMatchObject({ state: "FRESH", ageDays: 1 }); expect(classifyFreshness("Daily", at(7), now).state).toBe("DELAYED"); expect(classifyFreshness("Daily", at(11), now).state).toBe("STALE");
    expect(classifyFreshness("Monthly", at(45), now).state).toBe("FRESH"); expect(classifyFreshness("Monthly", at(95), now).state).toBe("DELAYED"); expect(classifyFreshness("Quarterly", at(300), now).state).toBe("STALE"); expect(classifyFreshness("Annual", at(300), now).state).toBe("FRESH");
    expect(classifyFreshness("Weekly, Ending Friday", at(10), now).state).toBe("FRESH"); expect(classifyFreshness("Whenever", at(1), now)).toMatchObject({ state: "UNKNOWN", toleranceDays: null }); expect(classifyFreshness("Daily", null, now).state).toBe("UNKNOWN"); expect(classifyFreshness("Daily", "garbage", now).state).toBe("UNKNOWN"); expect(classifyFreshness("Daily", at(-30), now).state).toBe("UNKNOWN");
  });
  it("the adapter authenticates only with a well-formed key, probes the first tracked series, and reports data only when a real value exists", async () => {
    const mk = (b: unknown, s = 200) => createFredAdapter({ fetch: asF(async () => jr(b, s)) });
    expect(await mk(obs([["2026-11-12", "4.25"]])).test(ctx({ api_key: KEY }, { series: "DGS10" }))).toMatchObject({ ok: true, authenticated: true, receivingData: true }); expect(await mk(obs([["2026-11-12", "."]])).test(ctx({ api_key: KEY }))).toMatchObject({ ok: true, receivingData: false });
    expect((await mk({}).test(ctx({ api_key: "short" }))).errorCode).toBe("AUTH_FAILED"); expect((await mk({ error_code: 400, error_message: "api_key not registered" }, 400).test(ctx({ api_key: KEY }))).errorCode).toBe("AUTH_FAILED");
    expect(FRED_KEY.test(KEY)).toBe(true); const cat = buildCatalogue({}, [createFredAdapter()]); expect(cat.manifests.filter((m) => m.id === "fred-macro")).toHaveLength(1); expect(cat.manifests.find((m) => m.id === "fred-macro")!.fields.filter((f) => f.secret).map((f) => f.key)).toEqual(["api_key"]);
  });
});
