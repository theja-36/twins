/**
 * Full-platform audit (25 Nov 2026), Section 12: TEN-TRADER isolation, tested explicitly on REAL PostgreSQL under the REAL API role (created from infrastructure/staging/app-role.sql,
 * NOSUPERUSER / NOBYPASSRLS) and bound exactly as the API binds: `twins_bind_session(token)` with each trader's own session token.
 *
 * Ten traders are created, each with a DIFFERENT capital profile and risk policy, and each runs the real paper chain (scan -> research package (SUPPLIED fixture) -> evaluation -> decision ->
 * approval -> paper execution -> close). Then, for every trader against every other trader (90 ordered pairs):
 *  - reads: a trader sees only their own rows in the trading-chain tables, and exactly their own capital and policy;
 *  - writes: an UPDATE aimed at another trader's rows changes nothing, and an INSERT carrying another trader's id is refused;
 *  - an administrator session reads no trader's trading rows; an unbound API session reads nothing;
 *  - suspension: once a trader is deactivated their token no longer binds (and every other trader is unaffected); a revoked or expired session never binds.
 * 26 Nov 2026 extension: the ten traders belong to TWO administrators (five each, created through twins_create_user, each with an Admin ID). Access Codes:
 * rotating one trader's code ends that trader's sessions only; an administrator cannot rotate, revoke or manage another administrator's trader; a trader
 * cannot use an administrator's door. The audit trail and other users' sessions are not readable by a trader.
 * Data is SYNTHETIC (fixture prices, fixture instrument terms). Nothing here touches the persistent instance.
 */
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { appendCapitalProfile, appendRiskPolicy, managesTrader, revokeAccessCode, rotateAccessCode } from "../../../packages/database/src/index";
import { hashAccessCode, newAccessCode, normaliseAccessCode } from "../../../packages/auth/src/index";
import { requireTestDatabaseUrl } from "../targetConfig";
import { closeClients, db, owner, ownerShared, pipeline, trade, type Pipe } from "../support/tradingPipeline";
import { mintSessionToken } from "../support/boundSession";

const APP = "twins_app_ten";
const N = 10;
/** Trading-chain tables every trader has rows in after a closed paper trade (checked in beforeAll, so a renamed table fails loudly instead of silently passing). */
const CHAIN = ["accounts", "user_capital_profiles", "user_risk_policies", "user_execution_permissions", "user_decisions", "decision_approvals", "execution_requests", "paper_orders", "paper_fills", "paper_positions", "paper_position_events", "trade_outcomes"];

let o: pg.Client, c: pg.Client, ADMIN: string, tokAdmin: string, ADMIN_A: string, ADMIN_B: string;
const traders: Array<Pipe & { token: string; capital: string; maxConcurrent: number; ownerAdmin: string }> = [];
const codeHash = (): string => hashAccessCode(normaliseAccessCode(newAccessCode()) as string);
const binds = async (token: string): Promise<boolean> => { await c.query("begin"); try { await c.query(`set local session authorization ${APP}`); await c.query("select twins_bind_session($1)", [token]); return true; } catch { return false; } finally { await c.query("rollback"); } };

async function asApi<R>(token: string | null, fn: (q: pg.Client) => Promise<R>): Promise<R> {
  await c.query("begin");
  try { await c.query(`set local session authorization ${APP}`); if (token) await c.query("select twins_bind_session($1)", [token]); return await fn(c); } finally { await c.query("rollback"); }
}
async function attempt(q: pg.Client, text: string, args: unknown[] = []): Promise<{ ok: boolean; rowCount: number; code?: string }> {
  await q.query("savepoint s");
  try { const r = await q.query(text, args); await q.query("release savepoint s"); return { ok: true, rowCount: r.rowCount ?? 0 }; }
  catch (e) { await q.query("rollback to savepoint s"); return { ok: false, rowCount: 0, code: (e as { code?: string }).code }; }
}
const count = async (q: pg.Client, t: string, where = "true", args: unknown[] = []): Promise<number> => Number((await q.query(`select count(*)::int n from "${t}" where ${where}`, args)).rows[0]?.n ?? 0);

beforeAll(async () => {
  o = await owner();
  c = new pg.Client({ connectionString: requireTestDatabaseUrl() }); await c.connect();
  await c.query(`do $$ begin if not exists (select 1 from pg_roles where rolname = '${APP}') then create role ${APP} nologin; end if; end $$`);
  await c.query(readFileSync("infrastructure/staging/app-role.sql", "utf8").replaceAll(':"app_role"', `"${APP}"`).replaceAll(":'app_role'", `'${APP}'`));
  const a = await ownerShared();
  // two administrators, each with an Admin ID from the database's own generator (as an approved administrator request creates them)
  [ADMIN_A, ADMIN_B] = [randomUUID(), randomUUID()];
  for (const [id, x] of [[ADMIN_A, "a"], [ADMIN_B, "b"]] as const) {
    await a.query("begin"); await a.query("select set_config('twins.privilege_door', 'open', true)");
    await a.query("insert into users (id, email, password_hash, display_name, role, is_active, admin_code) values ($1, $2, 'x', $3, 'ADMIN', true, public.twins_new_admin_code())", [id, `ten-admin-${x}-${id}@example.invalid`, `Admin ${x.toUpperCase()}`]);
    await a.query("commit");
  }
  for (let i = 0; i < N; i++) {
    // a trader as Trader Management creates it: a Trader ID, its owning administrator (A for the first five, B for the rest), a paper account
    const ownerAdmin = i < N / 2 ? ADMIN_A : ADMIN_B, user = { userId: randomUUID(), accountId: randomUUID() };
    await a.query("begin"); await a.query("select set_config('twins.privilege_door', 'open', true)");
    await a.query("insert into users (id, email, password_hash, display_name, role, is_active, trader_code, owner_admin_id) values ($1, $2, 'x', $3, 'TRADER', true, public.twins_new_trader_code(), $4)", [user.userId, `${user.userId}@example.invalid`, `Trader ${i}`, ownerAdmin]);
    await a.query("commit");
    await a.query("insert into accounts (id, user_id, name, trading_mode) values ($1, $2, 'paper account', 'paper')", [user.accountId, user.userId]);
    const capital = String(100_000 * (i + 1)), maxConcurrent = 5 + i;
    await a.query("insert into user_execution_permissions (user_id, account_id, mode, enabled, changed_by) values ($1, $2, 'PAPER', true, 'test')", [user.userId, user.accountId]);
    await appendCapitalProfile(db, user.userId, { accountId: user.accountId, totalCapital: capital, availableCapital: capital, maxPositionNotionalPct: null, effectiveFrom: new Date("2030-01-01T00:00:00Z"), createdBy: "test" });
    await appendRiskPolicy(db, user.userId, { accountId: user.accountId, riskPercent: "1", maxRiskPerTrade: null, maxDailyLoss: String(2_000 * (i + 1)), maxConcurrentPositions: maxConcurrent, maxLots: 1000, minRewardToRisk: "1.5", allowedUnderlyings: [], maxDrawdownPct: null, maxPortfolioExposurePct: null, maxCorrelatedRiskPct: null, effectiveFrom: new Date("2030-01-01T00:00:00Z"), createdBy: "test" });
    const p = await pipeline(user);
    expect(p.decisionId, `trader ${i} got a decision`).not.toBe("");
    await trade(p, "close");
    traders.push({ ...p, token: await mintSessionToken(o, p.userId), capital, maxConcurrent, ownerAdmin });
  }
  ADMIN = randomUUID();
  await o.query("begin"); await o.query("select set_config('twins.privilege_door', 'open', true)");
  await o.query("insert into users (id, email, password_hash, role, is_active) values ($1, $2, 'x', 'ADMIN', true)", [ADMIN, `${ADMIN}@example.invalid`]); await o.query("commit");
  tokAdmin = await mintSessionToken(o, ADMIN);
  for (const t of CHAIN) for (const tr of traders) expect(await count(o, t, "user_id = $1", [tr.userId]), `${t} seeded for ${tr.userId}`).toBeGreaterThan(0);
}, 600_000);
afterAll(async () => {
  await c.query(`drop owned by ${APP}`).then(() => c.query(`drop role if exists ${APP}`)).catch(() => undefined);
  await c.end(); await closeClients();
});

describe("ten traders: identity, capital and policy", () => {
  it("the role under test is the real runtime role (no superuser, no BYPASSRLS) and every chain table forces row-level security", async () => {
    expect((await o.query("select rolsuper, rolbypassrls from pg_roles where rolname = $1", [APP])).rows[0]).toEqual({ rolsuper: false, rolbypassrls: false });
    const forced = (await o.query("select relname from pg_class where relname = any($1) and relrowsecurity and relforcerowsecurity order by 1", [CHAIN])).rows.map((r) => r.relname as string);
    expect(forced).toEqual([...CHAIN].sort());
  });
  it("each token binds exactly its own trader; ten distinct identities", async () => {
    const bound = new Set<string>();
    for (const tr of traders) bound.add(await asApi(tr.token, async (q) => String((await q.query("select twins_bound_user_id() id")).rows[0].id)));
    expect([...bound].sort()).toEqual(traders.map((t) => t.userId).sort());
  });
  it("each trader reads exactly their own capital and their own policy (ten different values)", async () => {
    for (const tr of traders) {
      const r = await asApi(tr.token, async (q) => ({
        cap: (await q.query("select user_id, total_capital::text total from user_capital_profiles")).rows as Array<{ user_id: string; total: string }>,
        pol: (await q.query("select user_id, max_concurrent_positions n from user_risk_policies")).rows as Array<{ user_id: string; n: number }>,
      }));
      expect(r.cap.every((x) => x.user_id === tr.userId), "capital rows are own only").toBe(true);
      expect(r.cap.map((x) => Number(x.total))).toContain(Number(tr.capital));
      expect(r.pol.every((x) => x.user_id === tr.userId), "policy rows are own only").toBe(true);
      expect(r.pol.map((x) => x.n)).toContain(tr.maxConcurrent);
    }
  });
});

/** Probe UPDATEs on the chain tables that accept an UPDATE at all. The others (capital profiles, risk policies, approvals, fills, position events, outcomes) are append-only and closed orders and
 *  positions cannot change, so a write there is refused for EVERYONE by a trigger; using them would prove nothing about isolation (the control below found exactly that). */
const UPDATES = [["accounts", "user_id = user_id"], ["user_execution_permissions", "user_id = user_id"], ["user_decisions", "user_id = user_id"], ["execution_requests", "user_id = user_id"]] as const;

describe("controls (so the zeros below mean isolation, not missing data or a broken statement)", () => {
  it("outside row-level security (the owner) every chain table holds rows for all ten traders, and each probe UPDATE is valid SQL that does change rows", async () => {
    const ids = traders.map((t) => t.userId);
    for (const t of CHAIN) expect(Number((await o.query(`select count(distinct user_id)::int n from "${t}" where user_id = any($1)`, [ids])).rows[0].n), t).toBe(N);
    await o.query("begin");
    try { for (const [t, set] of UPDATES) { const r = await attempt(o, `update "${t}" set ${set} where user_id = $1`, [ids[1]]); expect(r, t).toMatchObject({ ok: true }); expect(r.rowCount, t).toBeGreaterThan(0); } } finally { await o.query("rollback"); }
  });
});

describe("ten traders: 90 ordered pairs, reads and writes", () => {
  it("reads: in every chain table a trader sees their own rows and none of the nine others'", async () => {
    for (const tr of traders) await asApi(tr.token, async (q) => {
      for (const t of CHAIN) {
        expect(await count(q, t, "user_id = $1", [tr.userId]), `${t}: own rows visible`).toBeGreaterThan(0);
        expect(await count(q, t, "user_id <> $1", [tr.userId]), `${t}: another trader's rows visible to ${tr.userId}`).toBe(0);
      }
      // by id, too: another trader's decision and position cannot be fetched even when the id is known
      for (const other of traders.filter((x) => x.userId !== tr.userId)) {
        expect(await count(q, "user_decisions", "id = $1", [other.decisionId])).toBe(0);
        expect(await count(q, "paper_positions", "decision_id = $1", [other.decisionId])).toBe(0);
      }
    });
  });
  it("writes: an UPDATE or DELETE aimed at another trader changes nothing; an INSERT under another trader's id is refused", async () => {
    for (const tr of traders) await asApi(tr.token, async (q) => {
      for (const other of traders.filter((x) => x.userId !== tr.userId)) {
        for (const [t, set] of UPDATES) {
          const u = await attempt(q, `update "${t}" set ${set} where user_id = $1`, [other.userId]);
          expect(u.ok ? u.rowCount : 0, `${t}: ${tr.userId} updated ${other.userId}`).toBe(0);
        }
        const d = await attempt(q, "delete from accounts where user_id = $1", [other.userId]);
        expect(d.ok ? d.rowCount : 0).toBe(0);
        const ins = await attempt(q, "insert into accounts (id, user_id, name, trading_mode) values (gen_random_uuid(), $1, 'hijack', 'paper')", [other.userId]);
        expect(ins.ok, `${tr.userId} created an account for ${other.userId}`).toBe(false);
      }
    });
    // nothing changed for anyone (checked as the owner, outside RLS)
    for (const tr of traders) expect(await count(o, "accounts", "user_id = $1 and name = 'hijack'", [tr.userId])).toBe(0);
  });
  it("an administrator reads no trader's trading rows; an unbound API session reads nothing", async () => {
    await asApi(tokAdmin, async (q) => { for (const t of ["user_decisions", "paper_orders", "paper_positions", "paper_fills", "trade_outcomes", "accounts", "user_capital_profiles"]) expect(await count(q, t, "user_id = any($1)", [traders.map((x) => x.userId)]), t).toBe(0); });
    await asApi(null, async (q) => { for (const t of CHAIN) { const r = await attempt(q, `select count(*)::int n from "${t}"`); expect(r.ok ? Number((await q.query(`select count(*)::int n from "${t}"`)).rows[0].n) : 0, t).toBe(0); } });
  });
});

describe("ten traders: sessions and suspension", () => {
  it("a deactivated trader's token stops binding; the nine others still bind and still see only their own rows", async () => {
    const victim = traders[N - 1] as (typeof traders)[number];
    await o.query("begin"); await o.query("select set_config('twins.privilege_door', 'open', true)");
    await o.query("update users set is_active = false where id = $1", [victim.userId]); await o.query("commit");
    try {
      await c.query("begin");
      try {
        await c.query(`set local session authorization ${APP}`);
        await expect(c.query("select twins_bind_session($1)", [victim.token])).rejects.toMatchObject({ code: "42501" });
      } finally { await c.query("rollback"); }
      for (const tr of traders.slice(0, N - 1)) await asApi(tr.token, async (q) => { expect(await count(q, "paper_positions", "user_id <> $1", [tr.userId])).toBe(0); expect(await count(q, "paper_positions", "user_id = $1", [tr.userId])).toBeGreaterThan(0); });
    } finally {
      await o.query("begin"); await o.query("select set_config('twins.privilege_door', 'open', true)");
      await o.query("update users set is_active = true where id = $1", [victim.userId]); await o.query("commit");
    }
  });
  it("a revoked or expired session never binds, even for an active trader", async () => {
    const tr = traders[0] as (typeof traders)[number];
    for (const tok of [await mintSessionToken(o, tr.userId, { revoked: true }), await mintSessionToken(o, tr.userId, { expired: true })]) {
      await c.query("begin");
      try { await c.query(`set local session authorization ${APP}`); await expect(c.query("select twins_bind_session($1)", [tok])).rejects.toMatchObject({ code: "42501" }); } finally { await c.query("rollback"); }
    }
  });
});

describe("ten traders: Access Codes, administrator ownership and administrator-only surfaces (26 Nov 2026)", () => {
  it("each administrator manages exactly their own five traders, never the other administrator's", async () => {
    for (const tr of traders) {
      expect(await managesTrader(db, tr.ownerAdmin, tr.userId)).toBe(true);
      expect(await managesTrader(db, tr.ownerAdmin === ADMIN_A ? ADMIN_B : ADMIN_A, tr.userId)).toBe(false);
    }
  });
  it("another administrator cannot rotate or revoke a trader's Access Code; nothing about that trader changes", async () => {
    const tr = traders[0] as (typeof traders)[number];
    expect((await rotateAccessCode(db, ADMIN_B, tr.userId, codeHash())).status).toBe("NOT_FOUND");
    expect((await revokeAccessCode(db, ADMIN_B, tr.userId, "not mine")).status).toBe("NOT_FOUND");
    expect(await binds(tr.token)).toBe(true);
    expect(Number((await o.query("select count(*)::int n from users where id = $1 and access_code_hash is not null", [tr.userId])).rows[0].n)).toBe(0);
  });
  it("rotating ONE trader's Access Code ends that trader's sessions only; the other nine still sign in; a revocation does the same", async () => {
    const [first, second] = [traders[1], traders[6]] as Array<(typeof traders)[number]>;
    expect((await rotateAccessCode(db, first.ownerAdmin, first.userId, codeHash())).status).toBe("ISSUED");
    expect(await binds(first.token)).toBe(false);
    for (const tr of traders.filter((x) => x.userId !== first.userId)) expect(await binds(tr.token), tr.userId).toBe(true);
    first.token = await mintSessionToken(o, first.userId); // a new sign-in
    expect((await revokeAccessCode(db, second.ownerAdmin, second.userId, "test")).status).toBe("NO_CODE"); // never issued one: nothing to revoke, sessions untouched
    expect(await binds(second.token)).toBe(true);
    expect((await revokeAccessCode(db, first.ownerAdmin, first.userId, "test")).status).toBe("REVOKED");
    expect(await binds(first.token)).toBe(false);
    for (const tr of traders.filter((x) => x.userId !== first.userId)) expect(await binds(tr.token), tr.userId).toBe(true);
  });
  it("a trader cannot use an administrator's Access Code door on another trader, even when bound as themselves", async () => {
    const [me, other] = [traders[2], traders[3]] as Array<(typeof traders)[number]>;
    const r = await asApi(me.token, async (q) => attempt(q, "select * from twins_access_code_rotate($1::uuid, $2::uuid, $3, null)", [me.userId, other.userId, codeHash()]));
    expect(r.ok ? r.rowCount : 0, "a trader rotated another trader's code").toBeLessThanOrEqual(1);
    expect(await binds(other.token), "the other trader's session survives").toBe(true);
    expect(Number((await o.query("select count(*)::int n from users where id = $1 and access_code_hash is not null", [other.userId])).rows[0].n)).toBe(0);
  });
  it("other users' sessions are not readable by a trader (refused, or no rows of anyone else)", async () => {
    for (const tr of [traders[0], traders[2], traders[4]] as Array<(typeof traders)[number]>) await asApi(tr.token, async (q) => { // trader 1's sessions were ended by the revocation above
      const sess = await attempt(q, "select count(*)::int n from user_sessions where user_id <> $1", [tr.userId]);
      if (sess.ok) expect(Number((await q.query("select count(*)::int n from user_sessions where user_id <> $1", [tr.userId])).rows[0].n)).toBe(0);
    });
  });
  // G-19 CLOSED by migration 0087 (26 Nov 2026, Phase 2): audit_events has row-level security; a bound trader reads only the rows they acted in. This test was `it.fails` while the gap existed.
  it("G-19: a trader bound through the API role reads no other user's audit rows", async () => {
    const tr = traders[0] as (typeof traders)[number];
    await asApi(tr.token, async (q) => {
      const audit = await attempt(q, "select count(*)::int n from audit_events where actor_id is distinct from $1", [tr.userId]);
      expect(audit.ok).toBe(true); // the read is allowed; it returns no other user's rows
      expect(Number((await q.query("select count(*)::int n from audit_events where actor_id is distinct from $1", [tr.userId])).rows[0].n)).toBe(0);
    });
  });
});
