import { ExitCapacityError, getPaperOrderByKey, getManagementPolicy, hasMonitoringNote, latestEmergencyPolicy, listActiveControls, advanceOrderStatus, addMonitoringEvent, addPositionEvent, createPaperOrder, fillTotalsForDecision, listDecisionsNeedingPositionSync, getCandidate, getDecision, getExecutionRequest, eachPaperOrder, eachPaperPosition, getPaperOrder, getPaperPosition, getPositionForDecision, listActiveAccounts, listPaperOrders, moveStopLoss, type PaperPositionRow } from "@twins/database";
import { DEFAULT_RISK_EXTRAS, dec, div, entryWindowClosed, str, ZERO, type Dec, type FeeSchedule } from "@twins/planning";
import { entryHolds, fillOrder, healEntryFill, injectedTime, syncPosition, type AlertEvent, type ExecutionDeps } from "./execute";
import { evaluatePosition, holdingDeadline, invalidationBreach, unrealizedPnl, type PositionAction, type PositionRules } from "./position";
import { CONTINUATION_REVIEW, continuationReview, REVIEW_EXIT, THESIS_EXIT, type ManagementPolicy } from "./management";
import { freshPrice, priceQueryFor } from "./prices";
import { currentRuntimeState } from "@twins/runtime-state";
import { EMERGENCY_ACTION_NOTE, EMERGENCY_EXIT, EMERGENCY_POLICY_MISSING, emergencyDirective, emergencyStepFor, type ActiveEmergency, type EmergencyDirective, type EmergencyPolicy } from "./emergency";

/**
 * Trade management and monitoring (Module 14). For each open paper position: observe a FRESH price through the explicit provider, ask the pure rules what is required, and act. A missing or stale price is recorded and escalated
 * as monitoring UNAVAILABLE, never as a successful check. Exits are never blocked by the kill switch or by an expired / invalidated decision (reducing risk is always allowed); only new entries are. A stop can only tighten, each move
 * is validated by the mandatory stop-loss rule against the current price, and the database refuses a looser one. Everything is paper: results are tagged PAPER everywhere and never mixed with real broker results.
 */
/** EX-06 (step 36): the monitoring note and alert kind of a breached thesis invalidation level. */
export const THESIS_INVALIDATED = "THESIS_INVALIDATED";
export interface MonitorReport { positions: number; monitored: number; unmonitored: number; exits: number; stopMoves: number; breaches: number; alerts: number; reconciled: number; mismatches: number; closed: number; /** EX-06 (step 36): positions whose thesis invalidation level was breached this run (alerted once each) */ invalidations: number; /** EX-12 (step 37): positions an emergency policy acted on this run (closed, or stop to breakeven) */ emergencyActions: number; /** EX-12: positions in an emergency with NO policy configured (left as they were, alerted) */ emergencyPolicyMissing: number; /** EX-06 (step 38): checkpoint continuation reviews stored this run */ reviews: number; /** EX-06: actions the bound management policy took (a tighter stop, or an exit) */ managementActions: number }
const rulesOf = (p: PaperPositionRow): PositionRules & { plannedMaxLoss?: string | null } => p.rules as unknown as PositionRules & { plannedMaxLoss?: string | null };
/** TR-16: the terminal order states in which an exit ended without filling (its key is then not reused), and a bound on the attempt keys tried for one exit. */
const EXIT_ENDED_UNFILLED: ReadonlySet<string> = new Set(["EXPIRED", "CANCELLED", "REJECTED"]);
const MAX_EXIT_ATTEMPT_KEYS = 50;
const MON_KIND: Record<string, string> ={ STOP_HIT: "STOP_HIT", TARGET_HIT: "TARGET_HIT", TIME_EXIT: "TIME_EXIT", EXPIRY_EXIT: "EXPIRY_EXIT" };

/**
 * `scope.users` (27 Nov 2026): isolation for tests, as for the planning and decision cycles (CycleScope); production leaves it unset and every active user's positions are monitored.
 * Each user is one bounded transaction (about 10 ms), so on a shared test database with hundreds of accounts four monitor ticks took seconds and pushed tests past their time limit.
 * (Monitoring every user in ONE pass is the Phase 8 scaling item; this changes nothing for production.)
 */
export async function monitorPositions(d: ExecutionDeps, scope?: { users?: readonly string[] }): Promise<MonitorReport> {
  const db = d.eval.db, t = (d.eval.now ?? (() => new Date()))(), r: MonitorReport = { positions: 0, monitored: 0, unmonitored: 0, exits: 0, stopMoves: 0, breaches: 0, alerts: 0, reconciled: 0, mismatches: 0, closed: 0, invalidations: 0, emergencyActions: 0, emergencyPolicyMissing: 0, reviews: 0, managementActions: 0 };
  const alert = (a: AlertEvent): void => { r.alerts++; d.alert?.(a); };
  const all = [...new Set((await listActiveAccounts(db)).map((a) => a.userId))], only = scope?.users;
  const users = only ? all.filter((u) => only.includes(u)) : all;
  // EX-12 (step 37): the emergency state, read ONCE per run: the platform kill switch (the same runtime safety state every entry check reads) and the owner's emergency-position policy (an unreadable read is null, and then nothing is done)
  const ks = await currentRuntimeState().snapshot().then((x) => ({ active: x.killSwitchActive, version: x.versions.KILL_SWITCH_ACTIVE }), () => null), readPolicy = d.emergencyPolicy ?? (async (): Promise<EmergencyPolicy | null> => { const p = await latestEmergencyPolicy(db); return p && { version: p.version, actions: p.actions, approvedBy: p.approvedBy, approvedAt: p.approvedAt, note: p.note }; });
  const policy: EmergencyPolicy | null | undefined = await readPolicy().then((p) => p, () => undefined);
  const mgmt = new Map<number, Promise<ManagementPolicy | null>>(); // EX-06 (step 38): the bound versions, read once per run
  const boundPolicy = (rules: PositionRules): Promise<ManagementPolicy | null> => { const v = rules.managementPolicyVersion; if (typeof v !== "number") return Promise.resolve(null); if (!mgmt.has(v)) mgmt.set(v, getManagementPolicy(db, v).then((p) => p && { version: p.version, onReviewPass: p.onReviewPass, lockR: p.lockR, onReviewFail: p.onReviewFail, onInvalidation: p.onInvalidation, minMinutesLeft: p.minMinutesLeft, approvedBy: p.approvedBy, approvedAt: p.approvedAt, note: p.note })); return mgmt.get(v) as Promise<ManagementPolicy | null>; };
  for (const userId of users) {
    const halts = await listActiveControls(db, userId, t).then((c) => c, () => null);
    const active: ActiveEmergency[] | null = ks === null || halts === null || policy === undefined ? null : [
      ...(ks.active ? [{ mode: "KILL_SWITCH" as const, activation: `kill-switch-v${ks.version}` }] : []),
      ...halts.filter((h) => h.scope === "USER" && h.userId === userId && (h.kind === "DAILY_LOSS_HALT" || h.kind === "DRAWDOWN_HALT")).map((h) => ({ mode: h.kind as "DAILY_LOSS_HALT" | "DRAWDOWN_HALT", activation: h.id })),
    ];
    const directive: EmergencyDirective = emergencyDirective(active, policy ?? null, ks === null ? "the kill switch could not be read" : halts === null ? "the trader's halts could not be read" : "the emergency-position policy could not be read");
    for await (const pos of eachPaperPosition(db, userId, { status: "OPEN" })) { // R2-D01: every OPEN position in bounded pages (was the oldest 200 only)
      r.positions++;
      try {
        const rules = rulesOf(pos), base = priceQueryFor(pos.exchange, pos.instrument, rules);
        const px = await freshPrice(d.prices, base, t, d.config.maxPriceAgeSeconds);
        if (!px.ok) {
          r.unmonitored++;
          await addPositionEvent(db, userId, pos.id, "PRICE_UNAVAILABLE", { reason: px.reason, provider: px.provider, ageSeconds: px.ageSeconds });
          await addMonitoringEvent(db, userId, { accountId: pos.accountId, decisionId: pos.decisionId, kind: "PRICE_UNAVAILABLE", payload: { reason: px.reason, provider: px.provider } });
          alert({ kind: "MONITORING_UNAVAILABLE", severity: "WARNING", userId, accountId: pos.accountId, positionId: pos.id, decisionId: pos.decisionId, dedupeKey: `mon-unavailable:${pos.id}:${Math.floor(t.getTime() / 600_000)}`, detail: `no usable price for ${pos.instrument} (${px.reason}); the position is NOT being monitored` });
          continue;
        }
        r.monitored++;
        const price = dec(px.price);
        if (directive.status !== "NONE" && (await emergencyStep(d, r, alert, userId, pos, rules, directive, price, px.price, t)) === "HANDLED") continue;
        const actions: PositionAction[] = evaluatePosition({ side: pos.side, quantity: dec(pos.quantity), initialQuantity: dec(pos.initialQuantity), avgEntry: dec(pos.avgEntryPrice), initialStop: dec(pos.initialStop), stop: dec(pos.stopLoss), targets: pos.targets.map((x) => dec(x)), openedAt: pos.openedAt, plannedMaxLoss: rules.plannedMaxLoss ? dec(rules.plannedMaxLoss) : null }, price, t, rules);
        // EX-06 (Phase 9 step 36): the thesis INVALIDATION level the candidate recorded, watched on every monitored tick. A breach is an ALERT, recorded once per position; it never exits
        // (the stop exits, and adaptive management is the owner's policy). Not checked: an option position (its price is the premium; the level is on the underlying), or a tick that exits anyway.
        if (rules.instrumentKind !== "option" && !actions.some((a) => a.kind === "EXIT")) {
          const dec0 = await getDecision(db, userId, pos.decisionId), cand = dec0 ? await getCandidate(db, dec0.candidateId) : null, hit = cand ? invalidationBreach(cand.invalidation, price) : null;
          const bound = hit ? await boundPolicy(rules) : null, exitOnBreach = bound?.onInvalidation === "EXIT_REMAINING"; // EX-06 (step 38): what the bound management policy permits on a breach
          if (hit && !(await hasMonitoringNote(db, userId, pos.decisionId, "ALERT", THESIS_INVALIDATED))) {
            const detail = `${pos.instrument}: price ${px.price} is ${hit.breachWhen === "BELOW" ? "at or below" : "at or above"} the invalidation level ${hit.price}${hit.condition ? ` (${hit.condition})` : ""}; ${exitOnBreach ? `management policy v${bound?.version} exits what remains` : `the stop ${pos.stopLoss} still applies, and nothing was closed`}`;
            await addMonitoringEvent(db, userId, { accountId: pos.accountId, decisionId: pos.decisionId, kind: "ALERT", payload: { note: THESIS_INVALIDATED, invalidation: hit, price: px.price, stop: pos.stopLoss, ...(bound ? { managementPolicyVersion: bound.version, onInvalidation: bound.onInvalidation } : {}) } });
            alert({ kind: THESIS_INVALIDATED, severity: "WARNING", userId, accountId: pos.accountId, positionId: pos.id, decisionId: pos.decisionId, dedupeKey: `thesis-invalidated:${pos.id}`, detail: detail.slice(0, 300) });
            r.invalidations++;
          }
          if (hit && exitOnBreach) {
            const res = await exitPosition(d, alert, userId, pos, rules, { reason: THESIS_EXIT, quantity: dec(pos.quantity), intendedPrice: price, targetIndex: null });
            if (res) { r.exits++; r.managementActions++; if (res.closed) r.closed++; await addMonitoringEvent(db, userId, { accountId: pos.accountId, decisionId: pos.decisionId, kind: "ALERT", payload: { note: "MANAGEMENT_EXIT", reason: THESIS_EXIT, managementPolicyVersion: bound?.version, quantity: pos.quantity, price: px.price, orderStatus: res.status } }); continue; }
          }
        }
        for (const a of actions) {
          if (a.kind === "RISK_BREACH") { r.breaches++; await addPositionEvent(db, userId, pos.id, "RISK_BREACH", { detail: a.detail, price: px.price }); await addMonitoringEvent(db, userId, { accountId: pos.accountId, decisionId: pos.decisionId, kind: "RISK_BREACH", payload: { detail: a.detail } }); alert({ kind: "RISK_BREACH", severity: "CRITICAL", userId, accountId: pos.accountId, positionId: pos.id, decisionId: pos.decisionId, dedupeKey: `risk-breach:${pos.id}:${Math.floor(t.getTime() / 600_000)}`, detail: a.detail }); }
          else if (a.kind === "STOP_MOVE_REFUSED") { await addMonitoringEvent(db, userId, { accountId: pos.accountId, decisionId: pos.decisionId, kind: "ALERT", payload: { note: "stop move refused by the mandatory stop-loss rule", proposed: str(a.proposed, 4), reason: a.reason } }); }
          else if (a.kind === "MOVE_STOP") { await moveStopLoss(db, userId, pos.id, str(a.stop, 8)); r.stopMoves++; await addPositionEvent(db, userId, pos.id, "STOP_MOVED", { from: pos.stopLoss, to: str(a.stop, 8), reason: a.reason, price: px.price }); await addMonitoringEvent(db, userId, { accountId: pos.accountId, decisionId: pos.decisionId, kind: a.reason === "TRAIL" ? "TRAIL_MOVED" : "STOP_MOVED", payload: { from: pos.stopLoss, to: str(a.stop, 8) } }); }
          else if (a.kind === "EXIT") {
            const res = await exitPosition(d, alert, userId, pos, rules, { reason: a.reason, quantity: a.quantity, intendedPrice: a.level ?? price, targetIndex: a.targetIndex ?? null });
            if (!res) continue;
            r.exits++;
            await addMonitoringEvent(db, userId, { accountId: pos.accountId, decisionId: pos.decisionId, kind: MON_KIND[a.reason] ?? "ALERT", payload: { reason: a.reason, detail: a.detail, quantity: str(a.quantity, 8), orderStatus: res.status } });
            if (a.reason === "TARGET_HIT") await addPositionEvent(db, userId, pos.id, "TARGET_HIT", { detail: a.detail });
            else await addPositionEvent(db, userId, pos.id, a.reason === "STOP_HIT" ? "STOP_HIT" : a.reason === "TIME_EXIT" ? "TIME_EXIT" : "EXPIRY_EXIT", { detail: a.detail, price: px.price });
            if (a.reason === "STOP_HIT") alert({ kind: "STOP_HIT", severity: "WARNING", userId, accountId: pos.accountId, positionId: pos.id, decisionId: pos.decisionId, dedupeKey: `stop-hit:${pos.id}`, detail: `${pos.instrument} paper position stopped out near ${px.price}` });
            if (res.closed) r.closed++;
            else if (a.reason === "TARGET_HIT" && typeof a.targetIndex === "number" && a.targetIndex < pos.targets.length - 1) { const bound = await boundPolicy(rules); if (bound) await checkpointReview(d, r, alert, userId, pos.id, rules, bound, a.targetIndex, price, px.price, t); } // EX-06 (step 38): the checkpoint's continuation review
          }
        }
        const rec = await reconcilePosition(d, userId, pos.id); if (rec) { r.reconciled++; if (!rec.ok) { r.mismatches++; alert({ kind: "RECONCILIATION_MISMATCH", severity: "CRITICAL", userId, accountId: pos.accountId, positionId: pos.id, decisionId: pos.decisionId, dedupeKey: `recon:${pos.id}:${Math.floor(t.getTime() / 600_000)}`, detail: rec.differences.join("; ") }); } }
      } catch (e) { d.log?.("management.position_failed", { positionId: pos.id, errorName: e instanceof Error ? e.name : "Error" }); }
    }
  }
  return r;
}

/**
 * One paper EXIT order for a position, simulated: created idempotently (the same remaining quantity and reason is the same order, so a retry cannot double-exit), submitted, accepted and filled at the fresh price,
 * then the position is re-derived from the fills. null when the exit cannot be made (no fee schedule: alerted; no execution request or decision).
 */
async function exitPosition(d: ExecutionDeps, alert: (a: AlertEvent) => void, userId: string, pos: PaperPositionRow, rules: PositionRules, o: { reason: string; quantity: Dec; intendedPrice: Dec; targetIndex: number | null }): Promise<{ status: string; closed: boolean } | null> {
  const db = d.eval.db, fees = rules.fees as FeeSchedule | null;
  if (!fees) { alert({ kind: "EXIT_BLOCKED_NO_FEES", severity: "CRITICAL", userId, accountId: pos.accountId, positionId: pos.id, decisionId: pos.decisionId, dedupeKey: `exit-nofees:${pos.id}`, detail: "an exit is required but the position carries no fee schedule" }); return null; }
  const rq = await getExecutionRequest(db, userId, pos.decisionId, "PAPER"); if (!rq) return null;
  // TR-16 (Phase C): the key names the exit (position, reason, rung, open quantity). Exits no longer expire, but an order for this key that ended WITHOUT filling everything (an exit that expired
  // before Phase C, or was cancelled or rejected) must not stand in for the exit for ever: the next free attempt key is used, so the required exit is raised again. A live or FILLED order is reused.
  const base = `exit:${pos.id}:${o.reason}:${o.targetIndex ?? "all"}:${str(dec(pos.quantity), 8)}`;
  let key = base;
  for (let attempt = 1; attempt <= MAX_EXIT_ATTEMPT_KEYS; attempt++) { const prior = await getPaperOrderByKey(db, userId, key); if (!prior || !EXIT_ENDED_UNFILLED.has(prior.status)) break; key = `${base}:retry-${attempt}`; }
  let made: Awaited<ReturnType<typeof createPaperOrder>>;
  // TR-17 (Phase C): the SAME exclusive capacity check a trader's manual exit passes: serialised per position, and refused (ExitCapacityError) when this quantity exceeds what the FILLS leave open
  // after the exit orders already pending. A pending exit (manual or an earlier rung) is then left to fill first, and this exit is raised again on a later pass for what is still open, so the
  // quantity sold can never exceed the quantity bought.
  try { made = await createPaperOrder(db, userId, { createdAt: injectedTime(d), accountId: pos.accountId, decisionId: pos.decisionId, executionRequestId: rq.id, positionId: pos.id, purpose: "EXIT", exitReason: o.reason, instrument: pos.instrument, exchange: pos.exchange, side: pos.side === "BUY" ? "SELL" : "BUY", orderType: "MARKET", quantity: str(o.quantity, 8), limitPrice: null, intendedPrice: str(o.intendedPrice, 8), idempotencyKey: key, exclusiveExit: true }); } // OL-07: what this exit was meant to achieve
  catch (e) {
    if (!(e instanceof ExitCapacityError || (e as Error)?.name === "ExitCapacityError")) throw e;
    d.log?.("management.exit_waits_for_pending_exit", { positionId: pos.id, reason: o.reason });
    alert({ kind: "EXIT_WAITING_FOR_PENDING_EXIT", severity: "WARNING", userId, accountId: pos.accountId, positionId: pos.id, decisionId: pos.decisionId, dedupeKey: `exit-waits:${pos.id}:${o.reason}`, detail: `${pos.instrument}: a ${o.reason} exit of ${str(o.quantity, 8)} waits: another exit order for this position is still pending, and together they would sell more than is open` });
    return null;
  }
  const { order } = made;
  if (order.status === "PROPOSED") await advanceOrderStatus(db, userId, order.id, "PROPOSED", "SUBMITTED", "exit submitted (simulated)");
  if ((await getPaperOrder(db, userId, order.id))?.status === "SUBMITTED") await advanceOrderStatus(db, userId, order.id, "SUBMITTED", "ACCEPTED", "exit acknowledged (simulated)");
  const dec1 = await getDecision(db, userId, pos.decisionId); if (!dec1) return null;
  const res = await fillOrder(d, { userId, orderId: order.id, fees, lotSize: rules.lotSize, decision: dec1, rules });
  let closed = false;
  if (res.status === "FILLED") { const after = await syncPosition(d, { userId, decision: dec1, rules, filledOrderId: order.id }); closed = after?.status === "CLOSED"; }
  return { status: res.status, closed };
}

/**
 * EX-12 (step 37): one OPEN position while an emergency mode is in force, at a fresh price. Returns HANDLED when the position must not also be evaluated by its normal rules on this tick (it was closed, or its stop
 * just moved and the next tick evaluates the new stop); CONTINUE otherwise (its own stop, targets and time exits apply as always).
 *   UNREADABLE      nothing is done; a WARNING alert (deduplicated per ten minutes); the normal rules still protect the position
 *   POLICY_MISSING  nothing is changed (D-035: no invented emergency action); ONE monitoring note per position and activation, and a CRITICAL alert
 *   ACT             the owner's configured action (emergencyStepFor): LEAVE_PROTECTION, TIGHTEN_TO_BREAKEVEN (a position in profit only, validated) or CLOSE_ALL (reason EMERGENCY_EXIT);
 *                   the note records the mode, the activation, the action and the policy version: the open-position contract's reference to the policy (D-035)
 */
async function emergencyStep(d: ExecutionDeps, r: MonitorReport, alert: (a: AlertEvent) => void, userId: string, pos: PaperPositionRow, rules: PositionRules, e: EmergencyDirective, price: Dec, priceText: number, t: Date): Promise<"HANDLED" | "CONTINUE"> {
  const db = d.eval.db, ids = { userId, accountId: pos.accountId, positionId: pos.id, decisionId: pos.decisionId };
  if (e.status === "NONE") return "CONTINUE";
  if (e.status === "UNREADABLE") { alert({ kind: "EMERGENCY_STATE_UNREADABLE", severity: "WARNING", ...ids, dedupeKey: `emergency-unreadable:${Math.floor(t.getTime() / 600_000)}`, detail: `${e.detail}: no emergency action was taken; the position's own stop ${pos.stopLoss} still applies` }); return "CONTINUE"; }
  if (e.status === "POLICY_MISSING") {
    r.emergencyPolicyMissing++;
    for (const m of e.modes) {
      if (await hasMonitoringNote(db, userId, pos.decisionId, "ALERT", EMERGENCY_POLICY_MISSING, m.activation)) continue;
      const detail = `${m.mode} is in force and no emergency-position policy is configured: nothing was changed; the stop ${pos.stopLoss}, targets and time exits still apply`;
      await addMonitoringEvent(db, userId, { accountId: pos.accountId, decisionId: pos.decisionId, kind: "ALERT", payload: { note: EMERGENCY_POLICY_MISSING, activation: m.activation, mode: m.mode, detail } });
      alert({ kind: EMERGENCY_POLICY_MISSING, severity: "CRITICAL", ...ids, dedupeKey: `emergency-missing:${m.activation}:${pos.id}`, detail: `${pos.instrument}: ${detail}`.slice(0, 300) });
    }
    return "CONTINUE";
  }
  const step = emergencyStepFor(e.action, { side: pos.side, quantity: dec(pos.quantity), avgEntry: dec(pos.avgEntryPrice), stop: dec(pos.stopLoss) }, price, rules);
  const note = async (extra: Record<string, unknown>): Promise<void> => {
    if (await hasMonitoringNote(db, userId, pos.decisionId, "ALERT", EMERGENCY_ACTION_NOTE, e.activation)) return;
    await addMonitoringEvent(db, userId, { accountId: pos.accountId, decisionId: pos.decisionId, kind: "ALERT", payload: { note: EMERGENCY_ACTION_NOTE, activation: e.activation, mode: e.mode, modes: e.modes.map((m) => m.mode), action: e.action, policyVersion: e.policyVersion, policy: "emergency-position-policy-v1", step: step.kind, price: priceText, ...extra } });
    alert({ kind: "EMERGENCY_ACTION", severity: e.action === "CLOSE_ALL" ? "CRITICAL" : "WARNING", ...ids, dedupeKey: `emergency-action:${e.activation}:${pos.id}`, detail: `${pos.instrument}: ${e.mode} in force, policy v${e.policyVersion}: ${e.action}${"detail" in extra ? ` (${String(extra["detail"])})` : ""}`.slice(0, 300) });
  };
  if (step.kind === "LEAVE") { await note({ detail: step.detail }); return "CONTINUE"; }
  if (step.kind === "STOP_MOVE_REFUSED") { await note({ detail: `breakeven refused by the mandatory stop-loss rule (${step.reason}); the stop ${pos.stopLoss} stays`, proposed: str(step.proposed, 4) }); return "CONTINUE"; }
  if (step.kind === "MOVE_STOP") {
    await moveStopLoss(db, userId, pos.id, str(step.stop, 8)); r.stopMoves++; r.emergencyActions++;
    await addPositionEvent(db, userId, pos.id, "STOP_MOVED", { from: pos.stopLoss, to: str(step.stop, 8), reason: "EMERGENCY_BREAKEVEN", price: priceText, policyVersion: e.policyVersion, activation: e.activation });
    await addMonitoringEvent(db, userId, { accountId: pos.accountId, decisionId: pos.decisionId, kind: "STOP_MOVED", payload: { from: pos.stopLoss, to: str(step.stop, 8), reason: "EMERGENCY_BREAKEVEN" } });
    await note({ detail: step.detail, from: pos.stopLoss, to: str(step.stop, 8) });
    return "HANDLED";
  }
  const res = await exitPosition(d, alert, userId, pos, rules, { reason: EMERGENCY_EXIT, quantity: step.quantity, intendedPrice: price, targetIndex: null });
  if (!res) return "CONTINUE"; // no fee schedule (alerted) or no request: the position keeps its normal protection
  r.exits++; r.emergencyActions++; if (res.closed) r.closed++;
  await note({ detail: step.detail, quantity: str(step.quantity, 8), orderStatus: res.status });
  return "HANDLED";
}

/**
 * EX-06 / RE-06 (step 38): the CONTINUATION REVIEW at checkpoint `k` (target k+1 reached, its rung exited, the position still open), under the position's BOUND management policy. Stored once per
 * checkpoint (a CONTINUATION_REVIEW monitoring note with every check, the result and the action), then the action the policy permits: a tighter stop (validated), an exit of what remains
 * (REVIEW_EXIT), or nothing. A review is never repeated for its checkpoint, and nothing outside the policy's closed action set can happen here.
 */
async function checkpointReview(d: ExecutionDeps, r: MonitorReport, alert: (a: AlertEvent) => void, userId: string, positionId: string, rules: PositionRules, policy: ManagementPolicy, k: number, price: Dec, priceObs: number, t: Date): Promise<void> {
  const db = d.eval.db, key = `checkpoint-${k}`, fresh = await getPaperPosition(db, userId, positionId);
  if (!fresh || fresh.status !== "OPEN" || (await hasMonitoringNote(db, userId, fresh.decisionId, "ALERT", CONTINUATION_REVIEW, key))) return;
  const dec0 = await getDecision(db, userId, fresh.decisionId), cand = dec0 ? await getCandidate(db, dec0.candidateId) : null;
  const review = continuationReview({ side: fresh.side, avgEntry: dec(fresh.avgEntryPrice), initialStop: dec(fresh.initialStop), stop: dec(fresh.stopLoss), price, checkpoint: k, invalidation: cand?.invalidation ?? null, holdUntil: holdingDeadline(fresh.openedAt, rules)?.at ?? null, now: t }, policy, rules);
  const act = review.action, ids = { userId, accountId: fresh.accountId, positionId: fresh.id, decisionId: fresh.decisionId };
  await addMonitoringEvent(db, userId, { accountId: fresh.accountId, decisionId: fresh.decisionId, kind: "ALERT", payload: { note: CONTINUATION_REVIEW, activation: key, checkpoint: k, target: fresh.targets[k] ?? null, managementPolicyVersion: policy.version, policy: review.version, price: priceObs, checks: review.checks, result: review.result,
    action: act.kind === "MOVE_STOP" ? { kind: act.kind, reason: act.reason, from: fresh.stopLoss, to: str(act.stop, 8), detail: act.detail } : act.kind === "STOP_MOVE_REFUSED" ? { kind: act.kind, proposed: str(act.proposed, 4), reason: act.reason } : { kind: act.kind, detail: act.detail } } });
  r.reviews++;
  if (act.kind === "MOVE_STOP") {
    await moveStopLoss(db, userId, fresh.id, str(act.stop, 8)); r.stopMoves++; r.managementActions++;
    await addPositionEvent(db, userId, fresh.id, "STOP_MOVED", { from: fresh.stopLoss, to: str(act.stop, 8), reason: `MANAGEMENT_${act.reason}`, price: priceObs, managementPolicyVersion: policy.version, checkpoint: k });
    await addMonitoringEvent(db, userId, { accountId: fresh.accountId, decisionId: fresh.decisionId, kind: "STOP_MOVED", payload: { from: fresh.stopLoss, to: str(act.stop, 8), reason: `MANAGEMENT_${act.reason}` } });
  } else if (act.kind === "EXIT_REMAINING") {
    const res = await exitPosition(d, alert, userId, fresh, rules, { reason: REVIEW_EXIT, quantity: dec(fresh.quantity), intendedPrice: price, targetIndex: null });
    if (res) { r.exits++; r.managementActions++; if (res.closed) r.closed++; alert({ kind: "REVIEW_EXIT", severity: "WARNING", ...ids, dedupeKey: `review-exit:${fresh.id}:${k}`, detail: `${fresh.instrument}: the continuation review at target ${k + 1} failed (${review.checks.filter((c) => c.result === "FAIL").map((c) => c.name).join(", ")}); management policy v${policy.version} exited what remained` }); }
  }
}

/** Compares the position with its fills and orders. A difference is recorded as RECONCILIATION_MISMATCH (and escalated by the caller); an agreement as RECONCILED. With `repair`, the position is re-derived from the fills. */
export async function reconcilePosition(d: ExecutionDeps, userId: string, positionId: string, o: { repair?: boolean } = {}): Promise<{ ok: boolean; differences: string[] } | null> {
  const db = d.eval.db;
  const pos = await getPaperPosition(db, userId, positionId); // R2-D02: exact look-up (was a scan of the oldest 500 positions)
  if (!pos) return null;
  const tot = await fillTotalsForDecision(db, userId, pos.decisionId), diffs: string[] = [];
  const eq = dec(tot.entryQty), xq = dec(tot.exitQty), open = eq - xq;
  if (dec(pos.quantity) !== open) diffs.push(`open quantity ${pos.quantity} != entry ${str(eq, 8)} - exit ${str(xq, 8)}`);
  if (eq > ZERO && dec(pos.avgEntryPrice) !== div(dec(tot.entryValue), eq, "up")) diffs.push(`average entry ${pos.avgEntryPrice} != fills ${str(div(dec(tot.entryValue), eq, "up"), 8)}`);
  if (open < ZERO) diffs.push("exit fills exceed entry fills");
  if (diffs.length && o.repair) { const dec1 = await getDecision(db, userId, pos.decisionId); if (dec1) await syncPosition(d, { userId, decision: dec1, rules: rulesOf(pos) }); }
  await addPositionEvent(db, userId, pos.id, diffs.length ? "RECONCILIATION_MISMATCH" : "RECONCILED", { differences: diffs, repaired: !!o.repair && diffs.length > 0 });
  if (diffs.length) await addMonitoringEvent(db, userId, { accountId: pos.accountId, decisionId: pos.decisionId, kind: "RECONCILIATION_MISMATCH", payload: { differences: diffs } });
  return { ok: diffs.length === 0, differences: diffs };
}

/**
 * Advances open orders: fills at a fresh price when one exists, cancels entries whose decision was invalidated, expires ENTRY orders past their time-to-live (a partial fill keeps the position it created).
 * Every resting ENTRY (Phase C, TR-13: market, limit, stop, stop-limit and a partial fill's remainder; step 45 did this for stop entries only) is asked before each attempt whether new entries are allowed
 * right now (`entryHolds` in execute.ts, where every other entry check lives): while they are not, or that cannot be read, the entry is HELD: nothing is filled and nothing is cancelled, it still
 * expires, and the next pass asks again.
 * EXIT orders are never held and, Phase C (TR-16), NEVER EXPIRE: a required exit that found no usable price rests and is attempted again on every pass until it fills (reducing risk is never
 * given up). Before Phase C the 30-minute time-to-live expired exits too, and the exit's idempotency key then resolved to the EXPIRED order for ever, so the same stop exit was never raised again.
 */
export async function advanceOpenOrders(d: ExecutionDeps): Promise<{ examined: number; filled: number; expired: number; cancelled: number; waiting: number; healed: number }> {
  const db = d.eval.db, t = (d.eval.now ?? (() => new Date()))(), r = { examined: 0, filled: 0, expired: 0, cancelled: 0, waiting: 0, healed: 0 };
  const entryHold = entryHolds(d, t);
  for (const userId of [...new Set((await listActiveAccounts(db)).map((a) => a.userId))]) {
    r.healed += await healCommittedFills(d, userId, t); // first: repair what a worker that died after a fill commit left behind (G-47)
    for await (const order of eachPaperOrder(db, userId, { statuses: ["ACCEPTED", "PARTIALLY_FILLED"] })) { // R2-D01: every working order in bounded pages (was the oldest 200 only)
      r.examined++;
      const dec1 = await getDecision(db, userId, order.decisionId); if (!dec1) continue;
      if (order.purpose === "ENTRY" && dec1.invalidated) { if (await advanceOrderStatus(db, userId, order.id, ["ACCEPTED", "PARTIALLY_FILLED"], "CANCELLED", `decision invalidated: ${dec1.invalidated.reasonCode}`)) r.cancelled++; await syncIfFilled(d, userId, dec1, order.id); continue; }
      if (order.purpose === "ENTRY" && dec1.validUntil instanceof Date && dec1.validUntil.getTime() <= t.getTime()) { if (await advanceOrderStatus(db, userId, order.id, ["ACCEPTED", "PARTIALLY_FILLED"], "EXPIRED", "decision validity window passed")) r.expired++; await syncIfFilled(d, userId, dec1, order.id); continue; } // Phase 2: an entry (a resting limit especially) never outlives its approval
      if (order.purpose === "ENTRY" && t.getTime() - order.createdAt.getTime() > d.config.orderTtlMinutes * 60_000) { if (await advanceOrderStatus(db, userId, order.id, ["ACCEPTED", "PARTIALLY_FILLED"], "EXPIRED", "order time-to-live passed")) r.expired++; await syncIfFilled(d, userId, dec1, order.id); continue; } // TR-16: the time-to-live is an ENTRY rule; an exit rests until it fills
      const cand = await getCandidate(db, dec1.candidateId); const rq = await getExecutionRequest(db, userId, dec1.id, "PAPER");
      const pos = await getPositionForDecision(db, userId, dec1.id);
      const fees = (pos ? (rulesOf(pos).fees as FeeSchedule | null) : null) ?? (cand && d.eval.specs ? await (async () => { const sp = await d.eval.specs!.instrument({ exchange: cand.exchange, underlying: cand.underlying, instrumentType: cand.strike !== null && cand.optionType !== null ? "option" : "equity", at: t, userId }).catch(() => null); return sp ? d.eval.specs!.fees({ segment: sp.segment, at: t, userId }).catch(() => null) : null; })() : null);
      if (!fees || !cand || !rq) { r.waiting++; continue; }
      const lot = pos ? rulesOf(pos).lotSize : (await d.eval.specs?.instrument({ exchange: cand.exchange, underlying: cand.underlying, instrumentType: cand.strike !== null && cand.optionType !== null ? "option" : "equity", at: t, userId }).catch(() => null))?.lotSize;
      if (!lot) { r.waiting++; continue; }
      const rules = pos ? rulesOf(pos) : ({ ...(await import("./position")).DEFAULT_RULES_BASE, ladder: d.config.ladder, trailAfterR: d.config.trailAfterR, sessionCloseExitMinutes: d.config.sessionCloseExitMinutes, instrumentKind: cand.strike !== null && cand.optionType !== null ? "option" : "equity", stopBasis: cand.strike !== null && cand.optionType !== null ? "premium" : "price", lotSize: lot, expiry: cand.expiry, strike: cand.strike, optionType: cand.optionType, fees } as PositionRules);
      if (order.purpose === "ENTRY") { const shut = entryWindowClosed(t, d.eval.extras ?? DEFAULT_RISK_EXTRAS); if (shut !== null) { r.waiting++; d.log?.("execution.entry_outside_window", { orderId: order.id, reason: shut }); continue; } } // TR-27: no entry fills outside the entry window (it waits, and expires as before)
      if (order.purpose === "ENTRY") { const hold = await entryHold(userId); if (hold !== null) { r.waiting++; d.log?.("execution.entry_held", { orderId: order.id, orderType: order.orderType, reason: hold }); continue; } } // TR-13: every resting entry
      const res = await fillOrder(d, { userId, orderId: order.id, fees, lotSize: lot, decision: dec1, rules });
      if (res.status === "FILLED") r.filled++; else r.waiting++;
    }
  }
  return r;
}
/**
 * Recovery for a worker that died AFTER a fill committed and BEFORE the position/request were updated (G-47). The fills are the source of truth; any decision whose entry fills are not reflected in its position (none, a different quantity)
 * or whose filled entry still has an ELIGIBLE request is re-derived from the fills. Idempotent: the position is created once (unique per decision) and every value is recomputed from the fills, so repeating this, or racing another
 * worker, never adds a fill, a quantity or an amount. Needs the instrument specification and fee schedule exactly as a normal entry does; without them the decision is left for the next cycle.
 */
async function healCommittedFills(d: ExecutionDeps, userId: string, t: Date): Promise<number> {
  const db = d.eval.db; let healed = 0;
  for (const decisionId of await listDecisionsNeedingPositionSync(db, userId, 50)) {
    try {
      const dec1 = await getDecision(db, userId, decisionId); if (!dec1) continue;
      const cand = await getCandidate(db, dec1.candidateId); if (!cand || !d.eval.specs) continue;
      const kind = cand.strike !== null && cand.optionType !== null ? "option" : "equity";
      const sp = await d.eval.specs.instrument({ exchange: cand.exchange, underlying: cand.underlying, instrumentType: kind, at: t, userId }).catch(() => null);
      const pos = await getPositionForDecision(db, userId, dec1.id);
      const fees = (pos ? (rulesOf(pos).fees as FeeSchedule | null) : null) ?? (sp ? await d.eval.specs.fees({ segment: sp.segment, at: t, userId }).catch(() => null) : null);
      const lot = pos ? rulesOf(pos).lotSize : sp?.lotSize;
      if (!fees || !lot) continue;
      const rules = pos ? rulesOf(pos) : ({ ...(await import("./position")).DEFAULT_RULES_BASE, ladder: d.config.ladder, trailAfterR: d.config.trailAfterR, sessionCloseExitMinutes: d.config.sessionCloseExitMinutes, instrumentKind: kind, stopBasis: kind === "option" ? "premium" : "price", lotSize: lot, expiry: cand.expiry, strike: cand.strike, optionType: cand.optionType, fees } as PositionRules);
      const entry = (await listPaperOrders(db, userId, { decisionId: dec1.id, limit: 20 })).find((x) => x.purpose === "ENTRY");
      if (!entry) continue;
      await healEntryFill(d, { userId, orderId: entry.id, decision: dec1, rules });
      d.log?.("execution.fill_recovered", { decisionId: dec1.id, orderId: entry.id });
      healed++;
    } catch (e) { d.log?.("execution.fill_recovery_failed", { decisionId, error: e instanceof Error ? e.message : String(e) }); } // one decision's failure never blocks the others; it is retried next cycle
  }
  return healed;
}
async function syncIfFilled(d: ExecutionDeps, userId: string, dec1: NonNullable<Awaited<ReturnType<typeof getDecision>>>, orderId: string): Promise<void> {
  const o = await getPaperOrder(d.eval.db, userId, orderId);
  if (o && dec(o.filledQuantity) > ZERO) { const pos = await getPositionForDecision(d.eval.db, userId, dec1.id); if (pos) await syncPosition(d, { userId, decision: dec1, rules: rulesOf(pos), filledOrderId: o.id }); }
}
/** Mark-to-market view of a position for display (never stored): unrealised P&L at a given price. */
export const markToMarket = (p: PaperPositionRow, price: number): { unrealizedPnl: string } => ({ unrealizedPnl: str(unrealizedPnl(p.side, dec(p.avgEntryPrice), dec(p.quantity), dec(price))) });
