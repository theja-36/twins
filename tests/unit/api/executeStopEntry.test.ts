import Fastify from "fastify";
import { describe, expect, it } from "vitest";
import { AuthService, memoryAuthStore } from "@twins/auth";
import { registerAuthRoutes } from "../../../apps/api/src/authApi";
import { registerUserRoutes } from "../../../apps/api/src/userApi";
import type { UserOps } from "../../../apps/api/src/userOps";
import { traderSession } from "../../support/traderSession";

/**
 * Step 45 (stop entries): the request rules of POST /decisions/:id/execute. The route accepts an optional `stopPrice` (a stop entry's trigger) beside the optional `limitPrice`, both as exact decimal
 * STRINGS, and nothing that could name a mode, a side, a quantity or a user. It passes them to the engine unchanged (the engine checks them against the approved plan and the price on hand) and
 * relays a refusal as RISK_BLOCKED with the names of the failed checks only. The mode is fixed to PAPER by the server: no field of the body can change it.
 */
const NOW = new Date("2031-01-06T05:00:00Z"), ID = "00000000-0000-4000-8000-000000000501", KEY = "exec-key-000000001";
type ExecArgs = Parameters<UserOps["execute"]>[1];
async function build(outcome: (o: ExecArgs) => Awaited<ReturnType<UserOps["execute"]>>) {
  const store = memoryAuthStore(), seen: Array<{ user: string; o: ExecArgs }> = [];
  const auth = new AuthService({ store, audit: async () => undefined, config: { scrypt: { N: 2 ** 10, r: 8, p: 1 }, sessionIdleSeconds: 3600 } });
  const ops = { execute: async (user: string, o: ExecArgs) => { seen.push({ user, o }); return outcome(o); } } as unknown as UserOps;
  const app = Fastify(); registerAuthRoutes(app, { auth }); registerUserRoutes(app, { auth, ops, now: () => NOW });
  const t = await traderSession(store, "stop-entry@example.invalid");
  const post = (payload: unknown) => app.inject({ method: "POST", url: `/decisions/${ID}/execute`, headers: { authorization: `Bearer ${t.token}` }, payload: payload as object });
  return { post, seen, t };
}
const OPEN = { status: "ORDER_OPEN" as const, requestId: "rq1", orderId: "o1", duplicate: false, filledQuantity: "0", reason: "price has not reached the stop trigger" };

describe("POST /decisions/:id/execute with a stop entry (step 45)", () => {
  it("passes the trigger (and a limit) to the engine as the exact strings sent, for the session's user, and relays a resting order with its reason", async () => {
    const h = await build(() => OPEN);
    const a = await h.post({ idempotencyKey: KEY, stopPrice: "101.50" });
    expect(a.statusCode).toBe(200); expect(a.json()).toEqual({ decisionId: ID, mode: "PAPER", simulated: true, status: "ORDER_OPEN", requestId: "rq1", orderId: "o1", duplicate: false, filledQuantity: "0", reason: "price has not reached the stop trigger" });
    const b = await h.post({ idempotencyKey: KEY, stopPrice: "101.5", limitPrice: "102" }); expect(b.statusCode).toBe(200);
    const c = await h.post({ idempotencyKey: KEY }); expect(c.statusCode).toBe(200);
    expect(h.seen.map((x) => x.o)).toEqual([{ decisionId: ID, idempotencyKey: KEY, stopPrice: "101.50" }, { decisionId: ID, idempotencyKey: KEY, limitPrice: "102", stopPrice: "101.5" }, { decisionId: ID, idempotencyKey: KEY }]);
    expect(new Set(h.seen.map((x) => x.user))).toEqual(new Set([h.t.id]));
  });
  it("refuses a trigger that is not a decimal string before the engine is asked", async () => {
    const h = await build(() => OPEN);
    for (const bad of [101.5, "", "abc", "-1", "1e3", "101.123456789", " 101", "1,000", null, true, ["101"], { v: "101" }]) {
      const r = await h.post({ idempotencyKey: KEY, stopPrice: bad });
      expect(r.statusCode, JSON.stringify(bad)).toBe(422); expect(r.json(), JSON.stringify(bad)).toMatchObject({ error: "VALIDATION" });
    }
    expect((await h.post({ idempotencyKey: KEY, stopPrice: "101", limitPrice: 102 })).statusCode).toBe(422);
    expect(h.seen).toEqual([]);
  });
  it("refuses every other field: nothing in the body can name a mode, a side, a quantity, an order type or a user", async () => {
    const h = await build(() => OPEN);
    for (const extra of ["mode", "side", "quantity", "orderType", "triggerPrice", "price", "userId", "accountId"]) {
      const r = await h.post({ idempotencyKey: KEY, stopPrice: "101", [extra]: "LIVE" });
      expect(r.statusCode, extra).toBe(422); expect(r.json(), extra).toMatchObject({ error: "VALIDATION" });
    }
    expect((await h.post({ stopPrice: "101" })).statusCode).toBe(422); // the idempotency key stays required
    expect(h.seen).toEqual([]);
  });
  it("relays the engine's refusal as RISK_BLOCKED with the failed checks' names only (no price, no plan level)", async () => {
    const h = await build(() => ({ status: "REFUSED", reasons: ["stop_trigger_not_yet_reached: the price 101.2 is already at or above the trigger 101: a stop entry waits for a move that has not happened yet"],
      checks: [{ name: "ownership", ok: true, detail: "x" }, { name: "stop_entry_within_plan", ok: true, detail: "stop trigger 101 lies within the approved plan" }, { name: "stop_trigger_not_yet_reached", ok: false, detail: "the price 101.2 is already at or above the trigger 101" }] }));
    const r = await h.post({ idempotencyKey: KEY, stopPrice: "101" });
    expect(r.statusCode).toBe(422); expect(r.json()).toMatchObject({ error: "RISK_BLOCKED", reasons: ["stop_trigger_not_yet_reached"] }); expect(r.body).not.toMatch(/101\.2/);
  });
});
