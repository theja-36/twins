/**
 * ACCEPTANCE WORKFLOW 7 (owner's Autonomous Completion Directive, 27 Nov 2026), with ENFORCEABLE regime rules (step 15), on REAL PostgreSQL through the product's own code at every step:
 *   learning proposal -> backtesting -> human review -> controlled strategy release
 * ONE chain, for ONE strategy of ONE trader. The validation dataset and the live bar source are ONE synthetic series, so the canonical regime (`quant-regime-v1`) the live gate reads at decision
 * time can be compared with the label the backtest gives the same bar:
 *   1. version 1 (no rule) is backtested (its run records its code commit), validated and released; twenty paper trades close. At each decision the live gate RECORDS the canonical regime;
 *   2. the learning cycle attributes each outcome to that recorded regime and stores a DEGRADATION finding, a SUSPENSION proposal and an IMPROVEMENT proposal carrying a concrete regime RULE;
 *   3. a PERSON reviews: the suspension is accepted (version 1 stops); the improvement is accepted (recorded only);
 *   4. version 2 = version 1 + the proposed rule. It has no standing: research-only, not releasable, not validatable by a person or on version 1's report; a run on another timeframe is refused;
 *   5. version 2's own backtest ENFORCES the rule (no trade in the excluded regime); the system edge validates it; a person releases it;
 *   6. LIVE, the same rule is ENFORCED: in the excluded regime a candidate is refused (STRATEGY_REGIME_EXCLUDED) and a pending decision is invalidated; in another regime it qualifies, recording the
 *      reading, and still waits for the trader; with no live bar source the rule refuses (REGIME_UNKNOWN, fail closed).
 * WHAT IS SUPPLIED (named where it happens), exactly as in r5EndToEnd: the bars are SYNTHETIC (dataset provenance FIXTURE), so the real validator can only ever answer INSUFFICIENT_EVIDENCE. The
 * PASS reports are inserted as the database owner and labelled `test-fixture-pass`; the lifecycle edge that acts on them is the product's own SYSTEM edge. The research package (supportive), the
 * instrument terms and the regime/liquidity providers are the shared pipeline's synthetic ones. Nothing here is market data or strategy performance.
 */
import { randomBytes, randomUUID } from "node:crypto";
import { writeFileSync } from "node:fs";
import { afterAll, describe, expect, it } from "vitest";
import { appendCapitalProfile, appendRiskPolicy, beginScan, createCandidateQueue, getCandidate, getQuantRun, getQuantStrategy, insertScanCandidates, listDecisions, listQuantLearningFindings, quantAttributedOutcomes, storeResearchPackage, transitionQuantStrategy } from "../../../packages/database/src/index";
import { evaluateCandidateForAccount, memorySpecProvider } from "../../../packages/planning/src/index";
import { approveDecision, runDecisionCycle, DEFAULT_DECISION_CONFIG } from "../../../packages/decision/src/index";
import { monitorPositions, requestPaperExecution } from "../../../packages/execution/src/index";
import { DATASET_FORMAT, DEFAULT_CYCLE_CONFIG, QuantError, addStrategyVersion, compareStrategyVersions, createRun, createStrategy, importDataset, opportunityGate, prepareSeries, regimeAt, reviewFinding, runBacktestCycle, runStrategyLearningCycle, strategyLearning, transitionProblem, transitionStrategy, viewAt,
  type BarInput, type LiveBarSource, type StrategyState } from "../../../packages/quant/src/index";
import { quantApiFromDb } from "../../../apps/api/src/quantApi";
import { FEES as PLAN_FEES, SPEC } from "../../unit/planning/fixtures";
import { closeClients, db, evalDeps, execDeps, fixtureResearchPackage, getDecision, newUser, NOW, owner, ownerShared, px } from "../support/tradingPipeline";

afterAll(async () => { await closeClients(); });
const sfx = randomBytes(3).toString("hex"), U = `WS${sfx.toUpperCase()}`, INSTRUMENT = `NSE:${U}`, ids: Record<string, string> = {};
const specs = memorySpecProvider({ instruments: [{ ...SPEC, underlying: U }], fees: [PLAN_FEES] });
const deps = () => ({ ...evalDeps(), specs }), xdeps = () => ({ ...execDeps(), eval: deps() });
const code = async (p: Promise<unknown>): Promise<string> => p.then(() => "(resolved)", (e: unknown) => (e instanceof QuantError ? e.code : String((e as { code?: string }).code ?? (e as Error).message).slice(0, 60)));
let user: { userId: string; accountId: string };
const me = (): string => user.userId;
type SV = { status: string; strategyVersionId: string | null; strategyVersion: number | null; validationReportId: string | null; regime?: { regime: string | null; verdict: string | null; status: string; timeframeSeconds: number; barAt: string | null } };

/** SYNTHETIC 5-minute bars, 09:15–15:25 IST on weekdays from Friday 1 Nov 2030 up to the pipeline's clock (Monday 6 Jan 2031, 10:30 IST): the last bar opens 10:25 and is complete at the clock. FIXTURE: not market data. */
function series(step: (k: number) => number, vol: (k: number) => number, start = 20000): BarInput[] {
  const out: BarInput[] = []; let p = start, k = 0;
  for (let day = Date.parse("2030-11-01T09:15:00+05:30"); day <= Date.parse("2031-01-06T09:15:00+05:30"); day += 86_400_000) { const dow = new Date(day + 19_800_000).getUTCDay(); if (dow === 0 || dow === 6) continue;
    for (let i = 0; i < 75 && day + i * 300_000 + 300_000 <= NOW.getTime(); i++, k++) { const op = p, cl = Math.max(1000, p + step(k)); out.push({ t: new Date(day + i * 300_000).toISOString(), o: op.toFixed(2), h: (Math.max(op, cl) + 6).toFixed(2), l: (Math.min(op, cl) - 6).toFixed(2), c: cl.toFixed(2), v: String(vol(k)) }); p = cl; } }
  return out;
}
/** A rising staircase: a quiet drift, then every 25th bar a high-volume jump through the prior high (the breakout rule fires on it); the last bar is such a jump. Most breakouts occur in STRONG_UPTREND. */
const BREAKOUT = (k: number): boolean => (k + 10) % 25 === 24;
const DATA = series((k) => (BREAKOUT(k) ? 22 : Math.sin(k / 3) * 3 + 1.0), (k) => (BREAKOUT(k) ? 4000 : 1000));
/** A flat oscillation: a different regime at the clock (SIDEWAYS), no breakouts. */
const OTHER = series((k) => Math.sin(k / 5) * 6, () => 1000);
/** The LIVE bar source the gate reads: by default the same series as the validation dataset. */
const live: { bars: BarInput[] | null } = { bars: DATA };
const liveSource: LiveBarSource = async (q) => (q.exchange === "NSE" && q.underlying === U && q.intervalSeconds === 300 && live.bars ? live.bars.filter((b) => Date.parse(String(b.t)) <= q.to.getTime()).slice(-q.limit) : null);
const GATE = { mode: "ENFORCE" as const, maxValidationAgeDays: 3650 }, gate = opportunityGate(db, GATE, () => NOW, { bars: liveSource }) as NonNullable<ReturnType<typeof opportunityGate>>;
const QFEES = { feeVersion: "test-fees-1", sourceKind: "FIXTURE", sourceRef: null, effectiveFrom: "2020-01-01T00:00:00Z", effectiveTo: null, segment: "TEST", brokerage: { kind: "FLAT", perOrder: "20" }, exchangeChargePct: "0.05", sebiPct: "0.0001", stampDutyBuyPct: "0.003", sttSellPct: "0.0625", sttBuyPct: "0", gstPctOnServices: "18", otherPerOrder: "0" };
const spec = (intervalSeconds = 300) => ({ instruments: [INSTRUMENT], intervalSeconds, from: "2030-11-01", to: "2031-01-06", capital: "1000000", sizing: { kind: "RISK_PCT", riskPct: "1", maxNotionalPct: "200" }, execution: { slippageBps: 2, spreadBps: 4, targetIndex: 0, maxHoldBars: 40, squareOffIntraday: true, allowShort: false, embargoBars: 5 },
  terms: { [INSTRUMENT]: { lotSize: 1, tickSize: "0.05", segment: "TEST", source: "test" } }, fees: [QFEES], split: { kind: "WALK_FORWARD", mode: "ROLLING", trainBars: 900, testBars: 450, folds: 4 }, parameterGrid: [], seed: null });

/** One independent candidate on this test's instrument, through the real pipeline: scan -> research queue -> (SUPPLIED supportive package) -> capital and risk evaluation -> the GATED decision cycle. */
async function candidate(g = gate): Promise<{ candId: string; decisionId: string }> {
  const scan = (await beginScan(db, { scanKind: "TEST", slotKey: randomUUID(), parameters: {}, detectorVersion: "t", dataSource: "LIVE", now: NOW, leaseMs: 60_000 })).scanId;
  const candId = (await insertScanCandidates(db, scan, [{ dedupeKey: randomUUID(), underlying: U, exchange: "NSE", side: "BUY", setup: "BREAKOUT", entryKind: "at", entryLow: 100, entryHigh: 100, stopLoss: 98, targets: [104, 108, 112], invalidation: { price: 98, breachWhen: "BELOW", condition: "x" }, rankScore: 60,
    evidence: [{ kind: "setup", setupClass: "BREAKOUT_LONG", detector: "opportunity-setups-v1", timeframeSeconds: 900, signalBarAt: NOW.toISOString(), reasons: [] }], dataSource: "LIVE", correlationId: randomUUID(), createdAt: new Date("2031-01-06T04:50:00Z"), expiresAt: new Date("2031-01-06T08:00:00Z") } as never])).created[0] as string;
  const q = createCandidateQueue(db, { underlyings: [U] }); await q.claimNext(new Date(), []); await q.complete(candId);
  await storeResearchPackage(db, { candidateId: candId, agentResults: fixtureResearchPackage(candId), assessment: "RESEARCH_SUPPORTIVE", haltReason: null });
  await evaluateCandidateForAccount(deps(), { userId: me(), accountId: user.accountId, candidate: (await getCandidate(db, candId))! });
  await cycle(g);
  return { candId, decisionId: (await listDecisions(db, me(), { candidateId: candId, limit: 5 }))[0]?.id ?? "" };
}
const cycle = (g = gate) => runDecisionCycle({ ...deps(), config: { ...DEFAULT_DECISION_CONFIG, enabled: true }, scope: { underlyings: [U], users: [me()] }, strategyGate: g });
const decisionOf = async (decisionId: string) => { const d = await getDecision(db, me(), decisionId); if (!d) throw new Error("no decision"); const e = d.explanation as { reasons?: Array<{ code: string }>; provenance?: { strategyValidation?: SV } }; return { d, codes: (e.reasons ?? []).map((r) => r.code), sv: e.provenance?.strategyValidation ?? null }; };
/** The trader approves; the paper order fills at 100; then either the price falls through the stop at 98 ("stop"), or it reaches the first target, the stop is tightened and the rest closes ("target"). */
async function paperTrade(decisionId: string, path: "stop" | "target"): Promise<void> {
  const scope = { users: [me()] }, at = (price: number) => { px.current = { price, asOf: NOW.toISOString() }; };
  at(100); await approveDecision(deps(), { userId: me(), decisionId, idempotencyKey: `approve-${decisionId.slice(0, 8)}` });
  await requestPaperExecution(xdeps(), { userId: me(), decisionId, mode: "PAPER", idempotencyKey: `exec-${decisionId.slice(0, 8)}` });
  if (path === "stop") { at(97); await monitorPositions(xdeps(), scope); }
  else { at(104.2); await monitorPositions(xdeps(), scope); at(105); await monitorPositions(xdeps(), scope); at(99); await monitorPositions(xdeps(), scope); }
  at(100);
}
/** A PASS validation report for one run, inserted as the database owner (SUPPLIED: synthetic bars can never earn one), then the product's SYSTEM edge acts on it. */
async function fixturePass(versionId: string, runId: string): Promise<string> {
  return (await (await owner()).query("insert into quant_validation_reports (user_id, strategy_version_id, run_id, policy_version, verdict, criteria) values ($1, $2, $3, 'test-fixture-pass', 'PASS', '[]'::jsonb) returning id", [me(), versionId, runId])).rows[0].id as string;
}
const systemValidate = (reportId: string) => transitionQuantStrategy(db, me(), ids["st"] as string, { to: "VALIDATED", reason: "validation PASS (test-fixture-pass)", actor: "system:validation", validationReportId: reportId, check: (from, facts) => transitionProblem(from as StrategyState, "VALIDATED", "SYSTEM", facts) });
const state = async (): Promise<string | undefined> => (await getQuantStrategy(db, me(), ids["st"] as string))?.strategy.state;
/** The label the BACKTEST gives the last completed bar of a series (`regimeAt` at the signal bar), to compare with what the live gate recorded at the same moment. */
const backtestLabelAtNow = (bars: BarInput[]): string => { const s = prepareSeries(INSTRUMENT, 300, bars); return regimeAt(viewAt(s, s.t.length - 1)).regime; };

describe("acceptance workflow 7: learning proposal -> backtest -> human review -> controlled release, with an ENFORCED regime rule", () => {
  it("version 1: backtested with its code commit, validated by the system, released by a person; twenty paper trades, each decision recording the canonical regime", async () => {
    user = await newUser(); const c = await ownerShared();
    await c.query("insert into user_execution_permissions (user_id, account_id, mode, enabled, changed_by) values ($1, $2, 'PAPER', true, 'test')", [me(), user.accountId]);
    await appendCapitalProfile(db, me(), { accountId: user.accountId, totalCapital: "1000000", availableCapital: "1000000", maxPositionNotionalPct: null, effectiveFrom: new Date("2030-01-01T00:00:00Z"), createdBy: "test" });
    await appendRiskPolicy(db, me(), { accountId: user.accountId, riskPercent: "1", maxRiskPerTrade: null, maxDailyLoss: "20000", maxConcurrentPositions: 20, maxLots: 1000, minRewardToRisk: "1.5", allowedUnderlyings: [], maxDrawdownPct: null, maxPortfolioExposurePct: null, maxCorrelatedRiskPct: null, effectiveFrom: new Date("2030-01-01T00:00:00Z"), createdBy: "test" });
    ids["ds"] = (await importDataset(db, me(), { format: DATASET_FORMAT, datasetKey: `wf7-${sfx}`, version: "v1", provider: "synthetic-test", provenance: "FIXTURE", licenceNote: "Synthetic bars generated by the test suite. Not market data.", series: [{ instrument: INSTRUMENT, intervalSeconds: 300, adjustment: "RAW", bars: DATA }] })).dataset.id;
    ids["st"] = (await createStrategy(db, me(), { name: `Breakout wf7 ${sfx}`, category: "BREAKOUT", hypothesis: "Breakouts continue (a synthetic test strategy, not a claim)." })).strategy.id;
    ids["v1"] = (await addStrategyVersion(db, me(), ids["st"], { family: "SETUP_BREAKOUT_LONG", universe: [INSTRUMENT], timeframeSeconds: [300] })).version.id;
    await transitionStrategy(db, me(), ids["st"], { to: "CANDIDATE", reason: "ready for a validation run" }); await transitionStrategy(db, me(), ids["st"], { to: "VALIDATION_PENDING", reason: "validation requested" });
    ids["run1"] = (await createRun(db, me(), { strategyVersionId: ids["v1"], datasetId: ids["ds"], name: "v1 walk-forward on fixture bars", spec: spec() })).run.id;
    expect(await runBacktestCycle({ db, config: { ...DEFAULT_CYCLE_CONFIG, enabled: true }, only: [me()], codeCommit: "c0ffee1" })).toMatchObject({ completed: 1, failed: 0 });
    const r1 = await getQuantRun(db, me(), ids["run1"]); expect(r1?.run).toMatchObject({ status: "COMPLETED", codeCommit: "c0ffee1" }); expect(r1?.report).toMatchObject({ verdict: "INSUFFICIENT_EVIDENCE" }); // fixture data validates nothing
    expect(await state()).toBe("CANDIDATE");
    ids["rep1"] = await fixturePass(ids["v1"], ids["run1"]);
    await transitionStrategy(db, me(), ids["st"], { to: "VALIDATION_PENDING", reason: "validation requested again" }); expect((await systemValidate(ids["rep1"])).ok).toBe(true);
    expect((await transitionStrategy(db, me(), ids["st"], { to: "APPROVED_FOR_PAPER", reason: "version 1 reviewed and released to paper" })).state).toBe("APPROVED_FOR_PAPER");
    ids["regime"] = backtestLabelAtNow(DATA); expect(["INSUFFICIENT_DATA", "UNCERTAIN"]).not.toContain(ids["regime"]);
    for (let i = 0; i < 20; i++) {
      const x = await candidate(), dd = await decisionOf(x.decisionId);
      expect([dd.d.outcome, dd.sv?.status, dd.sv?.strategyVersionId], `trade ${i}`).toEqual(["QUALIFIED", "ELIGIBLE", ids["v1"]]);
      // CANONICAL: what the live gate read at decision time is the label the backtest gives the same bar; version 1 has no rule, so it decided nothing
      expect(dd.sv?.regime).toMatchObject({ status: "OK", regime: ids["regime"], timeframeSeconds: 300, verdict: null, barAt: "2031-01-06T04:55:00.000Z" });
      await paperTrade(x.decisionId, i % 4 === 3 ? "target" : "stop");
    }
    const rows = await quantAttributedOutcomes(db, me(), { strategyId: ids["st"], limit: 100 });
    expect(rows).toHaveLength(20); expect(new Set(rows.map((r) => r.strategyVersionId))).toEqual(new Set([ids["v1"]])); expect(rows.every((r) => r.decisionRegime?.regime === ids["regime"])).toBe(true);
  }, 600_000);

  it("the learning cycle PROPOSES from the sample, attributing each trade to the regime recorded at its decision; the improvement carries a concrete rule", async () => {
    const l = await strategyLearning(db, me(), ids["st"] as string);
    expect(l?.report).toMatchObject({ status: "ASSESSED", attributed: 20, verifiable: 20, severity: "ALERT" }); expect(l?.report.signals.map((s) => s.code)).toContain("NEGATIVE_EXPECTANCY");
    expect(l?.report.trades.every((t) => t.regime === ids["regime"])).toBe(true);
    // OL-07 (steps 21 and 29): each real paper trade's result splits exactly into plan, entry, exit fills and costs (planned-risk units); every exit recorded the level it was meant for
    const fx = l?.report.trades.map((t) => t.effects) ?? []; expect(fx.every((e) => !!e && e.exitR !== null)).toBe(true);
    for (const e of fx) expect(Math.abs(e!.planR + e!.entryR + (e!.exitR as number) - e!.costsR - e!.netR)).toBeLessThan(1e-5);
    // by hand, a STOP trade (15 of the 20): entry 100 filled at 100 x 1.0005 = 100.05; the stop 98 hit at 97, sold at 97 x 0.9995 = 96.9515. Unit 2:
    //   planR (98 - 100)/2 = -1 exactly (the plan lost its planned risk, no more); entryR (100 - 100.05)/2 = -0.025; exitR (96.9515 - 98)/2 = -0.52425 (the gap through the stop, and slippage)
    expect(fx.filter((e) => e!.planR === -1 && e!.entryR === -0.025 && e!.exitR === -0.52425)).toHaveLength(15); // exactly the fifteen stop trades (they all close at the fixed clock, so the list order says nothing)
    expect(l?.report.effects).toMatchObject({ trades: 20, exitMeasured: 20 }); expect(l?.report.effects?.meanNetR).toBeLessThan(0); expect(l?.report.effects?.meanExitR).toBeLessThan(0); // most of the twenty were stopped out, through the stop
    expect(await runStrategyLearningCycle({ db, config: { enabled: true, maxUsers: 50 }, only: [me()] })).toMatchObject({ strategies: 1, findings: 1, proposals: 2, failed: 0 });
    expect(await runStrategyLearningCycle({ db, config: { enabled: true, maxUsers: 50 }, only: [me()] })).toMatchObject({ findings: 0, proposals: 0 }); // stored once
    const f = await listQuantLearningFindings(db, me(), { strategyId: ids["st"] as string, limit: 10 });
    expect(f.map((x) => [x.kind, x.review]).sort()).toEqual([["DEGRADATION", null], ["IMPROVEMENT_PROPOSAL", null], ["SUSPENSION_PROPOSAL", null]]);
    const imp = f.find((x) => x.kind === "IMPROVEMENT_PROPOSAL")!; ids["imp"] = imp.id; ids["sus"] = f.find((x) => x.kind === "SUSPENSION_PROPOSAL")!.id;
    expect(imp).toMatchObject({ strategyVersionId: ids["v1"], severity: "WATCH" }); expect(imp.evidence["regime"]).toBe(ids["regime"]);
    expect(imp.evidence["suggestedRegimeRule"]).toEqual({ regimeVersion: "quant-regime-v1", timeframeSeconds: 300, exclude: [ids["regime"]] });
    expect(await state()).toBe("APPROVED_FOR_PAPER"); // the cycle proposed; it did not act
  });

  it("HUMAN REVIEW: the person accepts the suspension (version 1 stops) and the improvement (recorded only); each review is final", async () => {
    expect(await code(reviewFinding(db, me(), ids["imp"] as string, { decision: "ACCEPTED", reason: "no" }))).toBe("VALIDATION");
    expect(await reviewFinding(db, me(), ids["imp"] as string, { decision: "ACCEPTED", reason: `research a version whose rule excludes ${ids["regime"]}` })).toMatchObject({ applied: null, notApplied: null, finding: { review: { decision: "ACCEPTED", actor: `user:${me().slice(0, 8)}` } } });
    expect(await state()).toBe("APPROVED_FOR_PAPER"); // accepting an improvement changes nothing by itself
    expect(await reviewFinding(db, me(), ids["sus"] as string, { decision: "ACCEPTED", reason: "fifteen stops in twenty: suspend version 1" })).toMatchObject({ applied: { to: "SUSPENDED" } });
    expect(await state()).toBe("SUSPENDED");
    expect(await code(reviewFinding(db, me(), ids["imp"] as string, { decision: "DISMISSED", reason: "changed my mind later" }))).toBe("ALREADY_REVIEWED");
    expect((await decisionOf((await candidate()).decisionId)).sv?.status).toBe("SUSPENDED");
  });

  it("version 2 = version 1 + the proposed rule; it has NO standing until it earns its own, and a run on another timeframe is refused", async () => {
    const rule = (await listQuantLearningFindings(db, me(), { strategyId: ids["st"] as string, limit: 10 })).find((x) => x.id === ids["imp"])!.evidence["suggestedRegimeRule"];
    const v2 = await addStrategyVersion(db, me(), ids["st"] as string, { family: "SETUP_BREAKOUT_LONG", universe: [INSTRUMENT], timeframeSeconds: [300], regimeRule: rule }); // version 1 exactly, plus the rule: the rule is the only difference
    expect(v2).toMatchObject({ status: "CREATED", version: { version: 2, definition: { regimeRule: { regimeVersion: "quant-regime-v1", timeframeSeconds: 300, exclude: [ids["regime"]] } } } }); ids["v2"] = v2.version.id;
    expect(await state()).toBe("RESEARCH");
    expect((await decisionOf((await candidate()).decisionId)).sv).toMatchObject({ status: "RESEARCH_ONLY", strategyVersionId: ids["v2"], validationReportId: null });
    expect(await code(transitionStrategy(db, me(), ids["st"] as string, { to: "APPROVED_FOR_PAPER", reason: "release it straight away" }))).toBe("ILLEGAL_TRANSITION");
    await transitionStrategy(db, me(), ids["st"] as string, { to: "CANDIDATE", reason: "version 2 is ready for a validation run" }); await transitionStrategy(db, me(), ids["st"] as string, { to: "VALIDATION_PENDING", reason: "validation requested" });
    expect(await code(transitionStrategy(db, me(), ids["st"] as string, { to: "VALIDATED", reason: "I am sure it works" }))).toBe("SYSTEM_ONLY_TRANSITION");
    expect(await systemValidate(ids["rep1"] as string)).toMatchObject({ ok: false, reason: "NO_PASSING_VALIDATION" }); // version 1's report is not version 2's
    expect(await code(createRun(db, me(), { strategyVersionId: ids["v2"] as string, datasetId: ids["ds"] as string, name: "v2 on 15-minute bars", spec: spec(900) }))).toBe("REGIME_TIMEFRAME_MISMATCH"); // the rule reads 5-minute bars
  });

  it("BACKTEST ENFORCES the rule: version 2's own run trades nowhere the rule excludes; then the system edge and a person's release", async () => {
    ids["run2"] = (await createRun(db, me(), { strategyVersionId: ids["v2"] as string, datasetId: ids["ds"] as string, name: "v2 walk-forward on fixture bars", spec: spec() })).run.id;
    expect(await runBacktestCycle({ db, config: { ...DEFAULT_CYCLE_CONFIG, enabled: true }, only: [me()], codeCommit: "c0ffee2" })).toMatchObject({ completed: 1, failed: 0 });
    const r2 = await getQuantRun(db, me(), ids["run2"] as string); expect(r2?.run).toMatchObject({ status: "COMPLETED", codeCommit: "c0ffee2" }); expect(r2?.report).toMatchObject({ verdict: "INSUFFICIENT_EVIDENCE" });
    const summary = r2?.run.summary as { regimeRule?: unknown; skipped: Record<string, number> };
    expect(summary.regimeRule).toEqual({ regimeVersion: "quant-regime-v1", timeframeSeconds: 300, exclude: [ids["regime"]] });
    const regimesOf = async (run: string) => (await (await ownerShared()).query("select detail->>'regime' r, count(*)::int n from quant_backtest_trades where run_id = $1 group by 1 order by 1", [run])).rows as Array<{ r: string; n: number }>;
    const t1 = await regimesOf(ids["run1"] as string), t2 = await regimesOf(ids["run2"] as string);
    // version 1 (no rule) traded mostly in the regime the proposal excludes; version 2, identical but for the rule, enters NOTHING there and nothing without a known regime, and keeps the rest
    expect(t1.find((x) => x.r === ids["regime"])?.n).toBeGreaterThan(10);
    expect(t2.some((x) => x.r === ids["regime"] || x.r === "INSUFFICIENT_DATA")).toBe(false); expect(t2.length).toBeGreaterThan(0);
    expect(summary.skipped["REGIME_EXCLUDED"]).toBeGreaterThan(10); // the refused signals are counted (no signal fell before the regime has a label, so there is no REGIME_UNKNOWN here; the unit suite covers it)
    expect(await state()).toBe("CANDIDATE");
    ids["rep2"] = await fixturePass(ids["v2"] as string, ids["run2"] as string);
    await transitionStrategy(db, me(), ids["st"] as string, { to: "VALIDATION_PENDING", reason: "validation requested again" }); expect((await systemValidate(ids["rep2"] as string)).ok).toBe(true);
    expect((await transitionStrategy(db, me(), ids["st"] as string, { to: "APPROVED_FOR_PAPER", reason: "version 2 reviewed against the learning proposal and released to paper" })).state).toBe("APPROVED_FOR_PAPER");
  }, 300_000);

  it("LIVE ENFORCES the same rule: refused in the excluded regime, qualified in another (still pending the trader), a pending decision invalidated when the regime turns, refused with no bars", async () => {
    // the regime at the clock is the excluded one: refused, recorded on the link as REGIME_EXCLUDED
    const ex = await decisionOf((await candidate()).decisionId);
    expect([ex.d.outcome, ex.codes.includes("STRATEGY_REGIME_EXCLUDED"), ex.sv?.status, ex.sv?.strategyVersionId]).toEqual(["EVALUATION_ONLY", true, "REGIME_EXCLUDED", ids["v2"]]);
    expect(ex.sv?.regime).toMatchObject({ status: "OK", regime: ids["regime"], verdict: "EXCLUDED" });
    expect(await code(approveDecision(deps(), { userId: me(), decisionId: ex.d.id, idempotencyKey: `approve-${ex.d.id.slice(0, 8)}` }))).toBe("NOT_QUALIFIED"); // nobody can approve it either
    // another regime on the live bars: the same version qualifies, records the reading, and waits for the trader
    live.bars = OTHER; const allowedLabel = backtestLabelAtNow(OTHER); expect(allowedLabel).not.toBe(ids["regime"]);
    const ok = await decisionOf((await candidate()).decisionId);
    expect([ok.d.outcome, ok.d.workflowState]).toEqual(["QUALIFIED", "PENDING"]);
    expect(ok.sv).toMatchObject({ status: "ELIGIBLE", strategyVersionId: ids["v2"], strategyVersion: 2, validationReportId: ids["rep2"], regime: { status: "OK", regime: allowedLabel, verdict: "ALLOWED" } });
    // the regime turns back: the next cycle cancels that pending decision (nothing waits for approval against the rule)
    live.bars = DATA; const r = await cycle(); expect(r.invalidated).toBeGreaterThanOrEqual(1);
    expect((await decisionOf(ok.d.id)).d.workflowState).toBe("CANCELLED"); // a PENDING decision is cancelled (an APPROVED, unopened one would be invalidated: r5EndToEnd)
    // no live bars at all: the rule cannot be checked, so it refuses (fail closed); a gate without a source refuses too
    live.bars = null; const un = await decisionOf((await candidate()).decisionId);
    expect([un.d.outcome, un.codes.includes("STRATEGY_REGIME_UNKNOWN"), un.sv?.status, un.sv?.regime?.status]).toEqual(["EVALUATION_ONLY", true, "REGIME_UNKNOWN", "NO_BARS"]);
    const blind = opportunityGate(db, GATE, () => NOW) as NonNullable<ReturnType<typeof opportunityGate>>;
    expect((await decisionOf((await candidate(blind)).decisionId)).sv).toMatchObject({ status: "REGIME_UNKNOWN", regime: { status: "NO_SOURCE" } });
    live.bars = DATA;
    // the record: who moved the strategy, and version 1's history kept apart
    const st = await getQuantStrategy(db, me(), ids["st"] as string), u = `user:${me().slice(0, 8)}`;
    expect(st?.events.slice(0, 2).map((e) => [e.from, e.to, e.actor])).toEqual([["VALIDATED", "APPROVED_FOR_PAPER", u], ["VALIDATION_PENDING", "VALIDATED", "system:validation"]]);
    expect(st?.events.find((e) => e.to === "SUSPENDED")?.reason).toMatch(/^accepted degradation proposal/);
    const l = await strategyLearning(db, me(), ids["st"] as string); expect(l?.versions.map((v) => [v.version, v.attributed])).toEqual([[2, 0], [1, 20]]);
    expect((await compareStrategyVersions(db, me(), ids["st"] as string, 1, 2))?.caution).toContain("version 2 has 0 paper trade(s): fewer than 20, so its paper figures are not evidence");
    const links = (await (await ownerShared()).query("select status, count(*)::int n from quant_opportunity_links where user_id = $1 group by 1 order by 1", [me()])).rows;
    expect(links).toEqual(expect.arrayContaining([{ status: "REGIME_EXCLUDED", n: expect.any(Number) }, { status: "REGIME_UNKNOWN", n: expect.any(Number) }])); // migration 0093's statuses, stored
  }, 300_000);

  it("real service output for the browser tests (captured only when R5_CAPTURE=1): the API's own responses with a regime rule, a regime reading and the two new statuses", async () => {
    const a = quantApiFromDb(db, { gate: GATE }), cap = { opportunityLinks: await a.opportunityLinks(me()), strategy: await a.strategy(me(), ids["st"] as string), learning: await a.learning(me()), strategyLearning: await a.strategyLearning(me(), ids["st"] as string) };
    const links = (cap.opportunityLinks as { links: Array<{ status: string; detail: Record<string, unknown> }> }).links;
    expect(links.some((l) => l.status === "REGIME_EXCLUDED" && (l.detail["regime"] as { verdict?: string } | undefined)?.verdict === "EXCLUDED")).toBe(true); expect(links.some((l) => l.status === "REGIME_UNKNOWN")).toBe(true);
    expect((cap.strategy as { versions: Array<{ version: number; definition: Record<string, unknown> }> }).versions.find((v) => v.version === 2)?.definition["regimeRule"]).toEqual({ regimeVersion: "quant-regime-v1", timeframeSeconds: 300, exclude: [ids["regime"]] });
    if (process.env["R5_CAPTURE"] === "1") writeFileSync("frontend/e2e/fixtures/r15.regime.sample.json", JSON.stringify(cap, null, 1));
  });
});
