import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { alertLevels, exhaustedPct, hardLimitUsd, monthOf } from "../../../apps/api/src/ai/aiService";
import { createOpenRouterClient, GENERATION_ID } from "../../../apps/api/src/ai/openrouter";
import { AGENT_NAMES } from "../../../apps/api/src/ai/routing";
import { AGENTS } from "../../../apps/api/src/ai/agents";

/**
 * D50 "TWINS internal AI budget management": the pure parts. The database enforces the same rules (twins_ai_reserve_policy, migration 0078); their behaviour on real PostgreSQL through the real
 * routes is proven in tests/integration/auth/aiGovernance.test.ts ("D50: ..."), and the upgrade path in tests/integration/database/migrationUpgrade0078.test.ts.
 */
const KEY = `sk-or-v1-${randomBytes(20).toString("hex")}`, asF = (f: unknown) => f as typeof fetch;
const jr = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { "content-type": "application/json" } });
const P = { monthlyTotalUsd: 10, hardLimitPct: 100, overrideUsd: null as number | null, overrideMonth: null as string | null };

describe("the monthly hard limit (budget x hard % + this calendar month's override)", () => {
  const nov = new Date("2026-11-20T10:00:00Z"), dec = new Date("2026-12-01T00:00:00Z");
  it("is $10 by default; a lower hard % lowers it; it is USD with at most 8 decimals", () => {
    expect(hardLimitUsd(P, nov)).toBe(10); expect(hardLimitUsd({ ...P, hardLimitPct: 90 }, nov)).toBe(9); expect(hardLimitUsd({ ...P, monthlyTotalUsd: 0.0003, hardLimitPct: 33 }, nov)).toBe(0.000099);
  });
  it("adds an override ONLY in the calendar month (UTC) it was set for: it expires by itself at 00:00 UTC on the 1st", () => {
    const o = { ...P, overrideUsd: 2.5, overrideMonth: "2026-11-01" };
    expect(hardLimitUsd(o, nov)).toBe(12.5); expect(hardLimitUsd(o, dec)).toBe(10); expect(hardLimitUsd(o, new Date("2026-11-30T23:59:59Z"))).toBe(12.5);
    expect(hardLimitUsd({ ...o, overrideMonth: "2026-10-01" }, nov)).toBe(10);
  });
  it("months are UTC calendar months (an Indian evening on the 30th is already the next month only after 00:00 UTC)", () => {
    expect(monthOf(new Date("2026-11-30T23:59:59Z"))).toBe("2026-11-01"); expect(monthOf(new Date("2026-12-01T00:00:00Z"))).toBe("2026-12-01"); expect(monthOf(new Date("2026-12-01T03:30:00+05:30"))).toBe("2026-11-01");
  });
});

describe("thresholds and the share used", () => {
  it("the alert levels are the policy's warning and critical levels and 100 (the hard stop)", () => {
    expect(alertLevels({ warnPct: 70, criticalPct: 90 })).toEqual([70, 90, 100]); expect(alertLevels({ warnPct: 50, criticalPct: 80 })).toEqual([50, 80, 100]);
  });
  it("the share used is of the hard limit; less than a hundredth of a cent left counts as exhausted (no request fits)", () => {
    expect(exhaustedPct(10, 7)).toBeCloseTo(70, 9); expect(exhaustedPct(10, 9.2)).toBeCloseTo(92, 9); expect(exhaustedPct(10, 9.99995)).toBe(100); expect(exhaustedPct(0, 0)).toBe(100);
  });
});

describe("every requesting module is a known agent", () => {
  it("the ten TWINS agents, the AI workspace, the Integration Expert framework and internal server tasks are the thirteen seeded agent budgets of migration 0078", () => {
    const seeded = /INSERT INTO public\.ai_agent_budgets \(agent\) VALUES ([\s\S]*?);/.exec(readFileSync(join(process.cwd(), "packages/database/drizzle/0078_ai_internal_budget.sql"), "utf8"))![1]!;
    const ids = [...seeded.matchAll(/\('([a-z-]+)'\)/g)].map((m) => m[1]!).sort();
    expect(ids).toEqual([...Object.keys(AGENTS), "workspace", "integration-expert", "internal"].sort()); expect(Object.keys(AGENT_NAMES).sort()).toEqual(ids);
  });
});

describe("OpenRouter's actual cost (GET /generation) and cached tokens", () => {
  it("reads total_cost and native_tokens_cached for exactly the generation asked; the key travels only in the Authorization header", async () => {
    const calls: Array<{ url: string; auth: string | null }> = [];
    const c = createOpenRouterClient({ fetch: asF(async (u: string, init: RequestInit = {}) => { calls.push({ url: String(u), auth: (init.headers as Record<string, string>)["authorization"] ?? null }); return jr({ data: { id: "gen-123-abc", total_cost: 0.00042, native_tokens_cached: 7, tokens_prompt: 300, tokens_completion: 40, model: "deepseek/deepseek-v4-flash" } }); }) });
    expect(await c.generation(KEY, "gen-123-abc")).toEqual({ ok: true, value: { id: "gen-123-abc", totalCostUsd: 0.00042, cachedTokens: 7, promptTokens: 300, completionTokens: 40, model: "deepseek/deepseek-v4-flash" } });
    expect(calls).toEqual([{ url: "https://openrouter.ai/api/v1/generation?id=gen-123-abc", auth: `Bearer ${KEY}` }]); expect(calls[0]!.url).not.toContain(KEY);
  });
  it("a generation not published yet is MODEL_UNAVAILABLE (404: try later); an answer for another id or without a cost is malformed; a bad id is never sent", async () => {
    const c404 = createOpenRouterClient({ fetch: asF(async () => jr({ error: { code: 404, message: "not found" } }, 404)) }); expect(await c404.generation(KEY, "gen-1")).toMatchObject({ ok: false, failure: "MODEL_UNAVAILABLE", billed: "NO" });
    const other = createOpenRouterClient({ fetch: asF(async () => jr({ data: { id: "gen-OTHER", total_cost: 1 } })) }); expect(await other.generation(KEY, "gen-1")).toMatchObject({ ok: false, failure: "MALFORMED_RESPONSE" });
    const noCost = createOpenRouterClient({ fetch: asF(async () => jr({ data: { id: "gen-1", total_cost: "0.1" } })) }); expect(await noCost.generation(KEY, "gen-1")).toMatchObject({ ok: false, failure: "MALFORMED_RESPONSE" });
    let sent = 0; const never = createOpenRouterClient({ fetch: asF(async () => { sent++; return jr({}); }) });
    for (const bad of ["", "gen 1", "gen-1&id=x", "x".repeat(129), "../key"]) expect(await never.generation(KEY, bad)).toMatchObject({ ok: false, failure: "INVALID_INPUT" });
    expect(sent).toBe(0); expect(GENERATION_ID.test("gen-1734567890-AbCdEf")).toBe(true);
  });
});

describe("migration 0078: TWINS owns the AI budget (static checks; behaviour on real PostgreSQL in the integration suites)", () => {
  const st = readFileSync(join(process.cwd(), "packages/database/drizzle/0078_ai_internal_budget.sql"), "utf8").split("\n").filter((l) => !l.trimStart().startsWith("--")).join("\n");
  it("is the journal's entry directly after 0077 (Web Intelligence's 0079 follows it)", () => {
    const j = JSON.parse(readFileSync(join(process.cwd(), "packages/database/drizzle/meta/_journal.json"), "utf8")) as { entries: Array<{ idx: number; tag: string; when: number }> };
    const k = j.entries.findIndex((e) => e.tag === "0078_ai_internal_budget"), last = j.entries[k]!, prev = j.entries[k - 1]!; expect(j.entries[k + 1]?.tag).toBe("0079_web_intelligence"); expect(last).toMatchObject({ idx: 78, tag: "0078_ai_internal_budget" }); expect(prev.tag).toBe("0077_openrouter_ai_gateway"); expect(last.when).toBeGreaterThan(prev.when);
  });
  it("defaults: $10 a month, warning 70%, critical 90%, hard limit 100%, calendar month, USD; warn < critical < hard <= 100; the D49 provider-side columns are dropped; nothing is deleted", () => {
    for (const [col, v] of [["warn_pct", "70"], ["critical_pct", "90"], ["hard_limit_pct", "100"]]) expect(st, col).toMatch(new RegExp(`${col} smallint NOT NULL DEFAULT ${v}\\b`));
    expect(st).toMatch(/reset_period text NOT NULL DEFAULT 'CALENDAR_MONTH'/); expect(st).toMatch(/currency text NOT NULL DEFAULT 'USD'/);
    expect(st).toMatch(/warn_pct >= 1 AND warn_pct < critical_pct AND critical_pct < hard_limit_pct AND hard_limit_pct BETWEEN 10 AND 100/);
    expect([...st.matchAll(/DROP COLUMN (\w+)/g)].map((m) => m[1])).toEqual(["monthly_inference_usd", "fee_reserve_usd", "provider_key_limit_usd"]);
    expect(st).not.toMatch(/\bDELETE\s+FROM\b|\bTRUNCATE\b(?!\s+ON)|DROP\s+TABLE|DROP\s+ROLE|DROP\s+POLICY/i); expect(st).not.toMatch(/password_hash/);
  });
  it("the reservation checks pause, the agent, the month (budget x hard % + this month's override), week, day, task, agent cap, request ceiling and in-flight count, in that order, under the global lock", () => {
    const f = st.slice(st.indexOf("FUNCTION public.twins_ai_reserve_policy("), st.indexOf("$$;", st.indexOf("FUNCTION public.twins_ai_reserve_policy(")));
    const order = ["pg_advisory_xact_lock", "'PAUSED'", "'AGENT_UNKNOWN'", "'AGENT_DISABLED'", "'MONTHLY'", "'WEEKLY'", "'DAILY'", "'TASK'", "RETURN 'AGENT'", "'REQUEST'", "'CONCURRENCY'", "INSERT INTO public.ai_budget_reservations"].map((k) => f.indexOf(k));
    expect(order.every((x) => x > 0)).toBe(true); expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(f).toMatch(/pol\.monthly_total_usd \* pol\.hard_limit_pct \/ 100\.0/); expect(f).toMatch(/pol\.override_month = \(m0 AT TIME ZONE 'UTC'\)::date THEN pol\.override_usd/);
  });
  it("no bypass: the Stage 10.6 door is retired in place; reservations and the cost ledger are written only by the budget door; the history only by the policy's trigger; the guard keeps owner-only changes", () => {
    expect(st).toMatch(/FUNCTION public\.twins_ai_reserve\([^)]*\) RETURNS text LANGUAGE sql SECURITY DEFINER[^$]*\$\$\s*SELECT 'DENIED'::text;/);
    expect(st).toMatch(/CREATE TRIGGER ai_budget_reservations_door_only BEFORE INSERT ON public\.ai_budget_reservations/); expect(st).toMatch(/CREATE TRIGGER ai_cost_reconciliations_door_only BEFORE INSERT/);
    expect(st).toMatch(/IF pg_trigger_depth\(\) < 2 THEN RAISE EXCEPTION 'the AI budget history is written only by a policy change'/);
    expect(st).toMatch(/CREATE UNIQUE INDEX ai_usage_records_attempt_uniq ON public\.ai_usage_records \(run_id, route_role, model, attempt\) WHERE run_id IS NOT NULL/);
    expect(st).toMatch(/only the platform owner changes agent budgets/); expect(st).toMatch(/only the platform owner changes the AI budget policy/);
    for (const f of ["twins_ai_agent_budget_spend()", "twins_ai_monthly_history(integer)", "twins_ai_reconcile_candidates(integer)", "twins_ai_reconcile_actual(uuid, text, numeric, integer)"]) expect(st, f).toMatch(new RegExp(`ALTER FUNCTION public\\.${f.replace(/[()]/g, "\\$&")} OWNER TO twins_budget_door`));
  });
});
