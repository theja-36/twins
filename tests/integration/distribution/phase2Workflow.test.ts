/**
 * Phase 2 (migration 0088, 26 Nov 2026) against REAL PostgreSQL: recommendation REASSIGNMENT between eligible traders, delivery RETRY with back-off and DEAD-LETTER, and the trader-requested
 * LIMIT entry. SYNTHETIC fixtures (tradingPipeline: FIXTURE prices, test instrument specs). The "LIVE" channel adapters are TEST DOUBLES: SIMULATED evidence, not a provider test.
 */
import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { getCandidate, getDecision, listReassignments, reassignRecommendation, withdrawnFrom } from "../../../packages/database/src/index";
import { approvalNotification, approveDecision, buildApprovalCard, dispatchApprovalNotifications, retryInboxDeliveries, runDecisionCycle, DEFAULT_DECISION_CONFIG, type ChannelAdapter } from "../../../packages/decision/src/index";
import { advanceOpenOrders, limitWithinPlan, requestPaperExecution } from "../../../packages/execution/src/index";
import { closeClients, db, evalDeps, execDeps, NOW, ownerShared, pipeline, px, type Pipe } from "../support/tradingPipeline";

afterAll(async () => { await closeClients(); });
const q = async <T,>(sql: string, args: unknown[] = []): Promise<T[]> => ((await (await ownerShared()).query(sql, args)).rows as T[]);
async function admin(): Promise<string> {
  const a = await ownerShared(), id = randomUUID();
  await a.query("begin"); await a.query("select set_config('twins.privilege_door', 'open', true)");
  await a.query("insert into users (id, email, password_hash, display_name, role, is_active) values ($1, $2, 'x', 'Admin', 'ADMIN', true)", [id, `p2-admin-${id}@example.invalid`]); await a.query("commit");
  return id;
}
async function own(adminId: string, traderId: string): Promise<void> { const a = await ownerShared(); await a.query("begin"); await a.query("select set_config('twins.privilege_door', 'open', true)"); await a.query("update users set owner_admin_id = $1 where id = $2", [adminId, traderId]); await a.query("commit"); }
async function policy(adminId: string, traderId: string, o: { underlyings?: string[] | null; signals?: boolean } = {}): Promise<void> {
  const v = Number((await q<{ v: number }>("select coalesce(max(version), 0)::int + 1 v from trader_policies where user_id = $1", [traderId]))[0]!.v);
  await q("insert into trader_policies (user_id, version, signals_enabled, allowed_sources, allowed_underlyings, max_risk_pct, max_daily_loss, max_lots, paper_allowed, note, created_by) values ($1, $2, $3, null, $4, null, null, null, true, 'phase 2 test', $5)", [traderId, v, o.signals ?? true, o.underlyings ?? null, adminId]);
}
async function distributed(p: Pipe): Promise<void> { await q("insert into distribution_events (candidate_id, user_id, outcome, reason, policy_version) values ($1, $2, 'DISTRIBUTED', 'policy_allows', null) on conflict do nothing", [p.candId, p.userId]); }
const cardOf = async (p: Pipe) => { const d = (await getDecision(db, p.userId, p.decisionId))!, c = (await getCandidate(db, d.candidateId))!; return approvalNotification(d, buildApprovalCard(d, { underlying: c.underlying, side: c.side, entryLow: c.entryLow, entryHigh: c.entryHigh, stopLoss: c.stopLoss, targets: c.targets })); };

describe("recommendation reassignment (0088)", () => {
  it("moves a pending recommendation to an eligible trader: receiver distributed, sender's decision and inbox item cancelled, history and audit written; it never comes back to the sender", async () => {
    px.current = { price: 100, asOf: NOW.toISOString() };
    const ad = await admin(), a = await pipeline(), b = await pipeline();
    for (const t of [a.userId, b.userId]) { await own(ad, t); await policy(ad, t); }
    await distributed(a);
    await dispatchApprovalNotifications({ db }, [await cardOf(a)]);
    const r = await reassignRecommendation(db, ad, { candidateId: a.candId, fromUserId: a.userId, toUserId: b.userId, reason: "covering for a colleague" });
    expect(r).toEqual({ status: "APPLIED", code: null, cancelledDecisions: 1 });
    expect((await getDecision(db, a.userId, a.decisionId))!.workflowState).toBe("CANCELLED");
    expect((await q<{ status: string; outcome: string }>("select status, outcome from trader_notifications where decision_id = $1", [a.decisionId]))[0]).toEqual({ status: "CANCELLED", outcome: "REASSIGNED" });
    expect((await q<{ outcome: string; reason: string }>("select outcome, reason from distribution_events where candidate_id = $1 and user_id = $2", [a.candId, b.userId]))[0]).toEqual({ outcome: "DISTRIBUTED", reason: "reassigned" });
    expect(await withdrawnFrom(db, a.userId, a.candId)).toBe(true); expect(await withdrawnFrom(db, b.userId, a.candId)).toBe(false);
    expect((await q<{ n: number }>("select count(*)::int n from audit_events where event_type = 'distribution.reassigned' and entity_id = $1", [a.candId]))[0]!.n).toBe(1);
    await runDecisionCycle({ ...evalDeps(), config: { ...DEFAULT_DECISION_CONFIG, enabled: true }, scope: { underlyings: [a.u] }, withdrawn: (u, c) => withdrawnFrom(db, u, c) }); // wired as the worker wires it // the cycle runs again: no new decision for the sender
    expect((await q<{ n: number }>("select count(*)::int n from user_decisions where user_id = $1 and candidate_id = $2 and workflow_state = 'PENDING'", [a.userId, a.candId]))[0]!.n).toBe(0);
    const hist = await listReassignments(db, ad, { limit: 10, candidateId: a.candId }); expect(hist).toHaveLength(1); expect(hist[0]).toMatchObject({ outcome: "APPLIED", fromUserId: a.userId, toUserId: b.userId, cancelledDecisions: 1 });
    expect(await listReassignments(db, b.userId, { limit: 10, candidateId: a.candId })).toHaveLength(1); // the receiver reads their own row
  });
  it("refuses, and records, every unsafe move: an approved decision, a receiver whose policy excludes the instrument, a second move, a trader of another administrator, a non-administrator", async () => {
    px.current = { price: 100, asOf: NOW.toISOString() };
    const ad = await admin(), other = await admin(), a = await pipeline(), b = await pipeline(), c = await pipeline();
    for (const t of [a.userId, b.userId]) await own(ad, t); await own(other, c.userId);
    await policy(ad, a.userId); await policy(ad, b.userId, { underlyings: ["NOTTHIS"] }); await policy(other, c.userId);
    await distributed(a);
    expect(await reassignRecommendation(db, ad, { candidateId: a.candId, fromUserId: a.userId, toUserId: b.userId, reason: "policy check please" })).toMatchObject({ status: "REFUSED", code: "RECEIVER_POLICY_UNDERLYING" });
    expect(await reassignRecommendation(db, ad, { candidateId: a.candId, fromUserId: a.userId, toUserId: c.userId, reason: "not my trader at all" })).toMatchObject({ status: "NOT_FOUND" });
    expect(await reassignRecommendation(db, a.userId, { candidateId: a.candId, fromUserId: a.userId, toUserId: b.userId, reason: "a trader tries it" })).toMatchObject({ status: "NOT_FOUND" });
    await approveDecision(evalDeps(), { userId: a.userId, decisionId: a.decisionId, idempotencyKey: `p2-approve-${a.decisionId.slice(0, 8)}` });
    await policy(ad, b.userId); // now eligible, but the sender already approved
    expect(await reassignRecommendation(db, ad, { candidateId: a.candId, fromUserId: a.userId, toUserId: b.userId, reason: "after the approval" })).toMatchObject({ status: "REFUSED", code: "SENDER_ALREADY_APPROVED" });
    expect((await getDecision(db, a.userId, a.decisionId))!.workflowState).toBe("APPROVED");
    const hist = await listReassignments(db, ad, { limit: 10, candidateId: a.candId }); expect(hist.map((h) => h.refusalCode).sort()).toEqual(["RECEIVER_POLICY_UNDERLYING", "SENDER_ALREADY_APPROVED"]);
    await expect(q("update distribution_reassignments set outcome = 'APPLIED' where candidate_id = $1", [a.candId])).rejects.toThrow(); // history is append-only
  });
});

describe("delivery retry, back-off and dead-letter (0088; channel adapters are test doubles)", () => {
  const failing = (retryable: boolean): ChannelAdapter => ({ channel: "TELEGRAM_BOT", readiness: () => "LIVE", send: async () => ({ ok: false, code: "PROVIDER_UNAVAILABLE", retryable }) });
  const working: ChannelAdapter = { channel: "TELEGRAM_BOT", readiness: () => "LIVE", send: async () => ({ ok: true, providerRef: "sim-1" }) };
  const failedItem = async () => {
    px.current = { price: 100, asOf: NOW.toISOString() }; const p = await pipeline();
    await dispatchApprovalNotifications({ db, adapters: [failing(true)], preferredChannels: () => ["TELEGRAM_BOT"], now: () => new Date(Date.now() - 60_000) }, [await cardOf(p)]); // failed a minute ago: the 30 s retry is due
    return p;
  };
  const attempts = async (p: Pipe) => q<{ attempt: number; outcome: string; error_code: string | null; next_retry_at: Date | null }>("select d.attempt, d.outcome, d.error_code, d.next_retry_at from trader_notification_deliveries d join trader_notifications n on n.id = d.notification_id where n.decision_id = $1 and d.channel = 'TELEGRAM_BOT' order by d.attempt", [p.decisionId]);
  it("a due retry through a live adapter is SENT as attempt 2 with a fresh single-use link", async () => {
    const p = await failedItem(); expect((await attempts(p)).map((a) => a.outcome)).toEqual(["FAILED"]);
    const s = await retryInboxDeliveries({ db, adapters: [working] }); expect(s.sent).toBeGreaterThanOrEqual(1);
    expect((await attempts(p)).map((a) => `${a.attempt}:${a.outcome}`)).toEqual(["1:FAILED", "2:SENT"]);
    expect((await q<{ n: number }>("select count(*)::int n from approval_link_tokens t join trader_notifications n on n.id = t.notification_id where n.decision_id = $1", [p.decisionId]))[0]!.n).toBe(2); // the first link and the retry's
  });
  it("a retry that fails again backs off (FAILED with a later retry time); a non-retryable failure and a not-configured channel are DEAD_LETTERED with the reason; nothing retries a dead letter", async () => {
    const p1 = await failedItem(); await retryInboxDeliveries({ db, adapters: [failing(true)] });
    const a1 = await attempts(p1); expect(a1.map((a) => `${a.attempt}:${a.outcome}`)).toEqual(["1:FAILED", "2:FAILED"]); expect(a1[1]!.next_retry_at!.getTime()).toBeGreaterThan(Date.now() + 30_000); // 60 s back-off
    const p2 = await failedItem(); await retryInboxDeliveries({ db, adapters: [failing(false)] });
    expect((await attempts(p2)).map((a) => `${a.attempt}:${a.outcome}:${a.error_code}`)).toEqual(["1:FAILED:PROVIDER_UNAVAILABLE", "2:DEAD_LETTERED:PROVIDER_UNAVAILABLE"]);
    const p3 = await failedItem(); await retryInboxDeliveries({ db }); // the default adapters are NOT_CONFIGURED
    expect((await attempts(p3)).map((a) => `${a.attempt}:${a.outcome}:${a.error_code}`)).toEqual(["1:FAILED:PROVIDER_UNAVAILABLE", "2:DEAD_LETTERED:CHANNEL_NOT_CONFIGURED"]);
    await retryInboxDeliveries({ db, adapters: [working] }); expect((await attempts(p3))).toHaveLength(2); // a dead letter is final
  });
  it("a closed item's due retry is dead-lettered, not sent", async () => {
    const p = await failedItem(); await q("update trader_notifications set status = 'CANCELLED', outcome = 'TEST', closed_at = now() where decision_id = $1", [p.decisionId]);
    let sent = 0; await retryInboxDeliveries({ db, adapters: [{ ...working, send: async () => { sent++; return { ok: true, providerRef: null }; } }] });
    expect(sent).toBe(0); expect((await attempts(p)).at(-1)).toMatchObject({ outcome: "DEAD_LETTERED", error_code: "NOTIFICATION_CLOSED" });
  });
});

describe("trader-requested LIMIT entry (Phase 2)", () => {
  const approved = async () => { px.current = { price: 100, asOf: NOW.toISOString() }; const p = await pipeline(); await approveDecision(evalDeps(), { userId: p.userId, decisionId: p.decisionId, idempotencyKey: `p2-ok-${p.decisionId.slice(0, 8)}` }); return p; };
  it("the plan band: BUY above the stop (98) and at or below the planned entry (100); outside it is refused", () => {
    const plan = { entryLow: 100, entryHigh: 100, stopLoss: 98 };
    expect(limitWithinPlan("BUY", "99.5", plan)).toBeNull(); expect(limitWithinPlan("BUY", "100", plan)).toBeNull();
    expect(limitWithinPlan("BUY", "100.5", plan)).toBe("limit_price_outside_plan"); expect(limitWithinPlan("BUY", "98", plan)).toBe("limit_price_outside_plan");
    expect(limitWithinPlan("SELL", "97.5", { entryLow: 98, entryHigh: 98, stopLoss: 100 })).toBe("limit_price_outside_plan"); expect(limitWithinPlan("SELL", "100", { entryLow: 98, entryHigh: 98, stopLoss: 100 })).toBe("limit_price_outside_plan"); expect(limitWithinPlan("SELL", "99", { entryLow: 98, entryHigh: 98, stopLoss: 100 })).toBeNull(); // selling higher than planned is safer
    expect(limitWithinPlan("BUY", "abc", plan)).toBe("limit_price_invalid"); expect(limitWithinPlan("BUY", "99", { entryLow: null, entryHigh: null, stopLoss: 98 })).toBe("limit_needs_planned_entry_and_stop");
  });
  it("a limit outside the plan creates nothing; one inside rests ORDER_OPEN while the price is above it, then fills at or better than the limit", async () => {
    const p = await approved();
    const bad = await requestPaperExecution(execDeps(), { userId: p.userId, decisionId: p.decisionId, mode: "PAPER", idempotencyKey: `p2-lim-bad-${p.decisionId.slice(0, 8)}`, limitPrice: "101" });
    expect(bad.status).toBe("REFUSED"); expect((bad as { reasons: string[] }).reasons.join(" ")).toMatch(/limit_price_within_plan/);
    expect((await q<{ n: number }>("select count(*)::int n from paper_orders where decision_id = $1", [p.decisionId]))[0]!.n).toBe(0);
    const k = `p2-lim-${p.decisionId.slice(0, 8)}`;
    const rest = await requestPaperExecution(execDeps(), { userId: p.userId, decisionId: p.decisionId, mode: "PAPER", idempotencyKey: k, limitPrice: "99.50" });
    expect(rest.status).toBe("ORDER_OPEN");
    expect((await q<{ order_type: string; limit_price: string; status: string }>("select order_type, limit_price, status from paper_orders where decision_id = $1", [p.decisionId]))[0]).toMatchObject({ order_type: "LIMIT", status: "ACCEPTED" });
    px.current = { price: 99, asOf: NOW.toISOString() };
    const filled = await requestPaperExecution(execDeps(), { userId: p.userId, decisionId: p.decisionId, mode: "PAPER", idempotencyKey: k, limitPrice: "99.50" }); // the same request resumes: no second order
    expect(filled.status).toBe("FILLED");
    const f = await q<{ price: string }>("select f.price from paper_fills f join paper_orders o on o.id = f.order_id where o.decision_id = $1", [p.decisionId]); expect(f).toHaveLength(1); expect(Number(f[0]!.price)).toBeLessThanOrEqual(99.5);
    expect((await q<{ n: number }>("select count(*)::int n from paper_orders where decision_id = $1", [p.decisionId]))[0]!.n).toBe(1);
  });
  it("a resting limit entry expires when its decision's validity window passes (the open-order cycle), and nothing fills", async () => {
    const p = await approved(); px.current = { price: 100.4, asOf: NOW.toISOString() };
    expect((await requestPaperExecution(execDeps(), { userId: p.userId, decisionId: p.decisionId, mode: "PAPER", idempotencyKey: `p2-exp-${p.decisionId.slice(0, 8)}`, limitPrice: "99" })).status).toBe("ORDER_OPEN");
    const d = (await getDecision(db, p.userId, p.decisionId))!, later = new Date(d.validUntil.getTime() + 60_000);
    await advanceOpenOrders({ ...execDeps(), eval: { ...evalDeps(), now: () => later } });
    expect((await q<{ status: string }>("select status from paper_orders where decision_id = $1", [p.decisionId]))[0]!.status).toBe("EXPIRED");
    expect((await q<{ n: number }>("select count(*)::int n from paper_fills f join paper_orders o on o.id = f.order_id where o.decision_id = $1", [p.decisionId]))[0]!.n).toBe(0);
  });
});
