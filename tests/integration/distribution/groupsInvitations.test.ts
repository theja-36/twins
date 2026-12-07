/**
 * D29 trader groups (migration 0072) and invitations (0072, reworked by 0074: D34/D35) against REAL PostgreSQL. SYNTHETIC users. Proves: only an active administrator creates groups, changes
 * membership and invites (audited); a group applies one policy to each member through the trader-policy door, all or nothing; a trader reads no group and no invitation; only the hash of an
 * invitation code is stored and the list never shows it; the retired D30 link doors create nothing. Registration itself (Trader ID, code, e-mail code, single redemption) is proven in
 * tests/integration/auth/onboarding.test.ts.
 */
import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { hashInvitationCode, newInvitationCode, normaliseOneTimeCode } from "../../../packages/auth/src/index";
import { createTraderGroup, issueInvitation, getOwnTraderPolicy, listInvitations, listTraderGroups, revokeInvitation, setGroupPolicy, setTraderGroupMember } from "../../../packages/database/src/index";
import { closeClients, db, newUser, ownerShared, session } from "../support/tradingPipeline";

afterAll(async () => { await closeClients(); });
const q = async (s: string, p: unknown[] = []) => (await (await ownerShared()).query(s, p)).rows as Array<Record<string, unknown>>;
const asUser = async (userId: string, s: string, p: unknown[] = []) => { const c = await session(userId); return (await c.query(s, p)).rows as Array<Record<string, unknown>>; };
async function newAdmin(): Promise<string> { const c = await ownerShared(), id = randomUUID(); await c.query("begin"); await c.query("select set_config('twins.privilege_door', 'open', true)"); await c.query("insert into users (id, email, password_hash, role) values ($1, $2, 'x', 'ADMIN')", [id, `${id}@example.invalid`]); await c.query("commit"); return id; }
async function newOwner(): Promise<string> { const id = await newAdmin(), c = await ownerShared(); await c.query("insert into platform_super_admins (user_id, granted_by) values ($1, 'test')", [id]); return id; }
/** D42 (migration 0075): each trader belongs to one administrator, as the approval door records it; the test inserts traders directly, so they are assigned here. */
async function own(adminId: string, ...traderIds: string[]): Promise<void> { const c = await ownerShared(); await c.query("begin"); await c.query("select set_config('twins.privilege_door', 'open', true)"); await c.query("update users set owner_admin_id = $1 where id = any($2::uuid[])", [adminId, traderIds]); await c.query("commit"); }
const POL = { signalsEnabled: true, sources: ["INDEPENDENT"], underlyings: null, maxRiskPct: "0.5", maxDailyLoss: null, maxLots: null, paperAllowed: true, note: "group policy" };

describe("trader groups (migration 0072)", () => {
  it("only an active administrator creates a group and changes its members (audited); a trader sees no group; one policy reaches every member", async () => {
    const admin = await newAdmin(), other = await newAdmin(), t1 = await newUser(), t2 = await newUser(), name = `Desk ${randomUUID().slice(0, 8)}`; await own(admin, t1.userId, t2.userId);
    expect(await createTraderGroup(db, t1.userId, name, null)).toBeNull(); // a trader cannot
    const g = await createTraderGroup(db, admin, name, "options desk"); expect(g).toMatch(/^[0-9a-f-]{36}$/);
    expect(await createTraderGroup(db, admin, name, null)).toBeNull(); // names are unique
    const og = await createTraderGroup(db, other, `${name} B`, null); expect(await setTraderGroupMember(db, other, og!, t1.userId, true)).toBe(false); // D42: another administrator's trader cannot join their group
    expect(await setTraderGroupMember(db, admin, g!, t1.userId, true)).toBe(true); expect(await setTraderGroupMember(db, admin, g!, t2.userId, true)).toBe(true);
    expect(await setTraderGroupMember(db, admin, g!, admin, true)).toBe(false); // only a trader can be a member
    expect(await setTraderGroupMember(db, t1.userId, g!, t2.userId, false)).toBe(false); // a trader cannot change membership
    expect((await listTraderGroups(db, admin)).find((x) => x.id === g)?.members.sort()).toEqual([t1.userId, t2.userId].sort());
    expect(await asUser(t1.userId, "select id from trader_groups where id = $1", [g])).toEqual([]); expect(await asUser(t1.userId, "select user_id from trader_group_members where group_id = $1", [g])).toEqual([]);
    const r = await setGroupPolicy(db, admin, g!, POL); expect(r?.applied.map((a) => a.userId).sort()).toEqual([t1.userId, t2.userId].sort());
    for (const t of [t1, t2]) expect(await getOwnTraderPolicy(db, t.userId)).toMatchObject({ version: 1, sources: ["INDEPENDENT"], maxRiskPct: 0.5, createdBy: admin });
    expect(await setTraderGroupMember(db, admin, g!, t2.userId, false)).toBe(true);
    expect((await q("select event_type from audit_events where entity_id = $1 order by created_at", [g])).map((x) => x["event_type"])).toEqual(["trader.group_created", "trader.group_member_added", "trader.group_member_added", "trader.group_member_removed"]);
    await expect(q("update trader_groups set name = 'x' where id = $1", [g])).rejects.toThrow(/append-only/);
  });
});

describe("invitations (0072, reworked by 0074, narrowed by 0075: only the platform owner's administrator authorizations remain)", () => {
  it("trader invitations are retired for everyone (D44); the platform owner authorizes an administrator e-mail; only its hash is stored and never listed; the retired doors create nothing; revoke rules and audit hold", async () => {
    const sup = await newOwner(), admin = await newAdmin(), t = await newUser(), email = `inv-${randomUUID().slice(0, 8)}@example.com`, exp = new Date(Date.now() + 7 * 86_400_000);
    const code = newInvitationCode(), codeHash = hashInvitationCode(normaliseOneTimeCode(code)!), fresh = () => hashInvitationCode(normaliseOneTimeCode(newInvitationCode())!);
    for (const who of [sup, admin, t.userId]) expect(await issueInvitation(db, who, { email: `tr-${randomUUID().slice(0, 6)}@example.com`, displayName: null, role: "TRADER", codeHash: fresh(), expiresAt: exp }), "D44: no trader invitation").toBeNull();
    expect(await issueInvitation(db, t.userId, { email, displayName: null, role: "ADMIN", codeHash, expiresAt: exp })).toBeNull(); // a trader cannot
    expect(await issueInvitation(db, admin, { email, displayName: null, role: "ADMIN", codeHash, expiresAt: exp })).toBeNull(); // nor an ordinary administrator
    const inv = await issueInvitation(db, sup, { email, displayName: "New Admin", role: "ADMIN", codeHash, expiresAt: exp }); expect(inv?.id).toMatch(/^[0-9a-f-]{36}$/); expect(inv?.traderId ?? null).toBeNull();
    expect(await issueInvitation(db, sup, { email, displayName: null, role: "ADMIN", codeHash: fresh(), expiresAt: exp })).toBeNull(); // one open authorization per e-mail
    expect(await issueInvitation(db, sup, { email: `${t.userId}@example.invalid`, displayName: null, role: "ADMIN", codeHash: fresh(), expiresAt: exp })).toBeNull(); // an account exists already
    expect(await issueInvitation(db, sup, { email: `long-${randomUUID().slice(0, 6)}@example.com`, displayName: null, role: "ADMIN", codeHash: fresh(), expiresAt: new Date(Date.now() + 32 * 86_400_000) })).toBeNull(); // far beyond 30 days: refused
    const clampedEmail = `clamp-${randomUUID().slice(0, 6)}@example.com`, clamped = await issueInvitation(db, sup, { email: clampedEmail, displayName: null, role: "ADMIN", codeHash: fresh(), expiresAt: new Date(Date.now() + 30 * 86_400_000 + 600_000) }); // a few minutes over (clock skew): accepted, stored as 30 days
    expect(clamped).not.toBeNull(); expect(Date.parse((await listInvitations(db, sup)).find((i) => i.id === clamped!.id)!.expiresAt) - Date.now()).toBeLessThanOrEqual(30 * 86_400_000 + 60_000);
    const listed = (await listInvitations(db, sup)).find((i) => i.id === inv!.id); expect(listed).toMatchObject({ email, status: "OPEN", displayName: "New Admin", role: "ADMIN", traderId: null, failedAttempts: 0 }); expect(JSON.stringify(listed)).not.toContain(codeHash);
    expect(await listInvitations(db, t.userId)).toEqual([]); expect(await asUser(sup, "select id from trader_invitations")).toEqual([]); // nobody reads the table directly, not even the platform owner
    // D35/D44: the D30 link doors and the invitation-code registration are retired: they answer nothing and create nothing
    expect((await q("select twins_invitation_create($1, $2, null, $3, now() + interval '1 day') as r", [sup, `x-${randomUUID().slice(0, 6)}@example.com`, "a".repeat(64)]))[0]?.["r"]).toBeNull();
    expect((await q("select twins_invitation_lookup($1) as r", [codeHash]))[0]?.["r"]).toBeNull();
    expect((await q("select twins_invitation_accept($1, 'scrypt$x', null) as r", [codeHash]))[0]?.["r"]).toBeNull();
    expect(await q("select * from twins_invitation_regenerate($1, $2, $3, now() + interval '1 day')", [sup, inv!.id, "b".repeat(64)])).toEqual([]);
    expect((await q("select count(*)::int as n from users where email = $1", [email]))[0]?.["n"]).toBe(0);
    // a revoked authorization
    const e2 = `inv-${randomUUID().slice(0, 8)}@example.com`, i2 = await issueInvitation(db, sup, { email: e2, displayName: null, role: "ADMIN", codeHash: fresh(), expiresAt: exp });
    expect(await revokeInvitation(db, t.userId, i2!.id)).toBe(false); expect(await revokeInvitation(db, admin, i2!.id)).toBe(false); expect(await revokeInvitation(db, sup, i2!.id)).toBe(true); expect(await revokeInvitation(db, sup, i2!.id)).toBe(false);
    const ev = (await q("select event_type from audit_events where entity_id = any($1::uuid[]) order by created_at", [[inv!.id, i2!.id]])).map((x) => x["event_type"]);
    expect(ev.filter((e) => /invitation_created$/.test(String(e)))).toHaveLength(2); expect(ev.at(-1)).toMatch(/invitation_revoked$/);
    await expect(q("delete from trader_invitations where id = $1", [inv!.id])).rejects.toThrow(/append-only/);
  });
});
