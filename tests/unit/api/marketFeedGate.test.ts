import Fastify from "fastify";
import { describe, expect, it } from "vitest";
import { AuthService, memoryAuthStore } from "@twins/auth";
import { registerAuthRoutes } from "../../../apps/api/src/authApi";
import { registerOpportunityRoutes, type OpportunityOps } from "../../../apps/api/src/opportunityApi";
import { registerResearchRoutes } from "../../../apps/api/src/researchApi";
import { registerTelegramIntelRoutes } from "../../../apps/api/src/telegramIntelApi";
import type { MarketFeedScope } from "../../../packages/shared/src/index";
import { traderSession } from "../../support/traderSession";

/**
 * Owner decision D3: with a feed owner configured, market-derived shared reads (scanner candidates, scans, research packages) answer that user alone. Everyone else is refused BEFORE anything is read,
 * with a fixed reason. What is not market data (the agent registry, Telegram intelligence) is unaffected. Fake operations: every call into the data layer is recorded.
 */
const PW = "correct horse battery staple", ID = (n: number): string => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
async function build(scope: (ownerId: string) => MarketFeedScope | undefined) {
  const store = memoryAuthStore(), auth = new AuthService({ store, audit: async () => undefined, config: { scrypt: { N: 2 ** 10, r: 8, p: 1 } } });
  const mk = (email: string) => traderSession(store, email);
  // D33: candidate lists and research are administrator intelligence, so the feed owner and the "other" account are administrators here (in practice: the owner's own administrator account,
  // a co-holder of the same licence, D26). A trader is refused by D33 before the feed gate, except on a candidate-scoped read, where the gate then applies.
  const owner = await mk("owner@example.com"), other = await mk("other@example.com"), trader = await mk("trader@example.com");
  await auth.bootstrapAdmin({ email: "root@example.com", password: PW }); const admin = (await auth.login({ email: "root@example.com", password: PW })).token;
  for (const u of [owner, other]) (store.users.get(u.id) as { role: string }).role = "ADMIN";
  const calls: string[] = [], rec = (n: string, v: unknown) => async () => { calls.push(n); return v as never; };
  const ops = { candidates: rec("candidates", []), candidate: rec("candidate", null), events: rec("events", []), evidence: rec("evidence", null), latestPackage: rec("latestPackage", null), scans: rec("scans", []) } as unknown as OpportunityOps;
  const research = new Proxy({}, { get: (_t, k) => rec(`research.${String(k)}`, k === "agents" ? [] : null) }) as never, intel = new Proxy({}, { get: (_t, k) => rec(`intel.${String(k)}`, []) }) as never;
  const app = Fastify(), marketFeed = scope(owner.id);
  registerAuthRoutes(app, { auth }); registerOpportunityRoutes(app, { auth, ops, ...(marketFeed ? { marketFeed } : {}) }); registerResearchRoutes(app, { auth, ops: research, ...(marketFeed ? { marketFeed } : {}) }); registerTelegramIntelRoutes(app, { auth, ops: intel });
  return { owner, other, trader, admin, calls, get: (u: string, t: string) => app.inject({ method: "GET", url: u, headers: { authorization: `Bearer ${t}` } }) };
}
const GATED = ["/opportunities/candidates", `/opportunities/candidates/${ID(1)}`, "/opportunities/scans", `/research/candidates/${ID(1)}/package`, `/research/packages/${ID(2)}`];

describe("market feed gate on shared reads", () => {
  it("OWNER_ONLY: another administrator and the bootstrap administrator are refused on every market-derived route, with the fixed reason, and the data layer is never reached", async () => {
    const b = await build((ownerId) => ({ mode: "OWNER_ONLY", ownerUserId: ownerId }));
    for (const t of [b.other.token, b.admin]) for (const u of GATED) {
      const r = await b.get(u, t);
      expect(r.statusCode, u).toBe(403); expect(r.json()).toEqual({ error: "FORBIDDEN", message: "market-derived data is licensed to another account", reasons: ["no_licensed_market_feed_for_this_account"] });
      expect(JSON.stringify(r.json())).not.toContain(b.owner.id); // the refusal does not say whose feed it is
    }
    expect(b.calls).toEqual([]);
  });
  it("OWNER_ONLY: the feed owner is served as before", async () => {
    const b = await build((ownerId) => ({ mode: "OWNER_ONLY", ownerUserId: ownerId }));
    expect((await b.get("/opportunities/candidates", b.owner.token)).statusCode).toBe(200); expect((await b.get("/opportunities/scans", b.owner.token)).statusCode).toBe(200);
    expect((await b.get(`/research/candidates/${ID(1)}/package`, b.owner.token)).statusCode).not.toBe(403);
    expect(b.calls).toEqual(expect.arrayContaining(["candidates", "scans"]));
  });
  it("what is not market data stays open to every administrator: the agent registry and Telegram intelligence; a trader gets neither (D33)", async () => {
    const b = await build((ownerId) => ({ mode: "OWNER_ONLY", ownerUserId: ownerId }));
    for (const t of [b.other.token, b.admin]) { expect((await b.get("/research/agents", t)).statusCode, "agents").not.toBe(403); expect((await b.get("/intelligence/channels", t)).statusCode, "channels").not.toBe(403); }
    for (const u of ["/research/agents", "/intelligence/channels", "/opportunities/candidates", "/opportunities/scans"]) expect((await b.get(u, b.trader.token)).statusCode, u).toBe(404);
  });
  it("a trader's candidate-scoped read still meets the feed gate: without the licence it is refused with the fixed reason", async () => {
    const b = await build((ownerId) => ({ mode: "OWNER_ONLY", ownerUserId: ownerId }));
    for (const u of [`/opportunities/candidates/${ID(1)}`, `/research/candidates/${ID(1)}/package`]) expect((await b.get(u, b.trader.token)).statusCode, u).toBe(403);
    expect(b.calls).toEqual([]);
  });
  it("UNSCOPED, or no scope passed at all: nobody is refused (the behaviour before the setting existed)", async () => {
    for (const scope of [() => ({ mode: "UNSCOPED", ownerUserId: null }) as MarketFeedScope, () => undefined]) {
      const b = await build(scope);
      for (const t of [b.owner.token, b.other.token, b.admin]) for (const u of ["/opportunities/candidates", "/opportunities/scans"]) expect((await b.get(u, t)).statusCode, u).toBe(200);
      for (const u of ["/opportunities/candidates", "/opportunities/scans"]) expect((await b.get(u, b.trader.token)).statusCode, `trader ${u}`).toBe(404); // D33, whatever the feed scope
    }
  });
  it("authentication still comes first: no session is 401, never the feed refusal", async () => {
    const b = await build((ownerId) => ({ mode: "OWNER_ONLY", ownerUserId: ownerId }));
    for (const u of GATED) expect((await b.get(u, "not-a-token")).statusCode, u).toBe(401);
  });
});
