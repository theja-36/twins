import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Migration 0077 (D49, OpenRouter central AI infrastructure). Static checks of the SQL; its behaviour under the real roles is proven in tests/integration/auth/aiGovernance.test.ts and its upgrade
 * path on a populated database in tests/integration/database/migrationUpgrade0077.test.ts.
 */
const DIR = join(process.cwd(), "packages/database/drizzle");
const sqlText = readFileSync(join(DIR, "0077_openrouter_ai_gateway.sql"), "utf8"), st = sqlText.split("\n").filter((l) => !l.trimStart().startsWith("--")).join("\n");
const fn = (name: string): string => { const i = st.indexOf(`FUNCTION public.${name}(`); expect(i, name).toBeGreaterThan(-1); return st.slice(i, st.indexOf("$$;", i)); };

describe("migration 0077: the OpenRouter AI gateway, budget policy and analytics doors", () => {
  it("is additive: nothing is dropped except the task check it widens; no row is deleted; existing tables are only extended", () => {
    expect(st).not.toMatch(/DROP\s+(TABLE|COLUMN|FUNCTION|POLICY|TRIGGER|INDEX|ROLE)/i); expect(st).not.toMatch(/\bDELETE\s+FROM\b|\bTRUNCATE\b(?!\s+ON)/i);
    expect([...st.matchAll(/DROP CONSTRAINT (\w+)/g)].map((m) => m[1])).toEqual(["ai_task_routes_task_check"]);
    expect([...st.matchAll(/CREATE TABLE public\.(\w+)/g)].map((m) => m[1])).toEqual(["ai_budget_policy", "ai_gateway_state"]);
    expect(st).not.toMatch(/password_hash/); // the R2 credential sweep: no definer function may mention it
  });
  it("seeds the directive's initial policy exactly: $10 total = $9 inference + $1 fee/tax reserve, $2.25 a week, $0.30 a day, $0.02 per request, $0.05 complex, $9 provider key limit", () => {
    for (const [col, v] of [["monthly_total_usd", "10"], ["monthly_inference_usd", "9"], ["fee_reserve_usd", "1"], ["weekly_target_usd", "2.25"], ["daily_target_usd", "0.30"], ["default_request_usd", "0.02"], ["complex_request_usd", "0.05"], ["provider_key_limit_usd", "9"]] as const)
      expect(st, col).toMatch(new RegExp(`${col} numeric\\(10, 4\\) NOT NULL DEFAULT ${v.replace(".", "\\.")}\\b`));
    expect(st).toMatch(/data_collection_deny boolean NOT NULL DEFAULT true/); expect(st).toMatch(/monthly_inference_usd \+ fee_reserve_usd <= monthly_total_usd/); expect(st).toMatch(/INSERT INTO public\.ai_budget_policy \(id\) VALUES \(1\)/);
  });
  it("gives the nine directive agents allowances that add up to the $9 inference ceiling; routes stay disabled and without models (ids are discovered, never assumed)", () => {
    const m = /UPDATE public\.ai_task_routes SET monthly_budget_usd = CASE task([\s\S]*?) ELSE 0\.25 END/.exec(st)!; const pairs = [...m[1]!.matchAll(/WHEN '([A-Z_]+)' THEN ([0-9.]+)/g)].map((x) => [x[1]!, Number(x[2])] as const);
    const directive = ["TELEGRAM_EXTRACTION", "SIGNAL_CLASSIFICATION", "NEWS_CLASSIFICATION", "SENTIMENT", "RESEARCH_SUMMARY", "CHALLENGER_EXPLANATION", "OPTIONS_EXPLANATION", "LEARNING_EXPLANATION", "GENERAL_ASSISTANT"];
    expect(Math.round(pairs.filter(([t]) => directive.includes(t)).reduce((a, [, v]) => a + v, 0) * 100) / 100).toBe(9);
    expect(st).not.toMatch(/primary_model\s*=\s*'/); expect(st).not.toMatch(/deepseek|qwen|gemini/i);
    expect(st).toMatch(/INSERT INTO public\.ai_task_routes \(task\) VALUES \('TELEGRAM_EXTRACTION'\), \('SIGNAL_CLASSIFICATION'\), \('NEWS_SUMMARY'\), \('CHALLENGER_EXPLANATION'\), \('OPTIONS_EXPLANATION'\), \('LEARNING_EXPLANATION'\);/);
  });
  it("the reservation reads every limit from the policy row and the run's own route, under the global budget lock, in the directive's order", () => {
    const f = fn("twins_ai_reserve_policy");
    expect(f).toMatch(/SECURITY DEFINER SET search_path = pg_catalog, pg_temp/); expect(f).toMatch(/pg_advisory_xact_lock\(hashtext\('twins_ai_platform_budget'\)\)/);
    const order = ["'MONTHLY'", "'WEEKLY'", "'DAILY'", "'AGENT'", "'REQUEST'", "'CONCURRENCY'"].map((k) => f.indexOf(`RETURN ${k}`)); expect(order.every((x) => x > 0)).toBe(true); expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(f).toMatch(/SELECT r\.task INTO t FROM public\.ai_task_runs r WHERE r\.id = p_run AND r\.user_id = uid AND r\.status = 'RUNNING'/); // the agent is the run's, never a parameter
    expect(f).not.toMatch(/p_(monthly|daily|weekly|limit)/); // no limit is passed in by the application
  });
  it("least privilege: a new NOLOGIN, NOBYPASSRLS door role owns only the gateway door; every new definer function has a fixed search_path, is revoked from PUBLIC and owned by a door role", () => {
    expect(st).toMatch(/CREATE ROLE twins_ai_gateway_door NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS NOINHERIT/);
    for (const [f, owner] of [["twins_ai_reserve_policy(uuid, numeric, numeric)", "twins_budget_door"], ["twins_ai_spend_summary()", "twins_budget_door"], ["twins_ai_agent_spend()", "twins_budget_door"], ["twins_ai_usage_analytics(timestamptz, timestamptz, text, text)", "twins_usage_reader"], ["twins_ai_recent_requests(integer, boolean)", "twins_usage_reader"], ["twins_ai_gateway()", "twins_ai_gateway_door"]] as const) {
      expect(st, f).toContain(`ALTER FUNCTION public.${f} OWNER TO ${owner};`); expect(fn(f.slice(0, f.indexOf("(")))).toMatch(/SECURITY DEFINER SET search_path = pg_catalog, pg_temp/);
    }
    expect(st).toMatch(/REVOKE ALL ON FUNCTION public\.twins_ai_reserve_policy\(uuid, numeric, numeric\), public\.twins_ai_spend_summary\(\), public\.twins_ai_agent_spend\(\), public\.twins_ai_usage_analytics\(timestamptz, timestamptz, text, text\), public\.twins_ai_recent_requests\(integer, boolean\), public\.twins_ai_gateway\(\) FROM PUBLIC;/);
    expect(st).toMatch(/CREATE POLICY integration_instances_ai_gateway_door ON public\.integration_instances FOR SELECT TO twins_ai_gateway_door USING \(provider_id = 'openrouter' AND disconnected_at IS NULL AND public\.twins_is_super_admin\(user_id\)\)/);
    expect(st).toMatch(/GRANT SELECT \(instance_id, user_id, version, key_id, envelope, status\) ON public\.integration_credentials TO twins_ai_gateway_door/); // columns, not the table
    for (const f of ["twins_ai_spend_summary", "twins_ai_agent_spend", "twins_ai_usage_analytics", "twins_ai_recent_requests", "twins_ai_gateway"]) expect(fn(f), f).toMatch(/u\.role = 'ADMIN' AND u\.is_active|x\.role = 'ADMIN' AND x\.is_active/);
    expect(fn("twins_ai_recent_requests")).not.toMatch(/(?<!bound_)user_id/); expect(fn("twins_ai_usage_analytics")).not.toMatch(/u\.user_id/); // aggregates and history never reveal who asked
  });
  it("the guard keeps 0063's rules and adds: platform owner for approval, prices, routing and the budget; the singletons are never inserted again, deleted or truncated", () => {
    const g = fn("twins_ai_guard");
    expect(g).toMatch(/own := public\.twins_is_super_admin\(public\.twins_bound_user_id\(\)\)/); expect(g).toMatch(/only the platform owner approves or disables a model/); expect(g).toMatch(/only the platform owner changes task routing/); expect(g).toMatch(/only the platform owner changes the AI budget policy/);
    expect(g).toMatch(/NEW\.version := OLD\.version \+ 1/); expect(g).toMatch(/a reconciled amount needs an administrator decision on record/); expect(g).toMatch(/OR NEW\.task IS DISTINCT FROM OLD\.task/);
    for (const t of ["ai_budget_policy", "ai_gateway_state"]) { expect(st).toContain(`CREATE TRIGGER ${t}_guard BEFORE INSERT OR UPDATE OR DELETE ON public.${t}`); expect(st).toContain(`CREATE TRIGGER ${t}_no_truncate BEFORE TRUNCATE ON public.${t}`); }
  });
  it("is the journal's entry directly after 0076 (D50's 0078 follows it)", () => {
    const j = JSON.parse(readFileSync(join(DIR, "meta/_journal.json"), "utf8")) as { entries: Array<{ idx: number; tag: string; when: number }> };
    const at = j.entries.findIndex((e) => e.tag === "0077_openrouter_ai_gateway"), me = j.entries[at]!, prev = j.entries[at - 1]!;
    expect(me).toMatchObject({ idx: 77 }); expect(prev.tag).toBe("0076_unverified_requests_never_lock"); expect(me.when).toBeGreaterThan(prev.when);
  });
});
