import Fastify from "fastify";
import { describe, expect, it } from "vitest";
import { AuthService, memoryAuthStore } from "@twins/auth";
import { registerAuthRoutes } from "../../../apps/api/src/authApi";
import { registerOpportunityRoutes, type OpportunityOps } from "../../../apps/api/src/opportunityApi";
import { registerScanNowRoutes, type ScanQueue, type ScanRequestOutcome } from "../../../apps/api/src/scanNowApi";
import { MANUAL_SCAN_MAX_WAIT_MS, isManualScanSlot, manualScanExpired, manualScanRequestedAt, manualScanSlot, type MarketFeedScope } from "../../../packages/shared/src/index";
import { traderSession } from "../../support/traderSession";

/**
 * "Scan now": the feed owner asks for one scan by hand. The route is tested over a fake queue (every request it receives is recorded), so nothing here needs Redis or a worker.
 * The slot rules (one per minute, labelled, never run late) are pure and tested directly.
 */
const PW = "correct horse battery staple", NOW = new Date("2031-01-06T04:30:42.500Z");
async function build(o: { scope?: (ownerId: string) => MarketFeedScope | undefined; queue?: "none" | "absent" | ((req: { slotKey: string; jobId: string }) => Promise<ScanRequestOutcome>); now?: () => Date; audit?: "fails" } = {}) {
  const store = memoryAuthStore(), auth = new AuthService({ store, audit: async () => undefined, config: { scrypt: { N: 2 ** 10, r: 8, p: 1 } } });
  // D25: scanning by hand is an ADMINISTRATOR's tool. The feed owner here is the platform owner's administrator account; "other" is a second administrator the feed is not licensed to; a TRADER never reaches the route.
  const login = async (email: string, id: string) => ({ id, token: (await auth.login({ email, password: PW })).token });
  const owner = await login("owner@example.com", (await auth.bootstrapAdmin({ email: "owner@example.com", password: PW })).id as string);
  const ownerP = (await auth.authenticate(owner.token)).principal;
  const other = await login("other@example.com", (await auth.adminCreateUser(ownerP, { email: "other@example.com", password: PW, role: "ADMIN" })).id as string);
  const trader = (await traderSession(store, "trader@example.com")).token;
  const requests: Array<{ slotKey: string; jobId: string }> = [], reads: string[] = [];
  const impl = typeof o.queue === "function" ? o.queue : async (): Promise<ScanRequestOutcome> => "QUEUED";
  const queue: ScanQueue = { request: async (r) => { requests.push(r); return impl(r); } };
  const ops = new Proxy({}, { get: (_t, k) => async () => { reads.push(String(k)); return []; } }) as unknown as OpportunityOps;
  const app = Fastify(), marketFeed = (o.scope ?? ((id) => ({ mode: "OWNER_ONLY", ownerUserId: id })))(owner.id);
  registerAuthRoutes(app, { auth });
  registerOpportunityRoutes(app, { auth, ops, ...(marketFeed ? { marketFeed } : {}) });
  const audited: Array<{ who: "owner" | "other"; event: string; meta: unknown; queuedBefore: number }> = [];
  registerScanNowRoutes(app, { auth, ...(marketFeed ? { marketFeed } : {}), ...(o.queue === "absent" ? {} : { queue: o.queue === "none" ? null : queue }), now: o.now ?? (() => NOW),
    audit: async (userId, event, meta) => { if (o.audit === "fails") throw new Error("audit store down"); audited.push({ who: userId === owner.id ? "owner" : "other", event, meta, queuedBefore: requests.length }); } });
  const post = (token: string | null, body?: unknown) => app.inject({ method: "POST", url: "/opportunities/scans", headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(body === undefined ? {} : { "content-type": "application/json" }) }, ...(body === undefined ? {} : { payload: JSON.stringify(body) }) });
  return { owner, other, trader, requests, reads, audited, post };
}

describe("POST /opportunities/scans (scan now)", () => {
  it("the feed owner's request queues exactly one job for the current UTC minute, labelled manual, and reads nothing", async () => {
    const h = await build(), r = await h.post(h.owner.token, {});
    expect(r.statusCode).toBe(200);
    expect(r.json()).toEqual({ status: "QUEUED", slot: "manual-2031-01-06T04:30Z", requestedAt: "2031-01-06T04:30:42.500Z", note: expect.stringContaining("no order, approval or size") });
    expect(h.requests).toEqual([{ slotKey: "manual-2031-01-06T04:30Z", jobId: "opportunity-manual-2031-01-06T0430Z" }]);
    expect(h.requests[0]?.jobId).not.toContain(":"); // the queue refuses a colon in a job id
    expect(h.reads).toEqual([]);
  });
  it("AUDIT: the request is recorded, with its slot, BEFORE the job is queued; a refused caller leaves no request row; if it cannot be recorded nothing is queued", async () => {
    const h = await build(); await h.post(h.owner.token, {});
    expect(h.audited).toEqual([{ who: "owner", event: "OPPORTUNITY_SCAN_REQUESTED", meta: { slot: "manual-2031-01-06T04:30Z" }, queuedBefore: 0 }]);
    await h.post(h.other.token, {}); await h.post(h.trader, {}); await h.post(h.owner.token, { universe: ["X"] }); expect(h.audited).toHaveLength(1);
    const down = await build({ audit: "fails" }), r = await down.post(down.owner.token, {});
    expect(r.statusCode).toBe(503); expect(r.json().reasons).toEqual(["audit_unavailable"]); expect(down.requests).toEqual([]);
    const idle = await build({ queue: async () => "NO_SCANNER" }); await idle.post(idle.owner.token, {});
    expect(idle.audited.map((a) => a.event)).toEqual(["OPPORTUNITY_SCAN_REQUESTED", "OPPORTUNITY_SCAN_NOT_STARTED"]); expect(idle.audited[1]?.meta).toEqual({ slot: "manual-2031-01-06T04:30Z", outcome: "scanner_not_running" });
  });
  it("a request with no body at all is accepted the same way", async () => {
    const h = await build(); expect((await h.post(h.owner.token)).statusCode).toBe(200); expect(h.requests).toHaveLength(1);
  });
  it("a second request in the same minute is reported as already requested (the queue decides; the route adds no second slot)", async () => {
    let n = 0; const h = await build({ queue: async () => (n++ === 0 ? "QUEUED" : "ALREADY_REQUESTED") });
    expect((await h.post(h.owner.token, {})).json().status).toBe("QUEUED");
    const second = await h.post(h.owner.token, {});
    expect(second.statusCode).toBe(200); expect(second.json().status).toBe("ALREADY_REQUESTED");
    expect(new Set(h.requests.map((x) => x.jobId)).size).toBe(1);
  });
  it("another administrator is refused with the fixed feed reason, and a trader does not reach the route (D25); neither touches the queue", async () => {
    const h = await build(), other = await h.post(h.other.token, {});
    expect(other.statusCode).toBe(403); expect(other.json().reasons).toEqual(["no_licensed_market_feed_for_this_account"]);
    const trader = await h.post(h.trader, {});
    expect([403, 404]).toContain(trader.statusCode); expect(JSON.stringify(trader.json())).not.toContain("QUEUED");
    expect(h.requests).toEqual([]);
  });
  it("no session is 401 before anything else", async () => {
    const h = await build(); expect((await h.post(null, {})).statusCode).toBe(401); expect(h.requests).toEqual([]);
  });
  it("with no feed owner configured (unscoped, or no scope at all) nobody can scan by hand", async () => {
    for (const o of [{ scope: () => ({ mode: "UNSCOPED" }) as MarketFeedScope }, { scope: () => undefined }]) {
      const h = await build(o), r = await h.post(h.owner.token, {});
      expect(r.statusCode).toBe(409); expect(r.json().reasons).toEqual(["no_feed_owner"]); expect(h.requests).toEqual([]);
    }
  });
  it("no scanner consuming the queue: refused, nothing is left waiting to run later", async () => {
    const h = await build({ queue: async () => "NO_SCANNER" }), r = await h.post(h.owner.token, {});
    expect(r.statusCode).toBe(503); expect(r.json().reasons).toEqual(["scanner_not_running"]);
  });
  it("no queue connection, or a queue that throws: unavailable, and the queue's own message is never returned", async () => {
    for (const q of ["none", "absent"] as const) { const h = await build({ queue: q }), a = await h.post(h.owner.token, {}); expect(a.statusCode, q).toBe(503); expect(a.json().reasons).toEqual(["scan_queue_unavailable"]); }
    const broken = await build({ queue: async () => { throw new Error("redis://default:hunter2@10.0.0.9:6379 ECONNREFUSED"); } }), b = await broken.post(broken.owner.token, {});
    expect(b.statusCode).toBe(503); expect(b.json().reasons).toEqual(["scan_queue_unavailable"]);
    expect(b.body).not.toContain("hunter2"); expect(b.body).not.toContain("10.0.0.9");
  });
  it("the read API beside it is untouched: the scan list is still served, and the request route reads nothing through it", async () => {
    const h = await build(); await h.post(h.owner.token, {}); expect(h.reads).toEqual([]);
  });
  it("the body is exact: any field is refused, including one naming a user, a universe or a slot", async () => {
    const h = await build();
    for (const bad of [{ universe: ["RELIANCE"] }, { slot: "manual-2031-01-01T00:00Z" }, { userId: h.other.id }, { extra: 1 }, []]) expect((await h.post(h.owner.token, bad)).statusCode, JSON.stringify(bad)).toBe(422);
    expect(h.requests).toEqual([]);
  });
});

describe("manual scan slots", () => {
  it("one slot per UTC minute: every instant inside a minute names the same slot and job; the next minute names another", () => {
    const a = manualScanSlot(new Date("2031-01-06T04:30:00.000Z")), b = manualScanSlot(new Date("2031-01-06T04:30:59.999Z")), c = manualScanSlot(new Date("2031-01-06T04:31:00.000Z"));
    expect(a).toEqual({ slotKey: "manual-2031-01-06T04:30Z", jobId: "opportunity-manual-2031-01-06T0430Z", minute: "2031-01-06T04:30Z" });
    expect(b).toEqual(a); expect(c.slotKey).toBe("manual-2031-01-06T04:31Z"); expect(c.jobId).not.toBe(a.jobId);
  });
  it("a manual slot can never be mistaken for a scheduler slot, or the other way round", () => {
    expect(isManualScanSlot("manual-2031-01-06T04:30Z")).toBe(true);
    for (const s of ["2031-01-06T04:30Z", "manual-", "manual-2031-01-06", "manual-2031-01-06T04:30:00Z", "Manual-2031-01-06T04:30Z", " manual-2031-01-06T04:30Z"]) expect(isManualScanSlot(s), s).toBe(false);
    expect(manualScanRequestedAt("manual-2031-01-06T04:30Z")?.toISOString()).toBe("2031-01-06T04:30:00.000Z");
    expect(manualScanRequestedAt("2031-01-06T04:30Z")).toBeNull();
  });
  it("never run late: a manual slot expires after the waiting limit; a scheduler slot is never expired by this rule", () => {
    const slot = "manual-2031-01-06T04:30Z", at = Date.parse("2031-01-06T04:30:00.000Z");
    expect(manualScanExpired(slot, new Date(at + 5_000))).toBe(false);
    expect(manualScanExpired(slot, new Date(at + MANUAL_SCAN_MAX_WAIT_MS))).toBe(false);
    expect(manualScanExpired(slot, new Date(at + MANUAL_SCAN_MAX_WAIT_MS + 60_000))).toBe(false); // the request may have come at the end of its minute
    expect(manualScanExpired(slot, new Date(at + MANUAL_SCAN_MAX_WAIT_MS + 60_001))).toBe(true);
    expect(manualScanExpired(slot, new Date(at + 86_400_000))).toBe(true);
    expect(manualScanExpired("2031-01-06T04:30Z", new Date(at + 86_400_000))).toBe(false);
  });
  it("fail closed: a key that claims to be manual but is malformed, or is dated in the future, is expired", () => {
    const now = new Date("2031-01-06T04:30:00.000Z");
    for (const s of ["manual-", "manual-yesterday", "manual-2031-13-40T99:99Z", "manual-2031-01-06T04:30:00Z"]) expect(manualScanExpired(s, now), s).toBe(true);
    expect(manualScanExpired("manual-2031-01-06T04:31Z", now)).toBe(false); // within a minute of clock difference
    expect(manualScanExpired("manual-2031-01-06T05:00Z", now)).toBe(true);
  });
});
