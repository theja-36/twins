/**
 * Migration 0068 on REAL PostgreSQL, under a runtime role built from the actual role scripts (app + system): the alert read marker is owner-only, append-only and only moves forward.
 * The store is called through that role (never the owner connection, which bypasses row-level security), and the raw-SQL probes use the same role bound to one user at a time.
 */
import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getAlertReadMarker, recordAlertReadMarker } from "../../../packages/database/src/index";
import { requireTestDatabaseUrl } from "../targetConfig";
import { bindEveryTransaction } from "../support/boundSession";
import { dbAs, dropRoles, roleFromScripts } from "../support/rolePools";

const URL_ = requireTestDatabaseUrl(), ROLE = `ws5_rt_${process.pid}_${Math.random().toString(16).slice(2, 6)}`;
let owner: pg.Client, runtime: ReturnType<typeof dbAs>; const extra: pg.Client[] = [];
const A = randomUUID(), B = randomUUID();
beforeAll(async () => {
  owner = new pg.Client({ connectionString: URL_ }); await owner.connect();
  await roleFromScripts(owner, ROLE, ["app", "system"]);
  for (const id of [A, B]) await owner.query("insert into users (id, email, password_hash) values ($1, $2, 'x')", [id, `${id}@example.invalid`]);
  runtime = dbAs(ROLE, 2);
});
afterAll(async () => { await Promise.all(extra.map((c) => c.end().catch(() => undefined))); await runtime.pool.end().catch(() => undefined); await dropRoles(owner, [ROLE]); await owner.end().catch(() => undefined); });
/** A raw connection acting as the runtime role with every transaction bound to `userId` (null: nothing bound). */
async function as(userId: string | null): Promise<pg.Client> { const c = new pg.Client({ connectionString: URL_ }); await c.connect(); extra.push(c); await c.query(`set role ${ROLE}`); return bindEveryTransaction(c, userId); }
const T = (m: number): Date => new Date(Date.UTC(2026, 0, 5, 9, m, 0));

describe("alert read marker: store behaviour under the runtime role", () => {
  it("starts empty, records, moves forward only, and is the same answer on a repeat", async () => {
    expect(await getAlertReadMarker(runtime.db, A, "TRADER_ALERTS")).toBeNull();
    expect(await recordAlertReadMarker(runtime.db, A, { scope: "TRADER_ALERTS", seenThrough: T(30) })).toEqual({ status: "RECORDED", seenThrough: T(30) });
    expect(await recordAlertReadMarker(runtime.db, A, { scope: "TRADER_ALERTS", seenThrough: T(10) })).toEqual({ status: "UNCHANGED", seenThrough: T(30) }); // never backwards
    expect(await recordAlertReadMarker(runtime.db, A, { scope: "TRADER_ALERTS", seenThrough: T(30) })).toEqual({ status: "UNCHANGED", seenThrough: T(30) }); // a repeat adds nothing
    expect(await recordAlertReadMarker(runtime.db, A, { scope: "TRADER_ALERTS", seenThrough: T(45) })).toEqual({ status: "RECORDED", seenThrough: T(45) });
    expect(await getAlertReadMarker(runtime.db, A, "TRADER_ALERTS")).toEqual(T(45));
    expect(Number((await owner.query("select count(*)::int as n from user_alert_read_markers where user_id = $1", [A])).rows[0].n)).toBe(2); // two real moves, two rows: the history is kept
  });
  it("one user's marker is invisible to, and unwritable by, another", async () => {
    expect(await getAlertReadMarker(runtime.db, B, "TRADER_ALERTS")).toBeNull();
    const b = await as(B);
    expect((await b.query("select count(*)::int as n from user_alert_read_markers")).rows[0].n).toBe(0); // B sees none of A's rows, in counts as well
    await expect(b.query("insert into user_alert_read_markers (user_id, scope, seen_through) values ($1, 'TRADER_ALERTS', now() - interval '1 hour')", [A])).rejects.toThrow(/row-level security/);
    await recordAlertReadMarker(runtime.db, B, { scope: "TRADER_ALERTS", seenThrough: T(5) });
    expect(await getAlertReadMarker(runtime.db, A, "TRADER_ALERTS")).toEqual(T(45)); expect(await getAlertReadMarker(runtime.db, B, "TRADER_ALERTS")).toEqual(T(5));
  });
  it("with no user bound nothing is readable or writable (fail closed)", async () => {
    const nobody = await as(null);
    expect((await nobody.query("select count(*)::int as n from user_alert_read_markers")).rows[0].n).toBe(0);
    await expect(nobody.query("insert into user_alert_read_markers (user_id, scope, seen_through) values ($1, 'TRADER_ALERTS', now() - interval '1 hour')", [A])).rejects.toThrow(/row-level security/);
  });
});

describe("alert read marker: what the database itself refuses", () => {
  it("is append-only for every role, the owner included", async () => {
    const a = await as(A);
    await expect(a.query("update user_alert_read_markers set seen_through = now() - interval '2 hours' where user_id = $1", [A])).rejects.toThrow();
    await expect(a.query("delete from user_alert_read_markers where user_id = $1", [A])).rejects.toThrow();
    await expect(owner.query("update user_alert_read_markers set seen_through = now() - interval '2 hours' where user_id = $1", [A])).rejects.toThrow(/append-only/);
    await expect(owner.query("delete from user_alert_read_markers where user_id = $1", [A])).rejects.toThrow(/append-only/);
    await expect(owner.query("truncate user_alert_read_markers")).rejects.toThrow(/append-only/);
  });
  it("refuses an unknown scope, a time well in the future and an unknown user", async () => {
    const a = await as(A);
    await expect(a.query("insert into user_alert_read_markers (user_id, scope, seen_through) values ($1, 'ADMIN_ALERTS', now() - interval '1 hour')", [A])).rejects.toThrow(/scope_check/);
    await expect(a.query("insert into user_alert_read_markers (user_id, scope, seen_through) values ($1, 'TRADER_ALERTS', now() + interval '1 hour')", [A])).rejects.toThrow(/not_future_check/);
    await expect(owner.query("insert into user_alert_read_markers (user_id, scope, seen_through) values ($1, 'TRADER_ALERTS', now() - interval '1 hour')", [randomUUID()])).rejects.toThrow(/foreign key/);
  });
  it("forces row-level security and gives the runtime role SELECT and INSERT only", async () => {
    const t = (await owner.query("select relrowsecurity, relforcerowsecurity from pg_class where relname = 'user_alert_read_markers'")).rows[0];
    expect(t).toEqual({ relrowsecurity: true, relforcerowsecurity: true });
    const p = (await owner.query("select has_table_privilege($1, 'user_alert_read_markers', 'SELECT') as s, has_table_privilege($1, 'user_alert_read_markers', 'INSERT') as i, has_table_privilege($1, 'user_alert_read_markers', 'DELETE') as d, has_table_privilege($1, 'user_alert_read_markers', 'TRUNCATE') as t", [ROLE])).rows[0];
    expect(p).toMatchObject({ s: true, i: true, d: false, t: false });
  });
});
