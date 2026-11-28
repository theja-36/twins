/**
 * R5 (continued) END TO END on REAL PostgreSQL, through the REAL pipeline code: opportunity scan -> candidate -> research package -> capital / risk evaluation -> DECISION CYCLE WITH THE
 * STRATEGY-VALIDATION GATE -> human approval -> PAPER execution -> stop / target management -> recorded outcome -> attribution to the exact strategy version -> learning report ->
 * degradation finding and suspension proposal -> a person's review -> the strategy is suspended -> later candidates are research-only -> rollback to a validated definition.
 *
 * Deterministic FIXTURES only (the shared trading pipeline: a fixed clock in 2031, a memory price provider declared FIXTURE, synthetic bars labelled FIXTURE). PAPER only. Nothing here is market
 * data or strategy performance. ONE thing is fixture-inserted rather than earned: a PASS validation report (no real dataset exists, so the validator can only ever say INSUFFICIENT_EVIDENCE).
 * The test first proves that honest INSUFFICIENT_EVIDENCE path, then inserts the PASS report as the owner and lets the SYSTEM lifecycle edge move the strategy, so the eligible path can be run.
 */
import { randomBytes } from "node:crypto";
import { writeFileSync } from "node:fs";
import { afterAll, describe, expect, it } from "vitest";
import { closeClients, db, evalDeps, execDeps, getDecision, NOW, owner, pipeline, px, trade, type Pipe } from "../support/tradingPipeline";
import { getQuantRun, getQuantStrategy, listQuantLearningFindings, listQuantOpportunityLinks, quantAttributedOutcomes, transitionQuantStrategy } from "../../../packages/database/src/index";
import { approveDecision, runDecisionCycle, DEFAULT_DECISION_CONFIG } from "../../../packages/decision/src/index";
import { monitorPositions, requestPaperExecution } from "../../../packages/execution/src/index";
import { quantApiFromDb } from "../../../apps/api/src/quantApi";
import { DATASET_FORMAT, DEFAULT_CYCLE_CONFIG, QuantError, addStrategyVersion, createRun, createStrategy, importDataset, opportunityGate, reviewFinding, rollbackStrategy, runBacktestCycle, runStrategyLearningCycle, strategyLearning, transitionProblem, transitionStrategy,
  type StrategyState } from "../../../packages/quant/src/index";

const sfx = randomBytes(3).toString("hex"), ids: Record<string, string> = {};
// the fixture PASS report is written at the real clock and the pipeline's clock is 2031: a ten-year validity period keeps it current here; the expiry case below shortens it
const GATE = { mode: "ENFORCE" as const, maxValidationAgeDays: 3650 }, gate = opportunityGate(db, GATE, () => NOW) as NonNullable<ReturnType<typeof opportunityGate>>;
const code = async (p: Promise<unknown>): Promise<string> => p.then(() => "(resolved)", (e: unknown) => (e instanceof QuantError ? e.code : String((e as { code?: string }).code ?? (e as Error).message).slice(0, 60)));
let user: { userId: string; accountId: string };
const U = (): string => user.userId;
type Prov = { strategyValidation?: { mode: string; status: string; family: string | null; strategyId: string | null; strategyVersionId: string | null; strategyVersion: number | null; validationReportId: string | null; linkId: string | null } };
const decisionOf = async (p: Pipe) => { const d = await getDecision(db, p.userId, p.decisionId); if (!d) throw new Error("no decision"); const e = d.explanation as { reasons?: Array<{ code: string }>; provenance?: Prov }; return { d, codes: (e.reasons ?? []).map((r) => r.code), sv: e.provenance?.strategyValidation ?? null }; };
const gated = (): Promise<Pipe> => pipeline(user, { strategyGate: gate });
/** Scoped to this file's user: unscoped, the cycle works through every active account in the shared test database (about 10 ms each per cycle, 27 Nov 2026), which pushed "standing can be LOST" past 20 s late in the suite. */
const cycleFor = (u: string) => runDecisionCycle({ ...evalDeps(), config: { ...DEFAULT_DECISION_CONFIG, enabled: true }, scope: { underlyings: [u], users: [user.userId] }, strategyGate: gate });
/** Approve, fill at 100, then let the price fall through the stop at 98: one closed losing paper trade. */
async function lose(p: Pipe): Promise<void> {
  px.current = { price: 100, asOf: NOW.toISOString() };
  await approveDecision(evalDeps(), { userId: p.userId, decisionId: p.decisionId, idempotencyKey: `approve-${p.decisionId.slice(0, 8)}` });
  await requestPaperExecution(execDeps(), { userId: p.userId, decisionId: p.decisionId, mode: "PAPER", idempotencyKey: `exec-${p.decisionId.slice(0, 8)}` });
  px.current = { price: 97, asOf: NOW.toISOString() }; await monitorPositions(execDeps(), { users: [p.userId] }); px.current = { price: 100, asOf: NOW.toISOString() }; // scoped like the cycle above
}
function bars(days: number, seed: number): Array<{ t: string; o: string; h: string; l: string; c: string; v: string }> {
  const out = []; let p = 20000 + seed, k = 0;
  for (let d = 0, done = 0; done < days; d++) { const day = Date.parse("2026-01-05T09:15:00+05:30") + d * 86_400_000, dow = new Date(day + 19_800_000).getUTCDay(); if (dow === 0 || dow === 6) continue; done++;
    for (let i = 0; i < 75; i++, k++) { const dlt = Math.sin((k + seed) / 11) * 9 + Math.sin(k / 37) * 14 + (k % 17 === 0 ? 11 : -0.6), op = p, cl = Math.max(1000, p + dlt); out.push({ t: new Date(day + i * 300_000).toISOString(), o: op.toFixed(2), h: (Math.max(op, cl) + 6).toFixed(2), l: (Math.min(op, cl) - 6).toFixed(2), c: cl.toFixed(2), v: String(1000 + (k % 13) * 50) }); p = cl; } }
  return out;
}
const FEES = { feeVersion: "test-fees-1", sourceKind: "FIXTURE", sourceRef: null, effectiveFrom: "2020-01-01T00:00:00Z", effectiveTo: null, segment: "TEST", brokerage: { kind: "FLAT", perOrder: "20" }, exchangeChargePct: "0.05", sebiPct: "0.0001", stampDutyBuyPct: "0.003", sttSellPct: "0.0625", sttBuyPct: "0", gstPctOnServices: "18", otherPerOrder: "0" };
const spec = { instruments: ["NSE:SYNTH"], intervalSeconds: 300, from: "2026-01-01", to: "2026-12-31", capital: "1000000", sizing: { kind: "RISK_PCT", riskPct: "1", maxNotionalPct: "200" }, execution: { slippageBps: 2, spreadBps: 4, targetIndex: 0, maxHoldBars: 40, squareOffIntraday: true, allowShort: false, embargoBars: 5 },
  terms: { "NSE:SYNTH": { lotSize: 1, tickSize: "0.05", segment: "TEST", source: "test" } }, fees: [FEES], split: { kind: "WALK_FORWARD", mode: "ROLLING", trainBars: 900, testBars: 450, folds: 4 }, parameterGrid: [], seed: null };

afterAll(async () => { await closeClients(); });

describe("validation -> opportunity: only a validated strategy version lets an independent candidate reach approval", () => {
  it("with NO strategy behind its setup the candidate is research-only; the same candidate ungated would have qualified (the gate is the only difference)", async () => {
    const ungated = await pipeline(); expect((await decisionOf(ungated)).d.outcome).toBe("QUALIFIED"); expect((await decisionOf(ungated)).sv).toBeNull(); ids["control"] = ungated.userId;
    const p = await pipeline(undefined, { strategyGate: gate }); user = { userId: p.userId, accountId: p.accountId };
    const x = await decisionOf(p);
    expect([x.d.outcome, x.d.permittedSize, x.codes.includes("STRATEGY_NO_STRATEGY")]).toEqual(["EVALUATION_ONLY", null, true]);
    expect(x.sv).toMatchObject({ mode: "ENFORCE", status: "NO_STRATEGY", family: "SETUP_BREAKOUT_LONG", strategyVersionId: null, validationReportId: null }); expect(x.sv?.linkId).toMatch(/^[0-9a-f-]{36}$/);
    await expect(approveDecision(evalDeps(), { userId: p.userId, decisionId: p.decisionId, idempotencyKey: `approve-${p.decisionId.slice(0, 8)}` })).rejects.toThrow(/cannot be approved/); // a person cannot approve it either
  });
  it("a strategy that only reached INSUFFICIENT_EVIDENCE (fixture data) stays research-only, and so does its candidate", async () => {
    const ds = await importDataset(db, U(), { format: DATASET_FORMAT, datasetKey: `e2e-${sfx}`, version: "v1", provider: "synthetic-test", provenance: "FIXTURE", licenceNote: "Synthetic bars generated by the test suite. Not market data.", series: [{ instrument: "NSE:SYNTH", intervalSeconds: 300, adjustment: "RAW", bars: bars(40, 7) }] });
    const st = await createStrategy(db, U(), { name: `Breakout ${sfx}`, category: "BREAKOUT", hypothesis: "Breakouts continue (a synthetic test strategy, not a claim)." }); ids["st"] = st.strategy.id;
    const v = await addStrategyVersion(db, U(), st.strategy.id, { family: "SETUP_BREAKOUT_LONG", universe: ["NSE:SYNTH"], timeframeSeconds: [300] }); ids["v1"] = v.version.id;
    await transitionStrategy(db, U(), st.strategy.id, { to: "CANDIDATE", reason: "ready for a validation run" }); await transitionStrategy(db, U(), st.strategy.id, { to: "VALIDATION_PENDING", reason: "validation requested" });
    const run = await createRun(db, U(), { strategyVersionId: v.version.id, datasetId: ds.dataset.id, name: "walk-forward on fixture bars", spec }); ids["run"] = run.run.id;
    expect(await runBacktestCycle({ db, config: { ...DEFAULT_CYCLE_CONFIG, enabled: true }, only: [U()] })).toMatchObject({ completed: 1, failed: 0 });
    expect((await getQuantRun(db, U(), run.run.id))?.report).toMatchObject({ verdict: "INSUFFICIENT_EVIDENCE" }); expect((await getQuantStrategy(db, U(), st.strategy.id))?.strategy.state).toBe("CANDIDATE"); // the system sent it back: fixture data validates nothing
    const x = await decisionOf(await gated());
    expect([x.d.outcome, x.codes.includes("STRATEGY_RESEARCH_ONLY")]).toEqual(["EVALUATION_ONLY", true]); expect(x.sv).toMatchObject({ status: "RESEARCH_ONLY", strategyVersionId: v.version.id, validationReportId: null });
  });
  it("VALIDATED (fixture PASS report, moved by the SYSTEM edge): the candidate qualifies, records the exact strategy version and report, and STILL needs a person", async () => {
    const o = await owner();
    ids["rep"] = (await o.query("insert into quant_validation_reports (user_id, strategy_version_id, run_id, policy_version, verdict, criteria) values ($1, $2, $3, 'test-fixture-pass', 'PASS', '[]'::jsonb) returning id", [U(), ids["v1"], ids["run"]])).rows[0].id as string;
    await transitionStrategy(db, U(), ids["st"] as string, { to: "VALIDATION_PENDING", reason: "validation requested again" });
    expect(await code(transitionStrategy(db, U(), ids["st"] as string, { to: "VALIDATED", reason: "I say so" }))).toBe("SYSTEM_ONLY_TRANSITION"); // a person can never assert validation
    const moved = await transitionQuantStrategy(db, U(), ids["st"] as string, { to: "VALIDATED", reason: "validation PASS (test-fixture-pass)", actor: "system:validation", validationReportId: ids["rep"] as string, check: (from, facts) => transitionProblem(from as StrategyState, "VALIDATED", "SYSTEM", facts) });
    expect(moved.ok).toBe(true);
    const p = await gated(), x = await decisionOf(p); ids["p_valid"] = p.decisionId;
    expect([x.d.outcome, x.d.workflowState]).toEqual(["QUALIFIED", "PENDING"]); // qualified is a request for approval, never an approval
    expect(x.sv).toMatchObject({ mode: "ENFORCE", status: "ELIGIBLE", family: "SETUP_BREAKOUT_LONG", strategyId: ids["st"], strategyVersionId: ids["v1"], strategyVersion: 1, validationReportId: ids["rep"] });
    expect(x.d.evidenceRefs).toEqual(expect.arrayContaining([`quant_opportunity_link:${x.sv?.linkId}`, `quant_validation_report:${ids["rep"]}`])); expect(x.d.versions["strategyVersion"]).toBe(`SETUP_BREAKOUT_LONG@1:${ids["v1"]}`);
    expect(x.d.permittedSize).not.toBeNull(); expect(x.d.riskAssessmentId).not.toBeNull(); // the deterministic risk engine sized it, exactly as before
    const links = await listQuantOpportunityLinks(db, U(), 50); expect(links.find((l) => l.candidateId === p.candId)).toMatchObject({ status: "ELIGIBLE", strategyVersionId: ids["v1"], validationReportId: ids["rep"], strategyVersion: 1 });
  });
  it("validation EXPIRES: under a shorter validity period the same strategy no longer qualifies a candidate", async () => {
    const short = opportunityGate(db, { mode: "ENFORCE", maxValidationAgeDays: 180 }, () => NOW) as NonNullable<ReturnType<typeof opportunityGate>>;
    const x = await decisionOf(await pipeline(user, { strategyGate: short }));
    expect([x.d.outcome, x.codes.includes("STRATEGY_VALIDATION_EXPIRED"), x.sv?.status, x.sv?.validationReportId]).toEqual(["EVALUATION_ONLY", true, "VALIDATION_EXPIRED", ids["rep"]]);
  });
  it("standing can be LOST: when the strategy is suspended, its pending and its approved-but-unopened decisions are invalidated on the next cycle", async () => {
    const pending = await gated(), approved = await gated();
    await approveDecision(evalDeps(), { userId: U(), decisionId: approved.decisionId, idempotencyKey: `approve-${approved.decisionId.slice(0, 8)}` });
    expect((await decisionOf(approved)).d.workflowState).toBe("APPROVED");
    await transitionStrategy(db, U(), ids["st"] as string, { to: "SUSPENDED", reason: "a person suspends it for review" });
    const r1 = await cycleFor(pending.u); await cycleFor(approved.u); expect(r1.invalidated).toBeGreaterThanOrEqual(1);
    const a = await decisionOf(pending), b = await decisionOf(approved);
    expect([a.d.invalidated?.reasonCode ?? a.d.workflowState, b.d.invalidated?.reasonCode]).toEqual([a.d.invalidated ? "STRATEGY_VALIDATION_LOST" : "CANCELLED", "STRATEGY_VALIDATION_LOST"]);
    expect((await requestPaperExecution(execDeps(), { userId: U(), decisionId: approved.decisionId, mode: "PAPER", idempotencyKey: `exec-${approved.decisionId.slice(0, 8)}` })).status).not.toBe("EXECUTED"); // an approval never survives a lost validation
    const fresh = await decisionOf(await gated()); expect([fresh.d.outcome, fresh.codes.includes("STRATEGY_SUSPENDED")]).toEqual(["EVALUATION_ONLY", true]);
    // a person restores it (the PASS report is still current) and approves it for paper: both are human-only edges
    expect((await transitionStrategy(db, U(), ids["st"] as string, { to: "APPROVED_FOR_PAPER", reason: "reviewed, restored and approved for paper" })).state).toBe("APPROVED_FOR_PAPER");
    expect((await decisionOf(await gated())).d.outcome).toBe("QUALIFIED");
  });
});

describe("learning: paper outcomes are attributed to the exact strategy version and judged as a sample, never one by one", () => {
  it("nineteen closed trades (fifteen of them losses) change NOTHING: no finding, no proposal, no state change", async () => {
    for (let i = 0; i < 19; i++) { const p = await gated(); expect((await decisionOf(p)).d.outcome, `trade ${i}`).toBe("QUALIFIED"); if (i % 5 === 4) await trade(p, "close"); else await lose(p); }
    const rows = await quantAttributedOutcomes(db, U(), { strategyId: ids["st"] as string, limit: 100 });
    expect(rows).toHaveLength(19); expect(new Set(rows.map((r) => r.strategyVersionId))).toEqual(new Set([ids["v1"]])); expect(rows.filter((r) => (r.pnl ?? 0) < 0)).toHaveLength(16); expect(rows.every((r) => r.plannedStop === 98 && r.plannedEntryLow === 100)).toBe(true);
    const l = await strategyLearning(db, U(), ids["st"] as string);
    expect(l?.report).toMatchObject({ status: "INSUFFICIENT_DATA", attributed: 19, verifiable: 19, signals: [], proposals: [], severity: "INFO" });
    expect(await runStrategyLearningCycle({ db, config: { enabled: true, maxUsers: 50 }, only: [U()] })).toMatchObject({ strategies: 1, findings: 0, proposals: 0, failed: 0 });
    expect(await listQuantLearningFindings(db, U(), { limit: 10 })).toEqual([]); expect((await getQuantStrategy(db, U(), ids["st"] as string))?.strategy.state).toBe("APPROVED_FOR_PAPER");
    expect(await runStrategyLearningCycle({ db, config: { enabled: false, maxUsers: 50 }, only: [U()] })).toMatchObject({ skipped: "DISABLED" });
  }, 240_000);
  it("the twentieth makes a sample: a DEGRADATION finding with its statistics and a SUSPENSION PROPOSAL are stored once; the strategy itself is untouched", async () => {
    await lose(await gated());
    const l = await strategyLearning(db, U(), ids["st"] as string);
    expect(l?.report).toMatchObject({ status: "ASSESSED", attributed: 20, verifiable: 20, unverifiable: 0, severity: "ALERT" }); expect(l?.report.signals.map((s) => s.code)).toContain("NEGATIVE_EXPECTANCY");
    expect(l?.report.overall).toMatchObject({ trades: 20, wins: 3, losses: 17 }); expect(l?.report.overall.meanR).toBeLessThan(0);
    expect(l?.report.trades.every((t) => t.regime === "NOT_AVAILABLE")).toBe(true); // the validation dataset does not cover these dates: the regime is not guessed
    expect(l?.report.trades.filter((t) => t.result === "LOSS").every((t) => t.causes.length > 0 && t.causes.every((c) => ["UNCERTAIN", "ENTRY_WORSE_THAN_PLANNED", "EXIT_BEYOND_STOP"].includes(c)))).toBe(true);
    expect(l?.report.baseline).toMatchObject({ reportId: ids["rep"], runId: ids["run"] }); expect(l?.versions.find((v) => v.version === 1)).toMatchObject({ attributed: 20, live: { trades: 20 } });
    expect(await runStrategyLearningCycle({ db, config: { enabled: true, maxUsers: 50 }, only: [U()] })).toMatchObject({ findings: 1, proposals: 1, failed: 0 });
    expect(await runStrategyLearningCycle({ db, config: { enabled: true, maxUsers: 50 }, only: [U()] })).toMatchObject({ findings: 0, proposals: 0 }); // idempotent
    const f = await listQuantLearningFindings(db, U(), { limit: 10 });
    expect(f.map((x) => [x.kind, x.severity, x.review]).sort()).toEqual([["DEGRADATION", "ALERT", null], ["SUSPENSION_PROPOSAL", "ALERT", null]]); expect(f.every((x) => x.strategyVersionId === ids["v1"] && x.policyVersion === "quant-learning-v1")).toBe(true);
    ids["proposal"] = f.find((x) => x.kind === "SUSPENSION_PROPOSAL")?.id as string; ids["finding"] = f.find((x) => x.kind === "DEGRADATION")?.id as string;
    expect((await getQuantStrategy(db, U(), ids["st"] as string))?.strategy.state).toBe("APPROVED_FOR_PAPER"); // the cycle proposed; it did not act
    expect((await decisionOf(await gated())).d.outcome).toBe("QUALIFIED"); // and opportunities continue until a person decides
    const o = await owner(); await expect(o.query("update quant_learning_findings set severity = 'INFO' where id = $1", [ids["finding"]])).rejects.toThrow(/append-only/);
  }, 120_000);
  it("attribution is exact: outcomes of an ungated user, and of another user, are attributed to nothing and visible to no one else", async () => {
    const c = await pipeline({ userId: ids["control"] as string, accountId: (await (await owner()).query("select id from accounts where user_id = $1", [ids["control"]])).rows[0].id as string }); await lose(c);
    expect(await quantAttributedOutcomes(db, ids["control"] as string, { limit: 10 })).toEqual([]); // it has a closed paper trade, but no decision of its recorded an eligible strategy link
    expect(await strategyLearning(db, ids["control"] as string, ids["st"] as string)).toBeNull(); expect(await listQuantLearningFindings(db, ids["control"] as string, { limit: 10 })).toEqual([]);
    expect(await code(reviewFinding(db, ids["control"] as string, ids["proposal"] as string, { decision: "ACCEPTED", reason: "not mine to decide" }))).toBe("NOT_FOUND");
  });
  it("a PERSON decides: a finding is not a proposal; accepting the suspension proposal suspends the strategy through the ordinary lifecycle, once", async () => {
    expect(await code(reviewFinding(db, U(), ids["finding"] as string, { decision: "ACCEPTED", reason: "accept the finding" }))).toBe("NOT_A_PROPOSAL");
    expect(await code(reviewFinding(db, U(), ids["proposal"] as string, { decision: "MAYBE", reason: "undecided really" }))).toBe("VALIDATION"); expect(await code(reviewFinding(db, U(), ids["proposal"] as string, { decision: "ACCEPTED", reason: "no" }))).toBe("VALIDATION");
    const r = await reviewFinding(db, U(), ids["proposal"] as string, { decision: "ACCEPTED", reason: "seventeen losses in twenty: suspend and investigate" });
    expect(r).toMatchObject({ applied: { to: "SUSPENDED" }, notApplied: null, finding: { review: { decision: "ACCEPTED", actor: `user:${U().slice(0, 8)}` } } });
    const st = await getQuantStrategy(db, U(), ids["st"] as string); expect(st?.strategy.state).toBe("SUSPENDED"); expect(st?.events[0]).toMatchObject({ from: "APPROVED_FOR_PAPER", to: "SUSPENDED", actor: `user:${U().slice(0, 8)}` });
    expect(await code(reviewFinding(db, U(), ids["proposal"] as string, { decision: "DISMISSED", reason: "changed my mind later" }))).toBe("ALREADY_REVIEWED");
    const x = await decisionOf(await gated()); expect([x.d.outcome, x.sv?.status]).toEqual(["EVALUATION_ONLY", "SUSPENDED"]);
  });
});

describe("rollback: a new version that restores an earlier definition, with exactly that definition's evidence", () => {
  it("a changed definition discards the evidence; rolling back restores it as VALIDATED (never approved) and a person approves again", async () => {
    const v2 = await addStrategyVersion(db, U(), ids["st"] as string, { family: "SETUP_BREAKOUT_LONG", parameters: { lookback: 200 }, universe: ["NSE:SYNTH"], timeframeSeconds: [300] });
    expect(v2).toMatchObject({ status: "CREATED", version: { version: 2 } }); expect((await getQuantStrategy(db, U(), ids["st"] as string))?.strategy).toMatchObject({ state: "RESEARCH", currentVersion: 2 });
    expect((await decisionOf(await gated())).sv).toMatchObject({ status: "RESEARCH_ONLY", strategyVersionId: v2.version.id }); // version 1's PASS report does not apply to a different definition
    expect(await code(rollbackStrategy(db, U(), ids["st"] as string, { toVersion: 99, reason: "no such version" }, GATE, () => NOW))).toBe("UNKNOWN_VERSION"); expect(await code(rollbackStrategy(db, U(), ids["st"] as string, { toVersion: 2, reason: "already current" }, GATE, () => NOW))).toBe("ALREADY_CURRENT");
    expect(await code(rollbackStrategy(db, U(), ids["st"] as string, { toVersion: 1, reason: "x" }, GATE, () => NOW))).toBe("VALIDATION"); expect(await code(rollbackStrategy(db, ids["control"] as string, ids["st"] as string, { toVersion: 1, reason: "someone else's strategy" }, GATE, () => NOW))).toBe("NOT_FOUND");
    const r = await rollbackStrategy(db, U(), ids["st"] as string, { toVersion: 1, reason: "version 2 was a mistake; restore the validated definition" }, GATE, () => NOW);
    expect(r).toEqual({ newVersion: 3, state: "VALIDATED", carriedReportId: ids["rep"] });
    const st = await getQuantStrategy(db, U(), ids["st"] as string), v1 = st?.versions.find((v) => v.version === 1), v3 = st?.versions.find((v) => v.version === 3);
    expect(v3?.definitionSha256).toBe(v1?.definitionSha256); expect(v3?.definition).toEqual(v1?.definition); expect(st?.strategy).toMatchObject({ state: "VALIDATED", currentVersion: 3 }); expect(st?.versions.map((v) => v.version)).toEqual([3, 2, 1]); // nothing was rewritten
    expect(st?.events[0]).toMatchObject({ from: "RESEARCH", to: "VALIDATED", validationReportId: ids["rep"] }); expect(st?.events[0]?.reason).toMatch(/^rollback: version 3 restores the definition of version 1/);
    const x = await decisionOf(await gated()); expect(x.d.outcome).toBe("QUALIFIED"); expect(x.sv).toMatchObject({ status: "ELIGIBLE", strategyVersionId: v3?.id, strategyVersion: 3, validationReportId: ids["rep"] });
    expect((await transitionStrategy(db, U(), ids["st"] as string, { to: "APPROVED_FOR_PAPER", reason: "approved again after the rollback" })).state).toBe("APPROVED_FOR_PAPER"); // human-only, and allowed because the PASS report belongs to this exact definition
    const l = await strategyLearning(db, U(), ids["st"] as string); expect(l?.versions.map((v) => [v.version, v.attributed])).toEqual([[3, 0], [2, 0], [1, 20]]);
    expect(l?.report.attributed).toBe(20); // the restored definition keeps its own paper history: the evidence that led to the suspension is not erased by a rollback
  });
  it("when the earlier evidence is no longer current, a rollback restores the definition but NOT the standing", async () => {
    await addStrategyVersion(db, U(), ids["st"] as string, { family: "SETUP_BREAKOUT_LONG", parameters: { lookback: 250 }, universe: ["NSE:SYNTH"], timeframeSeconds: [300] });
    const r = await rollbackStrategy(db, U(), ids["st"] as string, { toVersion: 1, reason: "restore again, but the report is now too old" }, { mode: "ENFORCE", maxValidationAgeDays: 30 }, () => NOW);
    expect(r).toEqual({ newVersion: 5, state: "RESEARCH", carriedReportId: null }); expect((await getQuantStrategy(db, U(), ids["st"] as string))?.events[0]?.reason).toMatch(/must be validated again/);
  });
});

describe("real service output for the browser tests", () => {
  it("the API's own responses for opportunity validation and learning (captured only when R5_CAPTURE=1): fixture content, produced by the real pipeline above", async () => {
    const a = quantApiFromDb(db, { gate: GATE }), cap = { opportunityLinks: await a.opportunityLinks(U()), learning: await a.learning(U()), strategyLearning: await a.strategyLearning(U(), ids["st"] as string), strategy: await a.strategy(U(), ids["st"] as string) };
    expect(cap.opportunityLinks).toMatchObject({ gate: { mode: "ENFORCE", appliesTo: "INDEPENDENT" } }); expect((cap.learning as { strategies: unknown[]; findings: unknown[] }).strategies).toHaveLength(1); expect((cap.learning as { findings: unknown[] }).findings).toHaveLength(2);
    expect((cap.strategy as { versions: unknown[] }).versions).toHaveLength(5);
    // the list view skips the regime attribution (the one step that loads bars); what it shows must equal the detail view's own figures
    const full = await strategyLearning(db, U(), ids["st"] as string), light = await strategyLearning(db, U(), ids["st"] as string, { regimes: false }), row = (cap.learning as { strategies: Array<Record<string, unknown>> }).strategies[0];
    expect([light?.report.status, light?.report.severity, light?.report.signals, light?.report.overall, light?.report.rolling]).toEqual([full?.report.status, full?.report.severity, full?.report.signals, full?.report.overall, full?.report.rolling]);
    expect(row).toMatchObject({ status: full?.report.status, severity: full?.report.severity, attributed: full?.report.attributed, verifiable: full?.report.verifiable, signals: full?.report.signals.map((x) => x.code), rolling: full?.report.rolling });
    expect(light?.report.trades.every((t) => t.regime === "NOT_AVAILABLE")).toBe(true); expect(light?.report.proposals.filter((p) => p.kind === "IMPROVEMENT_PROPOSAL")).toEqual([]);
    if (process.env["R5_CAPTURE"] === "1") writeFileSync("frontend/e2e/fixtures/r5b.learning.sample.json", JSON.stringify(cap, null, 1));
  });
});
