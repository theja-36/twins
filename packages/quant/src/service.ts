/**
 * The QUANT RESEARCH service: validation, quotas and the lifecycle around the pure engine. The user id always comes from the caller's verified session (API) or from the worker's own enumeration;
 * nothing here reads an owner from input. A backtest is QUEUED by the API and RUN by the worker; this file never executes one inside a request.
 * Research only: there is no code path from here to an order, a fill, a position, a decision or an approval.
 */
import { sql } from "drizzle-orm";
import { getQuantSignalSet, listQuantInstruments, loadQuantOriginalSignals, quantFamilyEvidence, addQuantStrategyVersion, claimQuantRun, completeQuantRun, createQuantConfig, createQuantStrategy, enqueueQuantRun, finishQuantRunWithout, getQuantDataset, getQuantStrategyVersion, hasOpenQuantRuns, heartbeatQuantRun, insertQuantDataset, insertQuantValidation, loadQuantBars, quantUsage, transitionQuantStrategy,
  latestManagementPolicy, listQuantSignalReviews, listQuantSignalsNeedingReview, type Db, type QuantConfigRow, type QuantDatasetRow, type QuantRunRow, type QuantStrategyRow, type QuantStrategyVersionRow, type QuantValidationRow } from "@twins/database";
import { feeProblem, isDec, dec, type FeeSchedule } from "@twins/planning";
import { DATASET_LIMITS, prepareDataset } from "./dataset";
import { masterCheck } from "./intake";
import { REPLAY_FAMILY, REPLAY_PARAMS, REPLAY_VERSION, comparePolicies, replaySignals, resolveReplayParams, type ReplaySignal } from "./replay";
import { applyReviews, type ReviewSummary } from "./review";
import type { FollowUpRecord, OriginalRecord, SignalState } from "./signals";
import { STRATEGY_STATES, stateAfterVerdict, transitionProblem, type StrategyState } from "./lifecycle";
import { RULES, resolveParams, ruleFor } from "./rules";
import { parseRegimeRule, ruleOfDefinition, type RegimeRule } from "./regimeRules";
import { runBacktest } from "./run";
import { ENGINE_VERSION, INTERVALS, QuantError, canonicalJson, prepareSeries, sha256, type BacktestSpec, type ExecutionModel, type InstrumentTerms, type Sizing, type SplitSpec } from "./types";
import { DEFAULT_VALIDATION_POLICY, validateRun, type ValidationPolicy } from "./validation";

export const QUANT_LIMITS = { maxSignalSets: 20, maxSignalMessages: 100_000, maxReplaySignals: 20_000, maxDatasets: 20, maxBarsPerUser: 2_000_000, maxStrategies: 50, maxOpenRuns: 3, maxInstruments: 8, maxGrid: 30, maxWork: 3_000_000, ...DATASET_LIMITS } as const;
export const STRATEGY_CATEGORIES = ["TREND_FOLLOWING", "MOMENTUM", "MEAN_REVERSION", "BREAKOUT", "PULLBACK", "SUPPORT_RESISTANCE", "VOLATILITY_EXPANSION", "VOLATILITY_CONTRACTION", "OPENING_RANGE", "INTRADAY_STRUCTURE", "SWING", "OPTIONS_DIRECTIONAL", "OPTIONS_VOLATILITY", "PRICE_ACTION", "VOLUME", "OPEN_INTEREST", "REGIME_DEPENDENT", "EVENT_DRIVEN", "SIGNAL_REPLAY"] as const;
type Tx = Pick<Db, "transaction">;
const bad = (field: string): never => { throw new QuantError("BAD_SPEC", field); };
const rec = (v: unknown): Record<string, unknown> | null => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
const only = (o: Record<string, unknown>, keys: readonly string[], where: string): void => { for (const k of Object.keys(o)) if (!keys.includes(k)) bad(`${where}.${k}`); };
const num = (v: unknown, min: number, max: number, where: string, integer = false): number => (typeof v === "number" && Number.isFinite(v) && v >= min && v <= max && (!integer || Number.isInteger(v)) ? v : bad(where));

/** Strict validation of a backtest specification. Unknown keys are refused; nothing is defaulted silently except where stated. */
export function parseBacktestSpec(raw: unknown): BacktestSpec {
  const r = rec(raw) ?? bad("spec"); only(r, ["instruments", "intervalSeconds", "from", "to", "capital", "sizing", "execution", "terms", "fees", "split", "parameterGrid", "seed"], "spec");
  const instruments = Array.isArray(r["instruments"]) && r["instruments"].length >= 1 && r["instruments"].length <= QUANT_LIMITS.maxInstruments && r["instruments"].every((x) => typeof x === "string" && /^[A-Z]{2,10}:[A-Z0-9 &_.-]{1,60}$/.test(x)) && new Set(r["instruments"]).size === r["instruments"].length ? (r["instruments"] as string[]) : bad("instruments");
  const intervalSeconds = typeof r["intervalSeconds"] === "number" && (INTERVALS as readonly number[]).includes(r["intervalSeconds"]) ? r["intervalSeconds"] : bad("intervalSeconds");
  const day = (k: string): string => { const v = r[k]; return typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) && Number.isFinite(Date.parse(`${v}T00:00:00Z`)) ? v : bad(k); }, from = day("from"), to = day("to"); if (from > to) bad("to");
  const capital = isDec(r["capital"]) && typeof r["capital"] === "string" && dec(r["capital"]) > 0n ? r["capital"] : bad("capital");
  const sz = rec(r["sizing"]) ?? bad("sizing"); let sizing: Sizing;
  if (sz["kind"] === "FIXED_LOTS") { only(sz, ["kind", "lots"], "sizing"); sizing = { kind: "FIXED_LOTS", lots: num(sz["lots"], 1, 10_000, "sizing.lots", true) }; }
  else if (sz["kind"] === "RISK_PCT") { only(sz, ["kind", "riskPct", "maxNotionalPct"], "sizing"); const pct = (k: string, max: number): string => { const v = sz[k]; return typeof v === "string" && isDec(v) && dec(v) > 0n && dec(v) <= dec(max) ? v : bad(`sizing.${k}`); }; sizing = { kind: "RISK_PCT", riskPct: pct("riskPct", 10), maxNotionalPct: pct("maxNotionalPct", 1000) }; }
  else sizing = bad("sizing.kind");
  const e = rec(r["execution"]) ?? bad("execution"); only(e, ["slippageBps", "spreadBps", "targetIndex", "maxHoldBars", "squareOffIntraday", "allowShort", "embargoBars"], "execution");
  const execution: ExecutionModel = { slippageBps: num(e["slippageBps"], 0, 500, "execution.slippageBps"), spreadBps: num(e["spreadBps"], 0, 500, "execution.spreadBps"), targetIndex: num(e["targetIndex"], 0, 2, "execution.targetIndex", true), maxHoldBars: e["maxHoldBars"] === null ? null : num(e["maxHoldBars"], 1, 100_000, "execution.maxHoldBars", true),
    squareOffIntraday: typeof e["squareOffIntraday"] === "boolean" ? e["squareOffIntraday"] : bad("execution.squareOffIntraday"), allowShort: typeof e["allowShort"] === "boolean" ? e["allowShort"] : bad("execution.allowShort"), embargoBars: num(e["embargoBars"], 0, 10_000, "execution.embargoBars", true) };
  const tr = rec(r["terms"]) ?? bad("terms"), terms: Record<string, InstrumentTerms> = {};
  for (const i of instruments) { const t = rec(tr[i]) ?? bad(`terms.${i}`); only(t, ["lotSize", "tickSize", "segment", "source"], `terms.${i}`);
    terms[i] = { lotSize: num(t["lotSize"], 1, 1_000_000, `terms.${i}.lotSize`, true), tickSize: typeof t["tickSize"] === "string" && isDec(t["tickSize"]) && dec(t["tickSize"]) > 0n ? t["tickSize"] : bad(`terms.${i}.tickSize`), segment: typeof t["segment"] === "string" && /^[A-Z][A-Z0-9_]{1,30}$/.test(t["segment"]) ? t["segment"] : bad(`terms.${i}.segment`), source: typeof t["source"] === "string" && t["source"].length >= 1 && t["source"].length <= 200 ? t["source"] : bad(`terms.${i}.source`) }; }
  only(tr, instruments, "terms");
  const fees = Array.isArray(r["fees"]) && r["fees"].length >= 1 && r["fees"].length <= 24 ? (r["fees"] as FeeSchedule[]) : bad("fees");
  for (const f of fees) { const p = feeProblem(f); if (p) bad(`fees: ${p}`); if (f.effectiveTo !== null && (typeof f.effectiveTo !== "string" || Number.isNaN(Date.parse(f.effectiveTo)))) bad("fees.effectiveTo"); if (typeof f.segment !== "string") bad("fees.segment"); }
  for (const i of instruments) if (!fees.some((f) => f.segment === (terms[i] as InstrumentTerms).segment)) bad(`fees: no schedule for segment ${(terms[i] as InstrumentTerms).segment}`);
  const sp = rec(r["split"]) ?? bad("split"); let split: SplitSpec;
  if (sp["kind"] === "NONE") { only(sp, ["kind"], "split"); split = { kind: "NONE" }; }
  else if (sp["kind"] === "HOLDOUT") { only(sp, ["kind", "trainPct", "validationPct", "testPct"], "split"); split = { kind: "HOLDOUT", trainPct: num(sp["trainPct"], 1, 98, "split.trainPct"), validationPct: num(sp["validationPct"], 0, 98, "split.validationPct"), testPct: num(sp["testPct"], 1, 98, "split.testPct") }; if (Math.abs(split.trainPct + split.validationPct + split.testPct - 100) > 1e-9) bad("split percentages must total 100"); }
  else if (sp["kind"] === "WALK_FORWARD") { only(sp, ["kind", "mode", "trainBars", "testBars", "folds"], "split"); split = { kind: "WALK_FORWARD", mode: sp["mode"] === "ROLLING" || sp["mode"] === "ANCHORED" ? sp["mode"] : bad("split.mode"), trainBars: num(sp["trainBars"], 20, 1_000_000, "split.trainBars", true), testBars: num(sp["testBars"], 5, 1_000_000, "split.testBars", true), folds: num(sp["folds"], 1, 60, "split.folds", true) }; }
  else split = bad("split.kind");
  const grid = Array.isArray(r["parameterGrid"]) && r["parameterGrid"].length <= QUANT_LIMITS.maxGrid ? r["parameterGrid"] : bad("parameterGrid"), parameterGrid: Array<Record<string, number>> = [];
  for (const g of grid) { const o = rec(g) ?? bad("parameterGrid"); if (Object.keys(o).length > 12 || !Object.entries(o).every(([k, v]) => /^[a-zA-Z][a-zA-Z0-9]{0,30}$/.test(k) && typeof v === "number" && Number.isFinite(v))) bad("parameterGrid"); parameterGrid.push(o as Record<string, number>); }
  const seed = r["seed"] === null || r["seed"] === undefined ? null : num(r["seed"], 0, 2 ** 31 - 1, "seed", true);
  return { instruments, intervalSeconds, from, to, capital, sizing, execution, terms, fees, split, parameterGrid, seed };
}

export interface StrategyDefinition { /** SIGNAL_REPLAY only: the signal history this version replays, pinned by id AND content hash */ signalSetId?: string; signalSetSha256?: string; sourceLabel?: string; family: string; ruleVersion: string; category: string; description: string; parameters: Record<string, number>; universe: string[]; timeframeSeconds: number[]; entry: string; exits: string; sizingAssumptions: string; riskConstraints: string; requiredData: string[]; invalidConditions: string[]; /** step 15: an ENFORCED regime rule (absent when the version has none, so earlier definitions keep their hash) */ regimeRule?: RegimeRule; notes: string }
const text = (v: unknown, max: number, where: string, min = 0): string => (typeof v === "string" && v.length >= min && v.length <= max && !/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(v) ? v : (() => { throw new QuantError("VALIDATION", where); })());
/** Builds the canonical definition of a strategy version from a rule family and the author's statements. Parameters are resolved against the family (defaults filled, ranges enforced). */
export function buildStrategyDefinition(raw: unknown): StrategyDefinition {
  const r = rec(raw); if (!r) throw new QuantError("VALIDATION", "definition");
  for (const k of Object.keys(r)) if (!["family", "parameters", "universe", "timeframeSeconds", "sizingAssumptions", "riskConstraints", "invalidConditions", "regimeRule", "notes"].includes(k)) throw new QuantError("VALIDATION", `unknown field: ${k}`);
  if (r["family"] === REPLAY_FAMILY) throw new QuantError("VALIDATION", "a signal replay is created from its signal history, not from a rule family");
  const rule = ruleFor(text(r["family"], 41, "family", 2)); if (!rule) throw new QuantError("UNKNOWN_FAMILY");
  const pr = rec(r["parameters"] ?? {}); if (!pr || !Object.values(pr).every((v) => typeof v === "number")) throw new QuantError("VALIDATION", "parameters");
  const p = resolveParams(rule, pr as Record<string, number>); if (!p.ok) throw new QuantError("BAD_PARAMETERS", p.problems.join("; "));
  const universe = Array.isArray(r["universe"]) && r["universe"].length >= 1 && r["universe"].length <= 20 && r["universe"].every((x) => typeof x === "string" && /^[A-Z]{2,10}:[A-Z0-9 &_.-]{1,60}$/.test(x)) ? (r["universe"] as string[]) : (() => { throw new QuantError("VALIDATION", "universe"); })();
  const tfs = Array.isArray(r["timeframeSeconds"]) && r["timeframeSeconds"].length >= 1 && r["timeframeSeconds"].every((x) => (INTERVALS as readonly number[]).includes(x as number)) ? (r["timeframeSeconds"] as number[]) : (() => { throw new QuantError("VALIDATION", "timeframeSeconds"); })();
  const inv = r["invalidConditions"] === undefined ? [] : Array.isArray(r["invalidConditions"]) && r["invalidConditions"].length <= 10 ? r["invalidConditions"].map((x, i) => text(x, 200, `invalidConditions.${i}`, 1)) : (() => { throw new QuantError("VALIDATION", "invalidConditions"); })();
  return { family: rule.family, ruleVersion: rule.version, category: rule.category, description: rule.description, parameters: p.params, universe, timeframeSeconds: tfs, entry: `${rule.description} The order is filled at the open of the bar after the signal bar.`, exits: "A protective stop and a target fixed at the signal; time, session and end-of-data exits per the backtest's execution model.",
    sizingAssumptions: text(r["sizingAssumptions"] ?? "Set per backtest.", 400, "sizingAssumptions"), riskConstraints: text(r["riskConstraints"] ?? "One position per instrument; every trade has a stop.", 400, "riskConstraints"), requiredData: ["OHLCV bars at the stated timeframe"], invalidConditions: inv, notes: text(r["notes"] ?? "", 1000, "notes"),
    ...(r["regimeRule"] === undefined || r["regimeRule"] === null ? {} : { regimeRule: parseRegimeRule(r["regimeRule"], tfs) }) };
}

/** The definition of a SIGNAL_REPLAY strategy version: it replays ONE stored signal history (pinned by id and content hash), fits nothing, and its only settings are how long an entry stays valid and the least reconstruction confidence scored. */
export function buildReplayDefinition(set: { id: string; contentSha256: string; sourceLabel: string; name: string }, o: { parameters?: unknown; universe: unknown; timeframeSeconds: unknown; notes?: unknown }): StrategyDefinition {
  const pr = rec(o.parameters ?? {}); if (!pr || !Object.values(pr).every((v) => typeof v === "number")) throw new QuantError("VALIDATION", "parameters");
  const p = resolveReplayParams(pr as Record<string, number>); if (!p.ok) throw new QuantError("BAD_PARAMETERS", p.problems.join("; "));
  const universe = Array.isArray(o.universe) && o.universe.length >= 1 && o.universe.length <= 20 && o.universe.every((x) => typeof x === "string" && /^[A-Z]{2,10}:[A-Z0-9 &_.-]{1,60}$/.test(x)) ? (o.universe as string[]) : (() => { throw new QuantError("VALIDATION", "universe"); })();
  const tfs = Array.isArray(o.timeframeSeconds) && o.timeframeSeconds.length >= 1 && o.timeframeSeconds.every((x) => (INTERVALS as readonly number[]).includes(x as number)) ? (o.timeframeSeconds as number[]) : (() => { throw new QuantError("VALIDATION", "timeframeSeconds"); })();
  return { signalSetId: set.id, signalSetSha256: set.contentSha256, sourceLabel: set.sourceLabel, family: REPLAY_FAMILY, ruleVersion: REPLAY_VERSION, category: "SIGNAL_REPLAY", description: `Replays the reconstructed signals of "${set.name}" against market bars. Nothing is fitted.`, parameters: p.params as unknown as Record<string, number>, universe, timeframeSeconds: tfs,
    entry: "Each signal's own stated entry, from the first bar that opens after its message.", exits: "Each signal's own stop and targets (position split equally across the targets), the channel's linked updates, and the backtest's time and session exits.",
    sizingAssumptions: "Set per backtest.", riskConstraints: "Every scored signal has a stated stop; a signal without one is not scored.", requiredData: ["OHLCV bars of each signalled instrument at the stated timeframe", "option premium bars for option signals"], invalidConditions: [], notes: text(o.notes ?? "", 1000, "notes") };
}
export const replayParameters = (): typeof REPLAY_PARAMS => REPLAY_PARAMS;

export const families = (): Array<{ family: string; category: string; version: string; description: string; params: Record<string, { min: number; max: number; default: number; integer: boolean; help: string }> }> => RULES.map((r) => ({ family: r.family, category: r.category, version: r.version, description: r.description, params: r.params }));

export interface SetupEvidence { setup: string; family: string; status: "NOT_TESTED" | "IN_RESEARCH" | "VALIDATED" | "APPROVED_FOR_PAPER" | "REJECTED"; strategies: Array<{ name: string; state: string; version: number; latestVerdict: string | null }> }
/**
 * The opportunity engine's setup detectors (the SETUP_ families) against the user's own research: has each been backtested, and with what verdict? This is EVIDENCE shown beside opportunities; it
 * does not change how the opportunity engine detects, ranks or gates anything (that would be a change to decision inputs and needs its own approved design).
 */
export async function setupEvidence(db: Tx, userId: string): Promise<SetupEvidence[]> {
  const rows = await quantFamilyEvidence(db, userId);
  return RULES.filter((r) => r.family.startsWith("SETUP_")).map((r) => { const mine = rows.filter((x) => x.family === r.family), has = (s: string): boolean => mine.some((x) => x.state === s);
    return { setup: r.family.slice(6), family: r.family, status: mine.length === 0 ? "NOT_TESTED" : has("APPROVED_FOR_PAPER") ? "APPROVED_FOR_PAPER" : has("VALIDATED") ? "VALIDATED" : mine.every((x) => x.state === "REJECTED" || x.state === "RETIRED") ? "REJECTED" : "IN_RESEARCH", strategies: mine.map((x) => ({ name: x.strategyName, state: x.state, version: x.version, latestVerdict: x.latestVerdict })) }; });
}
/**
 * Imports one dataset version. R5: every series is checked against the dated INSTRUMENT MASTER the user can read (their own terms and the platform's) and the finding is stored on the series;
 * bars after a contract's expiry or off its tick grid refuse the dataset. `platform: true` stores a PLATFORM dataset: the database permits it only for an active ADMIN, and it must carry real
 * licence metadata (who licensed it, on what terms, and when it was retrieved).
 */
export async function importDataset(db: Tx, userId: string, raw: unknown, o: { platform?: boolean } = {}): Promise<{ status: "CREATED" | "EXISTS"; dataset: QuantDatasetRow }> {
  const d = prepareDataset(raw), platform = o.platform === true;
  if (platform) { if (d.licenceNote.trim().length < 20) throw new QuantError("LICENCE_REQUIRED", "a platform dataset needs a licence note of at least 20 characters: the licensor, the terms and who may use it"); if (!d.retrievedAt) throw new QuantError("LICENCE_REQUIRED", "a platform dataset needs its retrieval time"); if (d.provenance === "SIMULATED") throw new QuantError("LICENCE_REQUIRED", "a simulated dataset cannot be a platform dataset"); }
  else { const u = await quantUsage(db, userId); if (u.datasets >= QUANT_LIMITS.maxDatasets) throw new QuantError("QUOTA", "datasets"); if (u.bars + d.barCount > QUANT_LIMITS.maxBarsPerUser) throw new QuantError("QUOTA", "bars"); }
  const terms = await listQuantInstruments(db, userId, { instruments: d.series.map((s) => s.descriptor.instrument), limit: 2000 });
  const checks = masterCheck(d.series.map((s) => ({ instrument: s.descriptor.instrument, first: s.descriptor.first, last: s.descriptor.last, bars: s.bars })), terms);
  d.series.forEach((s, i) => { (s.descriptor as unknown as Record<string, unknown>)["master"] = checks[i]; });
  const r = await insertQuantDataset(db, userId, d, { platform });
  if (r.status === "CONFLICT" || !r.dataset) throw new QuantError("VERSION_EXISTS", "this dataset key and version already holds different content: a version is immutable, use a new version");
  return { status: r.status, dataset: r.dataset };
}
export async function createStrategy(db: Tx, userId: string, o: { name: unknown; category: unknown; hypothesis: unknown }): Promise<{ strategy: QuantStrategyRow; created: boolean }> {
  const name = text(o.name, 80, "name", 1).trim(), hypothesis = text(o.hypothesis, 1000, "hypothesis", 10); if (!name) throw new QuantError("VALIDATION", "name");
  if (typeof o.category !== "string" || !(STRATEGY_CATEGORIES as readonly string[]).includes(o.category)) throw new QuantError("VALIDATION", "category");
  if ((await quantUsage(db, userId)).strategies >= QUANT_LIMITS.maxStrategies) throw new QuantError("QUOTA", "strategies");
  return createQuantStrategy(db, userId, { name, category: o.category, hypothesis });
}
export async function addStrategyVersion(db: Tx, userId: string, strategyId: string, rawDefinition: unknown): Promise<{ status: "CREATED" | "UNCHANGED"; version: QuantStrategyVersionRow }> {
  const def = buildStrategyDefinition(rawDefinition), r = await addQuantStrategyVersion(db, userId, strategyId, { family: def.family, definition: def as unknown as Record<string, unknown>, definitionSha256: sha256(canonicalJson(def)) });
  if (r.status === "NOT_FOUND" || !r.version) throw new QuantError(r.status === "RETIRED" ? "RETIRED" : "NOT_FOUND"); if (r.status === "RETIRED") throw new QuantError("RETIRED");
  return { status: r.status, version: r.version };
}
/** A PERSON moves a strategy. System-only edges (VALIDATED) are refused here whatever the caller says. */
export async function transitionStrategy(db: Tx, userId: string, id: string, o: { to: unknown; reason: unknown }): Promise<QuantStrategyRow> {
  if (typeof o.to !== "string" || !(STRATEGY_STATES as readonly string[]).includes(o.to)) throw new QuantError("VALIDATION", "to");
  const to = o.to as StrategyState, reason = text(o.reason, 400, "reason", 5);
  const r = await transitionQuantStrategy(db, userId, id, { to, reason, actor: `user:${userId.slice(0, 8)}`, check: (from, facts) => transitionProblem(from as StrategyState, to, "USER", facts) });
  if (!r.ok) throw new QuantError(r.reason); return r.strategy;
}
/** Validates everything, records the immutable configuration and QUEUES a run. Nothing is simulated here. */
export async function createRun(db: Tx, userId: string, o: { strategyVersionId: string; datasetId: string; name: unknown; spec: unknown }): Promise<{ config: QuantConfigRow; run: QuantRunRow }> {
  const name = text(o.name, 80, "name", 1), spec = parseBacktestSpec(o.spec);
  const v = await getQuantStrategyVersion(db, userId, o.strategyVersionId); if (!v) throw new QuantError("NOT_FOUND", "strategy version");
  if (v.strategyState === "RETIRED") throw new QuantError("RETIRED");
  if (v.family === REPLAY_FAMILY) { if (spec.parameterGrid.length > 0 || spec.split.kind !== "NONE") throw new QuantError("BAD_SPEC", "a signal replay fits nothing: use no parameter grid and no split (the result is reported by consecutive period)"); }
  else { const rule = ruleFor(v.family); if (!rule) throw new QuantError("UNKNOWN_FAMILY");
    for (const g of spec.parameterGrid) { const p = resolveParams(rule, { ...((v.definition["parameters"] ?? {}) as Record<string, number>), ...g }); if (!p.ok) throw new QuantError("BAD_PARAMETERS", p.problems.join("; ")); } }
  const rr = ruleOfDefinition(v.definition); if (rr === "UNREADABLE") throw new QuantError("REGIME_RULE_UNREADABLE");
  if (rr && rr.timeframeSeconds !== spec.intervalSeconds) throw new QuantError("REGIME_TIMEFRAME_MISMATCH", `the version's regime rule reads ${rr.timeframeSeconds}s bars; this run uses ${spec.intervalSeconds}s bars`);
  const ds = await getQuantDataset(db, userId, o.datasetId); if (!ds) throw new QuantError("NOT_FOUND", "dataset");
  let bars = 0; for (const i of spec.instruments) { const s = (ds.series as Array<{ instrument: string; intervalSeconds: number; bars: number }>).find((x) => x.instrument === i && x.intervalSeconds === spec.intervalSeconds); if (!s) throw new QuantError("SERIES_NOT_IN_DATASET", `${i} @ ${spec.intervalSeconds}s`); bars += s.bars; }
  if (bars * Math.max(1, spec.parameterGrid.length) > QUANT_LIMITS.maxWork) throw new QuantError("QUOTA", "run too large: reduce the range, the instruments or the parameter grid");
  if ((await quantUsage(db, userId)).openRuns >= QUANT_LIMITS.maxOpenRuns) throw new QuantError("QUOTA", "open runs");
  const config = await createQuantConfig(db, userId, { strategyVersionId: o.strategyVersionId, datasetId: o.datasetId, name, spec: spec as unknown as Record<string, unknown>, specSha256: sha256(canonicalJson(spec)) });
  return { config, run: await enqueueQuantRun(db, userId, config.id) };
}

export interface BacktestCycleConfig { enabled: boolean; leaseMs: number; maxAttempts: number; maxRunsPerCycle: number; maxUsers: number }
export const DEFAULT_CYCLE_CONFIG: BacktestCycleConfig = { enabled: false, leaseMs: 120_000, maxAttempts: 3, maxRunsPerCycle: 2, maxUsers: 50 };
export function loadBacktestCycleConfig(env: Record<string, string | undefined> = process.env): BacktestCycleConfig & { intervalMs: number } {
  const n = (k: string, def: number, min: number, max: number): number => { const v = env[k]; if (v === undefined || v === "") return def; const x = Number(v); if (!Number.isInteger(x) || x < min || x > max) throw new Error(`${k} must be an integer between ${min} and ${max}`); return x; };
  return { enabled: env["TWINS_QUANT_BACKTESTS_ENABLED"] === "true", leaseMs: n("TWINS_QUANT_LEASE_MS", 120_000, 10_000, 3_600_000), maxAttempts: n("TWINS_QUANT_MAX_ATTEMPTS", 3, 1, 10), maxRunsPerCycle: n("TWINS_QUANT_RUNS_PER_CYCLE", 2, 1, 20), maxUsers: 50, intervalMs: n("TWINS_QUANT_INTERVAL_MS", 5000, 1000, 600_000) };
}
export interface CycleReport { skipped: string | null; users: number; completed: number; failed: number; cancelled: number; reports: QuantValidationRow[] }
/** Executes ONE claimed run to the end: loads only the bars in its range, simulates, stores trades + statistics + status atomically, then records the validation report and, if the strategy was waiting for one, its verdict. */
export async function executeRun(db: Tx, userId: string, claimed: { run: QuantRunRow; config: QuantConfigRow }, o: { now: () => Date; leaseMs: number; policy?: ValidationPolicy }): Promise<{ status: "COMPLETED" | "FAILED" | "CANCELLED"; report: QuantValidationRow | null; errorCode: string | null }> {
  const { run, config } = claimed; let cancel = false, lastBeat = 0;
  try {
    const spec = parseBacktestSpec(config.spec), v = await getQuantStrategyVersion(db, userId, config.strategyVersionId), ds = await getQuantDataset(db, userId, config.datasetId);
    if (!v || !ds) throw new QuantError("CONFIG_REFERENCE_MISSING");
    const series = []; for (const i of spec.instruments) { const bars = await loadQuantBars(db, userId, { datasetId: ds.id, instrument: i, intervalSeconds: spec.intervalSeconds, from: `${spec.from}T00:00:00Z`, to: `${spec.to}T23:59:59Z`, limit: QUANT_LIMITS.maxBars }); if (bars.length < 2) throw new QuantError("NO_BARS_IN_RANGE", i); series.push(prepareSeries(i, spec.intervalSeconds, bars)); }
    const hooks = { progress: async (pct: number): Promise<void> => { const t = Date.now(); if (t - lastBeat < 1000 && pct < 100) return; lastBeat = t; const hb = await heartbeatQuantRun(db, userId, run.id, { now: o.now(), leaseMs: o.leaseMs, progress: pct }); if (!hb || hb.cancelRequested) cancel = true; }, cancelled: (): boolean => cancel };
    const policy = o.policy ?? DEFAULT_VALIDATION_POLICY, parameters = (v.definition["parameters"] ?? {}) as Record<string, number>;
    let result, signalOutcomes, signalProvenance: "REAL" | "FIXTURE" | "SIMULATED" | undefined;
    if (v.family === REPLAY_FAMILY) {
      // the signal history is pinned by id AND content hash: a run can only ever score the exact history its strategy version names
      const setId = String(v.definition["signalSetId"] ?? ""), set = /^[0-9a-f-]{36}$/.test(setId) ? await getQuantSignalSet(db, userId, setId) : null;
      if (!set || set.contentSha256 !== v.definition["signalSetSha256"]) throw new QuantError("SIGNAL_SET_MISSING");
      const signals: ReplaySignal[] = (await loadQuantOriginalSignals(db, userId, set.id, QUANT_LIMITS.maxReplaySignals)).map((m) => ({ id: m.id, sourceRef: m.sourceRef, messageAt: Date.parse(m.messageAt), state: m.state as SignalState, confidence: m.confidence, record: m.record as unknown as OriginalRecord }));
      // Hand reviews (WS-6): only those recorded at or before the moment this run was QUEUED are applied, so re-executing the run always scores the same thing. With none, the replay is exactly what it was before reviews existed.
      const reviews = await listQuantSignalReviews(db, userId, set.id, new Date(run.queuedAt));
      let scored = signals, review: ReviewSummary | undefined;
      if (reviews.length > 0) {
        const open = (await listQuantSignalsNeedingReview(db, userId, set.id, QUANT_LIMITS.maxReplaySignals)).filter((m) => (m.record as { kind?: string }).kind === "FOLLOW_UP").map((m) => ({ sourceRef: m.sourceRef, messageAt: m.messageAt, relation: m.relation, state: m.state as SignalState, record: m.record as unknown as FollowUpRecord }));
        const applied = applyReviews({ originals: signals, followUps: open, reviews: reviews.map((x) => ({ sourceRef: x.sourceRef, resolution: x.resolution, linkToRef: x.linkToRef })) }); scored = applied.signals; review = applied.summary;
      }
      const r = await replaySignals({ signals: scored, parameters, spec, series, sourceLabel: set.sourceLabel, ...(review ? { review } : {}) }, hooks); result = r.result; signalOutcomes = r.outcomes; signalProvenance = set.provenance;
      // Step 23 (SV-07): the same cases under TWINS's own paper management, beside the source's plan. Stored in the summary only: the run's result and checksum are the source plan's, unchanged.
      // Step 38 (OL-06): and under TWINS's adaptive management, with the management policy approved now (none: the adaptive side is not run)
      const mp = await db.transaction((tx) => latestManagementPolicy(tx as never)), management = mp ? { version: mp.version, onReviewPass: mp.onReviewPass, lockR: mp.lockR, onReviewFail: mp.onReviewFail, onInvalidation: mp.onInvalidation, minMinutesLeft: mp.minMinutesLeft } : null;
      (result.summary as unknown as Record<string, unknown>)["policyComparison"] = await comparePolicies({ signals: scored, parameters, spec, series, sourceLabel: set.sourceLabel, ...(review ? { review } : {}) }, { ...(hooks.cancelled ? { cancelled: hooks.cancelled } : {}) }, management);
    } else { const rr = ruleOfDefinition(v.definition); if (rr === "UNREADABLE") throw new QuantError("REGIME_RULE_UNREADABLE"); if (rr && rr.timeframeSeconds !== spec.intervalSeconds) throw new QuantError("REGIME_TIMEFRAME_MISMATCH");
      result = await runBacktest({ family: v.family, baseParameters: parameters, spec, series, regimeRule: rr }, hooks); }
    const stored = await completeQuantRun(db, userId, run.id, { engineVersion: result.engineVersion, checksum: result.checksum, summary: result.summary as unknown as Record<string, unknown>, metrics: result.metrics, trades: result.trades as never, ...(signalOutcomes ? { signalOutcomes } : {}) }, o.now());
    if (!stored) return { status: "CANCELLED", report: null, errorCode: null };
    const vr = validateRun(result, { provenance: ds.provenance, datasetQuality: ds.quality, feeSources: [...new Set(spec.fees.map((f) => f.sourceKind))], universe: { instruments: spec.instruments.length, basis: ds.universeBasis === "SINGLE_SERIES" ? "UNSTATED" : ds.universeBasis }, ...(signalProvenance ? { signalProvenance } : {}) }, policy);
    const report = await insertQuantValidation(db, userId, { strategyVersionId: v.id, runId: run.id, policyVersion: vr.policyVersion, verdict: vr.verdict, criteria: vr.criteria });
    if (v.isCurrent && v.strategyState === "VALIDATION_PENDING") { const to = stateAfterVerdict(vr.verdict); await transitionQuantStrategy(db, userId, v.strategyId, { to, reason: `validation ${vr.verdict} (${vr.policyVersion})`, actor: "system:validation", validationReportId: report.id, check: (from, facts) => (from !== "VALIDATION_PENDING" ? "STATE_CHANGED" : transitionProblem("VALIDATION_PENDING", to, "SYSTEM", facts)) }); }
    return { status: "COMPLETED", report, errorCode: null };
  } catch (e) {
    const code = e instanceof QuantError ? e.code : "ENGINE_ERROR", status = code === "CANCELLED" ? "CANCELLED" : "FAILED";
    await finishQuantRunWithout(db, userId, run.id, { status, errorCode: status === "FAILED" ? code.slice(0, 60) : null, now: o.now() });
    return { status, report: null, errorCode: status === "FAILED" ? code : null };
  }
}
/** GR-10: the running build's commit from TWINS_CODE_COMMIT (set by the launcher from the pinned build): 7 to 40 lower-case hex characters, else null (unknown, never guessed). */
export function loadCodeCommit(env: Record<string, string | undefined> = process.env): string | null {
  const v = (env["TWINS_CODE_COMMIT"] ?? "").trim().toLowerCase();
  return /^[0-9a-f]{7,40}$/.test(v) ? v : null;
}
/** WORKER CYCLE: for each user with an active account, run at most a few queued backtests. Bounded (runs per cycle), restart-safe (a dead worker's run is re-claimed after its lease), and it never runs two cycles' worth at once. */
export async function runBacktestCycle(d: { db: Db; config: BacktestCycleConfig; now?: () => Date; only?: readonly string[]; policy?: ValidationPolicy; /** GR-10: the commit of the running build, recorded on every run it claims (loadCodeCommit) */ codeCommit?: string | null }): Promise<CycleReport> {
  const out: CycleReport = { skipped: null, users: 0, completed: 0, failed: 0, cancelled: 0, reports: [] }, now = d.now ?? (() => new Date());
  if (!d.config.enabled) return { ...out, skipped: "DISABLED" };
  const users = d.only ? [...d.only] : (await d.db.execute(sql`select a_user_id from twins_list_active_account_users(${d.config.maxUsers})`)).rows.map((q) => (q as Record<string, unknown>)["a_user_id"] as string);
  let budget = d.config.maxRunsPerCycle;
  for (const userId of users) {
    if (budget <= 0) break;
    if (!(await hasOpenQuantRuns(d.db, userId).catch(() => false))) continue;
    out.users++;
    while (budget > 0) {
      const claimed = await claimQuantRun(d.db, userId, { now: now(), leaseMs: d.config.leaseMs, maxAttempts: d.config.maxAttempts, engineVersion: ENGINE_VERSION, codeCommit: d.codeCommit ?? null }); if (!claimed) break;
      budget--; const r = await executeRun(d.db, userId, claimed, { now, leaseMs: d.config.leaseMs, ...(d.policy ? { policy: d.policy } : {}) });
      if (r.status === "COMPLETED") { out.completed++; if (r.report) out.reports.push(r.report); } else if (r.status === "FAILED") out.failed++; else out.cancelled++;
    }
  }
  return out;
}
