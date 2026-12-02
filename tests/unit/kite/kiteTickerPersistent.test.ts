import { existsSync, mkdirSync, mkdtempSync, readFileSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { main, publishAndMirror, PERSISTENT_GENERATION_SUBDIR, type TickerDeps } from "../../../scripts/ops/kite-ticker";
import { pickKiteConnection, type HubTokenReader } from "../../../scripts/ops/kite-ticker-hub";
import type { ExportResult, FeedLoopDeps, PublishResult, WsConnection } from "../../../packages/kite/src/index";
import type { IntegrationInstanceRow } from "../../../packages/database/src/index";
import { ACCESS_TOKEN, API_KEY, fakeFetch } from "./helpers";

/**
 * Phase C, MD-05: `kite-ticker` wired to the persistent instance's real inputs (the feed owner's hub token, `$TWINS_OWNER_FEED_DIR`), OFF by default. Fixtures only: no database, no socket, no Kite call.
 */
const NOW = new Date("2026-11-03T04:00:00.000Z"); // Tuesday 09:30 IST
const OWNER = "d7cb7484-0000-4000-8000-000000000001";
class Sock implements WsConnection {
  constructor(readonly url: string) {}
  onOpen(): void {} onMessage(): void {} onClose(): void {} onError(): void {}
  send(): void {} close(): void {}
}
function setup(over: { env?: Record<string, string>; hub?: HubTokenReader } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "twins-ktp-")), feedDir = join(dir, "feed");
  mkdirSync(feedDir);
  const { fetch: f, calls } = fakeFetch([]);
  const out: string[] = [], err: string[] = [], logs: Array<[string, Record<string, unknown> | undefined]> = [], socks: Sock[] = [], hubCalls: string[] = [];
  const env: Record<string, string> = { TWINS_KITE_TICKER_MODE: "persistent", TWINS_MARKET_FEED_OWNER: OWNER, TWINS_OWNER_FEED_DIR: feedDir, TWINS_KITE_PLAN: "connect", TWINS_KITE_UNDERLYINGS: "NIFTY", ...over.env };
  let captured: FeedLoopDeps | undefined;
  const hub: HubTokenReader = over.hub ?? (async () => ({ ok: true, token: { apiKey: API_KEY, accessToken: ACCESS_TOKEN, instanceId: "inst-1" } }));
  const deps: TickerDeps = {
    env, now: () => NOW, out: (l) => out.push(l), err: (l) => err.push(l), fetch: f, log: (e, fl) => logs.push([e, fl]),
    wsFactory: (url) => { const s = new Sock(url); socks.push(s); return s; }, hubToken: async (o) => { hubCalls.push(o); return hub(o); },
    runLoop: async (d) => { captured = d; return "stopped"; },
  };
  return { deps, out, err, logs, calls, socks, hubCalls, feedDir, captured: () => captured };
}

describe("kite-ticker persistent mode (MD-05)", () => {
  it("OFF by default: `run` exits 6 before any token is read, any socket is created or any file is written", async () => {
    const s = setup();
    expect(await main(["run"], s.deps)).toBe(6);
    expect(JSON.parse(s.err[0] as string)).toMatchObject({ code: "TICKER_OFF", setting: "TWINS_KITE_TICKER_ENABLED" });
    expect(s.hubCalls).toHaveLength(0);
    expect(s.socks).toHaveLength(0);
    expect(s.captured()).toBeUndefined();
    expect(existsSync(join(s.feedDir, PERSISTENT_GENERATION_SUBDIR))).toBe(false);
    const f = setup({ env: { TWINS_KITE_TICKER_ENABLED: "false" } });
    expect(await main(["run"], f.deps)).toBe(6);
  });
  it("needs a feed owner id, an absolute feed directory and a strict switch value; no TWINS_KITE_API_KEY or token file is read", async () => {
    for (const env of [{ TWINS_MARKET_FEED_OWNER: "not-a-uuid" }, { TWINS_OWNER_FEED_DIR: "relative/feed" }, { TWINS_KITE_TICKER_ENABLED: "yes" }, { TWINS_KITE_TICKER_MODE: "hub" }]) {
      const s = setup({ env });
      expect(await main(["check-config"], s.deps), JSON.stringify(env)).toBe(2);
      expect(s.hubCalls).toHaveLength(0);
    }
  });
  it("check-config reads the feed owner's hub token (never printed), reports the switch and the mirrored files, and makes no Kite call", async () => {
    const s = setup();
    expect(await main(["check-config"], s.deps)).toBe(0);
    const j = JSON.parse(s.out[0] as string);
    expect(j).toMatchObject({ ok: true, mode: "persistent", enabled: false, token: { present: true, source: "hub" }, mirrors: ["instrument-reference", "last-price", "quotes", "option-quotes", "option-chain"] });
    expect(s.hubCalls).toEqual([OWNER]);
    expect(JSON.stringify(j)).not.toContain(ACCESS_TOKEN);
    expect(s.calls).toHaveLength(0);
    expect(s.socks).toHaveLength(0);
  });
  it("a hub refusal (expired, several connections, unreadable store) exits 4 with the reason code only", async () => {
    for (const reason of ["credential_expired", "several_connections", "store_unavailable"] as const) {
      const s = setup({ env: { TWINS_KITE_TICKER_ENABLED: "true" }, hub: async () => ({ ok: false, reason }) });
      expect(await main(["run"], s.deps)).toBe(4);
      expect(JSON.parse(s.err[0] as string)).toMatchObject({ code: "NO_USABLE_TOKEN", reason, source: "hub" });
      expect(s.socks).toHaveLength(0);
    }
    const thrown = setup({ env: { TWINS_KITE_TICKER_ENABLED: "true" }, hub: async () => { throw new Error("db down"); } });
    expect(await main(["run"], thrown.deps)).toBe(4);
    expect(thrown.err.join("")).not.toContain("db down");
  });
  it("switched on: runs the loop with the hub token, and the generation goes inside the feed directory", async () => {
    const s = setup({ env: { TWINS_KITE_TICKER_ENABLED: "true" } });
    expect(await main(["run"], s.deps)).toBe(0);
    expect(s.hubCalls).toEqual([OWNER]);
    expect(s.captured()).toBeDefined();
    expect(s.calls).toHaveLength(0); // the stubbed loop made no request
  });
});

describe("publishAndMirror: only a COMPLETE published generation reaches the owner-feed files", () => {
  const docs = { "instrument-reference": { a: 1 }, ohlc: { b: 2 }, "last-price": { c: 3 }, quotes: { d: 4 }, "option-quotes": { e: 5 }, "option-chain": { f: 6 } };
  const result = { documents: docs, report: {} } as unknown as ExportResult;
  const cfg = {} as never, opts = { now: NOW, requireComplete: true };
  it("copies the five quote documents (never ohlc), each atomically, mode 0600", () => {
    const dir = mkdtempSync(join(tmpdir(), "twins-ktm-")), logs: string[] = [];
    const pub = (): PublishResult => ({ published: true, generation: "g1", kinds: ["instrument-reference", "ohlc", "last-price", "quotes", "option-quotes", "option-chain"], complete: true });
    publishAndMirror(dir, cfg, result, opts, (e) => logs.push(e), pub);
    for (const k of ["instrument-reference", "last-price", "quotes", "option-quotes", "option-chain"]) {
      const p = join(dir, `owner-feed.${k}.json`);
      expect(JSON.parse(readFileSync(p, "utf8"))).toEqual(docs[k as keyof typeof docs]);
      expect(statSync(p).mode & 0o077).toBe(0);
    }
    expect(existsSync(join(dir, "owner-feed.ohlc.json"))).toBe(false);
    expect(logs).toEqual(["kite.feed.mirrored"]);
  });
  it("a refused or incomplete generation copies nothing", () => {
    const dir = mkdtempSync(join(tmpdir(), "twins-ktm-")), writes: string[] = [];
    publishAndMirror(dir, cfg, result, opts, () => undefined, () => ({ published: false, generation: "g", reason: "INCOMPLETE_EXPORT", detail: [], rolledBack: false, touched: false }), (_d, n) => writes.push(n));
    publishAndMirror(dir, cfg, result, opts, () => undefined, () => ({ published: true, generation: "g", kinds: ["quotes"], complete: false }), (_d, n) => writes.push(n));
    expect(writes).toEqual([]);
  });
  it("a write failure is logged, never thrown into the loop", () => {
    const logs: Array<[string, Record<string, unknown> | undefined]> = [];
    const r = publishAndMirror("/nonexistent", cfg, result, opts, (e, f) => logs.push([e, f]), () => ({ published: true, generation: "g", kinds: ["quotes"], complete: true }), () => { throw new Error("EACCES"); });
    expect(r.published).toBe(true);
    expect(logs[0]).toEqual(["kite.feed.mirror_failed", { generation: "g", copied: 0, failed: 1 }]);
  });
});

describe("pickKiteConnection: exactly one usable Kite connection of the feed owner", () => {
  const row = (o: Partial<IntegrationInstanceRow> = {}): IntegrationInstanceRow => ({
    id: "i1", providerId: "kite", name: "Kite", scope: "USER", config: { api_key: API_KEY }, configState: "CONFIGURED", authState: "AUTHENTICATED", connectivityState: "CONNECTED", ingestionState: "IDLE", qualityState: "UNKNOWN", adminState: "ENABLED",
    disconnectedAt: null, lastTestAt: null, lastTestOk: null, lastErrorCode: null, createdAt: NOW.toISOString(), updatedAt: NOW.toISOString(), credentialFields: { access_token: "…1234" }, credentialExpiresAt: "2026-11-04T00:30:00.000Z",
    credentialExpiryBasis: null, lastVerifiedAt: null, lastDataAt: null, ...o,
  } as IntegrationInstanceRow);
  it("accepts one configured, enabled, unexpired connection holding a token", () => {
    expect(pickKiteConnection([row(), row({ id: "u", providerId: "upstox" })], NOW)).toMatchObject({ ok: true });
  });
  it("refuses none, several, disabled, unconfigured, expired, revoked or tokenless", () => {
    const cases: Array<[IntegrationInstanceRow[], string]> = [
      [[], "no_connection"], [[row({ disconnectedAt: NOW.toISOString() })], "no_connection"], [[row(), row({ id: "i2" })], "several_connections"],
      [[row({ adminState: "DISABLED" } as never)], "not_enabled"], [[row({ configState: "INCOMPLETE" } as never)], "not_configured"], [[row({ config: {} })], "not_configured"],
      [[row({ authState: "EXPIRED" } as never)], "credential_expired"], [[row({ credentialExpiresAt: "2026-11-03T00:30:00.000Z" })], "credential_expired"], [[row({ authState: "REVOKED" } as never)], "credential_revoked"],
      [[row({ credentialFields: { api_secret: "…" } })], "no_token"],
    ];
    for (const [rows, reason] of cases) expect(pickKiteConnection(rows, NOW), reason).toEqual({ ok: false, reason });
  });
});
