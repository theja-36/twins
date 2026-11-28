import { hasMonitoringNote, advanceOrderStatus, addMonitoringEvent, addPositionEvent, createPaperOrder, fillTotalsForDecision, listDecisionsNeedingPositionSync, getCandidate, getDecision, getExecutionRequest, eachPaperOrder, eachPaperPosition, getPaperOrder, getPaperPosition, getPositionForDecision, listActiveAccounts, listPaperOrders, moveStopLoss, type PaperPositionRow } from "@twins/database";
import { dec, div, str, ZERO, type FeeSchedule } from "@twins/planning";
import { fillOrder, healEntryFill, injectedTime, syncPosition, type AlertEvent, type ExecutionDeps } from "./execute";
import { evaluatePosition, invalidationBreach, unrealizedPnl, type PositionAction, type PositionRules } from "./position";
import { freshPrice, priceQueryFor } from "./prices";

/**
 * Trade management and monitoring (Module 14). For each open paper position: observe a FRESH price through the explicit provider, ask the pure rules what is required, and act. A missing or stale price is recorded and escalated
 * as monitoring UNAVAILABLE, never as a successful check. Exits are never blocked by the kill switch or by an expired / invalidated decision (reducing risk is always allowed); only new entries are. A stop can only tighten, each move
 * is validated by the mandatory stop-loss rule against the current price, and the database refuses a looser one. Everything is paper: results are tagged PAPER everywhere and never mixed with real broker results.
 */
/** EX-06 (step 36): the monitoring note and alert kind of a breached thesis invalidation level. */
export const THESIS_INVALIDATED = "THESIS_INVALIDATED";
export interface MonitorReport { positions: number; monitored: number; unmonitored: number; exits: number; stopMoves: number; breaches: number; alerts: number; reconciled: number; mismatches: number; closed: number; /** EX-06 (step 36): positions whose thesis invalidation level was breached this run (alerted once each) */ invalidations: number }
const rulesOf = (p: PaperPositionRow): PositionRules & { plannedMaxLoss?: string | null } => p.rules as unknown as PositionRules & { plannedMaxLoss?: string | null };
const MON_KIND: Record<string, string> = { STOP_HIT: "STOP_HIT", TARGET_HIT: "TARGET_HIT", TIME_EXIT: "TIME_EXIT", EXPIRY_EXIT: "EXPIRY_EXIT" };

/**
 * `scope.users` (27 Nov 2026): isolation for tests, as for the planning and decision cycles (CycleScope); production leaves it unset and every active user's positions are monitored.
 * Each user is one bounded transaction (about 10 ms), so on a shared test database with hundreds of accounts four monitor ticks took seconds and pushed tests past their time limit.
 * (Monitoring every user in ONE pass is the Phase 8 scaling item; this changes nothing for production.)
 */
export async function monitorPositions(d: ExecutionDeps, scope?: { users?: readonly string[] }): Promise<MonitorReport> {
  const db = d.eval.db, t = (d.eval.now ?? (() => new Date()))(), r: MonitorReport = { positions: 0, monitored: 0, unmonitored: 0, exits: 0, stopMoves: 0, breaches: 0, alerts: 0, reconciled: 0, mismatches: 0, closed: 0, invalidations: 0 };
  const alert = (a: AlertEvent): void => { r.alerts++; d.alert?.(a); };
  const all = [...new Set((await listActiveAccounts(db)).map((a) => a.userId))], only = scope?.users;
  const users = only ? all.filter((u) => only.includes(u)) : all;
  for (const userId of users) {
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
        const actions: PositionAction[] = evaluatePosition({ side: pos.side, quantity: dec(pos.quantity), initialQuantity: dec(pos.initialQuantity), avgEntry: dec(pos.avgEntryPrice), initialStop: dec(pos.initialStop), stop: dec(pos.stopLoss), targets: pos.targets.map((x) => dec(x)), openedAt: pos.openedAt, plannedMaxLoss: rules.plannedMaxLoss ? dec(rules.plannedMaxLoss) : null }, price, t, rules);
        // EX-06 (Phase 9 step 36): the thesis INVALIDATION level the candidate recorded, watched on every monitored tick. A breach is an ALERT, recorded once per position; it never exits
        // (the stop exits, and adaptive management is the owner's policy). Not checked: an option position (its price is the premium; the level is on the underlying), or a tick that exits anyway.
        if (rules.instrumentKind !== "option" && !actions.some((a) => a.kind === "EXIT")) {
          const dec0 = await getDecision(db, userId, pos.decisionId), cand = dec0 ? await getCandidate(db, dec0.candidateId) : null, hit = cand ? invalidationBreach(cand.invalidation, price) : null;
          if (hit && !(await hasMonitoringNote(db, userId, pos.decisionId, "ALERT", THESIS_INVALIDATED))) {
            const detail = `${pos.instrument}: price ${px.price} is ${hit.breachWhen === "BELOW" ? "at or below" : "at or above"} the invalidation level ${hit.price}${hit.condition ? ` (${hit.condition})` : ""}; the stop ${pos.stopLoss} still applies, and nothing was closed`;
            await addMonitoringEvent(db, userId, { accountId: pos.accountId, decisionId: pos.decisionId, kind: "ALERT", payload: { note: THESIS_INVALIDATED, invalidation: hit, price: px.price, stop: pos.stopLoss } });
            alert({ kind: THESIS_INVALIDATED, severity: "WARNING", userId, accountId: pos.accountId, positionId: pos.id, decisionId: pos.decisionId, dedupeKey: `thesis-invalidated:${pos.id}`, detail: detail.slice(0, 300) });
            r.invalidations++;
          }
        }
        for (const a of actions) {
          if (a.kind === "RISK_BREACH") { r.breaches++; await addPositionEvent(db, userId, pos.id, "RISK_BREACH", { detail: a.detail, price: px.price }); await addMonitoringEvent(db, userId, { accountId: pos.accountId, decisionId: pos.decisionId, kind: "RISK_BREACH", payload: { detail: a.detail } }); alert({ kind: "RISK_BREACH", severity: "CRITICAL", userId, accountId: pos.accountId, positionId: pos.id, decisionId: pos.decisionId, dedupeKey: `risk-breach:${pos.id}:${Math.floor(t.getTime() / 600_000)}`, detail: a.detail }); }
          else if (a.kind === "STOP_MOVE_REFUSED") { await addMonitoringEvent(db, userId, { accountId: pos.accountId, decisionId: pos.decisionId, kind: "ALERT", payload: { note: "stop move refused by the mandatory stop-loss rule", proposed: str(a.proposed, 4), reason: a.reason } }); }
          else if (a.kind === "MOVE_STOP") { await moveStopLoss(db, userId, pos.id, str(a.stop, 8)); r.stopMoves++; await addPositionEvent(db, userId, pos.id, "STOP_MOVED", { from: pos.stopLoss, to: str(a.stop, 8), reason: a.reason, price: px.price }); await addMonitoringEvent(db, userId, { accountId: pos.accountId, decisionId: pos.decisionId, kind: a.reason === "TRAIL" ? "TRAIL_MOVED" : "STOP_MOVED", payload: { from: pos.stopLoss, to: str(a.stop, 8) } }); }
          else if (a.kind === "EXIT") {
            const fees = rules.fees as FeeSchedule | null;
            if (!fees) { alert({ kind: "EXIT_BLOCKED_NO_FEES", severity: "CRITICAL", userId, accountId: pos.accountId, positionId: pos.id, decisionId: pos.decisionId, dedupeKey: `exit-nofees:${pos.id}`, detail: "an exit is required but the position carries no fee schedule" }); continue; }
            const rq = await getExecutionRequest(db, userId, pos.decisionId, "PAPER"); if (!rq) continue;
            const key = `exit:${pos.id}:${a.reason}:${a.targetIndex ?? "all"}:${str(dec(pos.quantity), 8)}`; // the same remaining quantity and reason is the same order: a retry cannot double-exit
            const { order } = await createPaperOrder(db, userId, { createdAt: injectedTime(d), accountId: pos.accountId, decisionId: pos.decisionId, executionRequestId: rq.id, positionId: pos.id, purpose: "EXIT", exitReason: a.reason, instrument: pos.instrument, exchange: pos.exchange, side: pos.side === "BUY" ? "SELL" : "BUY", orderType: "MARKET", quantity: str(a.quantity, 8), limitPrice: null, intendedPrice: str(a.level ?? price, 8), idempotencyKey: key }); // OL-07: what this exit was meant to achieve
            if (order.status === "PROPOSED") await advanceOrderStatus(db, userId, order.id, "PROPOSED", "SUBMITTED", "exit submitted (simulated)");
            if ((await getPaperOrder(db, userId, order.id))?.status === "SUBMITTED") await advanceOrderStatus(db, userId, order.id, "SUBMITTED", "ACCEPTED", "exit acknowledged (simulated)");
            const dec1 = await getDecision(db, userId, pos.decisionId); if (!dec1) continue;
            const res = await fillOrder(d, { userId, orderId: order.id, fees, lotSize: rules.lotSize, decision: dec1, rules });
            r.exits++;
            await addMonitoringEvent(db, userId, { accountId: pos.accountId, decisionId: pos.decisionId, kind: MON_KIND[a.reason] ?? "ALERT", payload: { reason: a.reason, detail: a.detail, quantity: str(a.quantity, 8), orderStatus: res.status } });
            if (a.reason === "TARGET_HIT") await addPositionEvent(db, userId, pos.id, "TARGET_HIT", { detail: a.detail });
            else await addPositionEvent(db, userId, pos.id, a.reason === "STOP_HIT" ? "STOP_HIT" : a.reason === "TIME_EXIT" ? "TIME_EXIT" : "EXPIRY_EXIT", { detail: a.detail, price: px.price });
            if (a.reason === "STOP_HIT") alert({ kind: "STOP_HIT", severity: "WARNING", userId, accountId: pos.accountId, positionId: pos.id, decisionId: pos.decisionId, dedupeKey: `stop-hit:${pos.id}`, detail: `${pos.instrument} paper position stopped out near ${px.price}` });
            if (res.status === "FILLED") { const after = await syncPosition(d, { userId, decision: dec1, rules, filledOrderId: order.id }); if (after?.status === "CLOSED") r.closed++; }
          }
        }
        const rec = await reconcilePosition(d, userId, pos.id); if (rec) { r.reconciled++; if (!rec.ok) { r.mismatches++; alert({ kind: "RECONCILIATION_MISMATCH", severity: "CRITICAL", userId, accountId: pos.accountId, positionId: pos.id, decisionId: pos.decisionId, dedupeKey: `recon:${pos.id}:${Math.floor(t.getTime() / 600_000)}`, detail: rec.differences.join("; ") }); } }
      } catch (e) { d.log?.("management.position_failed", { positionId: pos.id, errorName: e instanceof Error ? e.name : "Error" }); }
    }
  }
  return r;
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

/** Advances open entry orders: fills at a fresh price when one exists, cancels entries whose decision was invalidated, expires orders past their time-to-live (a partial fill keeps the position it created). */
export async function advanceOpenOrders(d: ExecutionDeps): Promise<{ examined: number; filled: number; expired: number; cancelled: number; waiting: number; healed: number }> {
  const db = d.eval.db, t = (d.eval.now ?? (() => new Date()))(), r = { examined: 0, filled: 0, expired: 0, cancelled: 0, waiting: 0, healed: 0 };
  for (const userId of [...new Set((await listActiveAccounts(db)).map((a) => a.userId))]) {
    r.healed += await healCommittedFills(d, userId, t); // first: repair what a worker that died after a fill commit left behind (G-47)
    for await (const order of eachPaperOrder(db, userId, { statuses: ["ACCEPTED", "PARTIALLY_FILLED"] })) { // R2-D01: every working order in bounded pages (was the oldest 200 only)
      r.examined++;
      const dec1 = await getDecision(db, userId, order.decisionId); if (!dec1) continue;
      if (order.purpose === "ENTRY" && dec1.invalidated) { if (await advanceOrderStatus(db, userId, order.id, ["ACCEPTED", "PARTIALLY_FILLED"], "CANCELLED", `decision invalidated: ${dec1.invalidated.reasonCode}`)) r.cancelled++; await syncIfFilled(d, userId, dec1, order.id); continue; }
      if (order.purpose === "ENTRY" && dec1.validUntil instanceof Date && dec1.validUntil.getTime() <= t.getTime()) { if (await advanceOrderStatus(db, userId, order.id, ["ACCEPTED", "PARTIALLY_FILLED"], "EXPIRED", "decision validity window passed")) r.expired++; await syncIfFilled(d, userId, dec1, order.id); continue; } // Phase 2: an entry (a resting limit especially) never outlives its approval
      if (t.getTime() - order.createdAt.getTime() > d.config.orderTtlMinutes * 60_000) { if (await advanceOrderStatus(db, userId, order.id, ["ACCEPTED", "PARTIALLY_FILLED"], "EXPIRED", "order time-to-live passed")) r.expired++; await syncIfFilled(d, userId, dec1, order.id); continue; }
      const cand = await getCandidate(db, dec1.candidateId); const rq = await getExecutionRequest(db, userId, dec1.id, "PAPER");
      const pos = await getPositionForDecision(db, userId, dec1.id);
      const fees = (pos ? (rulesOf(pos).fees as FeeSchedule | null) : null) ?? (cand && d.eval.specs ? await (async () => { const sp = await d.eval.specs!.instrument({ exchange: cand.exchange, underlying: cand.underlying, instrumentType: cand.strike !== null && cand.optionType !== null ? "option" : "equity", at: t, userId }).catch(() => null); return sp ? d.eval.specs!.fees({ segment: sp.segment, at: t, userId }).catch(() => null) : null; })() : null);
      if (!fees || !cand || !rq) { r.waiting++; continue; }
      const lot = pos ? rulesOf(pos).lotSize : (await d.eval.specs?.instrument({ exchange: cand.exchange, underlying: cand.underlying, instrumentType: cand.strike !== null && cand.optionType !== null ? "option" : "equity", at: t, userId }).catch(() => null))?.lotSize;
      if (!lot) { r.waiting++; continue; }
      const rules = pos ? rulesOf(pos) : ({ ...(await import("./position")).DEFAULT_RULES_BASE, ladder: d.config.ladder, trailAfterR: d.config.trailAfterR, sessionCloseExitMinutes: d.config.sessionCloseExitMinutes, instrumentKind: cand.strike !== null && cand.optionType !== null ? "option" : "equity", stopBasis: cand.strike !== null && cand.optionType !== null ? "premium" : "price", lotSize: lot, expiry: cand.expiry, strike: cand.strike, optionType: cand.optionType, fees } as PositionRules);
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
