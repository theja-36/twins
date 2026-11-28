/**
 * ACCEPTANCE WORKFLOW 7 (owner's Autonomous Completion Directive, 27 Nov 2026) on REAL PostgreSQL, through the product's own code at every step:
 *   learning proposal -> backtesting -> human review -> controlled strategy release
 * ONE chain, for ONE strategy of ONE trader:
 *   1. version 1 is backtested (the run records its code commit), validated and approved for paper; twenty paper trades on it close, most at the stop;
 *   2. the learning cycle reads those outcomes against the validation baseline, with each trade's market regime taken from the validation dataset's own bars, and stores a DEGRADATION finding,
 *      a SUSPENSION proposal and an IMPROVEMENT proposal for the regime the losses came from. It proposes; it changes nothing;
 *   3. a PERSON reviews: the suspension is accepted (version 1 stops feeding paper opportunities); the improvement is accepted, which records the decision and changes nothing by itself;
 *   4. the person writes version 2. Version 1's evidence does not carry over: until version 2 has its own backtest and its own passing validation, every candidate is research-only, a person
 *      cannot approve it for paper and cannot assert validation, and the system cannot validate it on another version's report;
 *   5. version 2 is backtested (its own run and code commit), validated by the SYSTEM edge, then RELEASED by a person (APPROVED_FOR_PAPER). Only then does a candidate qualify, recording version 2 and
 *      its report, and it still waits for the trader's own approval. Version 1's paper history stays attributed to version 1.
 * WHAT IS SUPPLIED (named where it happens), exactly as in r5EndToEnd: the bars are SYNTHETIC (dataset provenance FIXTURE), so the real validator can only ever answer INSUFFICIENT_EVIDENCE. The
 * PASS reports are inserted as the database owner and labelled `test-fixture-pass`; the lifecycle edge that acts on them is the product's own SYSTEM edge. The research package (supportive), the
 * instrument terms and the regime/liquidity providers are the shared pipeline's synthetic ones. Nothing here is market data or strategy performance.
 * NAMED LIMIT (asserted below, not hidden): a strategy definition has no regime filter. The regime exclusion the improvement proposal recommends can be written into version 2 only as a text
 * `invalidConditions` entry, which neither the backtest engine nor the opportunity gate enforces. See docs/twins/ACCEPTANCE_WORKFLOWS.md, workflow 7.
 */
import { randomBytes, randomUUID } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { appendCapitalProfile, appendRiskPolicy, beginScan, createCandidateQueue, getCandidate, getQuantRun, getQuantStrategy, insertScanCandidates, listDecisions, listQuantLearningFindings, quantAttributedOutcomes, storeResearchPackage, transitionQuantStrategy } from "../../../packages/database/src/index";
import { evaluateCandidateForAccount, memorySpecProvider } from "../../../packages/planning/src/index";
import { approveDecision, runDecisionCycle, DEFAULT_DECISION_CONFIG } from "../../../packages/decision/src/index";
import { monitorPositions, requestPaperExecution } from "../../../packages/execution/src/index";
import { DATASET_FORMAT, DEFAULT_CYCLE_CONFIG, QuantError, addStrategyVersion, compareStrategyVersions, createRun, createStrategy, importDataset, opportunityGate, reviewFinding, runBacktestCycle, runStrategyLearningCycle, strategyLearning, transitionProblem, transitionStrategy,
  type StrategyState } from "../../../packages/quant/src/index";
import { FEES as PLAN_FEES, SPEC } from "../../unit/planning/fixtures";
import { closeClients, db, evalDeps, execDeps, fixtureResearchPackage, getDecision, newUser, NOW, owner, ownerShared, px } from "../support/tradingPipeline";

afterAll(async () => { await closeClients(); });
const sfx = randomBytes(3).toString("hex"), U = `WS${sfx.toUpperCase()}`, INSTRUMENT = `NSE:${U}`, ids: Record<string, string> = {};
const GATE = { mode: "ENFORCE" as const, maxValidationAgeDays: 3650 }, gate = opportunityGate(db, GATE, () => NOW) as NonNullable<ReturnType<typeof opportunityGate>>;
const specs = memorySpecProvider({ instruments: [{ ...SPEC, underlying: U }], fees: [PLAN_FEES] });
const deps = () => ({ ...evalDeps(), specs }), xdeps = () => ({ ...execDeps(), eval: deps() });
const code = async (p: Promise<unknown>): Promise<string> => p.then(() => "(resolved)", (e: unknown) => (e instanceof QuantError ? e.code : String((e as { code?: string }).code ?? (e as Error).message).slice(0, 60)));
let user: { userId: string; accountId: string };
const me = (): string => user.userId;
type SV = { status: string; strategyVersionId: string | null; strategyVersion: number | null; validationReportId: string | null };

/**
 * SYNTHETIC 5-minute bars for this test's instrument, 09:15–15:25 IST on the weekdays of the 64 days BEFORE TODAY (IST). FIXTURE provenance: not market data. The bar VALUES are deterministic;
 * only their dates follow the real clock, for this reason: a paper entry (order, fill, position) is stamped by the DATABASE clock (`now()`), while the shared pipeline runs the APPLICATION clock at
 * 2031 (so exits and `closed_at` are 2031). The learning engine reads each trade's regime at its recorded `opened_at`, i.e. the real date, from the last validation bar at most five days earlier.
 * In production the two clocks are the same clock; the split shows only under a fixed test clock (recorded in docs/twins/ACCEPTANCE_WORKFLOWS.md, workflow 7).
 */
const DAY = 86_400_000, IST = 19_800_000, todayIst = Math.floor((Date.now() + IST) / DAY) * DAY - IST, ymd = (ms: number) => new Date(ms + IST).toISOString().slice(0, 10);
function bars(): Array<{ t: string; o: string; h: string; l: string; c: string; v: string }> {
  const out = []; let p = 20000, k = 0;
  for (let back = 64; back >= 1; back--) { const day = todayIst - back * DAY + 33_300_000, dow = new Date(day + IST).getUTCDay(); if (dow === 0 || dow === 6) continue; // 09:15 IST
    for (let i = 0; i < 75; i++, k++) { const dlt = Math.sin((k + 7) / 11) * 9 + Math.sin(k / 37) * 14 + (k % 17 === 0 ? 11 : -0.6), op = p, cl = Math.max(1000, p + dlt); out.push({ t: new Date(day + i * 300_000).toISOString(), o: op.toFixed(2), h: (Math.max(op, cl) + 6).toFixed(2), l: (Math.min(op, cl) - 6).toFixed(2), c: cl.toFixed(2), v: String(1000 + (k % 13) * 50) }); p = cl; } }
  return out;
}
const QFEES = { feeVersion: "test-fees-1", sourceKind: "FIXTURE", sourceRef: null, effectiveFrom: "2020-01-01T00:00:00Z", effectiveTo: null, segment: "TEST", brokerage: { kind: "FLAT", perOrder: "20" }, exchangeChargePct: "0.05", sebiPct: "0.0001", stampDutyBuyPct: "0.003", sttSellPct: "0.0625", sttBuyPct: "0", gstPctOnServices: "18", otherPerOrder: "0" };
const spec = { instruments: [INSTRUMENT], intervalSeconds: 300, from: ymd(todayIst - 66 * DAY), to: ymd(todayIst + DAY), capital: "1000000", sizing: { kind: "RISK_PCT", riskPct: "1", maxNotionalPct: "200" }, execution: { slippageBps: 2, spreadBps: 4, targetIndex: 0, maxHoldBars: 40, squareOffIntraday: true, allowShort: false, embargoBars: 5 },
  terms: { [INSTRUMENT]: { lotSize: 1, tickSize: "0.05", segment: "TEST", source: "test" } }, fees: [QFEES], split: { kind: "WALK_FORWARD", mode: "ROLLING", trainBars: 900, testBars: 450, folds: 4 }, parameterGrid: [], seed: null };

/** One independent candidate on this test's instrument, through the real pipeline: scan -> research queue -> (SUPPLIED supportive package) -> capital and risk evaluation -> the GATED decision cycle. */
async function candidate(): Promise<{ candId: string; decisionId: string }> {
  const scan = (await beginScan(db, { scanKind: "TEST", slotKey: randomUUID(), parameters: {}, detectorVersion: "t", dataSource: "LIVE", now: NOW, leaseMs: 60_000 })).scanId;
  const candId = (await insertScanCandidates(db, scan, [{ dedupeKey: randomUUID(), underlying: U, exchange: "NSE", side: "BUY", setup: "BREAKOUT", entryKind: "at", entryLow: 100, entryHigh: 100, stopLoss: 98, targets: [104, 108, 112], invalidation: { price: 98, breachWhen: "BELOW", condition: "x" }, rankScore: 60,
    evidence: [{ kind: "setup", setupClass: "BREAKOUT_LONG", detector: "opportunity-setups-v1", timeframeSeconds: 900, signalBarAt: NOW.toISOString(), reasons: [] }], dataSource: "LIVE", correlationId: randomUUID(), createdAt: new Date("2031-01-06T04:50:00Z"), expiresAt: new Date("2031-01-06T08:00:00Z") } as never])).created[0] as string;
  const q = createCandidateQueue(db, { underlyings: [U] }); await q.claimNext(new Date(), []); await q.complete(candId);
  await storeResearchPackage(db, { candidateId: candId, agentResults: fixtureResearchPackage(candId), assessment: "RESEARCH_SUPPORTIVE", haltReason: null });
  await evaluateCandidateForAccount(deps(), { userId: me(), accountId: user.accountId, candidate: (await getCandidate(db, candId))! });
  await runDecisionCycle({ ...deps(), config: { ...DEFAULT_DECISION_CONFIG, enabled: true }, scope: { underlyings: [U], users: [me()] }, strategyGate: gate });
  return { candId, decisionId: (await listDecisions(db, me(), { candidateId: candId, limit: 5 }))[0]?.id ?? "" };
}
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

describe("acceptance workflow 7: learning proposal -> backtest -> human review -> controlled release", () => {
  it("version 1: backtested with its code commit, validated by the system, approved for paper by a person; twenty paper trades close", async () => {
    user = await newUser(); const c = await ownerShared();
    await c.query("insert into user_execution_permissions (user_id, account_id, mode, enabled, changed_by) values ($1, $2, 'PAPER', true, 'test')", [me(), user.accountId]);
    await appendCapitalProfile(db, me(), { accountId: user.accountId, totalCapital: "1000000", availableCapital: "1000000", maxPositionNotionalPct: null, effectiveFrom: new Date("2030-01-01T00:00:00Z"), createdBy: "test" });
    await appendRiskPolicy(db, me(), { accountId: user.accountId, riskPercent: "1", maxRiskPerTrade: null, maxDailyLoss: "20000", maxConcurrentPositions: 20, maxLots: 1000, minRewardToRisk: "1.5", allowedUnderlyings: [], maxDrawdownPct: null, maxPortfolioExposurePct: null, maxCorrelatedRiskPct: null, effectiveFrom: new Date("2030-01-01T00:00:00Z"), createdBy: "test" });
    const ds = await importDataset(db, me(), { format: DATASET_FORMAT, datasetKey: `wf7-${sfx}`, version: "v1", provider: "synthetic-test", provenance: "FIXTURE", licenceNote: "Synthetic bars generated by the test suite. Not market data.", series: [{ instrument: INSTRUMENT, intervalSeconds: 300, adjustment: "RAW", bars: bars() }] }); ids["ds"] = ds.dataset.id;
    const st = await createStrategy(db, me(), { name: `Breakout wf7 ${sfx}`, category: "BREAKOUT", hypothesis: "Breakouts continue (a synthetic test strategy, not a claim)." }); ids["st"] = st.strategy.id;
    ids["v1"] = (await addStrategyVersion(db, me(), ids["st"], { family: "SETUP_BREAKOUT_LONG", universe: [INSTRUMENT], timeframeSeconds: [300] })).version.id;
    await transitionStrategy(db, me(), ids["st"], { to: "CANDIDATE", reason: "ready for a validation run" }); await transitionStrategy(db, me(), ids["st"], { to: "VALIDATION_PENDING", reason: "validation requested" });
    ids["run1"] = (await createRun(db, me(), { strategyVersionId: ids["v1"], datasetId: ids["ds"], name: "v1 walk-forward on fixture bars", spec })).run.id;
    expect(await runBacktestCycle({ db, config: { ...DEFAULT_CYCLE_CONFIG, enabled: true }, only: [me()], codeCommit: "c0ffee1" })).toMatchObject({ completed: 1, failed: 0 });
    const r1 = await getQuantRun(db, me(), ids["run1"]); expect(r1?.run).toMatchObject({ status: "COMPLETED", codeCommit: "c0ffee1" }); expect(r1?.report).toMatchObject({ verdict: "INSUFFICIENT_EVIDENCE" }); // fixture data validates nothing
    expect(await state()).toBe("CANDIDATE");
    ids["rep1"] = await fixturePass(ids["v1"], ids["run1"]);
    await transitionStrategy(db, me(), ids["st"], { to: "VALIDATION_PENDING", reason: "validation requested again" }); expect((await systemValidate(ids["rep1"])).ok).toBe(true);
    expect((await transitionStrategy(db, me(), ids["st"], { to: "APPROVED_FOR_PAPER", reason: "version 1 reviewed and released to paper" })).state).toBe("APPROVED_FOR_PAPER");
    // twenty paper trades on version 1: fifteen stopped out, five reach the first target
    for (let i = 0; i < 20; i++) { const x = await candidate(), dd = await decisionOf(x.decisionId); expect([dd.d.outcome, dd.sv?.status, dd.sv?.strategyVersionId], `trade ${i}`).toEqual(["QUALIFIED", "ELIGIBLE", ids["v1"]]); await paperTrade(x.decisionId, i % 4 === 3 ? "target" : "stop"); }
    const rows = await quantAttributedOutcomes(db, me(), { strategyId: ids["st"], limit: 100 });
    expect(rows).toHaveLength(20); expect(new Set(rows.map((r) => r.strategyVersionId))).toEqual(new Set([ids["v1"]])); expect(rows.every((r) => r.pnl !== null && r.rMultiple !== null)).toBe(true);
    expect(rows.every((r) => r.closedAt === NOW.toISOString() && Math.abs(Date.parse(r.openedAt as string) - Date.now()) < 3_600_000)).toBe(true); // the clock split named above: exit on the app clock, entry on the database clock
  }, 600_000);

  it("the learning cycle PROPOSES from the sample: a degradation finding, a suspension and a regime IMPROVEMENT proposal, each stored once; nothing about the strategy changes", async () => {
    const l = await strategyLearning(db, me(), ids["st"] as string);
    expect(l?.report).toMatchObject({ status: "ASSESSED", attributed: 20, verifiable: 20, severity: "ALERT" }); expect(l?.report.signals.map((s) => s.code)).toContain("NEGATIVE_EXPECTANCY");
    expect(l?.report.baseline).toMatchObject({ reportId: ids["rep1"], runId: ids["run1"] });
    const regimes = [...new Set(l?.report.trades.map((t) => t.regime))]; expect(regimes).toHaveLength(1); ids["regime"] = regimes[0] as string; // every trade opened at the same clock: one regime, read from the validation bars
    expect(["NOT_AVAILABLE", "INSUFFICIENT_DATA"]).not.toContain(ids["regime"]);
    expect(l?.report.proposals.map((p) => p.kind).sort()).toEqual(["IMPROVEMENT_PROPOSAL", "SUSPENSION_PROPOSAL"]);
    expect(await runStrategyLearningCycle({ db, config: { enabled: true, maxUsers: 50 }, only: [me()] })).toMatchObject({ strategies: 1, findings: 1, proposals: 2, failed: 0 });
    expect(await runStrategyLearningCycle({ db, config: { enabled: true, maxUsers: 50 }, only: [me()] })).toMatchObject({ findings: 0, proposals: 0 }); // stored once
    const f = await listQuantLearningFindings(db, me(), { strategyId: ids["st"] as string, limit: 10 });
    expect(f.map((x) => [x.kind, x.review]).sort()).toEqual([["DEGRADATION", null], ["IMPROVEMENT_PROPOSAL", null], ["SUSPENSION_PROPOSAL", null]]);
    const imp = f.find((x) => x.kind === "IMPROVEMENT_PROPOSAL")!; ids["imp"] = imp.id; ids["sus"] = f.find((x) => x.kind === "SUSPENSION_PROPOSAL")!.id;
    expect(imp).toMatchObject({ strategyVersionId: ids["v1"], severity: "WATCH", policyVersion: "quant-learning-v1" }); expect(imp.evidence["regime"]).toBe(ids["regime"]); expect(imp.summary).toMatch(/new version in RESEARCH and would need its own validation/);
    expect(await state()).toBe("APPROVED_FOR_PAPER"); // the cycle proposed; it did not act
  });

  it("HUMAN REVIEW: the person accepts the suspension (version 1 stops) and the improvement (recorded only); each review is final", async () => {
    expect(await code(reviewFinding(db, me(), ids["imp"] as string, { decision: "ACCEPTED", reason: "no" }))).toBe("VALIDATION"); // a reason is required
    const imp = await reviewFinding(db, me(), ids["imp"] as string, { decision: "ACCEPTED", reason: `research a version that stays out of ${ids["regime"]}` });
    expect(imp).toMatchObject({ applied: null, notApplied: null, finding: { review: { decision: "ACCEPTED", actor: `user:${me().slice(0, 8)}` } } });
    expect(await state()).toBe("APPROVED_FOR_PAPER"); // accepting an improvement changes nothing by itself
    expect(await reviewFinding(db, me(), ids["sus"] as string, { decision: "ACCEPTED", reason: "fifteen stops in twenty: suspend version 1" })).toMatchObject({ applied: { to: "SUSPENDED" } });
    expect(await state()).toBe("SUSPENDED");
    expect(await code(reviewFinding(db, me(), ids["imp"] as string, { decision: "DISMISSED", reason: "changed my mind later" }))).toBe("ALREADY_REVIEWED");
    const x = await decisionOf((await candidate()).decisionId); expect([x.d.outcome, x.sv?.status]).toEqual(["EVALUATION_ONLY", "SUSPENDED"]); // no paper opportunity from a suspended strategy
  });

  it("version 2 has NO standing until it earns its own: research-only, not approvable, not validatable by a person or on version 1's report", async () => {
    const v2 = await addStrategyVersion(db, me(), ids["st"] as string, { family: "SETUP_BREAKOUT_LONG", parameters: { lookback: 200 }, universe: [INSTRUMENT], timeframeSeconds: [300], invalidConditions: [`Do not trade in the ${ids["regime"]} regime (learning proposal ${ids["imp"]})`] });
    expect(v2).toMatchObject({ status: "CREATED", version: { version: 2 } }); ids["v2"] = v2.version.id;
    expect(await state()).toBe("RESEARCH"); // a new version always returns the strategy to research
    expect((v2.version.definition as { invalidConditions?: string[] }).invalidConditions).toEqual([expect.stringContaining(ids["regime"] as string)]); // recorded as TEXT: the named limit
    const x = await decisionOf((await candidate()).decisionId);
    expect([x.d.outcome, x.codes.includes("STRATEGY_RESEARCH_ONLY"), x.sv?.status, x.sv?.strategyVersionId, x.sv?.validationReportId]).toEqual(["EVALUATION_ONLY", true, "RESEARCH_ONLY", ids["v2"], null]);
    expect(await code(transitionStrategy(db, me(), ids["st"] as string, { to: "APPROVED_FOR_PAPER", reason: "release it straight away" }))).toBe("ILLEGAL_TRANSITION"); // no release without validation
    await transitionStrategy(db, me(), ids["st"] as string, { to: "CANDIDATE", reason: "version 2 is ready for a validation run" }); await transitionStrategy(db, me(), ids["st"] as string, { to: "VALIDATION_PENDING", reason: "validation requested" });
    expect(await code(transitionStrategy(db, me(), ids["st"] as string, { to: "VALIDATED", reason: "I am sure it works" }))).toBe("SYSTEM_ONLY_TRANSITION"); // a person can never assert validation
    expect(await systemValidate(ids["rep1"] as string)).toMatchObject({ ok: false, reason: "NO_PASSING_VALIDATION" }); // version 1's report is not version 2's
    expect(await state()).toBe("VALIDATION_PENDING");
  });

  it("BACKTEST and controlled RELEASE: version 2's own run (with its code commit), the system edge, then a person's release; only then does a candidate qualify, for version 2, pending the trader", async () => {
    ids["run2"] = (await createRun(db, me(), { strategyVersionId: ids["v2"] as string, datasetId: ids["ds"] as string, name: "v2 walk-forward on fixture bars", spec })).run.id;
    expect(await runBacktestCycle({ db, config: { ...DEFAULT_CYCLE_CONFIG, enabled: true }, only: [me()], codeCommit: "c0ffee2" })).toMatchObject({ completed: 1, failed: 0 });
    const r2 = await getQuantRun(db, me(), ids["run2"] as string); expect(r2?.run).toMatchObject({ status: "COMPLETED", codeCommit: "c0ffee2" }); expect(r2?.report).toMatchObject({ verdict: "INSUFFICIENT_EVIDENCE" });
    expect(await state()).toBe("CANDIDATE"); // the system sent it back: synthetic bars validate nothing
    expect((await decisionOf((await candidate()).decisionId)).sv?.status).toBe("RESEARCH_ONLY");
    ids["rep2"] = await fixturePass(ids["v2"] as string, ids["run2"] as string);
    await transitionStrategy(db, me(), ids["st"] as string, { to: "VALIDATION_PENDING", reason: "validation requested again" }); expect((await systemValidate(ids["rep2"] as string)).ok).toBe(true);
    expect(await state()).toBe("VALIDATED");
    expect((await transitionStrategy(db, me(), ids["st"] as string, { to: "APPROVED_FOR_PAPER", reason: "version 2 reviewed against the learning proposal and released to paper" })).state).toBe("APPROVED_FOR_PAPER");
    const x = await decisionOf((await candidate()).decisionId);
    expect([x.d.outcome, x.d.workflowState]).toEqual(["QUALIFIED", "PENDING"]); // the release never approves a trade: the trader still decides
    expect(x.sv).toMatchObject({ status: "ELIGIBLE", strategyVersionId: ids["v2"], strategyVersion: 2, validationReportId: ids["rep2"] }); expect(x.d.evidenceRefs).toContain(`quant_validation_report:${ids["rep2"]}`);
    // the record of the whole chain: who moved the strategy, in order, and version 1's history kept apart
    const st = await getQuantStrategy(db, me(), ids["st"] as string), u = `user:${me().slice(0, 8)}`;
    expect(st?.events.slice(0, 6).map((e) => [e.from, e.to, e.actor])).toEqual([["VALIDATED", "APPROVED_FOR_PAPER", u], ["VALIDATION_PENDING", "VALIDATED", "system:validation"], ["CANDIDATE", "VALIDATION_PENDING", u], ["VALIDATION_PENDING", "CANDIDATE", expect.stringMatching(/^system/)], ["CANDIDATE", "VALIDATION_PENDING", u], ["RESEARCH", "CANDIDATE", u]]);
    expect(st?.events.find((e) => e.to === "SUSPENDED")?.reason).toMatch(/^accepted degradation proposal/);
    const l = await strategyLearning(db, me(), ids["st"] as string); expect(l?.versions.map((v) => [v.version, v.attributed])).toEqual([[2, 0], [1, 20]]);
    expect(l?.report).toMatchObject({ status: "INSUFFICIENT_DATA", attributed: 0, baseline: { reportId: ids["rep2"], runId: ids["run2"] } }); // version 2 is judged on its own trades only
    expect((await compareStrategyVersions(db, me(), ids["st"] as string, 1, 2))?.caution).toContain("version 2 has 0 paper trade(s): fewer than 20, so its paper figures are not evidence");
  }, 300_000);
});
