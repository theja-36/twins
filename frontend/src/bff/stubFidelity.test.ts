/**
 * FE-34 (Phase C): stub fidelity. The browser suite runs against e2e/stubBackend.mjs, so a stub answer the real relay would refuse makes a browser test prove nothing. This test starts
 * the stub (a local child process on a loopback port; nothing leaves the machine), signs in as every seeded account, and asks it for EVERY relayed GET route of the allow-list
 * (relayedRoutes(), generated from the catalogue), with path ids harvested from the stub's own answers. Every 200 answer is parsed with the relay schema the BFF applies in production
 * (relaySchemaFor); a failure names the route, the account and the schema issue. It also parses the step 45 write answers and the hand-written SYNTHETIC fixtures with their write
 * and relay schemas. A route the stub never answers 200 is listed (it is not a failure here: the browser specs that need it would fail on their own), and a floor on the number of
 * routes checked stops the test from silently checking nothing.
 */
import { spawn, type ChildProcess } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { relayedRoutes } from "./allowlist";
import { RELAY_RESPONSE_SCHEMAS, relaySchemaFor } from "./schemas";
import { WRITE_RESPONSE_SCHEMAS } from "./schemas.approval";
import { AdminDataQualityRelay } from "./schemas.feedAnalytics";

const ROOT = process.cwd(), STUB_FILE = join(ROOT, "e2e/stubBackend.mjs");
const PORT = 47_000 + (process.pid % 2000), BASE = `http://127.0.0.1:${PORT}`;
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g;
/** Sample values for the routes whose query has a REQUIRED key (the allow-list refuses the route without it). */
const REQUIRED_QUERY: Readonly<Record<string, string>> = { accountId: "33333333-3333-4333-8333-333333333333" /* the stub traders' paper account */, key: "NSE:NIFTY:2031-01-08", limit: "50", q: "nifty", kind: "BAR", provider: "kite", underlying: "NIFTY", status: "OPEN", period: "30d", model: "deepseek/deepseek-v4-flash" };

let stub: ChildProcess | null = null, stubErr = "";
const json = async (r: Response): Promise<unknown> => { try { return await r.json(); } catch { return undefined; } };
async function call(path: string, token?: string, init: { method?: string; body?: unknown } = {}): Promise<{ status: number; body: unknown }> {
  let r: Response;
  try { r = await fetch(`${BASE}${path}`, { method: init.method ?? "GET", headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(init.body !== undefined ? { "content-type": "application/json" } : {}) }, ...(init.body !== undefined ? { body: JSON.stringify(init.body) } : {}) }); }
  catch (e) { throw new Error(`${init.method ?? "GET"} ${path}: the stub did not answer (${String(e)}); its stderr: ${stubErr.slice(-1500)}`); }
  return { status: r.status, body: await json(r) };
}
/** Every seeded account named in the stub source; a trader signs in with its three values (from the stub's test-only /__creds), an administrator with e-mail and password. */
async function signInAll(): Promise<Array<{ email: string; role: string; token: string }>> {
  const src = readFileSync(STUB_FILE, "utf8"), emails = [...new Set([...src.matchAll(/["`]([a-z0-9]+)@example\.test["`]/g)].map((m) => `${m[1]}@example.test`))];
  for (const m of src.matchAll(/\[(?:"[a-z0-9]+",\s*)+"[a-z0-9]+"\]\.entries\(\)\) USERS\[`\$\{e\}@example\.test`\]/g)) for (const e of m[0].matchAll(/"([a-z0-9]+)"/g)) emails.push(`${e[1]}@example.test`); // users created in a loop
  const out: Array<{ email: string; role: string; token: string }> = [];
  for (const email of [...new Set(emails)]) {
    const c = (await call(`/__creds?email=${encodeURIComponent(email)}`)).body as { role: string | null; adminId?: string; traderId?: string; accessCode?: string | null };
    if (!c?.role) continue;
    let token: string | undefined;
    if (c.role === "TRADER") { if (c.adminId && c.traderId && c.accessCode) token = ((await call("/auth/trader-login", undefined, { method: "POST", body: { adminId: c.adminId, traderId: c.traderId, accessCode: c.accessCode } })).body as { token?: string } | undefined)?.token; }
    else { const local = email.split("@")[0]; for (const pw of [`${local}-pass-123`, `${local}-pass-1234567`]) { token = ((await call("/auth/login", undefined, { method: "POST", body: { email, password: pw } })).body as { token?: string } | undefined)?.token; if (token) break; } }
    if (token) out.push({ email, role: c.role, token });
  }
  return out;
}
const issues = (schema: { safeParse(v: unknown): { success: boolean; error?: { issues: Array<{ path: PropertyKey[]; message: string }> } } }, v: unknown): string | null => {
  const r = schema.safeParse(v); return r.success ? null : (r.error?.issues ?? []).slice(0, 3).map((i) => `${i.path.map(String).join(".")}: ${i.message}`).join("; ");
};

beforeAll(async () => {
  stub = spawn(process.execPath, [STUB_FILE], { cwd: ROOT, env: { ...process.env, STUB_PORT: String(PORT) }, stdio: ["ignore", "pipe", "pipe"] });
  stub.stderr!.on("data", (d: Buffer) => { stubErr = (stubErr + d.toString()).slice(-20_000); });
  await new Promise<void>((resolve, reject) => {
    const t = setTimeout(() => reject(new Error("the stub did not start")), 15_000);
    stub!.stdout!.on("data", (d: Buffer) => { if (d.toString().includes("listening")) { clearTimeout(t); resolve(); } });
    stub!.on("exit", (code) => { clearTimeout(t); reject(new Error(`the stub exited (${code})`)); });
  });
}, 20_000);
afterAll(() => { stub?.kill(); stub = null; });

describe("FE-34: every stub answer the relay can serve parses with the relay's own schema", () => {
  it("every relayed GET route, for every seeded account, with ids harvested from the stub's answers", async () => {
    const users = await signInAll(); expect(users.length).toBeGreaterThanOrEqual(10);
    const routes = relayedRoutes().filter((e) => e.method === "GET"), failures: string[] = [], parsed = new Set<string>(), pool = new Set<string>(), byPrefix = new Map<string, Set<string>>();
    const okBy = new Map<string, Set<string>>(); const harvest = (path: string, body: unknown, who?: string) => { if (who) (okBy.get(path) ?? okBy.set(path, new Set()).get(path)!).add(who); const ids = JSON.stringify(body ?? null).match(UUID) ?? []; const set = byPrefix.get(path) ?? byPrefix.set(path, new Set()).get(path)!; for (const id of ids) { pool.add(id); set.add(id); } };
    const query = (e: (typeof routes)[number]): string | null => { const q = new URLSearchParams(); for (const k of e.query.required) { const v = REQUIRED_QUERY[k]; if (v === undefined) return null; q.set(k, v); } const s = q.toString(); return s ? `?${s}` : ""; };
    const check = (e: (typeof routes)[number], who: string, path: string, body: unknown) => { const why = issues(relaySchemaFor(e.id), body); if (why) failures.push(`${e.id} ${path} as ${who}: ${why}`); else parsed.add(e.id); };
    // 1. routes without a path id
    for (const e of routes.filter((x) => !x.path.includes(":"))) { const q = query(e); if (q === null) continue;
      for (const u of users) { const r = await call(`${e.path}${q}`, u.token); if (r.status === 200) { harvest(e.path, r.body, u.email); check(e, u.email, e.path, r.body); } } }
    // 2. routes with a path id: ids first from the answers of the route's own list (the path before the id), then from everything seen; stop at the first 200 per account
    for (const e of routes.filter((x) => x.path.includes(":"))) { const q = query(e); if (q === null) continue;
      let parent = e.path.slice(0, e.path.indexOf("/:")); while (parent.lastIndexOf("/") > 0 && ![...okBy.keys()].some((p) => p.startsWith(parent))) parent = parent.slice(0, parent.lastIndexOf("/")); // the nearest answered list
      const near = [...byPrefix.entries()].filter(([p]) => p.startsWith(parent)).flatMap(([, s]) => [...s]);
      // the accounts that could read the route's list are tried with up to 120 ids; when no account could, every account is tried with the 8 nearest ids only (keeps the run short)
      const readers = new Set([...okBy.entries()].filter(([p]) => p.startsWith(parent)).flatMap(([, s]) => [...s])), who = readers.size ? users.filter((u) => readers.has(u.email)) : users;
      const candidates = [...new Set([...near, ...pool])].slice(0, readers.size ? 120 : 8);
      for (const u of who) for (const id of candidates) { const path = e.path.replace(/:[A-Za-z]+/g, id), r = await call(`${path}${q}`, u.token); if (r.status === 200) { harvest(path, r.body, u.email); check(e, u.email, path, r.body); break; } } }
    const notServed = routes.filter((e) => !parsed.has(e.id) && !failures.some((f) => f.startsWith(`${e.id} `))).map((e) => e.id);
    console.info(`[FE-34] ${parsed.size} of ${routes.length} relayed GET routes answered and parsed (${users.length} accounts); never answered 200 by the stub: ${notServed.length} (${notServed.join(", ")})`);
    expect(failures).toEqual([]);
    expect(parsed.size).toBeGreaterThanOrEqual(Math.floor(routes.length * 0.6)); // a floor: the stub must keep answering most of the relayed routes
    for (const id of ["orders.list", "admin.quant.platform", "admin.dataQuality", "decisions.get", "counterfactuals.list"].filter((x) => routes.some((e) => e.id === x))) expect(parsed.has(id), id).toBe(true);
  }, 240_000);

  it("step 45 writes: a resting stop entry, its row in the orders list, its cancel, and the contract master dry run, apply and stored master parse with the write and relay schemas", async () => {
    await call("/__reset", undefined, { method: "POST" });
    const users = await signInAll(), trader = users.find((u) => u.email === "trader@example.test")!, admin = users.find((u) => u.email === "admin@example.test")!;
    const D = "00000000-0000-4000-8000-000000000512";
    expect((await call(`/decisions/${D}/approve`, trader.token, { method: "POST", body: { idempotencyKey: "fe34-approve-1" } })).status).toBe(200);
    // owner decision 2 Dec 2026: a stop entry without a limit is refused, relayed as the real route relays it (the failed check's name only), and creates nothing
    const noLimit = await call(`/decisions/${D}/execute`, trader.token, { method: "POST", body: { idempotencyKey: "fe34-exec-0003", stopPrice: "101.5" } });
    expect(noLimit).toEqual({ status: 422, body: { error: "RISK_BLOCKED", message: "paper execution was refused", reasons: ["stop_entry_within_plan"] } });
    expect((((await call("/execution/orders", trader.token)).body as { orders: Array<{ orderType: string }> }).orders).some((o) => o.orderType === "STOP" || o.orderType === "STOP_LIMIT")).toBe(false);
    const refused = await call(`/decisions/${D}/execute`, trader.token, { method: "POST", body: { idempotencyKey: "fe34-exec-0002", stopPrice: "1000", limitPrice: "1000.5" } });
    expect(refused).toEqual({ status: 422, body: { error: "RISK_BLOCKED", message: "paper execution was refused", reasons: ["stop_trigger_not_yet_reached"] } });
    const ex = await call(`/decisions/${D}/execute`, trader.token, { method: "POST", body: { idempotencyKey: "fe34-exec-0001", stopPrice: "101.5", limitPrice: "102.25" } });
    expect(ex.status).toBe(200); expect(issues(WRITE_RESPONSE_SCHEMAS["decisions.execute"], ex.body)).toBeNull();
    const orders = await call("/execution/orders", trader.token); expect(issues(relaySchemaFor("orders.list"), orders.body)).toBeNull();
    const resting = (orders.body as { orders: Array<{ id: string; orderType: string; stopPrice?: string }> }).orders.find((o) => o.orderType === "STOP_LIMIT"); expect(resting?.stopPrice).toBe("101.5");
    const cx = await call(`/execution/orders/${resting!.id}/cancel`, trader.token, { method: "POST", body: { reason: "fe34 cancel check" } }); expect(cx.status).toBe(200); expect(issues(WRITE_RESPONSE_SCHEMAS["orders.cancel"], cx.body)).toBeNull();
    const doc = { format: "twins-contract-master-import-v1", provider: "kite", dataDate: "2026-12-03", csv: "instrument_token\n1\n", retrievedAt: "2026-12-03T03:10:00.000Z" };
    const dry = await call("/admin/quant/platform", admin.token, { method: "POST", body: { kind: "CONTRACT_MASTER_DIFF", payload: doc } }); expect(issues(WRITE_RESPONSE_SCHEMAS["admin.quant.platformIngest"], dry.body)).toBeNull();
    const sha = (dry.body as { diff: { diffSha256: string } }).diff.diffSha256;
    expect((await call("/admin/quant/platform", admin.token, { method: "POST", body: { kind: "CONTRACT_MASTER", payload: { ...doc, expectedDiffSha256: "c".repeat(64) } } })).status).toBe(409); // only the diff on screen can be applied
    const applied = await call("/admin/quant/platform", admin.token, { method: "POST", body: { kind: "CONTRACT_MASTER", payload: { ...doc, expectedDiffSha256: sha } } }); expect(issues(WRITE_RESPONSE_SCHEMAS["admin.quant.platformIngest"], applied.body)).toBeNull();
    const again = await call("/admin/quant/platform", admin.token, { method: "POST", body: { kind: "CONTRACT_MASTER_DIFF", payload: doc } }); expect((again.body as { status: string }).status).toBe("EXISTS"); expect(issues(WRITE_RESPONSE_SCHEMAS["admin.quant.platformIngest"], again.body)).toBeNull();
    const platform = await call("/admin/quant/platform", admin.token); expect(issues(relaySchemaFor("admin.quant.platform"), platform.body)).toBeNull(); expect((platform.body as { contractMaster?: unknown }).contractMaster).toBeDefined();
    for (const st of ["NOT_AVAILABLE", "DIVERGENT"]) { await call(`/__stored-recon?state=${st}`, undefined, { method: "POST" }); const q = await call("/admin/data-quality", admin.token); expect(issues(AdminDataQualityRelay, q.body), st).toBeNull(); expect((q.body as { reconciliation: { stored?: { state: string } } }).reconciliation.stored?.state).toBe(st); }
    await call("/__reset", undefined, { method: "POST" });
  }, 60_000);
});

describe("FE-34: the hand-written SYNTHETIC fixtures parse with their schemas", () => {
  const read = (f: string) => JSON.parse(readFileSync(join(ROOT, "e2e/fixtures", f), "utf8")) as Record<string, unknown>;
  it("contractMaster.synthetic.json: the dry run and the apply with the write schema, the master inside the platform relay", () => {
    const cm = read("contractMaster.synthetic.json");
    expect(issues(WRITE_RESPONSE_SCHEMAS["admin.quant.platformIngest"], cm["dryRun"])).toBeNull();
    expect(issues(WRITE_RESPONSE_SCHEMAS["admin.quant.platformIngest"], cm["created"])).toBeNull();
    const platform = (read("r5b.data.sample.json")["platform"]) as Record<string, unknown>;
    expect(issues(RELAY_RESPONSE_SCHEMAS["admin.quant.platform"]!, { ...platform, contractMaster: cm["master"] })).toBeNull();
  });
  it("storedReconciliation.synthetic.json: both values inside the data-quality relay", () => {
    const sr = read("storedReconciliation.synthetic.json"), q = (read("feedAnalytics.sample.json")["quality"]) as { reconciliation: Record<string, unknown> };
    for (const k of ["NOT_AVAILABLE", "DIVERGENT"]) expect(issues(AdminDataQualityRelay, { ...q, reconciliation: { ...q.reconciliation, stored: sr[k] } }), k).toBeNull();
  });
});
