import { sql } from "drizzle-orm";
import type { Db } from "../client";
import { withUser } from "../withUser";

/**
 * Persistence for the R5 QUANT RESEARCH domain (migration 0066). Every call runs under `withUser`: row-level security binds it to the authenticated (API) or named (worker) user, so no function
 * takes an owner from anywhere else and none can reach another user's private research. PLATFORM datasets are readable here and writable by no function in this file.
 * Rows are research records: nothing in this file writes an order, a fill, a position, a decision or an approval.
 */
type X = Pick<Db, "execute">;
type Tx = Pick<Db, "transaction">;
const x = (tx: unknown): X => tx as X;
const rowsOf = (r: unknown): Array<Record<string, unknown>> => (Array.isArray(r) ? r : ((r as { rows?: unknown[] }).rows ?? [])) as Array<Record<string, unknown>>;
const iso = (v: unknown): string | null => (v === null || v === undefined ? null : new Date(v as string).toISOString());
const NIL = "00000000-0000-0000-0000-000000000000";
/** A PostgreSQL array literal of values that are already validated to a safe alphabet (decimal strings, ISO times); `null` stays NULL. */
const arr = (xs: readonly (string | null)[]): string => `{${xs.map((v) => (v === null ? "NULL" : `"${v.replace(/[^0-9A-Za-z:.+\-TZ]/g, "")}"`)).join(",")}}`;

// ── datasets ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
export interface QuantDatasetRow { /** Phase 2 (0089) */ universeBasis: "SINGLE_SERIES" | "POINT_IN_TIME" | "CURRENT_CONSTITUENTS" | "UNSTATED"; universeNote: string | null; universeAsOf: string | null; id: string; visibility: "PRIVATE" | "PLATFORM"; mine: boolean; datasetKey: string; version: string; provider: string; provenance: "REAL" | "DELAYED" | "FIXTURE" | "SIMULATED"; licenceNote: string; retrievedAt: string | null; contentSha256: string; barCount: number; series: unknown[]; quality: "OK" | "WARNINGS"; createdAt: string }
const dsOf = (r: Record<string, unknown>, userId: string): QuantDatasetRow => ({ universeBasis: (r["universe_basis"] ?? "UNSTATED") as QuantDatasetRow["universeBasis"], universeNote: (r["universe_note"] ?? null) as string | null, universeAsOf: r["universe_as_of"] ? String(r["universe_as_of"] instanceof Date ? (r["universe_as_of"] as Date).toISOString().slice(0, 10) : r["universe_as_of"]).slice(0, 10) : null, id: r["id"] as string, visibility: r["visibility"] as QuantDatasetRow["visibility"], mine: r["user_id"] === userId, datasetKey: r["dataset_key"] as string, version: r["version"] as string, provider: r["provider"] as string, provenance: r["provenance"] as QuantDatasetRow["provenance"], licenceNote: r["licence_note"] as string, retrievedAt: iso(r["retrieved_at"]), contentSha256: r["content_sha256"] as string, barCount: Number(r["bar_count"]), series: (r["series"] ?? []) as unknown[], quality: r["quality"] as QuantDatasetRow["quality"], createdAt: iso(r["created_at"]) as string });
export interface QuantDatasetInsert { universe?: { basis: string; note: string | null; asOf: string | null }; datasetKey: string; version: string; provider: string; provenance: string; licenceNote: string; retrievedAt: string | null; contentSha256: string; barCount: number; quality: string; series: Array<{ descriptor: { instrument: string; intervalSeconds: number }; bars: Array<{ ts: string; open: string; high: string; low: string; close: string; volume: string | null; openInterest: string | null }> }> }
/** Stores one PRIVATE dataset version and all its bars in ONE transaction. The same key and version twice is refused (a version is immutable): `created: false` returns the existing row when the content is identical, and `conflict` when it differs. */
export async function insertQuantDataset(db: Tx, userId: string, d: QuantDatasetInsert, o: { /** R5: a PLATFORM dataset (owner = nobody, readable by every user). The DATABASE allows it only while the bound user is an active ADMIN. */ platform?: boolean } = {}): Promise<{ status: "CREATED" | "EXISTS" | "CONFLICT"; dataset: QuantDatasetRow | null }> {
  const platform = o.platform === true, owner = platform ? NIL : userId;
  return withUser(db, userId, async (tx) => {
    const ex = rowsOf(await x(tx).execute(sql`select * from quant_datasets where owner_key = ${owner}::uuid and dataset_key = ${d.datasetKey} and version = ${d.version}`))[0];
    if (ex) return ex["content_sha256"] === d.contentSha256 ? { status: "EXISTS" as const, dataset: dsOf(ex, userId) } : { status: "CONFLICT" as const, dataset: null };
    const r = rowsOf(await x(tx).execute(sql`insert into quant_datasets (universe_basis, universe_note, universe_as_of, visibility, user_id, dataset_key, version, provider, provenance, licence_note, retrieved_at, content_sha256, bar_count, series, quality)
      values (${d.universe?.basis ?? "UNSTATED"}, ${d.universe?.note ?? null}, ${d.universe?.asOf ?? null}::date, ${platform ? "PLATFORM" : "PRIVATE"}, ${platform ? null : userId}::uuid, ${d.datasetKey}, ${d.version}, ${d.provider}, ${d.provenance}, ${d.licenceNote}, ${d.retrievedAt}::timestamptz, ${d.contentSha256}, ${d.barCount}, ${JSON.stringify(d.series.map((s) => s.descriptor))}::jsonb, ${d.quality}) returning *`))[0] as Record<string, unknown>;
    for (const s of d.series) for (let i = 0; i < s.bars.length; i += 5000) {
      const c = s.bars.slice(i, i + 5000);
      await x(tx).execute(sql`insert into quant_bars (dataset_id, owner_key, instrument, interval_seconds, ts, open, high, low, close, volume, open_interest)
        select ${r["id"] as string}::uuid, ${owner}::uuid, ${s.descriptor.instrument}, ${s.descriptor.intervalSeconds}, t::timestamptz, o::numeric, h::numeric, l::numeric, c::numeric, v::numeric, oi::numeric
        from unnest(${arr(c.map((b) => b.ts))}::text[], ${arr(c.map((b) => b.open))}::text[], ${arr(c.map((b) => b.high))}::text[], ${arr(c.map((b) => b.low))}::text[], ${arr(c.map((b) => b.close))}::text[], ${arr(c.map((b) => b.volume))}::text[], ${arr(c.map((b) => b.openInterest))}::text[]) as u(t, o, h, l, c, v, oi)`);
    }
    return { status: "CREATED" as const, dataset: dsOf(r, userId) };
  });
}
export async function listQuantDatasets(db: Tx, userId: string): Promise<QuantDatasetRow[]> { return withUser(db, userId, async (tx) => rowsOf(await x(tx).execute(sql`select * from quant_datasets where bar_count > 0 and (user_id = ${userId}::uuid or user_id is null) order by created_at desc, id limit 200`)).map((r) => dsOf(r, userId))); }
export async function getQuantDataset(db: Tx, userId: string, id: string): Promise<QuantDatasetRow | null> { return withUser(db, userId, async (tx) => { const r = rowsOf(await x(tx).execute(sql`select * from quant_datasets where id = ${id}::uuid and (user_id = ${userId}::uuid or user_id is null)`))[0]; return r ? dsOf(r, userId) : null; }); }
export async function quantUsage(db: Tx, userId: string): Promise<{ datasets: number; bars: number; strategies: number; openRuns: number}> {
  return withUser(db, userId, async (tx) => { const r = rowsOf(await x(tx).execute(sql`select (select count(*) from quant_datasets where user_id = ${userId}::uuid)::int as d, (select coalesce(sum(bar_count), 0) from quant_datasets where user_id = ${userId}::uuid)::bigint as b, (select count(*) from quant_strategies where user_id = ${userId}::uuid)::int as s, (select count(*) from quant_backtest_runs where user_id = ${userId}::uuid and status in ('QUEUED', 'RUNNING'))::int as o`))[0] as Record<string, unknown>; return { datasets: Number(r["d"]), bars: Number(r["b"]), strategies: Number(r["s"]), openRuns: Number(r["o"]) }; });
}
export interface QuantBarRow { t: string; o: string; h: string; l: string; c: string; v: string | null }
/**
 * RA-07 (Phase 9 step 31): the DAILY bars of one instrument from the newest PLATFORM dataset (visibility PLATFORM, shared read-only) that has them, with that dataset's provenance, so the event
 * scenarios can say exactly what they were measured on. A dataset of market history (REAL or DELAYED) is preferred over a FIXTURE or SIMULATED one; the caller refuses the latter for any shock.
 * null when no platform dataset has daily bars of the instrument.
 */
export interface PlatformDailyBars { dataset: { id: string; datasetKey: string; version: string; provider: string; provenance: string }; bars: QuantBarRow[] }
export async function platformDailyBars(db: Tx, userId: string, instrument: string, limit = 5000): Promise<PlatformDailyBars | null> {
  return withUser(db, userId, async (tx) => {
    const d = rowsOf(await x(tx).execute(sql`select q.id, q.dataset_key, q.version, q.provider, q.provenance from quant_datasets q
      join lateral (select max(b.ts) as last, count(*) as n from quant_bars b where b.dataset_id = q.id and b.owner_key = ${NIL}::uuid and b.instrument = ${instrument} and b.interval_seconds = 86400) b on b.n > 0
     where q.visibility = 'PLATFORM' and q.owner_key = ${NIL}::uuid order by (q.provenance in ('REAL', 'DELAYED')) desc, b.last desc, b.n desc, q.id limit 1`))[0];
    if (!d) return null;
    const bars = rowsOf(await x(tx).execute(sql`select ts, open::text as o, high::text as h, low::text as l, close::text as c, volume::text as v from quant_bars where dataset_id = ${d["id"] as string}::uuid and owner_key = ${NIL}::uuid and instrument = ${instrument} and interval_seconds = 86400 order by ts desc limit ${limit}`))
      .map((r) => ({ t: iso(r["ts"]) as string, o: r["o"] as string, h: r["h"] as string, l: r["l"] as string, c: r["c"] as string, v: (r["v"] ?? null) as string | null })).reverse();
    return { dataset: { id: d["id"] as string, datasetKey: String(d["dataset_key"]), version: String(d["version"]), provider: String(d["provider"]), provenance: String(d["provenance"]) }, bars };
  });
}
/** Bars of one series inside [from, to], oldest first, at most `limit`. Prices come back as exact decimal text. */
export async function loadQuantBars(db: Tx, userId: string, o: { datasetId: string; instrument: string; intervalSeconds: number; from: string; to: string; limit: number }): Promise<QuantBarRow[]> {
  return withUser(db, userId, async (tx) => rowsOf(await x(tx).execute(sql`select ts, open::text as o, high::text as h, low::text as l, close::text as c, volume::text as v from quant_bars where dataset_id = ${o.datasetId}::uuid and owner_key in (${userId}::uuid, ${NIL}::uuid) and instrument = ${o.instrument} and interval_seconds = ${o.intervalSeconds} and ts >= ${o.from}::timestamptz and ts <= ${o.to}::timestamptz order by ts limit ${o.limit}`)).map((r) => ({ t: iso(r["ts"]) as string, o: r["o"] as string, h: r["h"] as string, l: r["l"] as string, c: r["c"] as string, v: (r["v"] ?? null) as string | null })));
}

// ── strategies ───────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
export interface QuantStrategyRow { id: string; name: string; category: string; hypothesis: string; state: string; currentVersion: number; createdAt: string; updatedAt: string }
export interface QuantStrategyVersionRow { id: string; strategyId: string; version: number; family: string; definition: Record<string, unknown>; definitionSha256: string; createdAt: string }
const stOf = (r: Record<string, unknown>): QuantStrategyRow => ({ id: r["id"] as string, name: r["name"] as string, category: r["category"] as string, hypothesis: r["hypothesis"] as string, state: r["state"] as string, currentVersion: Number(r["current_version"]), createdAt: iso(r["created_at"]) as string, updatedAt: iso(r["updated_at"]) as string });
const svOf = (r: Record<string, unknown>): QuantStrategyVersionRow => ({ id: r["id"] as string, strategyId: r["strategy_id"] as string, version: Number(r["version"]), family: r["family"] as string, definition: (r["definition"] ?? {}) as Record<string, unknown>, definitionSha256: r["definition_sha256"] as string, createdAt: iso(r["created_at"]) as string });
const actorOf = (userId: string): string => `user:${userId.slice(0, 8)}`;
export async function createQuantStrategy(db: Tx, userId: string, o: { name: string; category: string; hypothesis: string }): Promise<{ strategy: QuantStrategyRow; created: boolean }> {
  return withUser(db, userId, async (tx) => {
    const ex = rowsOf(await x(tx).execute(sql`select * from quant_strategies where user_id = ${userId}::uuid and name = ${o.name}`))[0]; if (ex) return { strategy: stOf(ex), created: false };
    const r = rowsOf(await x(tx).execute(sql`insert into quant_strategies (user_id, name, category, hypothesis) values (${userId}::uuid, ${o.name}, ${o.category}, ${o.hypothesis}) returning *`))[0] as Record<string, unknown>;
    await x(tx).execute(sql`insert into quant_strategy_events (strategy_id, user_id, from_state, to_state, reason, actor) values (${r["id"] as string}::uuid, ${userId}::uuid, null, 'RESEARCH', 'hypothesis recorded', ${actorOf(userId)})`);
    return { strategy: stOf(r), created: true };
  });
}
/** Adds an immutable version. The strategy returns to RESEARCH (evidence belongs to the exact version that produced it). An identical definition to the current version is not duplicated. */
export async function addQuantStrategyVersion(db: Tx, userId: string, strategyId: string, o: { family: string; definition: Record<string, unknown>; definitionSha256: string }): Promise<{ status: "CREATED" | "UNCHANGED" | "NOT_FOUND" | "RETIRED"; version: QuantStrategyVersionRow | null }> {
  return withUser(db, userId, async (tx) => {
    const s = rowsOf(await x(tx).execute(sql`select * from quant_strategies where id = ${strategyId}::uuid and user_id = ${userId}::uuid for update`))[0]; if (!s) return { status: "NOT_FOUND" as const, version: null };
    if (s["state"] === "RETIRED") return { status: "RETIRED" as const, version: null };
    const cur = rowsOf(await x(tx).execute(sql`select * from quant_strategy_versions where strategy_id = ${strategyId}::uuid and version = ${Number(s["current_version"])}`))[0];
    if (cur && cur["definition_sha256"] === o.definitionSha256) return { status: "UNCHANGED" as const, version: svOf(cur) };
    const next = Number(s["current_version"]) + 1;
    const v = rowsOf(await x(tx).execute(sql`insert into quant_strategy_versions (strategy_id, user_id, version, family, definition, definition_sha256) values (${strategyId}::uuid, ${userId}::uuid, ${next}, ${o.family}, ${JSON.stringify(o.definition)}::jsonb, ${o.definitionSha256}) returning *`))[0] as Record<string, unknown>;
    await x(tx).execute(sql`update quant_strategies set current_version = ${next}, state = 'RESEARCH' where id = ${strategyId}::uuid and user_id = ${userId}::uuid`);
    if (s["state"] !== "RESEARCH") await x(tx).execute(sql`insert into quant_strategy_events (strategy_id, user_id, from_state, to_state, reason, actor) values (${strategyId}::uuid, ${userId}::uuid, ${s["state"] as string}, 'RESEARCH', ${`version ${next} created: earlier evidence does not apply to it`}, 'system:versioning')`);
    return { status: "CREATED" as const, version: svOf(v) };
  });
}
export async function listQuantStrategies(db: Tx, userId: string): Promise<QuantStrategyRow[]> { return withUser(db, userId, async (tx) => rowsOf(await x(tx).execute(sql`select * from quant_strategies where user_id = ${userId}::uuid order by updated_at desc, id limit 200`)).map(stOf)); }
export interface QuantStrategyDetail { strategy: QuantStrategyRow; versions: QuantStrategyVersionRow[]; events: Array<{ at: string; from: string | null; to: string; reason: string; actor: string; validationReportId: string | null }>; reports: QuantValidationRow[] }
export async function getQuantStrategy(db: Tx, userId: string, id: string): Promise<QuantStrategyDetail | null> {
  return withUser(db, userId, async (tx) => {
    const s = rowsOf(await x(tx).execute(sql`select * from quant_strategies where id = ${id}::uuid and user_id = ${userId}::uuid`))[0]; if (!s) return null;
    const versions = rowsOf(await x(tx).execute(sql`select * from quant_strategy_versions where strategy_id = ${id}::uuid order by version desc limit 100`)).map(svOf);
    const events = rowsOf(await x(tx).execute(sql`select * from quant_strategy_events where strategy_id = ${id}::uuid order by created_at desc, id limit 100`)).map((r) => ({ at: iso(r["created_at"]) as string, from: (r["from_state"] ?? null) as string | null, to: r["to_state"] as string, reason: r["reason"] as string, actor: r["actor"] as string, validationReportId: (r["validation_report_id"] ?? null) as string | null }));
    const reports = rowsOf(await x(tx).execute(sql`select r.*, v.version as strategy_version from quant_validation_reports r join quant_strategy_versions v on v.id = r.strategy_version_id where v.strategy_id = ${id}::uuid order by r.created_at desc limit 50`)).map(vrOf);
    return { strategy: stOf(s), versions, events, reports };
  });
}
export async function getQuantStrategyVersion(db: Tx, userId: string, versionId: string): Promise<(QuantStrategyVersionRow & { strategyState: string; isCurrent: boolean }) | null> {
  return withUser(db, userId, async (tx) => { const r = rowsOf(await x(tx).execute(sql`select v.*, s.state as strategy_state, s.current_version from quant_strategy_versions v join quant_strategies s on s.id = v.strategy_id where v.id = ${versionId}::uuid and v.user_id = ${userId}::uuid`))[0]; return r ? { ...svOf(r), strategyState: r["strategy_state"] as string, isCurrent: Number(r["current_version"]) === Number(r["version"]) } : null; });
}
/** Moves a strategy along one lifecycle edge under the row lock. `check` sees the locked state and the facts and returns a refusal code or null. */
export async function transitionQuantStrategy(db: Tx, userId: string, id: string, o: { to: string; reason: string; actor: string; validationReportId?: string | null; check: (from: string, facts: { hasVersion: boolean; passReportForCurrentVersion: boolean }) => string | null }): Promise<{ ok: true; strategy: QuantStrategyRow } | { ok: false; reason: string }> {
  return withUser(db, userId, async (tx) => {
    const s = rowsOf(await x(tx).execute(sql`select * from quant_strategies where id = ${id}::uuid and user_id = ${userId}::uuid for update`))[0]; if (!s) return { ok: false as const, reason: "NOT_FOUND" };
    // evidence follows the exact DEFINITION: a PASS report of any version of this strategy whose definition hash equals the current version's (R5: this is what a rollback restores)
    const pass = rowsOf(await x(tx).execute(sql`select 1 from quant_validation_reports r join quant_strategy_versions v on v.id = r.strategy_version_id join quant_strategy_versions cur on cur.strategy_id = v.strategy_id and cur.version = ${Number(s["current_version"])} and cur.definition_sha256 = v.definition_sha256 where v.strategy_id = ${id}::uuid and r.verdict = 'PASS' limit 1`)).length > 0;
    const why = o.check(s["state"] as string, { hasVersion: Number(s["current_version"]) >= 1, passReportForCurrentVersion: pass }); if (why) return { ok: false as const, reason: why };
    const r = rowsOf(await x(tx).execute(sql`update quant_strategies set state = ${o.to} where id = ${id}::uuid and user_id = ${userId}::uuid returning *`))[0] as Record<string, unknown>;
    await x(tx).execute(sql`insert into quant_strategy_events (strategy_id, user_id, from_state, to_state, reason, validation_report_id, actor) values (${id}::uuid, ${userId}::uuid, ${s["state"] as string}, ${o.to}, ${o.reason}, ${o.validationReportId ?? null}::uuid, ${o.actor})`);
    return { ok: true as const, strategy: stOf(r) };
  });
}

/** For each rule family: the current-version strategies that use it, their state and their latest validation verdict. Used to show which opportunity-engine setups have historical evidence. */
export async function quantFamilyEvidence(db: Tx, userId: string): Promise<Array<{ family: string; strategyName: string; state: string; version: number; latestVerdict: string | null }>> {
  return withUser(db, userId, async (tx) => rowsOf(await x(tx).execute(sql`select v.family, s.name, s.state, v.version, (select r.verdict from quant_validation_reports r where r.strategy_version_id = v.id order by r.created_at desc, r.id limit 1) as verdict
    from quant_strategy_versions v join quant_strategies s on s.id = v.strategy_id and s.current_version = v.version where v.user_id = ${userId}::uuid order by v.family, s.name limit 500`)).map((r) => ({ family: r["family"] as string, strategyName: r["name"] as string, state: r["state"] as string, version: Number(r["version"]), latestVerdict: (r["verdict"] ?? null) as string | null })));
}

// ── configurations and runs ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
export interface QuantConfigRow { id: string; strategyVersionId: string; datasetId: string; name: string; spec: Record<string, unknown>; specSha256: string; createdAt: string }
export interface QuantRunRow { id: string; configId: string; status: "QUEUED" | "RUNNING" | "COMPLETED" | "FAILED" | "CANCELLED"; cancelRequested: boolean; progress: number; attempts: number; engineVersion: string | null; /** GR-10 (0092): the commit of the build that produced the result; null before 0092 or when the worker knew none */ codeCommit: string | null; errorCode: string | null; resultChecksum: string | null; summary: Record<string, unknown>; queuedAt: string; startedAt: string | null; completedAt: string | null }
const cfOf = (r: Record<string, unknown>): QuantConfigRow => ({ id: r["id"] as string, strategyVersionId: r["strategy_version_id"] as string, datasetId: r["dataset_id"] as string, name: r["name"] as string, spec: (r["spec"] ?? {}) as Record<string, unknown>, specSha256: r["spec_sha256"] as string, createdAt: iso(r["created_at"]) as string });
const rnOf = (r: Record<string, unknown>): QuantRunRow => ({ id: r["id"] as string, configId: r["config_id"] as string, status: r["status"] as QuantRunRow["status"], cancelRequested: r["cancel_requested"] === true, progress: Number(r["progress"]), attempts: Number(r["attempts"]), engineVersion: (r["engine_version"] ?? null) as string | null, codeCommit: (r["code_commit"] ?? null) as string | null, errorCode: (r["error_code"] ?? null) as string | null, resultChecksum: (r["result_checksum"] ?? null) as string | null, summary: (r["summary"] ?? {}) as Record<string, unknown>, queuedAt: iso(r["queued_at"]) as string, startedAt: iso(r["started_at"]), completedAt: iso(r["completed_at"]) });
export async function createQuantConfig(db: Tx, userId: string, o: { strategyVersionId: string; datasetId: string; name: string; spec: Record<string, unknown>; specSha256: string }): Promise<QuantConfigRow> {
  return withUser(db, userId, async (tx) => cfOf(rowsOf(await x(tx).execute(sql`insert into quant_backtest_configs (user_id, strategy_version_id, dataset_id, dataset_owner_key, name, spec, spec_sha256)
    select ${userId}::uuid, ${o.strategyVersionId}::uuid, d.id, d.owner_key, ${o.name}, ${JSON.stringify(o.spec)}::jsonb, ${o.specSha256} from quant_datasets d where d.id = ${o.datasetId}::uuid and (d.user_id = ${userId}::uuid or d.user_id is null) returning *`))[0] as Record<string, unknown>));
}
export async function getQuantConfig(db: Tx, userId: string, id: string): Promise<QuantConfigRow | null> { return withUser(db, userId, async (tx) => { const r = rowsOf(await x(tx).execute(sql`select * from quant_backtest_configs where id = ${id}::uuid and user_id = ${userId}::uuid`))[0]; return r ? cfOf(r) : null; }); }
export async function listQuantConfigs(db: Tx, userId: string): Promise<QuantConfigRow[]> { return withUser(db, userId, async (tx) => rowsOf(await x(tx).execute(sql`select * from quant_backtest_configs where user_id = ${userId}::uuid order by created_at desc, id limit 200`)).map(cfOf)); }
export async function enqueueQuantRun(db: Tx, userId: string, configId: string): Promise<QuantRunRow> { return withUser(db, userId, async (tx) => rnOf(rowsOf(await x(tx).execute(sql`insert into quant_backtest_runs (user_id, config_id) values (${userId}::uuid, ${configId}::uuid) returning *`))[0] as Record<string, unknown>)); }
export async function listQuantRuns(db: Tx, userId: string, limit = 50): Promise<Array<QuantRunRow & { configName: string; strategyVersionId: string; datasetId: string }>> {
  return withUser(db, userId, async (tx) => rowsOf(await x(tx).execute(sql`select r.*, c.name as config_name, c.strategy_version_id, c.dataset_id from quant_backtest_runs r join quant_backtest_configs c on c.id = r.config_id where r.user_id = ${userId}::uuid order by r.queued_at desc, r.id limit ${limit}`)).map((r) => ({ ...rnOf(r), configName: r["config_name"] as string, strategyVersionId: r["strategy_version_id"] as string, datasetId: r["dataset_id"] as string })));
}
/** GR-10: the other completed runs of the SAME configuration (same strategy version, dataset and canonical spec), newest first, and whether each produced the same result (checksum) as this run. */
export interface QuantRerun { runId: string; codeCommit: string | null; engineVersion: string | null; resultChecksum: string | null; completedAt: string | null; sameResult: boolean | null }
export async function getQuantRun(db: Tx, userId: string, id: string): Promise<{ run: QuantRunRow; config: QuantConfigRow; metrics: Record<string, unknown>; report: QuantValidationRow | null; reruns: QuantRerun[] } | null> {
  return withUser(db, userId, async (tx) => {
    const r = rowsOf(await x(tx).execute(sql`select * from quant_backtest_runs where id = ${id}::uuid and user_id = ${userId}::uuid`))[0]; if (!r) return null;
    const c = rowsOf(await x(tx).execute(sql`select * from quant_backtest_configs where id = ${r["config_id"] as string}::uuid`))[0] as Record<string, unknown>;
    const m = rowsOf(await x(tx).execute(sql`select scope, metrics from quant_backtest_metrics where run_id = ${id}::uuid order by scope`));
    const v = rowsOf(await x(tx).execute(sql`select r.*, sv.version as strategy_version from quant_validation_reports r join quant_strategy_versions sv on sv.id = r.strategy_version_id where r.run_id = ${id}::uuid order by r.created_at desc limit 1`))[0];
    const mine = (r["result_checksum"] ?? null) as string | null;
    // the SAME configuration = the same strategy version, dataset and canonical spec (each run is queued with its own configuration row)
    const others = rowsOf(await x(tx).execute(sql`select o.id, o.code_commit, o.engine_version, o.result_checksum, o.completed_at from quant_backtest_runs o join quant_backtest_configs oc on oc.id = o.config_id
      where o.user_id = ${userId}::uuid and o.id <> ${id}::uuid and o.status = 'COMPLETED' and oc.strategy_version_id = ${c["strategy_version_id"] as string}::uuid and oc.dataset_id = ${c["dataset_id"] as string}::uuid and oc.spec_sha256 = ${c["spec_sha256"] as string}
      order by o.completed_at desc, o.id limit 10`));
    const reruns: QuantRerun[] = others.map((q) => { const sum = (q["result_checksum"] ?? null) as string | null; return { runId: q["id"] as string, codeCommit: (q["code_commit"] ?? null) as string | null, engineVersion: (q["engine_version"] ?? null) as string | null, resultChecksum: sum, completedAt: q["completed_at"] ? iso(q["completed_at"]) : null, sameResult: mine && sum ? mine === sum : null }; });
    return { run: rnOf(r), config: cfOf(c), metrics: Object.fromEntries(m.map((q) => [q["scope"] as string, q["metrics"]])), report: v ? vrOf(v) : null, reruns };
  });
}
export interface QuantTradeRow { seq: number; segment: string; instrument: string; side: string; signalAt: string; entryAt: string; exitAt: string; entryPrice: string; exitPrice: string; quantity: string; exitReason: string; ambiguous: boolean; grossPnl: string; totalCosts: string; netPnl: string; detail: Record<string, unknown> }
export async function listQuantTrades(db: Tx, userId: string, runId: string, o: { afterSeq: number; limit: number }): Promise<QuantTradeRow[]> {
  return withUser(db, userId, async (tx) => rowsOf(await x(tx).execute(sql`select seq, segment, instrument, side, signal_at, entry_at, exit_at, entry_price::text as ep, exit_price::text as xp, quantity::text as q, exit_reason, ambiguous, gross_pnl::text as g, total_costs::text as tc, net_pnl::text as n, detail from quant_backtest_trades where run_id = ${runId}::uuid and user_id = ${userId}::uuid and seq > ${o.afterSeq} order by seq limit ${o.limit}`)).map((r) => ({ seq: Number(r["seq"]), segment: r["segment"] as string, instrument: r["instrument"] as string, side: r["side"] as string, signalAt: iso(r["signal_at"]) as string, entryAt: iso(r["entry_at"]) as string, exitAt: iso(r["exit_at"]) as string, entryPrice: r["ep"] as string, exitPrice: r["xp"] as string, quantity: r["q"] as string, exitReason: r["exit_reason"] as string, ambiguous: r["ambiguous"] === true, grossPnl: r["g"] as string, totalCosts: r["tc"] as string, netPnl: r["n"] as string, detail: (r["detail"] ?? {}) as Record<string, unknown> })));
}
/** The owner asks for a stop. A QUEUED run is cancelled at once; a RUNNING one is flagged and the worker stops it at its next check. A finished run is unchanged. */
export async function requestQuantRunCancel(db: Tx, userId: string, id: string): Promise<QuantRunRow | null> {
  return withUser(db, userId, async (tx) => {
    const r = rowsOf(await x(tx).execute(sql`select * from quant_backtest_runs where id = ${id}::uuid and user_id = ${userId}::uuid for update`))[0]; if (!r) return null;
    if (r["status"] === "QUEUED") return rnOf(rowsOf(await x(tx).execute(sql`update quant_backtest_runs set status = 'CANCELLED', cancel_requested = true, completed_at = now() where id = ${id}::uuid returning *`))[0] as Record<string, unknown>);
    if (r["status"] === "RUNNING") return rnOf(rowsOf(await x(tx).execute(sql`update quant_backtest_runs set cancel_requested = true where id = ${id}::uuid returning *`))[0] as Record<string, unknown>);
    return rnOf(r);
  });
}
/** Worker: take this user's oldest runnable run (QUEUED, or RUNNING whose lease expired: the process that held it died). More than `maxAttempts` starts fails the run instead of looping. */
export async function claimQuantRun(db: Tx, userId: string, o: { now: Date; leaseMs: number; maxAttempts: number; engineVersion: string; /** GR-10: the claiming build's commit (null: unknown) */ codeCommit?: string | null }): Promise<{ run: QuantRunRow; config: QuantConfigRow } | null> {
  return withUser(db, userId, async (tx) => {
    const r = rowsOf(await x(tx).execute(sql`select * from quant_backtest_runs where user_id = ${userId}::uuid and (status = 'QUEUED' or (status = 'RUNNING' and lease_until < ${o.now.toISOString()}::timestamptz)) order by queued_at, id limit 1 for update skip locked`))[0]; if (!r) return null;
    if (r["cancel_requested"] === true) { await x(tx).execute(sql`update quant_backtest_runs set status = 'CANCELLED', completed_at = ${o.now.toISOString()}::timestamptz, lease_until = null where id = ${r["id"] as string}::uuid`); return null; }
    if (Number(r["attempts"]) >= o.maxAttempts) { await x(tx).execute(sql`update quant_backtest_runs set status = 'FAILED', error_code = 'TOO_MANY_ATTEMPTS', completed_at = ${o.now.toISOString()}::timestamptz, lease_until = null where id = ${r["id"] as string}::uuid`); return null; }
    const u = rowsOf(await x(tx).execute(sql`update quant_backtest_runs set status = 'RUNNING', attempts = attempts + 1, progress = 0, started_at = coalesce(started_at, ${o.now.toISOString()}::timestamptz), lease_until = ${new Date(o.now.getTime() + o.leaseMs).toISOString()}::timestamptz, engine_version = ${o.engineVersion}, code_commit = ${o.codeCommit ?? null} where id = ${r["id"] as string}::uuid returning *`))[0] as Record<string, unknown>;
    const c = rowsOf(await x(tx).execute(sql`select * from quant_backtest_configs where id = ${u["config_id"] as string}::uuid`))[0] as Record<string, unknown>;
    return { run: rnOf(u), config: cfOf(c) };
  });
}
/** Worker heartbeat: extends the lease, records progress and reports whether the owner asked to stop. Returns null when the run is no longer this worker's (finished or re-claimed). */
export async function heartbeatQuantRun(db: Tx, userId: string, id: string, o: { now: Date; leaseMs: number; progress: number }): Promise<{ cancelRequested: boolean } | null> {
  return withUser(db, userId, async (tx) => { const r = rowsOf(await x(tx).execute(sql`update quant_backtest_runs set progress = ${Math.max(0, Math.min(99, Math.floor(o.progress)))}, lease_until = ${new Date(o.now.getTime() + o.leaseMs).toISOString()}::timestamptz where id = ${id}::uuid and user_id = ${userId}::uuid and status = 'RUNNING' returning cancel_requested`))[0]; return r ? { cancelRequested: r["cancel_requested"] === true } : null; });
}
export interface QuantRunSignalOutcome { signalId: string; sourceRef: string; outcome: string; reason: string | null; netPnl: string | null; evidence: Record<string, unknown> }
export interface QuantRunResult { /** R5: a SIGNAL_REPLAY run stores one outcome per signal in the same transaction as its trades */ signalOutcomes?: QuantRunSignalOutcome[]; engineVersion: string; checksum: string; summary: Record<string, unknown>; metrics: Record<string, unknown>; trades: Array<{ seq: number; segment: string; instrument: string; side: string; signalAt: string; entryAt: string; exitAt: string; entryPrice: string; exitPrice: string; quantity: number; exitReason: string; ambiguous: boolean; grossPnl: string; totalCosts: string; netPnl: string; detail: Record<string, unknown> }> }
/** Worker: stores the trades, the statistics and the COMPLETED status in ONE transaction, so a run is never half-recorded. A crash before this leaves the run RUNNING with an expiring lease: it is re-run from the start. */
export async function completeQuantRun(db: Tx, userId: string, id: string, res: QuantRunResult, now: Date): Promise<boolean> {
  return withUser(db, userId, async (tx) => {
    const r = rowsOf(await x(tx).execute(sql`select status from quant_backtest_runs where id = ${id}::uuid and user_id = ${userId}::uuid for update`))[0]; if (!r || r["status"] !== "RUNNING") return false;
    for (let i = 0; i < res.trades.length; i += 500) { const c = res.trades.slice(i, i + 500);
      await x(tx).execute(sql`insert into quant_backtest_trades (run_id, user_id, seq, segment, instrument, side, signal_at, entry_at, exit_at, entry_price, exit_price, quantity, exit_reason, ambiguous, gross_pnl, total_costs, net_pnl, detail)
        select ${id}::uuid, ${userId}::uuid, (j->>'seq')::int, j->>'segment', j->>'instrument', j->>'side', (j->>'signalAt')::timestamptz, (j->>'entryAt')::timestamptz, (j->>'exitAt')::timestamptz, (j->>'entryPrice')::numeric, (j->>'exitPrice')::numeric, (j->>'quantity')::numeric, j->>'exitReason', (j->>'ambiguous')::boolean, (j->>'grossPnl')::numeric, (j->>'totalCosts')::numeric, (j->>'netPnl')::numeric, j->'detail'
        from jsonb_array_elements(${JSON.stringify(c)}::jsonb) as j`); }
    for (let i = 0; i < (res.signalOutcomes?.length ?? 0); i += 500) { const c = (res.signalOutcomes as QuantRunSignalOutcome[]).slice(i, i + 500);
      await x(tx).execute(sql`insert into quant_signal_outcomes (run_id, user_id, signal_id, source_ref, outcome, reason, net_pnl, evidence) select ${id}::uuid, ${userId}::uuid, (j->>'signalId')::uuid, j->>'sourceRef', j->>'outcome', j->>'reason', (j->>'netPnl')::numeric, j->'evidence' from jsonb_array_elements(${JSON.stringify(c)}::jsonb) as j`); }
    for (const [scope, m] of Object.entries(res.metrics)) await x(tx).execute(sql`insert into quant_backtest_metrics (run_id, user_id, scope, metrics) values (${id}::uuid, ${userId}::uuid, ${scope}, ${JSON.stringify(m)}::jsonb)`);
    await x(tx).execute(sql`update quant_backtest_runs set status = 'COMPLETED', progress = 100, result_checksum = ${res.checksum}, summary = ${JSON.stringify(res.summary)}::jsonb, engine_version = ${res.engineVersion}, completed_at = ${now.toISOString()}::timestamptz, lease_until = null where id = ${id}::uuid`);
    return true;
  });
}
export async function finishQuantRunWithout(db: Tx, userId: string, id: string, o: { status: "FAILED" | "CANCELLED"; errorCode: string | null; now: Date }): Promise<void> {
  await withUser(db, userId, async (tx) => { await x(tx).execute(sql`update quant_backtest_runs set status = ${o.status}, error_code = ${o.errorCode}, completed_at = ${o.now.toISOString()}::timestamptz, lease_until = null where id = ${id}::uuid and user_id = ${userId}::uuid and status = 'RUNNING'`); });
}
export async function hasOpenQuantRuns(db: Tx, userId: string): Promise<boolean> { return withUser(db, userId, async (tx) => rowsOf(await x(tx).execute(sql`select 1 from quant_backtest_runs where user_id = ${userId}::uuid and status in ('QUEUED', 'RUNNING') limit 1`)).length > 0); }

// ── validation reports ───────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
export interface QuantValidationRow { id: string; strategyVersionId: string; strategyVersion: number | null; runId: string; policyVersion: string; verdict: "PASS" | "FAIL" | "INSUFFICIENT_EVIDENCE"; criteria: unknown[]; createdAt: string }
function vrOf(r: Record<string, unknown>): QuantValidationRow { return { id: r["id"] as string, strategyVersionId: r["strategy_version_id"] as string, strategyVersion: r["strategy_version"] === undefined ? null : Number(r["strategy_version"]), runId: r["run_id"] as string, policyVersion: r["policy_version"] as string, verdict: r["verdict"] as QuantValidationRow["verdict"], criteria: (r["criteria"] ?? []) as unknown[], createdAt: iso(r["created_at"]) as string }; }
/** One report per run and policy version: a repeat returns the stored one. */
export async function insertQuantValidation(db: Tx, userId: string, o: { strategyVersionId: string; runId: string; policyVersion: string; verdict: string; criteria: unknown[] }): Promise<QuantValidationRow> {
  return withUser(db, userId, async (tx) => {
    const ex = rowsOf(await x(tx).execute(sql`select * from quant_validation_reports where run_id = ${o.runId}::uuid and policy_version = ${o.policyVersion}`))[0]; if (ex) return vrOf(ex);
    return vrOf(rowsOf(await x(tx).execute(sql`insert into quant_validation_reports (user_id, strategy_version_id, run_id, policy_version, verdict, criteria) values (${userId}::uuid, ${o.strategyVersionId}::uuid, ${o.runId}::uuid, ${o.policyVersion}, ${o.verdict}, ${JSON.stringify(o.criteria)}::jsonb) returning *`))[0] as Record<string, unknown>);
  });
}
