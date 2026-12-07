/**
 * Phase C, security audit SE-31 (owner decision recorded in docs/twins/PHASEC_SECURITY.md, conservative default): APPLYING a contract-master file (platform-wide reference data) needs the platform
 * owner (SUPER_ADMIN), like the platform-wide policies (finding 1). Any administrator may still run the dry run (CONTRACT_MASTER_DIFF, writes nothing) and the other platform imports; a trader is refused.
 * The route is the REAL one (registerQuantRoutes); the session layer and the data layer are fakes (no database).
 */
import Fastify from "fastify";
import { describe, expect, it } from "vitest";
import { registerQuantRoutes } from "../../../apps/api/src/quantApi";

const USERS: Record<string, { userId: string; roles: string[] }> = {
  owner: { userId: "00000000-0000-4000-8000-000000000001", roles: ["ADMIN", "SUPER_ADMIN"] },
  admin: { userId: "00000000-0000-4000-8000-000000000002", roles: ["ADMIN"] },
  trader: { userId: "00000000-0000-4000-8000-000000000003", roles: ["TRADER"] },
};
function harness() {
  const calls: Array<{ u: string; kind: string }> = [];
  const auth = { authenticate: async (token: string | null) => { const p = token ? USERS[token] : undefined; return { principal: p ? { kind: "user", ...p } : null }; } };
  const quant = { platformIngest: async (u: string, kind: string) => { calls.push({ u, kind }); return { kind, status: "CREATED", id: null, count: 0 }; } };
  const app = Fastify({ logger: false });
  registerQuantRoutes(app, { auth: auth as never, quant: quant as never });
  const post = (who: keyof typeof USERS, kind: string) => app.inject({ method: "POST", url: "/admin/quant/platform", headers: { authorization: `Bearer ${who}`, "content-type": "application/json" }, payload: { kind, payload: {} } });
  return { app, calls, post };
}

describe("SE-31: applying a contract master is platform-owner only", () => {
  it("a plain administrator is refused CONTRACT_MASTER (403) and nothing is written; the platform owner applies it", async () => {
    const h = harness();
    const plain = await h.post("admin", "CONTRACT_MASTER");
    expect(plain.statusCode).toBe(403);
    expect(h.calls).toEqual([]);
    const own = await h.post("owner", "CONTRACT_MASTER");
    expect(own.statusCode).toBe(200);
    expect(h.calls).toEqual([{ u: USERS.owner!.userId, kind: "CONTRACT_MASTER" }]);
    await h.app.close();
  });
  it("any administrator still runs the dry run and the other platform imports; a trader gets nothing", async () => {
    const h = harness();
    expect((await h.post("admin", "CONTRACT_MASTER_DIFF")).statusCode).toBe(200);
    expect((await h.post("admin", "FEES")).statusCode).toBe(200);
    expect((await h.post("trader", "CONTRACT_MASTER_DIFF")).statusCode).toBe(403);
    expect((await h.post("trader", "CONTRACT_MASTER")).statusCode).toBe(403);
    expect(h.calls.map((c) => c.kind)).toEqual(["CONTRACT_MASTER_DIFF", "FEES"]);
    await h.app.close();
  });
});
