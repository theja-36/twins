/** Stage 10.1: Kite readiness (offline) and the runtime status recorder. Fixtures only: nothing connects, no credential is real. */
import { mkdtempSync, readFileSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { main, type TickerDeps } from "../../../scripts/ops/kite-ticker";
import { KiteRuntimeRecorder, KiteTokenStore, assessKiteReadiness, emptyRuntime, readRuntimeStatus, writeRuntimeStatus, type RuntimeDoc, type TokenStatus } from "../../../packages/kite/src/index";
import { ACCESS_TOKEN, API_KEY } from "./helpers";

const NOW = new Date("2026-11-03T04:00:00.000Z"), SECRET = "ABCDEFGH12345678";
const T0: TokenStatus = { present: false, reason: "missing" };
const good: TokenStatus = { present: true, issuedAt: NOW.toISOString(), advisoryExpiresAt: new Date(NOW.getTime() + 3_600_000).toISOString(), advisoryExpired: false, ageSeconds: 60 };
const env = (o: Record<string, string> = {}) => ({ TWINS_KITE_API_KEY: API_KEY, TWINS_KITE_API_SECRET: SECRET, TWINS_KITE_PLAN: "connect", ...o });

describe("assessKiteReadiness (offline)", () => {
  it("names exactly what is missing, in a fixed priority, and is never `ready` unless nothing is", () => {
    const none = assessKiteReadiness({ env: {}, token: T0 }); expect(none).toMatchObject({ state: "CREDENTIALS_MISSING", ready: false, plan: "personal" }); expect(none.missing.map((m) => m.split(" ")[0])).toEqual(["TWINS_KITE_API_KEY", "TWINS_KITE_API_SECRET", "a", "TWINS_KITE_PLAN=connect"]);
    expect(assessKiteReadiness({ env: { TWINS_KITE_API_KEY: API_KEY }, token: good, }).missing.some((m) => m.startsWith("TWINS_KITE_API_SECRET"))).toBe(true);
    expect(assessKiteReadiness({ env: env(), token: T0 }).state).toBe("TOKEN_MISSING"); expect(assessKiteReadiness({ env: env(), token: { present: false, reason: "unsafe_permissions" } }).state).toBe("TOKEN_UNSAFE");
    expect(assessKiteReadiness({ env: env(), token: { ...good, advisoryExpired: true } }).state).toBe("TOKEN_EXPIRED");
    expect(assessKiteReadiness({ env: env({ TWINS_KITE_PLAN: "personal" }), token: good })).toMatchObject({ state: "PLAN_RESTRICTED", ready: false }); expect(assessKiteReadiness({ env: env({ TWINS_KITE_PLAN: "gold" }), token: good })).toMatchObject({ state: "PLAN_RESTRICTED", plan: "invalid" });
    const ready = assessKiteReadiness({ env: env(), token: good }); expect(ready).toMatchObject({ state: "READY_UNVERIFIED", ready: true, missing: [] });
  });
  it("a malformed key or secret counts as missing, and no value ever appears in the result", () => {
    const r = assessKiteReadiness({ env: { TWINS_KITE_API_KEY: "bad key!", TWINS_KITE_API_SECRET: SECRET, TWINS_KITE_PLAN: "connect" }, token: good }); expect(r.state).toBe("CREDENTIALS_MISSING"); expect(JSON.stringify(r)).not.toContain(SECRET); expect(JSON.stringify(r)).not.toContain("bad key");
  });
});

describe("KiteRuntimeRecorder", () => {
  const mk = () => { const writes: RuntimeDoc[] = []; let t = NOW.getTime(); const r = new KiteRuntimeRecorder(() => new Date((t += 1000)), (d) => writes.push(JSON.parse(JSON.stringify(d)) as RuntimeDoc)); return { r, writes }; };
  it("folds the feed's own events: prepared -> CONNECTED, published -> success and generation, failures -> DEGRADED with a code, a rate limit is counted", () => {
    const { r } = mk();
    r.handle("kite.feed.day_prepared", { date: "2026-11-03", instruments: 5629, indices: 3, candleSeries: 3 }); expect(r.current).toMatchObject({ state: "CONNECTED", instrumentMaster: { instruments: 5629, indices: 3 } }); expect(r.current.instrumentMaster.loadedAt).not.toBeNull();
    r.handle("kite.feed.published", { generation: "kite-20261103040000", kinds: ["quotes", "last-price"], subscribedNow: 4 }); expect(r.current).toMatchObject({ state: "CONNECTED", consecutiveFailures: 0, generation: { lastPublished: "kite-20261103040000", kinds: ["quotes", "last-price"] } }); expect(r.current.lastSuccessAt).not.toBeNull();
    r.handle("kite.feed.cycle_failed", { code: "RATE_LIMITED" }); r.handle("kite.feed.cycle_failed", { code: "TIMEOUT" }); expect(r.current).toMatchObject({ state: "DEGRADED", consecutiveFailures: 2, lastErrorCode: "TIMEOUT", rateLimit: { count: 1 } }); expect(r.current.rateLimit.lastSeenAt).not.toBeNull();
    r.handle("kite.feed.published", { generation: "kite-2", kinds: [] }); expect(r.current).toMatchObject({ state: "CONNECTED", consecutiveFailures: 0 }); // recovery
    r.handle("kite.feed.not_published", { reason: "stale_quote", detail: ["secret detail"] }); expect(r.current).toMatchObject({ state: "DEGRADED", lastErrorCode: "NOT_PUBLISHED_STALE_QUOTE", generation: { lastNotPublishedReason: "stale_quote" } }); expect(JSON.stringify(r.current)).not.toContain("secret detail");
  });
  it("auth: a server-rejected session is AUTH_FAILED and stays so; a LOCAL token problem is a token state, not an authentication failure; a restricted plan sticks", () => {
    const a = mk().r; a.handle("kite.session.invalidated", { reason: "http_403" }); expect(a.current).toMatchObject({ state: "AUTH_FAILED", lastErrorCode: "SESSION_INVALID" }); a.handle("kite.feed.cycle_failed", { code: "TIMEOUT" }); expect(a.current.state).toBe("AUTH_FAILED");
    for (const [reason, state] of [["missing", "TOKEN_MISSING"], ["unsafe_permissions", "TOKEN_UNSAFE"], ["token_expired", "TOKEN_EXPIRED"], ["token_for_another_key", "TOKEN_MISSING"]] as const) { const b = mk().r; b.handle("kite.session.invalidated", { reason }); expect(b.current.state, reason).toBe(state); }
    const p = mk().r; p.handle("kite.feed.plan_restricted", { plan: "personal" }); expect(p.current).toMatchObject({ state: "PLAN_RESTRICTED", lastErrorCode: "PLAN_RESTRICTED" }); p.handle("kite.feed.cycle_failed", { code: "TIMEOUT" }); expect(p.current.state).toBe("PLAN_RESTRICTED");
    const t = mk().r; t.handle("ticker.state", { state: "auth_failed" }); expect(t.current.state).toBe("AUTH_FAILED");
  });
  it("accepts only fixed codes and small integers from event fields, ignores unknown events, and never records a price, token or free text", () => {
    const { r, writes } = mk(); r.handle("unknown.event", { x: 1 }); expect(writes).toHaveLength(0);
    r.handle("kite.feed.cycle_failed", { code: "ABC DEF with spaces & a secret token" }); expect(r.current.lastErrorCode).toBe("ERROR"); r.handle("kite.feed.day_prepared", { instruments: -5, indices: "3" }); expect(r.current.instrumentMaster).toMatchObject({ instruments: null, indices: null });
    r.handle("ticker.ticks_accepted", { count: 300, price: 24500.5, token: ACCESS_TOKEN }); const json = JSON.stringify(r.current); expect(json).not.toContain("24500"); expect(json).not.toContain(ACCESS_TOKEN); expect(r.current.ticker.ticksAccepted).toBe(300);
  });
});

describe("runtime status file", () => {
  it("is written atomically with mode 0600, read back strictly, and anything malformed, wrong-format, oversized or a symlink reads as null", () => {
    const dir = mkdtempSync(join(tmpdir(), "twins-rt-")), f = join(dir, "kite-runtime.json"), doc = emptyRuntime(NOW, assessKiteReadiness({ env: {}, token: T0 }));
    writeRuntimeStatus(f, doc); expect(statSync(f).mode & 0o777).toBe(0o600); const back = readRuntimeStatus(f); expect(back).toMatchObject({ state: "CREDENTIALS_MISSING", provider: "kite" }); expect(back?.missing.length).toBe(4);
    writeFileSync(f, "{not json"); expect(readRuntimeStatus(f)).toBeNull(); writeFileSync(f, JSON.stringify({ ...doc, format: "other" })); expect(readRuntimeStatus(f)).toBeNull(); writeFileSync(f, JSON.stringify({ ...doc, state: "LIVE" })); expect(readRuntimeStatus(f)).toBeNull();
    writeFileSync(f, JSON.stringify({ ...doc, lastErrorCode: "has spaces and a token", missing: [1, "ok"] })); expect(readRuntimeStatus(f)).toMatchObject({ lastErrorCode: null, missing: ["ok"] });
    writeFileSync(f, "x".repeat(200_000)); expect(readRuntimeStatus(f)).toBeNull(); const link = join(dir, "link.json"); writeRuntimeStatus(join(dir, "real.json"), doc); symlinkSync(join(dir, "real.json"), link); expect(readRuntimeStatus(link)).toBeNull(); expect(readRuntimeStatus(join(dir, "none.json"))).toBeNull();
    expect(() => writeRuntimeStatus("relative.json", doc)).toThrow(); expect(readFileSync(join(dir, "real.json"), "utf8")).not.toContain(SECRET);
  });
});

describe("kite-ticker records its status (fixtures; nothing connects)", () => {
  const setup = (over: { plan?: string; token?: boolean } = {}) => {
    const dir = mkdtempSync(join(tmpdir(), "twins-kr-")), tokenFile = join(dir, "kite-token.json"), runtime = join(dir, "kite-runtime.json");
    if (over.token !== false) new KiteTokenStore(tokenFile, () => NOW).save(ACCESS_TOKEN, API_KEY);
    const environment: Record<string, string> = { TWINS_KITE_API_KEY: API_KEY, TWINS_KITE_TOKEN_FILE: tokenFile, TWINS_KITE_RUNTIME_FILE: runtime, TWINS_KITE_PLAN: over.plan ?? "connect", TWINS_AGENT_SNAPSHOT_DIR: join(dir, "snap") };
    const deps: TickerDeps = { env: environment, now: () => NOW, out: () => undefined, err: () => undefined, log: () => undefined, runLoop: async () => "stopped" };
    return { deps, runtime };
  };
  it("a restricted plan is recorded as PLAN_RESTRICTED and a missing token as TOKEN_MISSING, so the credential-blocked state is visible without anyone reading logs", async () => {
    const p = setup({ plan: "personal" }); expect(await main(["run"], p.deps)).toBe(3); expect(readRuntimeStatus(p.runtime)).toMatchObject({ state: "PLAN_RESTRICTED", lastErrorCode: "PLAN_RESTRICTED" });
    const t = setup({ token: false }); expect(await main(["run"], t.deps)).toBe(4); expect(readRuntimeStatus(t.runtime)).toMatchObject({ state: "TOKEN_MISSING", lastErrorCode: "TOKEN_MISSING" });
  });
  it("check-config records nothing (it is not a run)", async () => { const s = setup(); await main(["check-config"], s.deps); expect(readRuntimeStatus(s.runtime)).toBeNull(); });
});
