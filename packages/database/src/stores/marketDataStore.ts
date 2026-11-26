import { sql } from "drizzle-orm";
import type { Db } from "../client";
import { withUser } from "../withUser";

/**
 * R4: persistence for market-data verification checks (migration 0064) and the per-provider readiness FACTS the Integration Hub shows. Every call runs under `withUser`: row-level security binds it to
 * the authenticated user, and nothing here takes an owner from anywhere else. Readiness facts are DERIVED from rows the user already owns (test runs, integration events, checks); nothing is stored twice.
 */
type X = Pick<Db, "execute">;
const x = (tx: unknown): X => tx as X;
const rowsOf = (r: unknown): Array<Record<string, unknown>> => (Array.isArray(r) ? r : ((r as { rows?: unknown[] }).rows ?? [])) as Array<Record<string, unknown>>;
const iso = (v: unknown): string | null => (v === null || v === undefined ? null : new Date(v as string).toISOString());

export const MARKET_CHECK_VERDICTS = ["VALID", "STALE", "UNVERIFIED", "INVALID", "UNAVAILABLE", "AGREE", "CONFLICT", "NOT_COMPARABLE"] as const;
export type MarketCheckVerdict = (typeof MARKET_CHECK_VERDICTS)[number];
export interface MarketDataCheckInput { instrument: string; observationType: "QUOTE" | "CANDLE" | "OPTION_SNAPSHOT"; providers: string[]; verdict: MarketCheckVerdict; observations: unknown[]; issues: unknown[]; toleranceBps: number | null; differenceBps: string | null }
export interface MarketDataCheckRow extends MarketDataCheckInput { id: string; createdAt: string }
const checkOf = (r: Record<string, unknown>): MarketDataCheckRow => ({ id: r["id"] as string, instrument: r["instrument"] as string, observationType: r["observation_type"] as MarketDataCheckRow["observationType"], providers: (r["providers"] ?? []) as string[], verdict: r["verdict"] as MarketCheckVerdict, observations: (r["observations"] ?? []) as unknown[], issues: (r["issues"] ?? []) as unknown[], toleranceBps: (r["tolerance_bps"] ?? null) as number | null, differenceBps: r["difference_bps"] === null || r["difference_bps"] === undefined ? null : String(r["difference_bps"]), createdAt: iso(r["created_at"]) as string });

export async function recordMarketDataCheck(db: Pick<Db, "transaction">, userId: string, c: MarketDataCheckInput): Promise<MarketDataCheckRow> {
  return withUser(db, userId, async (tx) => {
    const r = rowsOf(await x(tx).execute(sql`insert into market_data_checks (user_id, instrument, observation_type, providers, verdict, observations, issues, tolerance_bps, difference_bps)
      values (${userId}::uuid, ${c.instrument}, ${c.observationType}, ${`{${c.providers.map((p) => `"${p.replace(/[^a-z0-9-]/g, "")}"`).join(",")}}`}::text[], ${c.verdict}, ${JSON.stringify(c.observations)}::jsonb, ${JSON.stringify(c.issues)}::jsonb, ${c.toleranceBps}, ${c.differenceBps}::numeric)
      returning id, instrument, observation_type, providers, verdict, observations, issues, tolerance_bps, difference_bps, created_at`))[0];
    if (!r) throw new Error("market data check was not recorded");
    return checkOf(r);
  });
}
export async function listMarketDataChecks(db: Pick<Db, "transaction">, userId: string, limit = 20): Promise<MarketDataCheckRow[]> {
  const n = Math.min(Math.max(Math.trunc(limit), 1), 100);
  return withUser(db, userId, async (tx) => rowsOf(await x(tx).execute(sql`select id, instrument, observation_type, providers, verdict, observations, issues, tolerance_bps, difference_bps, created_at from market_data_checks where user_id = ${userId}::uuid order by created_at desc, id limit ${n}`)).map(checkOf));
}

/** Per PROVIDER (across the user's own connections): when a connection test last PASSED, when a test last proved data was flowing, the provider-reported evidence of the latest passed test, and the latest verification verdict. */
export interface ProviderReadinessFacts { providerId: string; connections: number; lastSuccessfulTestAt: string | null; lastDataAt: string | null; lastEvidence: Record<string, string | number | boolean | null> | null; lastCheckAt: string | null; lastCheckVerdict: string | null }
export async function providerReadinessFacts(db: Pick<Db, "transaction">, userId: string): Promise<ProviderReadinessFacts[]> {
  return withUser(db, userId, async (tx) => {
    const rows = rowsOf(await x(tx).execute(sql`
      select i.provider_id,
             count(distinct i.id)::int as connections,
             (select max(t.created_at) from integration_test_runs t join integration_instances j on j.id = t.instance_id where j.provider_id = i.provider_id and t.user_id = ${userId}::uuid and t.ok) as last_ok,
             (select max(e.created_at) from integration_events e join integration_instances j on j.id = e.instance_id where j.provider_id = i.provider_id and e.user_id = ${userId}::uuid and e.kind = 'TEST_PASSED' and e.detail->>'receivingData' = 'true') as last_data,
             (select e.detail from integration_events e join integration_instances j on j.id = e.instance_id where j.provider_id = i.provider_id and e.user_id = ${userId}::uuid and e.kind = 'TEST_PASSED' order by e.created_at desc limit 1) as last_detail
        from integration_instances i where i.user_id = ${userId}::uuid group by i.provider_id order by i.provider_id`));
    const checks = rowsOf(await x(tx).execute(sql`select distinct on (p) p as provider_id, c.created_at, c.verdict from market_data_checks c, unnest(c.providers) as p where c.user_id = ${userId}::uuid order by p, c.created_at desc`));
    const byProvider = new Map(checks.map((c) => [c["provider_id"] as string, c]));
    return rows.map((r) => {
      const d = (r["last_detail"] ?? null) as Record<string, unknown> | null, ev: Record<string, string | number | boolean | null> = {};
      if (d) for (const [k, v] of Object.entries(d)) if (k.startsWith("ev_") && (typeof v === "string" || typeof v === "boolean" || v === null || (typeof v === "number" && Number.isInteger(v) && v >= 0))) ev[k.slice(3)] = v;
      const c = byProvider.get(r["provider_id"] as string);
      return { providerId: r["provider_id"] as string, connections: Number(r["connections"] ?? 0), lastSuccessfulTestAt: iso(r["last_ok"]), lastDataAt: iso(r["last_data"]), lastEvidence: d ? ev : null, lastCheckAt: c ? iso(c["created_at"]) : null, lastCheckVerdict: c ? (c["verdict"] as string) : null };
    });
  });
}
