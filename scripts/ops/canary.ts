/**
 * GR-11 (Phase 8 step 11, 27 Nov 2026): the END-TO-END CANARY. It drives the platform's own pipeline stages, in order, on an ISOLATED database with SYNTHETIC data, and writes one result that
 * the Operations centre shows (`canary.json` in TWINS_STATUS_DIR). Silent breakage anywhere between the scanner and a closed paper trade's outcome shows up as a FAILED stage.
 *
 *   canary [--status-dir <dir>]        TWINS_CANARY_DATABASE_URL must name a database called twins_canary or twins_canary_<suffix>. Exit 0 PASSED, 1 FAILED, 2 REFUSED.
 *
 * ISOLATION (refused before anything is written, exit 2):
 *   - the database comes ONLY from TWINS_CANARY_DATABASE_URL and its name must start with twins_canary; a DATABASE_URL that names another database is refused (no mixing);
 *   - the database must hold no user that the canary did not create (an @canary.twins.invalid address); a live or shared database always has one;
 *   - a process the platform's live-trading guard refuses (anything but paper or shadow) is refused. Nothing here calls a provider, a broker or the network: every price, bar and instrument term is synthetic and in memory.
 * The runtime safety state is read from the canary database only (configureRuntimeState with that database's own system_controls).
 *
 * TWO PATHS, both on synthetic data:
 *   A. the SCANNER path: the real opportunity cycle scans a synthetic breakout (FIXTURE bars) and creates a candidate; it is researched, approved by the administrator (GR-05), distributed,
 *      evaluated and decided. The decision must be EVALUATION_ONLY with FIXTURE_CANDIDATE, and the trader's approval must be refused: fixture data can never trade.
 *   B. the TRADE path: a candidate inserted as the integration tests insert it, labelled LIVE inside this isolated database ONLY so the paper-trade path can run (path A proves the guard that
 *      stops fixture data). Administrator's approval, distribution, evaluation, decision (QUALIFIED), the trader's approval, paper execution, the first target, the stop, the closed position
 *      and its recorded outcome.
 * Research agents are NOT exercised: both candidates carry a SUPPLIED synthetic research package (the stages after research are what the canary checks). The result says so.
 */
import { randomUUID, createHash } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import pg from "pg";
import { createDefaultRegistry, DEFAULT_AGENT_CONFIG, memoryOhlcProvider } from "@twins/agents";
import { appendCapitalProfile, appendRiskPolicy, beginScan, candidateVerdicts, createCandidateQueue, createDb, distributionPolicies, getDecision, getPositionForDecision, insertScanCandidates, listCandidates, listDecisions, recordDistribution, reviewCandidate, storeResearchPackage, withdrawnFrom, migrateWithRetry } from "@twins/database";
import { approveDecision, DEFAULT_DECISION_CONFIG, runDecisionCycle } from "@twins/decision";
import { DEFAULT_EXECUTION_CONFIG, monitorPositions, paperPortfolioProvider, requestPaperExecution } from "@twins/execution";
import { DEFAULT_OPPORTUNITY_CONFIG, runOpportunityCycle } from "@twins/opportunity";
import { DEFAULT_EVALUATION_CONFIG, memorySpecProvider, runEvaluationCycle } from "@twins/planning";
import { configureRuntimeState, pgStateSource, resetRuntimeState } from "@twins/runtime-state";
import { latencyVerdict, type LatencyVerdict } from "@twins/shared";
import { evaluatePaperOnlyGuard } from "@twins/config";
import { isExecutionEligibleState } from "@twins/stop-loss";

export const CANARY_VERSION = "twins-canary-v1";
export const CANARY_EMAIL_DOMAIN = "canary.twins.invalid";
export type StageStatus = "PASSED" | "FAILED" | "SKIPPED";
export interface CanaryStage { name: string; status: StageStatus; ms: number; detail: string }
export interface CanaryResult {
  format: "twins-canary-v1"; outcome: "PASSED" | "FAILED" | "REFUSED"; startedAt: string; finishedAt: string; durationMs: number;
  database: { name: string; migrations: number | null } | null; dataSource: "SYNTHETIC"; stages: CanaryStage[]; failure: { stage: string; message: string } | null; caveats: string[]; code: { commit: string | null }; /** XC-06 (step 20); absent on a result written before step 20 */ latency?: LatencyVerdict;
}
export const STAGES = ["isolation", "migrations", "accounts", "scan", "research", "admin_approval", "distribution_evaluation", "decision", "fixture_guard", "trader_approval", "paper_execution", "position_management", "outcome"] as const;
const CAVEATS = [
  "Synthetic data only, on an isolated database: no market, provider, broker or network was used.",
  "Research agents were not exercised: each candidate carries a supplied synthetic research package.",
  "The trade-path candidate is labelled LIVE inside the isolated database only, so the paper-trade path can run; the scanner path proves that fixture data cannot trade.",
];

/** Which database the canary may use, or why it refuses. PURE. */
export function canaryTarget(env: Record<string, string | undefined>): { ok: true; url: string; name: string } | { ok: false; reason: string } {
  const url = env["TWINS_CANARY_DATABASE_URL"];
  if (!url) return { ok: false, reason: "TWINS_CANARY_DATABASE_URL is not set" };
  const guard = evaluatePaperOnlyGuard(env); // the platform's own live-trading guard, paper-only form: a malformed value or the live master switch on is refused
  if (!guard.ok) return { ok: false, reason: `the live-trading guard refuses this process (${guard.reasons.join(", ")}): the canary runs only in a paper process` };
  let name: string;
  try { name = decodeURIComponent(new URL(url).pathname.replace(/^\//, "")); } catch { return { ok: false, reason: "TWINS_CANARY_DATABASE_URL is not a valid URL" }; }
  if (!/^twins_canary(_[a-z0-9]{1,30})?$/.test(name)) return { ok: false, reason: "the canary database must be named twins_canary or twins_canary_<suffix>" };
  const other = env["DATABASE_URL"];
  if (other && other !== url) return { ok: false, reason: "DATABASE_URL names another database; unset it or point it at the canary database" };
  return { ok: true, url, name };
}

class StageError extends Error { constructor(readonly stage: string, message: string) { super(message); } }
const check = (stage: string, ok: boolean, message: string): void => { if (!ok) throw new StageError(stage, message); };
/** The value, or a FAILED stage naming what was missing. */
function must<T>(stage: string, v: T | null | undefined, message: string): T { if (v === null || v === undefined) throw new StageError(stage, message); return v; }

/** Runs every stage once against the isolated database. Never throws: a failure is a FAILED (or REFUSED) result naming the stage. */
export async function runCanary(o: { url: string; name: string; commit?: string | null; log?: (line: string) => void }): Promise<CanaryResult> {
  const started = new Date(), stages: CanaryStage[] = [];
  const result = (outcome: CanaryResult["outcome"], failure: CanaryResult["failure"], migrations: number | null): CanaryResult => {
    const done = new Set(stages.map((s) => s.name));
    for (const n of STAGES) if (!done.has(n)) stages.push({ name: n, status: "SKIPPED", ms: 0, detail: "not reached" });
    const finished = new Date();
    const durationMs = finished.getTime() - started.getTime();
    return { format: CANARY_VERSION, outcome, startedAt: started.toISOString(), finishedAt: finished.toISOString(), durationMs, database: { name: o.name, migrations }, dataSource: "SYNTHETIC", stages, failure, caveats: CAVEATS, code: { commit: o.commit ?? null },
      latency: latencyVerdict(stages, durationMs) }; // XC-06 (step 20): every stage against its stated budget
  };
  const pool = new pg.Pool({ connectionString: o.url, max: 4, idleTimeoutMillis: 5_000 });
  const q = async <T = Record<string, unknown>>(s: string, p: unknown[] = []): Promise<T[]> => (await pool.query(s, p)).rows as T[];
  let migrations: number | null = null;
  const stage = async (name: string, fn: () => Promise<string>): Promise<void> => {
    const t = Date.now();
    try { const detail = await fn(); stages.push({ name, status: "PASSED", ms: Date.now() - t, detail }); o.log?.(`PASSED ${name}: ${detail}`); }
    catch (e) { const message = e instanceof Error ? e.message.slice(0, 300) : "failed"; stages.push({ name, status: "FAILED", ms: Date.now() - t, detail: message }); o.log?.(`FAILED ${name}: ${message}`); throw e instanceof StageError ? e : new StageError(name, message); }
  };
  try {
    // 1. isolation: refused (exit 2) before anything is written
    const t0 = Date.now();
    const usersTable = (await q<{ r: string | null }>("select to_regclass('public.users')::text r"))[0]?.r ?? null;
    const foreign = usersTable ? Number((await q<{ n: number }>("select count(*)::int n from users where email not like $1", [`%@${CANARY_EMAIL_DOMAIN}`]))[0]?.n ?? 0) : 0;
    if (foreign > 0) {
      stages.push({ name: "isolation", status: "FAILED", ms: Date.now() - t0, detail: `refused: the database holds ${foreign} user(s) the canary did not create, so it is not an isolated canary database` });
      return result("REFUSED", { stage: "isolation", message: "not an isolated canary database" }, null);
    }
    stages.push({ name: "isolation", status: "PASSED", ms: Date.now() - t0, detail: `database ${o.name}: ${usersTable ? "only canary users" : "empty"}` });

    const db = createDb(pool); // the canary's own pool: no process-wide configuration, no Redis
    await stage("migrations", async () => {
      const folder = new URL("../../packages/database/drizzle", import.meta.url).pathname;
      await migrateWithRetry(db, { migrationsFolder: folder }, { onRetry: (attempt, code) => o.log?.(`migration rolled back by a deadlock with a concurrent session (${code}); retrying (attempt ${attempt + 1})`) });
      const journal = JSON.parse(await readFile(join(folder, "meta/_journal.json"), "utf8")) as { entries: unknown[] };
      migrations = Number((await q<{ n: number }>("select count(*)::int n from drizzle.__drizzle_migrations"))[0]?.n ?? 0);
      check("migrations", migrations === journal.entries.length, `${migrations} recorded, ${journal.entries.length} in the repository`);
      return `${migrations} of ${journal.entries.length} applied`;
    });

    // the runtime safety state is read from THIS database's own controls (never a global or another database)
    configureRuntimeState({ source: pgStateSource(pool), ttlMs: 0, failureTtlMs: 0 });


    const run = randomUUID().replace(/-/g, "").slice(0, 6).toUpperCase(), uA = `CNA${run}`, uB = `CNB${run}`;
    const NOW_A = new Date("2031-01-06T05:16:00Z"), NOW_B = new Date("2031-01-06T05:00:00Z"); // synthetic clocks: Monday 6 Jan 2031, 10:46 and 10:30 IST (market hours), far from any real data
    const spec = (u: string) => ({ specVersion: "canary-spec-1", sourceKind: "OFFICIAL" as const, sourceRef: "CANARY-SYNTHETIC", effectiveFrom: "2030-01-01T00:00:00Z", effectiveTo: null, exchange: "NSE", underlying: u, instrumentType: "equity" as const, segment: "EQ", lotSize: "25", tickSize: "0.05", freezeQuantity: null, maxLots: null });
    const fees = { feeVersion: "canary-fees-1", sourceKind: "OFFICIAL" as const, sourceRef: "CANARY-SYNTHETIC", effectiveFrom: "2030-01-01T00:00:00Z", effectiveTo: null, segment: "EQ", brokerage: { kind: "FLAT" as const, perOrder: "20" }, exchangeChargePct: "0.00297", sebiPct: "0.0001", stampDutyBuyPct: "0.003", sttSellPct: "0.1", sttBuyPct: "0", gstPctOnServices: "18", otherPerOrder: "0" };
    const specs = memorySpecProvider({ instruments: [spec(uA), spec(uB)] as never, fees: [fees] as never });
    let clock = NOW_B;
    const px: { current: { price: number; asOf: string } | null } = { current: null };
    const regime = { name: "canary-synthetic", regimeFor: async (u: string) => ({ underlying: u, version: "market-regime-v1", asOf: clock.toISOString(), dataSource: "LIVE", timeframes: [], direction: "BULLISH", regime: "TRENDING_UP", volatilityRegime: "NORMAL", impliedVolatility: null, eventRisk: "NONE", correlatedIndexAgreement: "ALIGNED", riskOff: false, freshness: { stale: false, usableTimeframes: 3, oldestUsableBarAgeSeconds: 60 }, flags: [], grantsApproval: false }) as never };
    const quotes = { name: "canary-synthetic", quoteFor: async () => ({ bid: 99.95, ask: 100.05, touchSize: 1_000_000, avgDailyVolume: 50_000_000 }) };
    const evalDeps = () => ({ db, specs, regime, portfolio: paperPortfolioProvider(db), quotes, strategy: null, now: () => clock });
    const execDeps = () => ({ eval: evalDeps(), prices: { name: "canary-synthetic", dataSource: "FIXTURE" as const, price: async () => px.current }, config: { ...DEFAULT_EXECUTION_CONFIG, enabled: true, managementEnabled: true } });

    let trader = "", account = "", admin = "";
    await stage("accounts", async () => {
      trader = randomUUID(); account = randomUUID(); admin = randomUUID();
      const c = await pool.connect();
      try {
        await c.query("begin"); await c.query("select set_config('twins.privilege_door', 'open', true)");
        await c.query("insert into users (id, email, password_hash, role) values ($1, $2, 'canary-no-login', 'ADMIN')", [admin, `admin-${run.toLowerCase()}@${CANARY_EMAIL_DOMAIN}`]);
        await c.query("commit");
      } catch (e) { await c.query("rollback").catch(() => undefined); throw e; } finally { c.release(); }
      await q("insert into users (id, email, password_hash) values ($1, $2, 'canary-no-login')", [trader, `trader-${run.toLowerCase()}@${CANARY_EMAIL_DOMAIN}`]);
      await q("insert into accounts (id, user_id, name, trading_mode) values ($1, $2, 'canary paper account', 'paper')", [account, trader]);
      await q("insert into user_execution_permissions (user_id, account_id, mode, enabled, changed_by) values ($1, $2, 'PAPER', true, 'canary')", [trader, account]);
      await appendCapitalProfile(db, trader, { accountId: account, totalCapital: "1000000", availableCapital: "1000000", maxPositionNotionalPct: null, effectiveFrom: new Date("2030-01-01T00:00:00Z"), createdBy: "canary" });
      await appendRiskPolicy(db, trader, { accountId: account, riskPercent: "1", maxRiskPerTrade: null, maxDailyLoss: "20000", maxConcurrentPositions: 20, maxLots: 1000, minRewardToRisk: "1.5", allowedUnderlyings: [], maxDrawdownPct: null, maxPortfolioExposurePct: null, maxCorrelatedRiskPct: null, effectiveFrom: new Date("2030-01-01T00:00:00Z"), createdBy: "canary" });
      return "one administrator, one trader with a paper account, capital profile and risk policy (synthetic, no sign-in)";
    });

    let candA = "", candB = "", scannerIds: string[] = [];
    await stage("scan", async () => {
      const closes = Array.from({ length: 239 }, (_, i) => 100 + 0.02 * i); closes.push((closes[238] as number) + 3);
      const last = new Date(NOW_A.getTime() - 16 * 60_000), bars = closes.map((c, i) => { const open = i === 0 ? c : (closes[i - 1] as number); return { t: new Date(last.getTime() - (239 - i) * 900_000).toISOString(), open, high: Math.max(open, c) + 0.2, low: Math.min(open, c) - 0.2, close: c, volume: i === 239 ? 2500 : 1000 }; });
      const ohlc = memoryOhlcProvider({ name: "canary-synthetic-bars", asOf: NOW_A.toISOString(), series: { [`NSE:${uA}`]: { symbol: uA, intervalSeconds: 900, bars } } });
      const report = await runOpportunityCycle(`canary-${run}`, {
        db, config: { ...DEFAULT_OPPORTUNITY_CONFIG, enabled: true, universe: [uA], dataSource: "FIXTURE" }, ohlc, lastPrice: null, regime: null, registry: createDefaultRegistry(), agentConfig: { ...DEFAULT_AGENT_CONFIG, enabled: false },
        tickSize: async () => 0.05, scope: { underlyings: [uA] }, now: () => NOW_A, refuse: async () => undefined,
      });
      check("scan", report.scan?.status === "COMPLETED" && (report.scan?.created ?? 0) >= 1, `scan ${report.scan?.status ?? "not run"}, ${report.scan?.created ?? 0} created`);
      const made = await listCandidates(db, { limit: 20, scope: { underlyings: [uA] } });
      check("scan", made.length === report.scan?.created && made.every((c) => c.dataSource === "FIXTURE" && c.source === "INDEPENDENT"), "the scanner's candidates are missing or not labelled FIXTURE");
      const a = must("scan", made.find((c) => c.setup === "BREAKOUT") ?? made[0], "the scanner created no candidate");
      candA = a.id; scannerIds = made.map((c) => c.id);
      const draft = { dedupeKey: randomUUID(), underlying: uB, exchange: "NSE", side: "BUY" as const, setup: "BREAKOUT", entryKind: "at" as const, entryLow: 100, entryHigh: 100, stopLoss: 98, targets: [104, 108, 112], invalidation: { price: 98, breachWhen: "BELOW", condition: "a close below 98 voids it" }, rankScore: 60,
        evidence: [{ kind: "setup", setupClass: "BREAKOUT_LONG", detector: "opportunity-setups-v1", timeframeSeconds: 900, signalBarAt: NOW_B.toISOString(), reasons: [] }, { kind: "canary", note: "synthetic trade-path candidate (twins-canary-v1)" }],
        dataSource: "LIVE" as const, correlationId: randomUUID(), createdAt: new Date("2031-01-06T04:50:00Z"), expiresAt: new Date("2031-01-06T08:00:00Z") };
      const scan = (await beginScan(db, { scanKind: "CANARY", slotKey: `canary-b-${run}`, parameters: { canary: true }, detectorVersion: "canary", dataSource: "LIVE", now: NOW_B, leaseMs: 60_000 })).scanId;
      candB = (await insertScanCandidates(db, scan, [draft as never])).created[0] as string;
      check("scan", !!candB, "the trade-path candidate was not created");
      return `scanner: ${report.scan?.created} candidate(s) from synthetic bars (FIXTURE; ${made.map((c) => c.setup).join(", ")}), entry ${a.entryLow} stop ${a.stopLoss}; trade path: 1 inserted`;
    });

    await stage("research", async () => {
      const AGENTS = ["technical-structure-v1", "price-action-v1", "market-context-v1", "historical-pattern-v1", "news-sentiment-v1", "index-constituent-impact-v1", "market-calendar-v1", "macro-global-v1", "liquidity-v1", "options-risk-v1", "signal-integrity-v1", "instrument-verification-v1", "independent-challenger-v1"];
      const pkg = (candidateId: string) => ({ packageVersion: "research-package-v1", candidateId, candidateSource: "INDEPENDENT", dataSource: "LIVE", version: 1, assessment: "RESEARCH_SUPPORTIVE", halt: false, haltReason: null, score: 0.6, synthesisAlgorithmVersion: "canary",
        reports: AGENTS.map((agentId, i) => ({ agentId, agentVersion: `${agentId}.1`, role: null, verdict: i % 5 === 0 ? "NEUTRAL" : "SUPPORTIVE", executionStatus: "COMPLETED", confidence: null, evidenceRefs: [`canary:${agentId}`], riskFlags: [], reasoningSummary: "canary: supplied synthetic report", inputSnapshotRef: "canary", errorCode: null })),
        contradictions: [], roleCoverage: { coveredRoles: [], missingRoles: [], unmappedAgents: [] }, agentVersions: Object.fromEntries(AGENTS.map((a) => [a, `${a}.1`])), evidenceIndex: [], missingRequired: [], grantsApproval: false,
        synthesisInputSha256: createHash("sha256").update(`twins-canary-synthesis-input:${candidateId}`).digest("hex"), packageSha256: createHash("sha256").update(`twins-canary-package:${candidateId}`).digest("hex") });
      const all = [...scannerIds, candB], handed: string[] = [];
      for (const u of [uA, uB]) {
        const queue = createCandidateQueue(db, { underlyings: [u] });
        for (let i = 0; i < 20; i++) {
          const claimed = await queue.claimNext(new Date(), []);
          if (!claimed) break;
          handed.push(claimed.id); await queue.complete(claimed.id);
          await storeResearchPackage(db, { candidateId: claimed.id, agentResults: pkg(claimed.id) as never, assessment: "RESEARCH_SUPPORTIVE", haltReason: null });
        }
      }
      check("research", handed.length === all.length && all.every((id) => handed.includes(id)), `the research queue handed out ${handed.length} of ${all.length} candidates`);
      const ready = await q<{ id: string; state: string }>("select id, state from opportunity_candidates where id = any($1::uuid[])", [all]);
      check("research", ready.length === all.length && ready.every((r) => r.state === "READY_FOR_DECISION"), `states: ${ready.map((r) => r.state).join(", ")}`);
      return `${all.length} candidate(s) handed out by the research queue, each READY_FOR_DECISION with a SUPPLIED synthetic package (agents not exercised)`;
    });

    await stage("admin_approval", async () => {
      const before = await candidateVerdicts(db, [candA, candB]);
      check("admin_approval", before.size === 0, "a review existed before the administrator acted");
      for (const id of [candA, candB]) { const r = await reviewCandidate(db, admin, { candidateId: id, decision: "APPROVED", reason: "canary: synthetic approval" }); check("admin_approval", r.status === "APPLIED", `review ${r.status} ${r.code ?? ""}`); }
      const again = await reviewCandidate(db, admin, { candidateId: candB, decision: "REJECTED", reason: "canary: a second review must be refused" });
      check("admin_approval", again.status === "REFUSED" && again.code === "ALREADY_REVIEWED", "a second review was not refused");
      const audited = Number((await q<{ n: number }>("select count(*)::int n from audit_events where event_type = 'candidate.admin_approved' and entity_id = any($1::uuid[])", [[candA, candB]]))[0]?.n ?? 0);
      check("admin_approval", audited === 2, `${audited} approval audit events`);
      return "both approved through the audited door; a second review refused (ALREADY_REVIEWED)";
    });

    await stage("distribution_evaluation", async () => {
      const dist = { policies: () => distributionPolicies(db), dflt: "all" as const, record: (userId: string, x: { candidateId: string; outcome: "DISTRIBUTED" | "WITHHELD"; reason: string; policyVersion: number | null }) => recordDistribution(db, userId, { candidateId: x.candidateId, outcome: x.outcome, reason: x.reason, policyVersion: x.policyVersion }),
        withdrawn: (userId: string, candidateId: string) => withdrawnFrom(db, userId, candidateId), approval: { mode: "required" as const, verdicts: (ids: readonly string[]) => candidateVerdicts(db, ids) } };
      clock = NOW_A; const ra = await runEvaluationCycle({ ...evalDeps(), config: { ...DEFAULT_EVALUATION_CONFIG, enabled: true }, distribution: dist as never, scope: { underlyings: [uA], users: [trader] } });
      clock = NOW_B; const rb = await runEvaluationCycle({ ...evalDeps(), config: { ...DEFAULT_EVALUATION_CONFIG, enabled: true }, distribution: dist as never, scope: { underlyings: [uB], users: [trader] } });
      const held = scannerIds.length - 1; // only the scanner candidate the administrator approved may be distributed; any other waits for a review
      check("distribution_evaluation", ra.distributed === 1 && rb.distributed === 1 && ra.evaluated === 1 && rb.evaluated === 1 && ra.awaitingReview === held && rb.awaitingReview === 0 && ra.failed === 0 && rb.failed === 0,
        `scanner path ${JSON.stringify({ d: ra.distributed, e: ra.evaluated, held: ra.awaitingReview, f: ra.failed })}, trade path ${JSON.stringify({ d: rb.distributed, e: rb.evaluated, held: rb.awaitingReview, f: rb.failed })}`);
      const unreviewed = await q<{ n: number }>("select count(*)::int n from distribution_events where candidate_id = any($1::uuid[])", [scannerIds.filter((id) => id !== candA)]);
      check("distribution_evaluation", Number(unreviewed[0]?.n ?? 0) === 0, "an unreviewed candidate has a distribution record");
      return `distributed only after the administrator's approval (gate required; ${held} unreviewed candidate(s) held, nothing recorded for them) and evaluated: scanner path ${Object.entries(ra.verdicts).map(([k, v]) => `${k} ${v}`).join(", ")}; trade path ${Object.entries(rb.verdicts).map(([k, v]) => `${k} ${v}`).join(", ")}`;
    });

    let decB = "";
    await stage("decision", async () => {
      clock = NOW_A; await runDecisionCycle({ ...evalDeps(), config: { ...DEFAULT_DECISION_CONFIG, enabled: true }, scope: { underlyings: [uA], users: [trader] } });
      clock = NOW_B; await runDecisionCycle({ ...evalDeps(), config: { ...DEFAULT_DECISION_CONFIG, enabled: true }, scope: { underlyings: [uB], users: [trader] } });
      const b = must("decision", (await listDecisions(db, trader, { candidateId: candB, limit: 5 }))[0], "the trade path has no decision");
      check("decision", isExecutionEligibleState(b.outcome) && b.workflowState === "PENDING", `trade path decision ${b.outcome} / ${b.workflowState}`);
      decB = b.id;
      return `trade path ${b.outcome} (execution-eligible) and PENDING the trader's approval (${b.permittedSize?.lots ?? "?"} lot(s), max loss at stop ${b.permittedSize?.maxLossAtStop ?? "?"})`;
    });

    await stage("fixture_guard", async () => {
      const a = must("fixture_guard", (await listDecisions(db, trader, { candidateId: candA, limit: 5 }))[0], "the scanner path has no decision");
      check("fixture_guard", !isExecutionEligibleState(a.outcome), `scanner-path decision ${a.outcome}: fixture data must never be execution-eligible`);
      check("fixture_guard", JSON.stringify(a.explanation ?? "").includes("FIXTURE_CANDIDATE"), "the FIXTURE_CANDIDATE reason is missing");
      clock = NOW_A; let refused = false;
      try { await approveDecision(evalDeps(), { userId: trader, decisionId: a.id, idempotencyKey: `canary-a-${run}` }); } catch { refused = true; }
      check("fixture_guard", refused, "the trader's approval of a fixture-backed decision was NOT refused");
      return `the scanner's fixture-backed decision is ${a.outcome} with FIXTURE_CANDIDATE, and the trader's approval of it is refused`;
    });

    await stage("trader_approval", async () => {
      clock = NOW_B; px.current = { price: 100, asOf: NOW_B.toISOString() };
      const r = await approveDecision(evalDeps(), { userId: trader, decisionId: decB, idempotencyKey: `canary-b-${run}` });
      check("trader_approval", r.status === "APPROVED", `approval ${r.status}`);
      return "the trader's own approval passed a fresh re-check";
    });

    let positionId = "";
    await stage("paper_execution", async () => {
      const r = await requestPaperExecution(execDeps(), { userId: trader, decisionId: decB, mode: "PAPER", idempotencyKey: `canary-x-${run}` });
      const p = must("paper_execution", await getPositionForDecision(db, trader, decB), `execution ${JSON.stringify(r).slice(0, 120)}; no position`);
      check("paper_execution", p.status === "OPEN", `position ${p.status}`);
      positionId = p.id;
      return `paper position OPEN, ${p.quantity} at ${p.avgEntryPrice} (synthetic price)`;
    });

    await stage("position_management", async () => {
      const d = await getDecision(db, trader, decB);
      check("position_management", !!d, "the decision is missing");
      px.current = { price: 104.2, asOf: NOW_B.toISOString() }; await monitorPositions(execDeps());
      const partial = must("position_management", await getPositionForDecision(db, trader, decB), "the position is missing after the first target");
      check("position_management", Number(partial.quantity) > 0 && partial.status === "OPEN", `after the first target: ${partial.status} ${partial.quantity}`);
      px.current = { price: 105, asOf: NOW_B.toISOString() }; await monitorPositions(execDeps());
      px.current = { price: 99, asOf: NOW_B.toISOString() }; await monitorPositions(execDeps());
      const closed = await getPositionForDecision(db, trader, decB);
      check("position_management", closed?.status === "CLOSED", `after the stop: ${closed?.status ?? "missing"}`);
      return `first target taken in part (${partial.quantity} left), stop tightened, then closed on the stop`;
    });

    await stage("outcome", async () => {
      const rows = await q<{ pnl: string; exit_reason: string; r_multiple: string | null }>("select pnl::text, exit_reason, r_multiple::text from trade_outcomes where user_id = $1 and paper_position_id = $2", [trader, positionId]);
      check("outcome", rows.length === 1, `${rows.length} outcome rows for the closed position`);
      const row = must("outcome", rows[0], "no outcome row");
      return `one outcome recorded: P&L ${row.pnl}, exit ${row.exit_reason}${row.r_multiple ? `, ${row.r_multiple}R` : ""}`;
    });
    return result("PASSED", null, migrations);
  } catch (e) {
    const se = e instanceof StageError ? e : new StageError("unknown", e instanceof Error ? e.message.slice(0, 300) : "failed");
    return result("FAILED", { stage: se.stage, message: se.message }, migrations);
  } finally {
    resetRuntimeState();
    await pool.end().catch(() => undefined);
  }
}

/** Writes `canary.json` (atomic rename) and appends to `canary-history.jsonl` (the last 50 runs) in the status directory Operations reads. */
export async function writeCanaryStatus(dir: string, r: CanaryResult): Promise<void> {
  await mkdir(dir, { recursive: true });
  const tmp = join(dir, `.canary.${process.pid}.tmp`); await writeFile(tmp, `${JSON.stringify(r, null, 2)}\n`, { mode: 0o640 }); await rename(tmp, join(dir, "canary.json"));
  let lines: string[] = []; try { lines = (await readFile(join(dir, "canary-history.jsonl"), "utf8")).split("\n").filter(Boolean); } catch { /* first run */ }
  lines.push(JSON.stringify({ outcome: r.outcome, startedAt: r.startedAt, durationMs: r.durationMs, failure: r.failure }));
  const htmp = join(dir, `.canary-history.${process.pid}.tmp`); await writeFile(htmp, `${lines.slice(-50).join("\n")}\n`, { mode: 0o640 }); await rename(htmp, join(dir, "canary-history.jsonl"));
}

export async function main(argv: string[], env: Record<string, string | undefined>, out: (l: string) => void): Promise<number> {
  const i = argv.indexOf("--status-dir"), dir = i >= 0 ? argv[i + 1] : env["TWINS_STATUS_DIR"];
  const target = canaryTarget(env);
  if (!target.ok) {
    out(JSON.stringify({ outcome: "REFUSED", reason: target.reason }));
    if (dir) { const now = new Date().toISOString(); await writeCanaryStatus(dir, { format: CANARY_VERSION, outcome: "REFUSED", startedAt: now, finishedAt: now, durationMs: 0, database: null, dataSource: "SYNTHETIC", stages: [], failure: { stage: "isolation", message: target.reason }, caveats: CAVEATS, code: { commit: env["TWINS_CODE_COMMIT"] ?? null } }); }
    return 2;
  }
  const r = await runCanary({ url: target.url, name: target.name, commit: env["TWINS_CODE_COMMIT"] ?? null, log: (l) => out(l) });
  if (dir) await writeCanaryStatus(dir, r);
  out(JSON.stringify({ outcome: r.outcome, durationMs: r.durationMs, failure: r.failure }));
  return r.outcome === "PASSED" ? 0 : r.outcome === "REFUSED" ? 2 : 1;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  main(process.argv.slice(2), process.env, (l) => console.log(l)).then((code) => process.exit(code), (e) => { console.error("canary crashed", e instanceof Error ? e.message : e); process.exit(1); });
}
