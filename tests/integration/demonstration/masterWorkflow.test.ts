/**
 * THE MASTER DEMONSTRATION (master roadmap WS-2, acceptance section 14) on REAL PostgreSQL, through the product's own code at every step.
 *
 *  Chain A  a Telegram message -> the worker's real intake handler (raw message stored, option claim parsed and assessed) -> candidacy -> research hand-off -> capital / risk / sizing ->
 *           the decision engine -> a person's approval -> PAPER order -> fill on the option's own premium -> target and stop management -> close -> recorded outcome -> the learning cycle.
 *  Chain B  an independent opportunity: found by the scanner from price bars alone (no Telegram input), researched by the real agent engine, and judged by the same decision engine.
 *           B continued: an independent candidate (stored through the scanner's own store, research package SUPPLIED) -> capital / risk / sizing -> decision -> a person's approval -> PAPER order -> fill ->
 *           partial exit and stop -> close -> recorded outcome -> the learning cycle, with no Telegram row anywhere in its lineage.
 *
 * WHAT IS REAL: every function called is the production one, on the real schema with its triggers, constraints and hash chains.
 * WHAT IS NOT: the content. The message, the prices, the instrument terms and the fee schedule are written by this test. Nothing here is market data and nothing here is evidence that a signal, a strategy or a
 * channel works. Three things are SUPPLIED by the test and named where they happen: (1) chain A's research package (supportive; the real engine without market providers correctly returns "incomplete", which chain B
 * shows), (2) the regime and liquidity providers, declared LIVE because the engine, correctly, never qualifies anything it is told is a fixture, (3) the premium path that walks the position to its exits.
 * So the status this file earns is TESTED WITH FIXTURES, end to end, and never more.
 */
import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { createProductionRegistry, DEFAULT_AGENT_RULES, loadAgentEngineConfig, memoryLastPrice, memoryOhlcProvider } from "../../../packages/agents/src/index";
import { appendCapitalProfile, appendRiskPolicy, beginScan, createCandidateQueue, getApproval, insertChosenContractCandidate, insertScanCandidates, getCandidate, getDecision, getLatestResearchPackage, getPositionForDecision, listDecisions, storeResearchPackage } from "../../../packages/database/src/index";
import { approveDecision, DEFAULT_DECISION_CONFIG, revalidateDecision, runDecisionCycle } from "../../../packages/decision/src/index";
import { DEFAULT_EXECUTION_CONFIG, LiveExecutionEngine, liveTermsHash, memoryLiveLedger, mockBroker, monitorPositions, requestPaperExecution, verifyLiveChain, type BrokerExecutionAdapter, type ExecutionDeps, type LiveOrderIntent, type PriceObservation, type PriceQuery } from "../../../packages/execution/src/index";
import { dispatchResearch, runOpportunityCycle } from "../../../packages/opportunity/src/index";
import { DEFAULT_OUTCOME_LEARNING, analyzeUser, runLearningCycle } from "../../../packages/outcomes/src/index";
import { evaluateCandidateForAccount, memorySpecProvider, type InstrumentSpec, type PortfolioProvider } from "../../../packages/planning/src/index";
import { DEFAULT_TELEGRAM_CANDIDATE_RUN, runTelegramCandidateCycle } from "../../../packages/signals/src/index";
import { createStructuredLogger } from "../../../packages/shared/src/index";
import { marketDataProviders, YAHOO_PROVIDER_NAME, type MarketDataProvider } from "../../../adapters/market/src/index";
import { FEES, SPEC } from "../../unit/planning/fixtures";
import { breakoutUp, cfg as scanConfig, NOW as SCAN_NOW } from "../../unit/opportunity/fixtures";
import { processTelegramJob } from "../../support/workerWithTestPolicy";
import { closeClients, db, fixtureResearchPackage, newUser, ownerShared, pipeline, trade } from "../support/tradingPipeline";

// The worker's equity path can refresh market data through the registered provider: an offline stub, so this file can never make an external request.
const offline: MarketDataProvider = { providerName: YAHOO_PROVIDER_NAME, async getHistoricalBars() { return []; }, async getLatestQuote() { return null; }, async getHealth() { return { providerName: YAHOO_PROVIDER_NAME, providerType: "market", status: "healthy", checkedAt: new Date() }; } };
marketDataProviders.register(YAHOO_PROVIDER_NAME, offline);
afterAll(async () => { await closeClients(); });

const NOW = new Date("2031-01-06T05:00:00Z"); // Monday 10:30 IST
const U = "SENSEX", EXCHANGE = "BSE", STRIKE = 82_000, EXPIRY = "2031-01-30";
const TEXT = "BUY SENSEX 82000 CE 30 JAN 2031 ABOVE 120 SL 90 TGT 150 180 PREMIUM";
const q = async (sql: string, p: unknown[] = []): Promise<Array<Record<string, unknown>>> => (await (await ownerShared()).query(sql, p)).rows as Array<Record<string, unknown>>;
const one = async (sql: string, p: unknown[] = []): Promise<Record<string, unknown>> => (await q(sql, p))[0] ?? {};

// test-only terms and charges for the option (not exchange values)
const OPTION_SPEC: InstrumentSpec = { ...SPEC, exchange: EXCHANGE, underlying: U, instrumentType: "option", segment: "OPT-TEST", lotSize: "20" };
const specs = memorySpecProvider({ instruments: [OPTION_SPEC], fees: [{ ...FEES, segment: "OPT-TEST" }] });
// SUPPLIED (2): declared LIVE, see the header
const regime = { name: "demo", regimeFor: async (u: string) => ({ underlying: u, version: "market-regime-v1", asOf: NOW.toISOString(), dataSource: "LIVE", timeframes: [], direction: "BULLISH", regime: "TRENDING_UP", volatilityRegime: "NORMAL", impliedVolatility: null, eventRisk: "NONE", correlatedIndexAgreement: "ALIGNED", riskOff: false, freshness: { stale: false, usableTimeframes: 3, oldestUsableBarAgeSeconds: 60 }, flags: [], grantsApproval: false }) as never };
const quoteQueries: Array<{ underlying: string; contract?: unknown }> = [];
// the premium's own quote, for the exact contract only (a 0.2 spread on 120: about 17 basis points)
const quotes = { name: "demo", quoteFor: async (x: { underlying: string; contract?: { expiry: string | null; strike: number; optionType: string } }) => { quoteQueries.push(x); return x.contract?.strike === STRIKE && x.contract.optionType === "CE" && x.contract.expiry === EXPIRY ? { bid: 119.9, ask: 120.1, touchSize: 1_000_000, avgDailyVolume: 50_000_000 } : null; } };
const portfolio: PortfolioProvider = { name: "demo", portfolioFor: async () => ({ openPositions: [], realizedLossToday: "0", equityCurve: null, asOf: NOW.toISOString() }) };
const evalDeps = () => ({ db, specs, regime, portfolio, quotes, strategy: null, now: () => NOW });
// SUPPLIED (3): the index level by symbol, and the option's premium ONLY for the exact contract. Any other instrument has no price here, so other tests' positions are left alone.
const INDEX_LEVEL = 82_150, premium: { current: number } = { current: 121 }, priceQueries: PriceQuery[] = [];
const prices = { name: "demo-option-quotes", dataSource: "FIXTURE" as const, async price(x: PriceQuery): Promise<PriceObservation | null> {
  if (x.symbol !== U) return null;
  priceQueries.push(x);
  if (!x.contract) return { price: INDEX_LEVEL, asOf: NOW.toISOString() };
  return x.contract.strike === STRIKE && x.contract.optionType === "CE" && x.contract.expiry === EXPIRY ? { price: premium.current, asOf: NOW.toISOString() } : null;
} };
const execDeps = (): ExecutionDeps => ({ eval: evalDeps(), prices, config: { ...DEFAULT_EXECUTION_CONFIG, enabled: true, managementEnabled: true } });

const A: Record<string, string> = {}; // ids collected along chain A, printed at the end as the evidence table

describe("chain A: a Telegram signal, from the message to the learning cycle", () => {
  it("1-2. the message arrives through the worker's real handler: the raw text is preserved and an UNVERIFIED option claim is parsed from it", async () => {
    const channel = `demo-${randomUUID()}`, externalId = String(Math.floor(Math.random() * 1e9));
    const job = { id: `demo-${randomUUID()}`, data: { jobType: "telegram_messages", providerName: "telegram-bot-webhook", telegram: { params: { channelIdentifier: channel }, normalizedMessage: { channelIdentifier: channel, externalMessageId: externalId, messageTimestamp: new Date(NOW.getTime() - 5 * 60_000).toISOString(), rawText: TEXT, rawPayload: {} }, exchange: "NSE", instrumentType: "equity" } } } as never;
    await processTelegramJob(job, "master-demo", db, { logger: createStructuredLogger(() => undefined) });
    const src = await one("select id from telegram_sources where channel_identifier = $1", [channel]);
    const msg = await one("select id, raw_text from telegram_messages where telegram_source_id = $1 and external_message_id = $2", [src["id"], externalId]);
    expect(msg["raw_text"]).toBe(TEXT); // evidence: the original, unchanged
    const claim = await one("select id, result_kind, claim, approval_possible from options_claims where telegram_message_id = $1", [msg["id"]]);
    expect(claim).toMatchObject({ result_kind: "claim", approval_possible: false });
    expect(claim["claim"]).toMatchObject({ action: "buy", underlying: U, strike: STRIKE, optionType: "CE", stopLoss: 90, targets: [150, 180], levelBasis: "premium", expiry: { status: "full", year: 2031, month: 1, day: 30 } });
    expect((await q("select 1 from signals where telegram_message_id = $1", [msg["id"]])).length).toBe(0); // an option message never becomes an equity signal
    Object.assign(A, { sourceId: String(src["id"]), messageId: String(msg["id"]), claimId: String(claim["id"]) });
  });

  it("3. the claim becomes one research candidate that names its message and claim, and stores no message text", async () => {
    const r = await runTelegramCandidateCycle({ db, config: { ...DEFAULT_TELEGRAM_CANDIDATE_RUN, enabled: true }, now: () => NOW, scope: { sourceIds: [A["sourceId"] as string] } });
    expect(r).toMatchObject({ examined: 1, created: 1, failed: 0 });
    const c = await one("select *, expiry::text as expiry_text from opportunity_candidates where claim_id = $1", [A["claimId"]]);
    expect(c).toMatchObject({ source: "TELEGRAM", state: "NEW", underlying: U, exchange: EXCHANGE, side: "BUY", option_type: "CE", expiry_text: EXPIRY, data_source: "LIVE", validation_status: "UNVERIFIED", scan_id: null });
    expect([Number(c["strike"]), Number(c["entry_low"]), Number(c["stop_loss"]), c["targets"]]).toEqual([STRIKE, 120, 90, [150, 180]]);
    expect(c["evidence"]).toEqual([{ kind: "telegram_claim", claimId: A["claimId"], messageId: A["messageId"] }]);
    expect(c["missing_information"]).toContain("contractVerification"); // nobody verified the contract against an exchange master, and the candidate says so
    expect(JSON.stringify([c["provenance"], c["thesis"]])).not.toContain("TGT");
    A["candidateId"] = String(c["id"]);
  });

  it("4. research: the candidate is claimed by the shared dispatcher; the package stored for it is SUPPLIED (1)", async () => {
    const queue = createCandidateQueue(db, { underlyings: [U] });
    const r = await dispatchResearch({ queue, now: NOW, enabled: true, batchSize: 50, maxAttempts: 3, leaseMs: 600_000, research: async (cand) => {
      if (cand.id === A["candidateId"]) await storeResearchPackage(db, { candidateId: cand.id, agentResults: fixtureResearchPackage(cand.id, "TELEGRAM"), assessment: "RESEARCH_SUPPORTIVE", haltReason: null });
      return {};
    } });
    expect(r.researched).toBeGreaterThanOrEqual(1);
    expect((await getCandidate(db, A["candidateId"] as string))?.state).toBe("READY_FOR_DECISION");
    const pkg = await getLatestResearchPackage(db, A["candidateId"] as string); expect(pkg?.assessment).toBe("RESEARCH_SUPPORTIVE");
    A["researchPackageId"] = String(pkg?.id);
  });

  it("5-6. capital, risk and sizing are computed for one account, and the decision engine qualifies it for approval: a request, not an approval", async () => {
    const { userId, accountId } = await newUser(); Object.assign(A, { userId, accountId });
    await (await ownerShared()).query("insert into user_execution_permissions (user_id, account_id, mode, enabled, changed_by) values ($1, $2, 'PAPER', true, 'test')", [userId, accountId]);
    await appendCapitalProfile(db, userId, { accountId, totalCapital: "1000000", availableCapital: "1000000", maxPositionNotionalPct: null, effectiveFrom: new Date("2030-01-01T00:00:00Z"), createdBy: "test" });
    await appendRiskPolicy(db, userId, { accountId, riskPercent: "1", maxRiskPerTrade: null, maxDailyLoss: "20000", maxConcurrentPositions: 20, maxLots: 1000, minRewardToRisk: "1", allowedUnderlyings: [], maxDrawdownPct: null, maxPortfolioExposurePct: null, maxCorrelatedRiskPct: null, effectiveFrom: new Date("2030-01-01T00:00:00Z"), createdBy: "test" });
    await evaluateCandidateForAccount(evalDeps(), { userId, accountId, candidate: (await getCandidate(db, A["candidateId"] as string))! });
    await runDecisionCycle({ ...evalDeps(), config: { ...DEFAULT_DECISION_CONFIG, enabled: true }, scope: { underlyings: [U] } });
    const d = (await listDecisions(db, userId, { candidateId: A["candidateId"] as string, limit: 5 }))[0]!;
    expect({ outcome: d.outcome, state: d.workflowState, why: JSON.stringify(d.explanation).slice(0, 600) }).toMatchObject({ outcome: "QUALIFIED", state: "PENDING" });
    // deterministic size: 1% of 1 000 000 = 10 000 at risk; (120 - 90) x 20 per lot = 600 plus charges and slippage inside the loss -> a whole number of lots whose loss at the stop stays within 10 000
    expect(d.permittedSize).toMatchObject({ lots: 16, quantity: 320 }); expect(Number(d.permittedSize?.maxLossAtStop)).toBeGreaterThan(16 * 600); expect(Number(d.permittedSize?.maxLossAtStop)).toBeLessThanOrEqual(10_000); // 17 lots would risk 10 200 before charges
    expect(quoteQueries.filter((x) => x.underlying === U).every((x) => x.contract !== undefined)).toBe(true); // liquidity was judged on the contract's own quote
    expect(d.stopLossValidation).toMatchObject({ result: "VALID" }); // the mandatory stop-loss rule, stored with the decision
    // traceability: the decision names the candidate, the research package and its own risk assessment
    expect(d.evidenceRefs).toEqual(expect.arrayContaining([`candidate:${A["candidateId"]}`, `research_package:${A["researchPackageId"]}`]));
    expect(d.evidenceRefs).toContain(`risk_assessment:${d.riskAssessmentId}`); expect(d.researchPackageId).toBe(A["researchPackageId"]);
    A["decisionId"] = d.id;
  });

  it("7. nothing can be executed before a person approves; the approval re-checks everything and is recorded", async () => {
    const early = await requestPaperExecution(execDeps(), { userId: A["userId"] as string, decisionId: A["decisionId"] as string, mode: "PAPER", idempotencyKey: `early-${A["decisionId"]}` });
    expect(early.status).toBe("REFUSED"); expect((await q("select 1 from paper_orders where decision_id = $1", [A["decisionId"]])).length).toBe(0);
    const stranger = await newUser();
    await expect(approveDecision(evalDeps(), { userId: stranger.userId, decisionId: A["decisionId"] as string, idempotencyKey: "stranger" })).rejects.toThrow(); // another user cannot approve it
    const ap = await approveDecision(evalDeps(), { userId: A["userId"] as string, decisionId: A["decisionId"] as string, idempotencyKey: `approve-${A["decisionId"]}` });
    expect(ap.status).toBe("APPROVED"); expect(ap.revalidation.passed).toBe(true);
    expect((await getDecision(db, A["userId"] as string, A["decisionId"] as string))?.workflowState).toBe("APPROVED");
    for (const mode of ["ASSISTED_LIVE", "CONTROLLED_AUTO"] as const) { // every live mode is refused by construction, and the refusal is recorded
      const live = await requestPaperExecution(execDeps(), { userId: A["userId"] as string, decisionId: A["decisionId"] as string, mode, idempotencyKey: `${mode}-${A["decisionId"]}` });
      expect(live.status).toBe("REFUSED");
      expect((await one("select state from execution_requests where decision_id = $1 and mode = $2", [A["decisionId"], mode]))["state"]).toBe("REJECTED");
    }
    expect((await q("select 1 from paper_orders where decision_id = $1", [A["decisionId"]])).length).toBe(0);
  });

  it("7b. the separate LIVE execution capability, with a MOCK broker only: the approved decision is revalidated by the server's own functions and sent to the mock; a real broker is refused", async () => {
    // SUPPLIED (4): the mock broker's terms, quote and funds are test values; its orders are never real orders and are labelled MOCK
    const K = `BFO:${U}TEST${STRIKE}CE`, contract = { exchange: "BFO", tradingSymbol: `${U}TEST${STRIKE}CE`, underlying: U, instrumentType: "option" as const, expiry: EXPIRY, strike: STRIKE, optionType: "CE" as const };
    const broker = mockBroker({ now: () => NOW, funds: { available: 100_000, asOf: NOW.toISOString() }, instruments: { [K]: { tradable: true, lotSize: 20, tickSize: "0.05", freezeQuantity: 1000 } }, quotes: { [K]: { bid: 120.9, ask: 121.1, last: 121, asOf: NOW.toISOString() } } });
    const ledger = memoryLiveLedger();
    const revalidate = async (o: { userId: string; decisionId: string }) => { // the same server-side functions the paper path uses: the stored decision, its stored approval, a fresh revalidation
      const dec = await getDecision(db, o.userId, o.decisionId), ap = dec ? await getApproval(db, o.userId, dec.id) : null;
      if (!dec || dec.workflowState !== "APPROVED" || !ap || ap.action !== "APPROVE") return { ok: false, reasons: ["not_approved"] };
      const rv = await revalidateDecision(evalDeps(), { decision: dec }); return { ok: rv.passed, reasons: rv.passed ? [] : ["revalidation_failed"] };
    };
    const engine = (adapter: BrokerExecutionAdapter) => new LiveExecutionEngine({ adapter, ledger, now: () => NOW, assertOrderAllowed: async () => {}, revalidate });
    const terms: LiveOrderIntent = { contract, side: "BUY", quantity: 320, orderType: "LIMIT", limitPrice: 121.1, triggerPrice: null, product: "NRML" }; // 16 lots of 20, as sized in step 5-6
    const preview = await engine(broker).preview(terms); expect(preview).toMatchObject({ ok: true, adapterKind: "MOCK" });
    const stranger = await newUser();
    expect(await engine(broker).submit({ userId: stranger.userId, decisionId: A["decisionId"] as string, approvalId: "x", terms, confirmedTermsHash: preview.termsHash })).toMatchObject({ status: "REFUSED", reasons: ["not_approved"] });
    const sent = await engine(broker).submit({ userId: A["userId"] as string, decisionId: A["decisionId"] as string, approvalId: `approve-${A["decisionId"]}`, terms, confirmedTermsHash: preview.termsHash });
    expect(sent).toMatchObject({ status: "ACKNOWLEDGED", order: { adapterKind: "MOCK", state: "OPEN" } });
    broker.fill("MOCK-000001", 320, 121.05); await engine(broker).reconcile(A["userId"] as string);
    const [o] = await ledger.list(A["userId"] as string); expect(o).toMatchObject({ state: "FILLED", filledQuantity: 320, adapterKind: "MOCK" }); expect(verifyLiveChain(o!).ok).toBe(true);
    const real = { ...broker, kind: "BROKER" as const, name: "a-real-broker" };
    expect(await engine(real).submit({ userId: A["userId"] as string, decisionId: A["decisionId"] as string, approvalId: "a", terms: { ...terms, quantity: 20 }, confirmedTermsHash: liveTermsHash({ ...terms, quantity: 20 }) })).toMatchObject({ status: "REFUSED", reasons: ["real_broker_execution_not_authorised"] });
    expect(broker.calls.filter((c) => c.op === "place")).toHaveLength(1);
    // nothing of this reached the paper tables or the database: the paper chain below starts from an untouched state
    expect((await q("select 1 from paper_orders where decision_id = $1", [A["decisionId"]])).length).toBe(0);
    A["liveMockOrder"] = `${o!.brokerOrderId} (MOCK)`;
  });

  it("8. the PAPER order is filled on the option's own premium (120), never on the index level (82 150)", async () => {
    priceQueries.length = 0; premium.current = 120; // Phase C (TR-08): a MARKET entry fills only within the plan (entry 120, stop 90); 121 would be refused as beyond the planned entry
    const r = await requestPaperExecution(execDeps(), { userId: A["userId"] as string, decisionId: A["decisionId"] as string, mode: "PAPER", idempotencyKey: `exec-${A["decisionId"]}` });
    expect(r.status).toBe("FILLED");
    expect(priceQueries.length).toBeGreaterThan(0); expect(priceQueries.every((x) => x.contract?.strike === STRIKE && x.contract.optionType === "CE" && x.contract.expiry === EXPIRY)).toBe(true);
    const fill = await one("select f.price, f.quantity, f.costs, f.price_source from paper_fills f join paper_orders o on o.id = f.order_id where o.decision_id = $1 and o.purpose = 'ENTRY'", [A["decisionId"]]);
    expect(Number(fill["price"])).toBeGreaterThanOrEqual(120); expect(Number(fill["price"])).toBeLessThan(121); // 120 plus entry slippage
    expect(fill["price_source"]).toBe("FIXTURE"); expect(Number(fill["costs"])).toBeGreaterThan(0);
    const pos = (await getPositionForDecision(db, A["userId"] as string, A["decisionId"] as string))!;
    expect(pos).toMatchObject({ status: "OPEN", instrument: U, side: "BUY" });
    expect(pos.rules).toMatchObject({ instrumentKind: "option", stopBasis: "premium", strike: STRIKE, optionType: "CE", expiry: EXPIRY });
    Object.assign(A, { positionId: pos.id, entry: String(fill["price"]), quantity: String(fill["quantity"]) });
    const again = await requestPaperExecution(execDeps(), { userId: A["userId"] as string, decisionId: A["decisionId"] as string, mode: "PAPER", idempotencyKey: `exec-${A["decisionId"]}` });
    expect(again).toMatchObject({ status: "FILLED", duplicate: true }); expect((await q("select 1 from paper_orders where decision_id = $1 and purpose = 'ENTRY'", [A["decisionId"]])).length).toBe(1); // a retry never duplicates
  });

  it("9. the position is managed on the premium: the first target takes a partial exit, then the tightened stop closes the rest", async () => {
    premium.current = 151; await monitorPositions(execDeps(), { users: [A["userId"] as string] }); // scoped to this trader: never another test's leftover position
    let pos = (await getPositionForDecision(db, A["userId"] as string, A["decisionId"] as string))!;
    expect(pos.status).toBe("OPEN"); expect(Number(pos.quantity)).toBeLessThan(Number(A["quantity"])); expect(Number(pos.quantity)).toBeGreaterThan(0);
    premium.current = 152; await monitorPositions(execDeps(), { users: [A["userId"] as string] });
    pos = (await getPositionForDecision(db, A["userId"] as string, A["decisionId"] as string))!;
    expect(Number(pos.stopLoss)).toBeGreaterThan(90); // the stop only ever moves toward safety
    premium.current = Number(pos.stopLoss) - 1; await monitorPositions(execDeps(), { users: [A["userId"] as string] });
    pos = (await getPositionForDecision(db, A["userId"] as string, A["decisionId"] as string))!;
    expect(pos.status).toBe("CLOSED"); expect(Number(pos.quantity)).toBe(0);
    const exits = await q("select exit_reason, status from paper_orders where decision_id = $1 and purpose = 'EXIT' order by created_at", [A["decisionId"]]);
    expect(exits.map((e) => e["status"])).toEqual(exits.map(() => "FILLED")); expect(exits.length).toBeGreaterThanOrEqual(2);
    expect(String(exits[0]?.["exit_reason"])).toMatch(/TARGET/); expect(String(exits.at(-1)?.["exit_reason"])).toMatch(/STOP/);
    A["exits"] = exits.map((e) => String(e["exit_reason"])).join(" > "); A["realisedPnl"] = String(pos.realizedPnl); A["realisedCosts"] = String(pos.realizedCosts);
    // the arithmetic, worked by hand from the fills: 320 bought at 120 + 5 bp = 120.06; 160 sold at 151 - 5 bp = 150.9245; 160 sold one rupee under the breakeven stop, less 5 bp
    const fills = await q("select o.purpose, f.quantity, f.price, f.costs from paper_fills f join paper_orders o on o.id = f.order_id where o.decision_id = $1 order by f.filled_at", [A["decisionId"]]);
    expect(fills.map((f) => [f["purpose"], Number(f["quantity"])])).toEqual([["ENTRY", 320], ["EXIT", 160], ["EXIT", 160]]);
    expect(Number(fills[0]?.["price"])).toBeCloseTo(120 * 1.0005, 6); expect(Number(fills[1]?.["price"])).toBeCloseTo(151 * 0.9995, 6);
    const gross = 160 * (Number(fills[1]?.["price"]) - Number(fills[0]?.["price"])) + 160 * (Number(fills[2]?.["price"]) - Number(fills[0]?.["price"]));
    expect(Math.abs(Number(pos.realizedPnl) - gross)).toBeLessThan(0.01); // stored to the paisa expect(Number(pos.realizedCosts)).toBeCloseTo(fills.reduce((a, f) => a + Number(f["costs"]), 0), 2);
  });

  it("10. the outcome was recorded with the close, in PAPER mode, and the learning cycle ingests it and refuses to conclude anything from one trade", async () => {
    const recorded = await one("select id, mode, pnl, exit_reason, instrument from trade_outcomes where paper_position_id = $1", [A["positionId"]]);
    expect(recorded).toMatchObject({ mode: "PAPER", instrument: U }); expect(Number(recorded["pnl"])).toBeCloseTo(Number(A["realisedPnl"]) - Number(A["realisedCosts"]), 2); // net of every charge; written by the close itself, before any learning job ran
    const config = { ...DEFAULT_OUTCOME_LEARNING, enabled: true };
    const cycle = await runLearningCycle({ db, config, only: [A["userId"] as string] });
    expect(cycle).toMatchObject({ skipped: null, failed: false, users: 1, usersFailed: 0, mismatches: 0 }); expect(cycle.ingested.final).toBe(1);
    const o = await one("select o.id, a.net_pnl, a.candidate_source, a.channel_id, a.decision_id, a.candidate_id, a.mode, a.finality from trade_outcomes o join outcome_attributions a on a.outcome_id = o.id where a.paper_position_id = $1", [A["positionId"]]);
    // attribution leads back to where the trade came from: this decision, this candidate, a Telegram source, this channel
    expect(o).toMatchObject({ mode: "PAPER", candidate_source: "TELEGRAM", decision_id: A["decisionId"], candidate_id: A["candidateId"], channel_id: A["sourceId"] });
    expect(Number(o["net_pnl"])).toBeCloseTo(Number(A["realisedPnl"]) - Number(A["realisedCosts"]), 2);
    const a = await analyzeUser({ db, config }, A["userId"] as string, new Date("2031-01-06T06:00:00Z"));
    expect(a.records.length).toBe(1); expect(a.calibration.status).not.toBe("CALIBRATED"); // one trade is not a sample
    Object.assign(A, { outcomeId: String(o["id"]), netPnl: String(o["net_pnl"]), calibration: a.calibration.status });
    console.info("MASTER DEMONSTRATION, chain A (fixture content; ids from this run)\n" + Object.entries(A).map(([k, v]) => `  ${k.padEnd(18)} ${v}`).join("\n"));
  });
});

describe("chain B: an independent opportunity, found without any Telegram input", () => {
  it("the scanner finds a setup in price bars alone, the real agent engine researches it, and the decision engine holds it back for the right reasons", async () => {
    const u = `D${randomUUID().replace(/-/g, "").slice(0, 8).toUpperCase()}`, series = breakoutUp(u), last = series.bars[series.bars.length - 1]!.close;
    const before = Number((await one("select count(*)::int as n from telegram_messages"))["n"]);
    const deps = { db, config: scanConfig({ universe: [u], minRankScore: 20 }), ohlc: memoryOhlcProvider({ name: "fixture-ohlc", asOf: SCAN_NOW.toISOString(), series: { [`NSE:${u}`]: series } }), lastPrice: memoryLastPrice({ name: "fixture-price", prices: { [`NSE:${u}`]: { price: last, asOf: SCAN_NOW.toISOString() } } }),
      regime: null, registry: createProductionRegistry({ rules: DEFAULT_AGENT_RULES }), agentConfig: loadAgentEngineConfig({ TWINS_AGENT_ENGINE_ENABLED: "true" }), now: () => SCAN_NOW, scope: { underlyings: [u] }, refuse: async () => undefined };
    const r = await runOpportunityCycle(`demo-${u}`, deps);
    expect(r.scan).toMatchObject({ status: "COMPLETED", errorKind: null }); expect(r.scan?.created).toBeGreaterThanOrEqual(1);
    const c = await one("select * from opportunity_candidates where underlying = $1 order by rank_score desc limit 1", [u]);
    expect(c).toMatchObject({ source: "INDEPENDENT", claim_id: null, state: "READY_FOR_DECISION" }); expect(c["scan_id"]).not.toBeNull(); expect(Number(c["stop_loss"])).toBeGreaterThan(0);
    expect(JSON.stringify(c["evidence"])).toContain("opportunity-setups-v1"); // its own evidence: the detector and the bar it fired on
    expect(JSON.stringify(c)).not.toContain("telegram"); expect(Number((await one("select count(*)::int as n from telegram_messages"))["n"])).toBe(before); // no Telegram input was read or written
    // the REAL research engine ran every production agent; with no market providers configured it must not call the evidence supportive
    const pkg = await getLatestResearchPackage(db, String(c["id"]));
    expect(pkg).not.toBeNull(); expect(pkg?.assessment).not.toBe("RESEARCH_SUPPORTIVE");
    expect(Number((await one("select count(*)::int as n from research_agent_runs where research_package_id = $1", [pkg?.id]))["n"])).toBe(13);
    // the same decision engine, for the same kind of account: fixture-built and without conclusive research, it can be studied but never approved
    const { userId, accountId } = await newUser();
    await (await ownerShared()).query("insert into user_execution_permissions (user_id, account_id, mode, enabled, changed_by) values ($1, $2, 'PAPER', true, 'test')", [userId, accountId]);
    await appendCapitalProfile(db, userId, { accountId, totalCapital: "1000000", availableCapital: "1000000", maxPositionNotionalPct: null, effectiveFrom: new Date("2030-01-01T00:00:00Z"), createdBy: "test" });
    await appendRiskPolicy(db, userId, { accountId, riskPercent: "1", maxRiskPerTrade: null, maxDailyLoss: "20000", maxConcurrentPositions: 20, maxLots: 1000, minRewardToRisk: "1", allowedUnderlyings: [], maxDrawdownPct: null, maxPortfolioExposurePct: null, maxCorrelatedRiskPct: null, effectiveFrom: new Date("2030-01-01T00:00:00Z"), createdBy: "test" });
    const equitySpecs = memorySpecProvider({ instruments: [{ ...SPEC, underlying: u }], fees: [FEES] }), bDeps = { ...evalDeps(), specs: equitySpecs, now: () => SCAN_NOW };
    await evaluateCandidateForAccount(bDeps, { userId, accountId, candidate: (await getCandidate(db, String(c["id"])))! });
    await runDecisionCycle({ ...bDeps, config: { ...DEFAULT_DECISION_CONFIG, enabled: true }, scope: { underlyings: [u] } });
    const d = (await listDecisions(db, userId, { candidateId: String(c["id"]), limit: 5 }))[0]!;
    expect(d.outcome).not.toBe("QUALIFIED"); expect(d.permittedSize).toBeNull();
    const why = JSON.stringify(d.explanation);
    expect(why).toMatch(/fixture/i); // "the candidate was built from fixture data"
    await expect(approveDecision(bDeps, { userId, decisionId: d.id, idempotencyKey: `b-${d.id}` })).rejects.toThrow(); // what is not qualified cannot be approved
    console.info(`MASTER DEMONSTRATION, chain B (fixture bars): candidate ${c["id"]} from scan ${c["scan_id"]}, setup ${c["setup"]}, research ${pkg?.assessment}, decision ${d.outcome}: ${String((d.explanation as { headline?: string }).headline ?? "").slice(0, 160)}`);
  });
  it("B continued. with a SUPPLIED supportive research package the independent candidate goes the whole way: decision, a person's approval, PAPER order, exits, outcome and learning, and nothing in its lineage is a Telegram row", async () => {
    const tg = async (): Promise<number> => Number((await one("select count(*)::int as n from telegram_messages"))["n"]), before = await tg();
    const p = await pipeline(); // an INDEPENDENT candidate through the scanner's store, the SUPPLIED package (1), then the real capital / risk / sizing evaluation and the real decision engine
    const c = await one("select source, claim_id, scan_id, state, data_source from opportunity_candidates where id = $1", [p.candId]);
    expect(c).toMatchObject({ source: "INDEPENDENT", claim_id: null }); expect(c["scan_id"]).not.toBeNull();
    const d0 = (await getDecision(db, p.userId, p.decisionId))!;
    expect({ outcome: d0.outcome, state: d0.workflowState }).toEqual({ outcome: "QUALIFIED", state: "PENDING" }); expect(Number(d0.permittedSize?.quantity)).toBeGreaterThan(0); expect(Number(d0.permittedSize?.maxLossAtStop)).toBeLessThanOrEqual(10_000); expect(d0.stopLossValidation).toMatchObject({ result: "VALID" }); // a request for approval, sized by the risk engine inside 1% of capital, with a valid stop: not an approval
    expect(d0.evidenceRefs).toEqual(expect.arrayContaining([`candidate:${p.candId}`]));
    expect((await q("select 1 from paper_orders where decision_id = $1", [p.decisionId])).length).toBe(0); // nothing exists to execute before a person approves
    await trade(p, "close"); // approval by the owner, PAPER order, fill, first target (partial exit), stop tightened, close
    const pos = (await getPositionForDecision(db, p.userId, p.decisionId))!;
    expect(pos.status).toBe("CLOSED");
    const exits = await q("select exit_reason, status from paper_orders where decision_id = $1 and purpose = 'EXIT' order by created_at", [p.decisionId]);
    expect(exits.map((e) => e["status"])).toEqual(exits.map(() => "FILLED")); expect(String(exits[0]?.["exit_reason"])).toMatch(/TARGET/); expect(String(exits.at(-1)?.["exit_reason"])).toMatch(/STOP/);
    const fills = Number((await one("select count(*)::int as n from paper_fills f join paper_orders o on o.id = f.order_id where o.decision_id = $1", [p.decisionId]))["n"]);
    expect(fills).toBeGreaterThanOrEqual(3); // the entry and at least two exits
    const config = { ...DEFAULT_OUTCOME_LEARNING, enabled: true }, cycle = await runLearningCycle({ db, config, only: [p.userId] });
    expect(cycle).toMatchObject({ skipped: null, failed: false, users: 1, usersFailed: 0, mismatches: 0 }); expect(cycle.ingested.final).toBe(1);
    const o = await one("select a.candidate_source, a.channel_id, a.decision_id, a.candidate_id, a.mode, a.finality, a.net_pnl from trade_outcomes t join outcome_attributions a on a.outcome_id = t.id where a.decision_id = $1", [p.decisionId]);
    expect(o).toMatchObject({ mode: "PAPER", candidate_source: "INDEPENDENT", channel_id: null, decision_id: p.decisionId, candidate_id: p.candId }); // attribution leads back to the scan candidate and to no channel
    const a = await analyzeUser({ db, config }, p.userId, new Date("2031-01-06T06:00:00Z"));
    expect(a.records.length).toBe(1); expect(a.calibration.status).not.toBe("CALIBRATED"); // one trade is not a sample
    expect(await tg()).toBe(before); // no Telegram message was read or written anywhere on this chain
    console.info(`MASTER DEMONSTRATION, chain B continued (fixture content): independent candidate ${p.candId} -> decision ${p.decisionId} QUALIFIED -> approved -> PAPER position closed (${fills} fills) -> outcome net ${o["net_pnl"]} attributed to INDEPENDENT, no channel -> learning: ${a.calibration.status}`);
  });

  it("B with contract choice (D22). a scanner candidate on an INDEX gets the person's chosen option and premium levels; the new candidate is researched (SUPPLIED), sized on the option, decided, approved, filled on the premium, exited, and learned from", async () => {
    const { userId, accountId } = await newUser();
    await (await ownerShared()).query("insert into user_execution_permissions (user_id, account_id, mode, enabled, changed_by) values ($1, $2, 'PAPER', true, 'test')", [userId, accountId]);
    await appendCapitalProfile(db, userId, { accountId, totalCapital: "1000000", availableCapital: "1000000", maxPositionNotionalPct: null, effectiveFrom: new Date("2030-01-01T00:00:00Z"), createdBy: "test" });
    await appendRiskPolicy(db, userId, { accountId, riskPercent: "1", maxRiskPerTrade: null, maxDailyLoss: "20000", maxConcurrentPositions: 20, maxLots: 1000, minRewardToRisk: "1", allowedUnderlyings: [], maxDrawdownPct: null, maxPortfolioExposurePct: null, maxCorrelatedRiskPct: null, effectiveFrom: new Date("2030-01-01T00:00:00Z"), createdBy: "test" });
    // the scanner's candidate names the index only (as on the real instance): it cannot be sized
    const scan = (await beginScan(db, { scanKind: "TEST", slotKey: `d22-${Date.now()}`, parameters: {}, detectorVersion: "t", dataSource: "LIVE", now: NOW, leaseMs: 60_000 })).scanId;
    const [parentId] = (await insertScanCandidates(db, scan, [{ dedupeKey: `d22-${Date.now()}`, underlying: U, exchange: EXCHANGE, side: "BUY", setup: "BREAKOUT", entryKind: "above", entryLow: 82_150, entryHigh: 82_150, stopLoss: 81_900, targets: [82_600], invalidation: null, rankScore: 70, evidence: [], dataSource: "LIVE", correlationId: globalThis.crypto.randomUUID(), createdAt: NOW, expiresAt: new Date(NOW.getTime() + 6 * 3600_000) }])).created as [string];
    // the person picks the quoted call and types its own premium levels (the route's rules are proved in tests/integration/opportunity/contractChoice.test.ts)
    const chosen = await insertChosenContractCandidate(db, { parentId, chooserId: userId, contract: { expiry: EXPIRY, strike: STRIKE, optionType: "CE" }, levels: { entry: 120, stopLoss: 90, targets: [150, 180] }, quote: { premium: 121, bid: 120.9, ask: 121.1, asOf: NOW.toISOString() }, now: NOW });
    expect(chosen.status).toBe("CREATED"); const childId = (chosen as { candidateId: string }).candidateId;
    expect((await getCandidate(db, parentId))?.state).toBe("SUPERSEDED");
    // research: SUPPLIED package (1) for the chosen contract, through the shared dispatcher
    await dispatchResearch({ queue: createCandidateQueue(db, { underlyings: [U] }), now: NOW, enabled: true, batchSize: 50, maxAttempts: 3, leaseMs: 600_000, research: async (cand) => {
      if (cand.id === childId) await storeResearchPackage(db, { candidateId: cand.id, agentResults: fixtureResearchPackage(cand.id, "INDEPENDENT"), assessment: "RESEARCH_SUPPORTIVE", haltReason: null });
      return {};
    } });
    expect((await getCandidate(db, childId))?.state).toBe("READY_FOR_DECISION");
    // risk and sizing on the OPTION's own terms, then the decision engine
    await evaluateCandidateForAccount(evalDeps(), { userId, accountId, candidate: (await getCandidate(db, childId))! });
    await runDecisionCycle({ ...evalDeps(), config: { ...DEFAULT_DECISION_CONFIG, enabled: true }, scope: { underlyings: [U] } });
    const d = (await listDecisions(db, userId, { candidateId: childId, limit: 5 }))[0]!;
    expect({ outcome: d.outcome, state: d.workflowState }).toEqual({ outcome: "QUALIFIED", state: "PENDING" }); expect(d.permittedSize).toMatchObject({ lots: 16, quantity: 320 }); expect(d.stopLossValidation).toMatchObject({ result: "VALID" });
    // nothing is ordered before a person approves; then the paper order fills on the PREMIUM, never on the index level
    expect((await requestPaperExecution(execDeps(), { userId, decisionId: d.id, mode: "PAPER", idempotencyKey: `early-${d.id}` })).status).toBe("REFUSED");
    expect((await approveDecision(evalDeps(), { userId, decisionId: d.id, idempotencyKey: `approve-${d.id}` })).status).toBe("APPROVED");
    premium.current = 120; const r = await requestPaperExecution(execDeps(), { userId, decisionId: d.id, mode: "PAPER", idempotencyKey: `exec-${d.id}` });
    expect(r.status).toBe("FILLED"); const entry = await one("select price from paper_fills f join paper_orders o on o.id = f.order_id where o.decision_id = $1 and o.purpose = 'ENTRY'", [d.id]); expect(Number(entry["price"])).toBeLessThan(200);
    // exits on the premium: first target, tightened stop, close
    premium.current = 151; await monitorPositions(execDeps(), { users: [userId] }); premium.current = 152; await monitorPositions(execDeps(), { users: [userId] });
    let pos = (await getPositionForDecision(db, userId, d.id))!; premium.current = Number(pos.stopLoss) - 1; await monitorPositions(execDeps(), { users: [userId] });
    pos = (await getPositionForDecision(db, userId, d.id))!; expect(pos.status).toBe("CLOSED");
    // outcome and learning: attributed to the chosen contract's candidate, INDEPENDENT, no channel
    const config = { ...DEFAULT_OUTCOME_LEARNING, enabled: true }, cycle = await runLearningCycle({ db, config, only: [userId] });
    expect(cycle.ingested.final).toBe(1);
    const o = await one("select a.candidate_source, a.channel_id, a.candidate_id, a.mode, a.net_pnl from trade_outcomes t join outcome_attributions a on a.outcome_id = t.id where a.decision_id = $1", [d.id]);
    expect(o).toMatchObject({ mode: "PAPER", candidate_source: "INDEPENDENT", channel_id: null, candidate_id: childId });
    console.info(`MASTER DEMONSTRATION, chain B with contract choice (fixture content): index candidate ${parentId} -> chosen ${U} ${STRIKE} CE ${EXPIRY} candidate ${childId} -> decision ${d.id} QUALIFIED (16 lots) -> approved -> PAPER filled on the premium -> closed -> outcome net ${o["net_pnl"]}`);
  });
});
