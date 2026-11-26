/**
 * D33 sweep: EVERY shared route in the session catalogue, registered by the real registrars (opportunities, research, Telegram intelligence, history, provider status), answered for a TRADER and an
 * ADMINISTRATOR. Fake operations record every call into the data layer, so a refusal is proven to happen BEFORE anything is read.
 *   - a trader is refused (404) on every shared route except the candidate-scoped ones; there the distribution check decides, and without it wired the read fails closed;
 *   - an administrator reaches every shared list;
 *   - the catalogue's shared routes are exactly the ones these registrars serve (no shared route escapes the sweep).
 */
import Fastify from "fastify";
import { describe, expect, it } from "vitest";
import { AuthService, memoryAuthStore } from "@twins/auth";
import { CANDIDATE_SCOPED_SHARED_PATHS, SHARED_ROUTES } from "../../../packages/api-contracts/src/index";
import { registerAuthRoutes } from "../../../apps/api/src/authApi";
import { registerOpportunityRoutes, type OpportunityOps } from "../../../apps/api/src/opportunityApi";
import { registerResearchRoutes } from "../../../apps/api/src/researchApi";
import { registerTelegramIntelRoutes } from "../../../apps/api/src/telegramIntelApi";
import { registerHistoryIntelRoutes } from "../../../apps/api/src/intelligenceApi";
import { registerProviderStatusRoutes } from "../../../apps/api/src/providerStatus";
import { traderSession } from "../../support/traderSession";

const PW = "correct horse battery staple", MINE = "00000000-0000-4000-8000-000000000001", OTHER = "00000000-0000-4000-8000-000000000002";
async function build(traderMay?: (userId: string, candidateId: string) => Promise<boolean>) {
  const store = memoryAuthStore(), auth = new AuthService({ store, audit: async () => undefined, config: { scrypt: { N: 2 ** 10, r: 8, p: 1 } } });
  await auth.bootstrapAdmin({ email: "admin@example.com", password: PW }); const admin = (await auth.login({ email: "admin@example.com", password: PW })).token;
  const trader = (await traderSession(store, "trader@example.com")).token;
  const calls: string[] = [], rec = (n: string) => new Proxy({}, { get: (_t, k) => async () => { calls.push(`${n}.${String(k)}`); return k === "agents" || /s$/.test(String(k)) || k === "historicalRows" || k === "archive" ? [] : null; } });
  const intel = new Proxy({}, { get: (_t, k) => async () => { calls.push(`intel.${String(k)}`); return k === "pipeline" ? { claimsTotal: 0, claimsParsed: 0, byOutcome: {}, candidates: {}, oldestPendingMinutes: null } : k === "funnel" ? { claims: {}, candidacy: {}, candidates: {}, firstClaimAt: null, lastClaimAt: null } : k === "claim" || k === "playbook" ? null : []; } });
  const app = Fastify(); registerAuthRoutes(app, { auth });
  registerOpportunityRoutes(app, { auth, ops: rec("opp") as unknown as OpportunityOps, ...(traderMay ? { traderMay } : {}) }); registerResearchRoutes(app, { auth, ops: rec("research") as never, ...(traderMay ? { traderMay } : {}) });
  registerTelegramIntelRoutes(app, { auth, ops: intel as never }); registerHistoryIntelRoutes(app, { auth, ops: intel as never }); registerProviderStatusRoutes(app, { auth, status: async () => { calls.push("providers.status"); return {} as never; } });
  await app.ready();
  return { admin, trader, calls, app, get: (u: string, t: string) => app.inject({ method: "GET", url: u, headers: { authorization: `Bearer ${t}` } }) };
}
const fill = (p: string, id: string): string => p.replace(/:[A-Za-z]+/g, id);
const LISTS = SHARED_ROUTES.filter((e) => !e.path.includes(":"));

describe("D33: shared intelligence on the server", () => {
  it("a trader is refused on EVERY shared route that is not candidate-scoped, before any data is read", async () => {
    const b = await build(async () => true); // even a check that would allow everything cannot open a list
    for (const e of SHARED_ROUTES.filter((x) => !CANDIDATE_SCOPED_SHARED_PATHS.includes(x.path))) {
      b.calls.length = 0; const r = await b.get(fill(e.path, MINE), b.trader);
      expect(r.statusCode, `TRADER ${e.path}`).toBe(404); expect(b.calls, `TRADER ${e.path} read data`).toEqual([]);
    }
  });
  it("candidate-scoped routes: refused without the distribution check (fail closed) and for a candidate not distributed to the trader; reached for one that was", async () => {
    const closed = await build();
    for (const p of CANDIDATE_SCOPED_SHARED_PATHS) { closed.calls.length = 0; expect((await closed.get(fill(p, MINE), closed.trader)).statusCode, p).toBe(404); expect(closed.calls.filter((c) => !c.startsWith("research.byId")), p).toEqual([]); }
    const b = await build(async (_u, c) => c === MINE);
    for (const p of ["/opportunities/candidates/:id", "/research/candidates/:id/package"]) {
      b.calls.length = 0; expect((await b.get(fill(p, OTHER), b.trader)).statusCode, `${p} other`).toBe(404); expect(b.calls, `${p} other read data`).toEqual([]);
      b.calls.length = 0; await b.get(fill(p, MINE), b.trader); expect(b.calls.length, `${p} mine reaches the data layer`).toBeGreaterThan(0);
    }
  });
  it("an administrator reaches every shared list", async () => {
    const b = await build();
    for (const e of LISTS) expect((await b.get(e.path, b.admin)).statusCode, `ADMIN ${e.path}`).toBe(200);
  });
  it("every shared route in the catalogue is served by these registrars (none escapes the sweep)", async () => {
    const b = await build();
    for (const e of SHARED_ROUTES) { const r = await b.get(fill(e.path, MINE), b.admin); expect(r.statusCode === 404 && /Route GET:.* not found/.test(r.body), `not registered: ${e.path}`).toBe(false); }
  });
});
