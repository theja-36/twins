/**
 * PHASE 10 STEP 42 against REAL PostgreSQL: the HTTP routes of the two automatic rules (migration 0100), as the API registers them.
 *  - GET/POST /admin/auto-release: ADMIN only (a trader 403, no session 401); a closed body (enabled, minStrength 1-100, a 10-300 character note, the version seen); a stale write 409; a good one is N+1;
 *  - GET/POST /auto-execution: the signed-in trader's OWN rule only (another trader never sees it); a closed body (enabled, minStrength 1-100, maxTradesPerDay 1-20, the version seen); PAPER always;
 *  - GET /decisions/:id carries the candidate's recorded strength (or null).
 * With R5_CAPTURE=1 the real outputs are written to frontend/e2e/fixtures/autoRules.sample.json for the browser stub. TEST data on a throwaway database. The teardown leaves the auto-release rule OFF.
 */
import { randomUUID } from "node:crypto";
import { writeFileSync } from "node:fs";
import Fastify from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { AuthService, hashSessionToken, newSessionToken, sqlAuditSink, sqlAuthStore } from "../../../packages/auth/src/index";
import { approveAutoReleasePolicy, getConfidenceAssessment, latestAutoReleasePolicy } from "../../../packages/database/src/index";
import { CONFIDENCE_MODEL_VERSION } from "../../../packages/confidence/src/index";
import { registerAuthRoutes } from "../../../apps/api/src/authApi";
import { registerAutoReleaseRoutes } from "../../../apps/api/src/autoReleaseApi";
import { registerUserRoutes } from "../../../apps/api/src/userApi";
import { buildUserOps } from "../../../apps/api/src/userOps";
import { closeClients, db, newUser, NOW, owner, pipeline, px } from "../support/tradingPipeline";

const store = sqlAuthStore(db), auth = new AuthService({ store, audit: sqlAuditSink(db), config: { scrypt: { N: 2 ** 10, r: 8, p: 1 } } });
const ops = buildUserOps(db, process.env, () => NOW, { name: "memory-fixture", dataSource: "FIXTURE", price: async () => px.current });
const app = Fastify(); registerAuthRoutes(app, { auth }); registerAutoReleaseRoutes(app, { auth, db }); registerUserRoutes(app, { auth, ops, now: () => NOW });
const call = (method: "GET" | "POST", url: string, token?: string, payload?: unknown) => app.inject({ method, url, headers: token ? { authorization: `Bearer ${token}` } : {}, ...(payload !== undefined ? { payload: payload as object } : {}) });
async function sessionFor(userId: string): Promise<string> { const token = newSessionToken(), c = new Date(); await store.createSession({ userId: userId as never, tokenHash: hashSessionToken(token), createdAt: c, expiresAt: new Date(c.getTime() + 3600_000) }); return token; }
const admin = { id: "" }, plain = { id: "" }, captured: Record<string, unknown> = {};
beforeAll(async () => {
  const c = await owner(), id = randomUUID(); await c.query("begin"); await c.query("select set_config('twins.privilege_door', 'open', true)");
  await c.query("insert into users (id, email, password_hash, role, is_active) values ($1, $2, 'x', 'ADMIN', true)", [id, `ara-${id}@example.invalid`]); await c.query("insert into platform_super_admins (user_id, granted_by) values ($1, 'step45-test')", [id]); /* the platform owner (security review finding 1) */
  const pid = randomUUID(); await c.query("insert into users (id, email, password_hash, role, is_active) values ($1, $2, 'x', 'ADMIN', true)", [pid, `ara-plain-${pid}@example.invalid`]); /* an administrator who is NOT the platform owner */
  await c.query("commit"); admin.id = id; plain.id = pid;
});
afterAll(async () => {
  const cur = await latestAutoReleasePolicy(db); if (cur && cur.enabled) await approveAutoReleasePolicy(db, { approvedBy: admin.id, enabled: false, minStrength: cur.minStrength, note: "test teardown: auto-release off", expectedLatest: cur.version });
  if (process.env["R5_CAPTURE"] === "1") writeFileSync("frontend/e2e/fixtures/autoRules.sample.json", JSON.stringify({ _note: "Captured from the REAL routes /admin/auto-release and /auto-execution by tests/integration/auth/autoRulesApi.test.ts (R5_CAPTURE=1). TEST data on a throwaway database: synthetic administrators and traders, no real rule. 'releaseNone' is the route over an empty rule table.", ...captured }, null, 1) + "\n");
  await closeClients();
});

describe("the automatic rules over HTTP (0100)", () => {
  it("auto-release: ADMIN only; a closed body; a stale write 409; a good one is version N+1 and is read back", async () => {
    const ta = await sessionFor(admin.id), { userId: trader } = await newUser(), tt = await sessionFor(trader);
    const cur = (await latestAutoReleasePolicy(db))?.version ?? 0, good = { enabled: true, minStrength: 85, note: "release at 85 and above", expectedVersion: cur };
    for (const [m, payload] of [["GET", undefined], ["POST", good]] as const) { expect((await call(m, "/admin/auto-release", tt, payload)).statusCode).toBe(403); expect((await call(m, "/admin/auto-release", undefined, payload)).statusCode).toBe(401); }
    const before = (await call("GET", "/admin/auto-release", ta)).json();
    // owner decision 5 Dec 2026 (0114): the status follows the rule IN FORCE: no version saved = the platform default, ON at 75; otherwise the latest version (a used database leaves it OFF)
    expect(before).toMatchObject({ version: "auto-release-v1", strengthModel: CONFIDENCE_MODEL_VERSION, status: before.current ? (before.current.enabled ? "ON" : "OFF") : "ON" }); expect(Object.keys(before).sort()).toEqual(["current", "effective", "history", "notes", "recent", "status", "strengthModel", "version"]);
    expect(before.effective).toEqual(before.current ? { source: "OWNER_POLICY", version: before.current.version, enabled: before.current.enabled, threshold: before.current.minStrength, comparison: "score >= threshold", defaultThreshold: 75 } : { source: "PLATFORM_DEFAULT", version: null, enabled: true, threshold: 75, comparison: "score >= threshold", defaultThreshold: 75 });
    for (const b of [{ ...good, minStrength: 0 }, { ...good, minStrength: 101 }, { ...good, minStrength: 85.5 }, { ...good, enabled: "yes" }, { ...good, note: "short" }, { ...good, expectedVersion: -1 }, { ...good, extra: 1 }, { enabled: true, minStrength: 85, note: "no version given here" }])
      expect((await call("POST", "/admin/auto-release", ta, b)).statusCode, JSON.stringify(b)).toBe(422);
    if (cur > 0) expect((await call("POST", "/admin/auto-release", ta, { ...good, expectedVersion: cur - 1 })).statusCode).toBe(409);
    const tp = await sessionFor(plain.id); expect((await call("GET", "/admin/auto-release", tp)).statusCode).toBe(200); expect((await call("POST", "/admin/auto-release", tp, good)).statusCode).toBe(403); // any administrator reads; only the platform owner changes it
    const ok = await call("POST", "/admin/auto-release", ta, good); expect(ok.statusCode, ok.body).toBe(201);
    expect(ok.json()).toMatchObject({ version: "auto-release-v1", rule: { version: cur + 1, enabled: true, minStrength: 85, approvedByMe: true, note: "release at 85 and above" } }); expect(Object.keys(ok.json().rule).sort()).toEqual(["approvedAt", "approvedByMe", "enabled", "minStrength", "note", "version"]); captured["releaseApproved"] = ok.json();
    expect((await call("POST", "/admin/auto-release", ta, good)).statusCode).toBe(409); // the same version again: it changed since
    const after = (await call("GET", "/admin/auto-release", ta)).json(); expect(after).toMatchObject({ status: "ON", current: { version: cur + 1, minStrength: 85 } }); expect(after.history[0].version).toBe(cur + 1); captured["releaseOn"] = after;
    const emptyDb = { execute: async () => ({ rows: [] }), transaction: db.transaction.bind(db) } as never, appNone = Fastify(); registerAuthRoutes(appNone, { auth }); registerAutoReleaseRoutes(appNone, { auth, db: emptyDb });
    const none = (await appNone.inject({ method: "GET", url: "/admin/auto-release", headers: { authorization: `Bearer ${ta}` } })).json(); expect(none).toMatchObject({ status: "ON", current: null, history: [], recent: [], effective: { source: "PLATFORM_DEFAULT", version: null, enabled: true, threshold: 75, comparison: "score >= threshold" } }); captured["releaseNone"] = none; // no rule saved: the platform default (owner decision 5 Dec 2026)
  }, 120_000);

  it("auto-execution: the trader's own rule; a closed body; PAPER; a stale write 409; another trader sees nothing of it", async () => {
    const { userId: a } = await newUser(), { userId: b } = await newUser(), ta = await sessionFor(a), tb = await sessionFor(b);
    expect((await call("GET", "/auto-execution")).statusCode).toBe(401);
    const none = (await call("GET", "/auto-execution", ta)).json(); expect(none).toMatchObject({ version: "auto-execution-v1", mode: "PAPER", current: null, usedToday: 0 }); expect(Object.keys(none).sort()).toEqual(["current", "mode", "notes", "usedToday", "version"]); captured["execNone"] = none;
    const good = { enabled: true, minStrength: 85, maxTradesPerDay: 3, expectedVersion: 0 };
    for (const x of [{ ...good, minStrength: 0 }, { ...good, minStrength: 101 }, { ...good, maxTradesPerDay: 0 }, { ...good, maxTradesPerDay: 21 }, { ...good, enabled: 1 }, { ...good, expectedVersion: 1.5 }, { ...good, mode: "LIVE" }, { ...good, userId: b }, { enabled: true, minStrength: 85, maxTradesPerDay: 3 }])
      expect((await call("POST", "/auto-execution", ta, x)).statusCode, JSON.stringify(x)).toBe(422);
    const ok = await call("POST", "/auto-execution", ta, good); expect(ok.statusCode, ok.body).toBe(200);
    expect(ok.json()).toMatchObject({ mode: "PAPER", rule: { version: 1, enabled: true, minStrength: 85, maxTradesPerDay: 3 } }); expect(Object.keys(ok.json().rule).sort()).toEqual(["createdAt", "enabled", "maxTradesPerDay", "minStrength", "version"]); captured["execSet"] = ok.json();
    expect((await call("POST", "/auto-execution", ta, good)).statusCode).toBe(409); // version 0 again: the rule changed since
    const on = (await call("GET", "/auto-execution", ta)).json(); expect(on).toMatchObject({ current: { version: 1, enabled: true }, usedToday: 0 }); captured["execOn"] = on;
    expect((await call("GET", "/auto-execution", tb)).json()).toMatchObject({ current: null }); // the other trader's own (empty) rule, never a's
  }, 120_000);

  it("a decision page carries the candidate's recorded strength", async () => {
    const p = await pipeline(), t = await sessionFor(p.userId), s = await getConfidenceAssessment(db, p.candId, CONFIDENCE_MODEL_VERSION);
    const r = await call("GET", `/decisions/${p.decisionId}`, t); expect(r.statusCode, r.body).toBe(200);
    expect(r.json().strength).toEqual(s ? { score: s.score, model: CONFIDENCE_MODEL_VERSION, calibrationStatus: s.calibrationStatus, // owner decision 5 Dec 2026: the one score per candidate, labelled a strength
      successScore: { value: s.score, scale: "0-100", kind: "STRENGTH_UNCALIBRATED", model: CONFIDENCE_MODEL_VERSION, winProbability: null, label: expect.stringMatching(/^Strength .*not a win probability/) } } : null);
    expect(s).not.toBeNull();
  }, 120_000);
});
