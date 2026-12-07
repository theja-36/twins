import { ACTION_APPROVE, checkExecutionGate, isQualifiedOutcome, type ExecutionMode } from "@twins/types";
import type { EmergencyPolicy } from "./emergency";
import { evaluateSafety } from "@twins/runtime-state";
import { latestManagementPolicy, listActiveControls, addMonitoringEvent, addPositionEvent, createExecutionRequest, createPaperOrder, applyPositionEntrySync, applyPositionExitSync, createPaperPositionOnce, fillTotalsForDecision, getApproval, getCandidate, getDecision, getExecutionRequest, getPaperOrder, getPositionForDecision, hasPaperPermission, insertPaperFill, invalidateDecision, listPaperOrders, recordPaperOutcome, advanceOrderStatus, updateExecutionRequest, type PaperOrderRow, type PaperOutcomeInput, type PaperPositionRow, type StoredDecision } from "@twins/database";
import { revalidateDecision } from "@twins/decision";
import { ceilTo2, dec, div, floorTo2, legCosts, mul, str, worstPermittedEntry, ZERO, type Dec, type EvaluationDeps, type FeeSchedule } from "@twins/planning";
import type { ExecutionConfig } from "./config";
import { freshPrice, priceQueryFor, type FreshPrice, type PriceProvider } from "./prices";
import { DEFAULT_RULES_BASE, type PositionRules } from "./position";

/**
 * Paper execution (Module 13B). The whole path is simulated: nothing here can reach a broker. An approved decision is executed only after an INDEPENDENT chain of checks, each recorded: ownership, permission, the execution
 * gate (live modes are refused by construction), the approval record, a fresh revalidation (current risk, the mandatory stop-loss rule, kill switch, window), duplicates. The database then re-enforces the important ones on
 * the order itself. Retries are safe at every step: requests are unique per decision and mode, orders are keyed, fills are applied by the database, and the position is DERIVED from fills (so a crash between steps heals).
 * No confidence score or LLM output appears on this path.
 */
export interface AlertEvent { kind: string; severity: "INFO" | "WARNING" | "CRITICAL"; userId: string; accountId: string; positionId: string | null; decisionId: string | null; dedupeKey: string; detail: string }
export interface ExecutionDeps { eval: EvaluationDeps; prices: PriceProvider | null; config: ExecutionConfig; alert?: (a: AlertEvent) => void; log?: (event: string, fields: Record<string, unknown>) => void;
  /** EX-12 (step 37): where the monitor reads the owner's emergency-position policy. Absent (production): the newest approved version in the database (latestEmergencyPolicy). */
  emergencyPolicy?: () => Promise<EmergencyPolicy | null>;
  /** EX-06 (step 38): where an execution request reads the management policy it binds (its version only). Absent (production): the newest approved version (latestManagementPolicy). */
  managementPolicy?: () => Promise<{ version: number } | null> }
export interface Check { name: string; ok: boolean; detail: string }
export type ExecutionOutcome =
  | { status: "REFUSED"; reasons: string[]; checks: Check[] }
  | { status: "ORDER_OPEN" | "PARTIALLY_FILLED" | "FILLED"; requestId: string; orderId: string; duplicate: boolean; filledQuantity: string; reason?: string };
const now = (d: ExecutionDeps): Date => (d.eval.now ?? (() => new Date()))();
/** Step 16: the INJECTED clock only (tests), for stamping entry-side rows; null in production, where the database's now() stamps them exactly as before. See `eventTime` in executionStore. */
export const injectedTime = (d: ExecutionDeps): Date | null => (d.eval.now ? d.eval.now() : null);
const bps = (n: number): Dec => dec(n / 10_000);
export const instrumentKey = (c: { underlying: string }): string => c.underlying;

/**
 * Phase 2 (26 Nov 2026): a trader may ask for a LIMIT entry instead of a market one. The limit may only make the trade SAFER than the approved plan, never riskier: for a BUY it must lie above the
 * stop and at or below the plan's highest entry; for a SELL below the stop and at or above the plan's lowest entry. So the size, sized for the planned entry, can never lose more at the stop
 * than approved. A limit entry rests (ORDER_OPEN) until a fresh price reaches it; it expires with the order time-to-live or the decision's validity window, whichever is first; the owner can
 * cancel it; and the database refuses any fill worse than the limit (paper_fills guard). The request stays idempotent: a repeat resumes the same request and order.
 */
export function limitWithinPlan(side: "BUY" | "SELL", limit: string, plan: { entryLow: number | null; entryHigh: number | null; stopLoss: number | null }): string | null {
  if (!/^\d{1,12}(\.\d{1,8})?$/.test(limit) || !(dec(limit) > dec(0))) return "limit_price_invalid";
  const worst = side === "BUY" ? plan.entryHigh ?? plan.entryLow : plan.entryLow ?? plan.entryHigh;
  if (worst === null || plan.stopLoss === null) return "limit_needs_planned_entry_and_stop";
  const l = dec(limit), w = dec(String(worst)), s = dec(String(plan.stopLoss));
  if (side === "BUY" ? !(l > s && l <= w) : !(l < s && l >= w)) return "limit_price_outside_plan";
  return null;
}
/**
 * Step 45 (GR-09 / PX-02, 1 Dec 2026): a trader may ask for a STOP entry: an entry that may fill only once the observed price has traded THROUGH a trigger (at or above it for a BUY, at or below it
 * for a SELL). With the trigger alone it is a STOP order: after the trigger it fills as a market order, at the OBSERVED price with the entry slippage, never at the trigger (a gap through the
 * trigger fills at the gap price). With a limit as well it is a STOP_LIMIT order: after the trigger it fills only at the limit or better, so a gap beyond the limit does not fill.
 * The trigger obeys the band a limit entry obeys (`limitWithinPlan`): for a BUY above the stop loss and at or below the plan's highest entry; for a SELL below the stop loss and at or above the
 * plan's lowest entry. So a stop entry can only WAIT for the planned price, never chase beyond it. A STOP_LIMIT's limit lies between the trigger and that same planned entry, and must leave room
 * for the entry slippage (a fill is the observed price plus slippage, so a limit closer to the trigger than the slippage could never fill; such an order is refused, not left to expire).
 * A stop entry is placed BEFORE its trigger is reached: when a fresh price is on hand at the request and it is already at or through the trigger, the request is refused (`stopTriggerAlreadyReached`;
 * check `stop_trigger_not_yet_reached`), because the move the trader meant to wait for has already happened and a market or limit entry is then the honest order. Nothing is created by a refusal, so
 * the trader can ask again with another trigger. With no usable price the comparison cannot be made and the order rests.
 * Everything else is the limit entry's path unchanged: the same checks, the same approval, one request and one order per decision (idempotent), the same expiry (order time-to-live or the
 * decision's validity window, whichever is first), the owner's cancel, and the database re-enforces the trigger on every fill (migration 0103).
 */
export function stopEntryWithinPlan(side: "BUY" | "SELL", stop: string, limit: string | null, plan: { entryLow: number | null; entryHigh: number | null; stopLoss: number | null }, entrySlippageBps = 0): string | null {
  if (!/^\d{1,12}(\.\d{1,8})?$/.test(stop) || !(dec(stop) > dec(0))) return "stop_price_invalid";
  if (limit !== null && (!/^\d{1,12}(\.\d{1,8})?$/.test(limit) || !(dec(limit) > dec(0)))) return "limit_price_invalid";
  const worst = side === "BUY" ? plan.entryHigh ?? plan.entryLow : plan.entryLow ?? plan.entryHigh;
  if (worst === null || plan.stopLoss === null) return "stop_entry_needs_planned_entry_and_stop";
  const t = dec(stop), w = dec(String(worst)), s = dec(String(plan.stopLoss)), buy = side === "BUY";
  if (buy ? !(t > s && t <= w) : !(t < s && t >= w)) return "stop_price_outside_plan";
  // Owner decision 2 Dec 2026 ("Yes, as recommended", TR-12 / R2): a STOP entry without a limit is REFUSED until the owner sets a gap-fill policy. Without a limit a gap through the
  // trigger fills at the gap price with no ceiling, so the loss at the stop can exceed the approved figure (e.g. 19,647 against 9,942 on a gap to 106). STOP_LIMIT stays available.
  if (limit === null) return "stop_entry_needs_limit";
  const l = dec(limit);
  if (buy ? !(l >= t && l <= w) : !(l <= t && l >= w)) return "stop_limit_price_outside_plan";
  const atTrigger = buy ? mul(t, dec(1) + bps(entrySlippageBps), "up") : mul(t, dec(1) - bps(entrySlippageBps), "down"); // what a fill exactly at the trigger would cost
  if (buy ? atTrigger > l : atTrigger < l) return "stop_limit_leaves_no_room_for_slippage";
  return null;
}
/**
 * Phase C (TR-34, 2 Dec 2026): a limit or stop trigger must lie on the instrument's tick grid (an exact multiple of its tick size, from the versioned specification), as an exchange requires.
 * An off-grid price is refused at the request, never rounded. A tick that is missing, not positive or not a decimal fails closed. Only the order's own named prices are checked: a fill is the
 * observed price with slippage and is not a price the trader named.
 */
export function priceOnTickGrid(price: string, tick: string | null | undefined): boolean {
  try { if (tick === null || tick === undefined) return false; const t = dec(tick); if (!(t > ZERO)) return false; return dec(price) % t === ZERO; } catch { return false; }
}
/**
 * Phase C (TR-08 / D-032, 2 Dec 2026): the bound on a MARKET entry. The TWINS plan already says "chase: never: a price outside the permitted range blocks the entry" (twinsPlan.ts); this enforces it.
 * A MARKET entry may fill only while the OBSERVED price is (BUY) at or below the plan's worst permitted entry (the highest) and strictly above the stop loss, or (SELL) at or above the worst
 * permitted entry (the lowest) and strictly below the stop loss. A better price than the range (a BUY below entryLow) is not refused: it only lowers the loss at the stop.
 * Why the OBSERVED price and not the fill: the size is computed at the worst permitted entry WITH the entry slippage added on top (`worstPermittedEntry` and sizing.ts `entryFill`), so an observed
 * price at the worst entry fills at exactly the price the approved loss was computed for, and nothing worse. A plan with no entry level or no stop cannot be bounded and is refused (fail closed).
 * Returns null when the price is within the plan, otherwise the reason code.
 */
export const MARKET_PRICE_BEYOND_PLANNED_ENTRY = "market_price_beyond_planned_entry";
export const MARKET_PRICE_AT_OR_BEYOND_STOP = "market_price_at_or_beyond_stop";
export const MARKET_ENTRY_NEEDS_PLANNED_ENTRY_AND_STOP = "market_entry_needs_planned_entry_and_stop";
export function marketEntryWithinPlan(side: "BUY" | "SELL", observed: number, plan: { entryLow: number | null; entryHigh: number | null; stopLoss: number | null }): string | null {
  const worst = worstPermittedEntry(side, plan.entryLow, plan.entryHigh);
  if (worst === null || plan.stopLoss === null || !Number.isFinite(observed)) return MARKET_ENTRY_NEEDS_PLANNED_ENTRY_AND_STOP;
  const p = dec(observed), w = dec(String(worst)), s = dec(String(plan.stopLoss)), buy = side === "BUY";
  if (buy ? p <= s : p >= s) return MARKET_PRICE_AT_OR_BEYOND_STOP;
  if (buy ? p > w : p < w) return MARKET_PRICE_BEYOND_PLANNED_ENTRY;
  return null;
}
/** Step 45: whether an observed price is already at or through a stop entry's trigger (BUY: at or above it; SELL: at or below it). Exact decimal comparison; an exact touch counts as reached. */
export function stopTriggerAlreadyReached(side: "BUY" | "SELL", stop: string, observed: number): boolean {
  return side === "BUY" ? dec(observed) >= dec(stop) : dec(observed) <= dec(stop);
}
/** Step 45: the monitoring note (kind ALERT, as every free-form note is) written for each fill of a stop entry: the trigger, the price that was OBSERVED at or through it and when, and the fill made from it. */
export const STOP_ENTRY_TRIGGERED = "STOP_ENTRY_TRIGGERED";
/**
 * The price rule of ONE fill attempt, as a pure function of the order and one fresh OBSERVED price. The fill price is always the observed price with adverse slippage (never a level named by the
 * order). A STOP / STOP_LIMIT entry waits until the observed price itself is at or through its trigger; a LIMIT / STOP_LIMIT order waits while the fill price would be worse than its limit.
 * A stop order without a trigger on record never fills (the database's order-type check makes that impossible; this fails closed anyway).
 */
/** Step 45: why a stop entry whose trigger a price has reached still waits when that price was observed before the order was placed. */
export const STOP_PRICE_PREDATES_ORDER = "the price at the stop trigger was observed before the order was placed";
export function fillPriceFor(order: { side: "BUY" | "SELL"; purpose: "ENTRY" | "EXIT"; orderType: string; limitPrice: string | null; stopPrice?: string | null }, observed: number, slippageBps: { entry: number; exit: number }): { ok: true; fill: Dec } | { ok: false; reason: string } {
  const buy = order.side === "BUY", slip = bps(order.purpose === "ENTRY" ? slippageBps.entry : slippageBps.exit), seen = dec(observed);
  const stopType = order.orderType === "STOP" || order.orderType === "STOP_LIMIT";
  if (stopType) {
    if (order.stopPrice === null || order.stopPrice === undefined) return { ok: false, reason: "stop entry has no trigger price on record" };
    if (buy ? seen < dec(order.stopPrice) : seen > dec(order.stopPrice)) return { ok: false, reason: "price has not reached the stop trigger" };
  }
  const fill = buy ? mul(seen, dec(1) + slip, "up") : mul(seen, dec(1) - slip, "down");
  if ((order.orderType === "LIMIT" || order.orderType === "STOP_LIMIT") && order.limitPrice !== null && (buy ? fill > dec(order.limitPrice) : fill < dec(order.limitPrice))) return { ok: false, reason: stopType ? "the stop was triggered but the price is beyond the limit" : "price has not reached the limit" };
  return { ok: true, fill };
}
export async function requestPaperExecution(d: ExecutionDeps, o: { userId: string; decisionId: string; mode: ExecutionMode; idempotencyKey: string; limitPrice?: string | null; /** step 45: the trigger of a STOP entry (with `limitPrice` as well: a STOP_LIMIT entry) */ stopPrice?: string | null }): Promise<ExecutionOutcome> {
  const t = now(d), checks: Check[] = [], add = (name: string, ok: boolean, detail: string): void => { checks.push({ name, ok, detail }); };
  const dec0 = await getDecision(d.eval.db, o.userId, o.decisionId);
  add("ownership", !!dec0 && dec0.userId === o.userId, dec0 ? "the decision belongs to this user" : "no such decision for this user");
  if (!dec0) return { status: "REFUSED", reasons: ["decision_not_found"], checks };
  // a live mode is refused by the same gate that guards everything else, and recorded (permanently) as REJECTED
  if (o.mode !== "PAPER") {
    const gate = checkExecutionGate({ mode: o.mode, liveExecutionEnabled: false, paperEnabled: d.config.enabled, userPermitsMode: false, killSwitchActive: false, riskRecheckPassed: false, decisionState: dec0.workflowState as never, decisionOutcome: dec0.outcome as never, orderConfirmationId: null, autoPolicyId: null, brokerAndRegulatoryGatesVerified: false });
    const reasons = gate.allowed ? ["live_execution_disabled"] : gate.reasons;
    await createExecutionRequest(d.eval.db, o.userId, { accountId: dec0.accountId, decisionId: dec0.id, mode: o.mode, idempotencyKey: o.idempotencyKey, state: "REJECTED", checks, refusalReasons: reasons });
    return { status: "REFUSED", reasons, checks };
  }
  // idempotent re-entry: an existing request for this decision resumes (never duplicates)
  const existing = await getExecutionRequest(d.eval.db, o.userId, dec0.id, "PAPER");
  if (existing && existing.state === "COMPLETED") { const ords = await listPaperOrders(d.eval.db, o.userId, { decisionId: dec0.id, limit: 20 }); const entry = ords.find((x) => x.purpose === "ENTRY"); return { status: "FILLED", requestId: existing.id, orderId: entry?.id ?? "", duplicate: true, filledQuantity: entry?.filledQuantity ?? "0" }; }
  if (existing && (existing.state === "REJECTED" || existing.state === "FAILED")) return { status: "REFUSED", reasons: ["request_previously_" + existing.state.toLowerCase()], checks };

  // a retry after a crash: the entry already FILLED (committed). Executing again is meaningless and re-validating must not undo it, so only the follow-up is repaired (position + request), with no new order or fill.
  let entryPlaced = false; // step 45: this decision's entry order already exists (a repeat resumes it; what was checked when it was placed is not asked again)
  if (existing) {
    const placed = (await listPaperOrders(d.eval.db, o.userId, { decisionId: dec0.id, limit: 20 })).filter((x) => x.purpose === "ENTRY");
    entryPlaced = placed.length > 0;
    const prior = placed.find((x) => x.status === "FILLED");
    const c0 = prior ? await getCandidate(d.eval.db, dec0.candidateId) : null;
    const s0 = c0 && d.eval.specs ? await d.eval.specs.instrument({ exchange: c0.exchange, underlying: c0.underlying, instrumentType: c0.strike !== null && c0.optionType !== null ? "option" : "equity", at: t, userId: o.userId }).catch(() => null) : null;
    const f0 = s0 && d.eval.specs ? await d.eval.specs.fees({ segment: s0.segment, at: t, userId: o.userId }).catch(() => null) : null;
    if (prior && c0 && s0 && f0) {
      const healed = await healEntryFill(d, { userId: o.userId, orderId: prior.id, decision: dec0, rules: rulesFor(d, s0.lotSize, c0, f0, dec0, s0.instrumentType, boundManagementVersion(existing.checks)) });
      return { status: "FILLED", requestId: existing.id, orderId: prior.id, duplicate: true, filledQuantity: healed.filledQuantity };
    }
  }

  add("execution_enabled", d.config.enabled, d.config.enabled ? "paper execution is enabled" : "paper execution is disabled (TWINS_EXECUTION_ENABLED)");
  const perm = await hasPaperPermission(d.eval.db, o.userId, dec0.accountId);
  add("permission", perm, perm ? "the user enabled PAPER execution for this account" : "PAPER execution is not enabled for this account");
  const ap = await getApproval(d.eval.db, o.userId, dec0.id);
  add("approval", !!ap && ap.action === ACTION_APPROVE && ap.approverUserId === o.userId, ap ? `approval ${ap.action}` : "no approval recorded");
  add("decision_approved", dec0.workflowState === "APPROVED" && isQualifiedOutcome(dec0.outcome), `${dec0.outcome} / ${dec0.workflowState}`);
  const rv = await revalidateDecision(d.eval, { decision: dec0 });
  for (const c of rv.checks) add(`revalidation:${c.name}`, c.ok, c.detail);
  let kill = false; try { kill = !!(await evaluateSafety("intake", "paper.execution")); } catch { kill = true; }
  const gate = checkExecutionGate({ mode: "PAPER", liveExecutionEnabled: false, paperEnabled: d.config.enabled, userPermitsMode: perm, killSwitchActive: kill, riskRecheckPassed: rv.passed, decisionState: dec0.workflowState as never, decisionOutcome: dec0.outcome as never, orderConfirmationId: null, autoPolicyId: null, brokerAndRegulatoryGatesVerified: false });
  add("execution_gate", gate.allowed, gate.allowed ? "gate allows PAPER" : gate.reasons.join(", "));
  const cand = await getCandidate(d.eval.db, dec0.candidateId);
  const spec = cand && d.eval.specs ? await d.eval.specs.instrument({ exchange: cand.exchange, underlying: cand.underlying, instrumentType: cand.strike !== null && cand.optionType !== null ? "option" : "equity", at: t, userId: o.userId }).catch(() => null) : null;
  const fees = spec && d.eval.specs ? await d.eval.specs.fees({ segment: spec.segment, at: t, userId: o.userId }).catch(() => null) : null;
  const stopPx = o.stopPrice !== undefined && o.stopPrice !== null ? o.stopPrice : null;
  if (stopPx !== null) { // step 45: a stop entry replaces the limit check (its own rule covers the limit of a STOP_LIMIT)
    const why = cand ? stopEntryWithinPlan(cand.side, stopPx, o.limitPrice ?? null, { entryLow: cand.entryLow, entryHigh: cand.entryHigh, stopLoss: cand.stopLoss }, d.config.slippageBps.entry) : "decision_candidate_missing";
    add("stop_entry_within_plan", why === null, why ?? `stop trigger ${stopPx}${o.limitPrice ? ` with limit ${o.limitPrice}` : ""} lies within the approved plan`);
    // a NEW stop entry is compared with the price on hand now (the same source, contract and age rule a fill uses). A repeat whose order already exists is not: that order was checked when it was placed, and it may by now have triggered
    if (why === null && cand && spec && !entryPlaced) {
      const seen = await freshPrice(d.prices, priceQueryFor(cand.exchange, cand.underlying, { instrumentKind: spec.instrumentType === "option" ? "option" : "equity", expiry: cand.expiry, strike: cand.strike, optionType: cand.optionType }), t, d.config.maxPriceAgeSeconds);
      const reached = seen.ok && stopTriggerAlreadyReached(cand.side, stopPx, seen.price);
      add("stop_trigger_not_yet_reached", !reached, !seen.ok ? `no usable price to compare with (${seen.reason}): the order rests until a price observed after it is at or through the trigger ${stopPx}`
        : reached ? `the price ${seen.price} is already at or ${cand.side === "BUY" ? "above" : "below"} the trigger ${stopPx}: a stop entry waits for a move that has not happened yet` : `the price ${seen.price} has not reached the trigger ${stopPx}`);
    }
  }
  else if (o.limitPrice !== undefined && o.limitPrice !== null) { const why = cand ? limitWithinPlan(cand.side, o.limitPrice, { entryLow: cand.entryLow, entryHigh: cand.entryHigh, stopLoss: cand.stopLoss }) : "decision_candidate_missing"; add("limit_price_within_plan", why === null, why ?? `limit ${o.limitPrice} lies within the approved plan`); }
  else if (cand && spec && !entryPlaced) { // Phase C (TR-08): a NEW market entry is compared with the price on hand now (the same source, contract and age rule a fill uses); a repeat resumes its order, whose every fill is bounded in fillOrder
    const seen = await freshPrice(d.prices, priceQueryFor(cand.exchange, cand.underlying, { instrumentKind: spec.instrumentType === "option" ? "option" : "equity", expiry: cand.expiry, strike: cand.strike, optionType: cand.optionType }), t, d.config.maxPriceAgeSeconds);
    const why = seen.ok ? marketEntryWithinPlan(cand.side, seen.price, { entryLow: cand.entryLow, entryHigh: cand.entryHigh, stopLoss: cand.stopLoss }) : cand.stopLoss === null || worstPermittedEntry(cand.side, cand.entryLow, cand.entryHigh) === null ? MARKET_ENTRY_NEEDS_PLANNED_ENTRY_AND_STOP : null;
    add("market_price_within_plan", why === null, why !== null ? `${why}: ${seen.ok ? `the price ${seen.price} is outside the approved plan (entry ${cand.entryLow ?? "n/a"} to ${cand.entryHigh ?? "n/a"}, stop ${cand.stopLoss ?? "n/a"}); the plan never chases` : "the plan has no entry level or no stop"}`
      : seen.ok ? `the price ${seen.price} lies within the approved plan` : `no usable price to compare with (${seen.reason}): the order rests, and each fill is checked against the plan`);
  }
  // TR-34 (Phase C): the prices the trader named lie on the instrument's tick grid (checked once the plan accepted them, so a refusal names one problem at a time)
  if (spec && checks.every((c) => c.name !== "stop_entry_within_plan" && c.name !== "limit_price_within_plan" || c.ok)) {
    const named = [...(stopPx !== null ? [["stop", stopPx] as const] : []), ...(o.limitPrice ? [["limit", o.limitPrice] as const] : [])];
    const off = named.filter(([, v]) => !priceOnTickGrid(v, spec.tickSize));
    if (named.length) add("price_on_tick_grid", off.length === 0, off.length ? `price_off_tick_grid: ${off.map(([k, v]) => `${k} ${v}`).join(", ")} is not a multiple of the tick ${spec.tickSize}` : `${named.map(([k, v]) => `${k} ${v}`).join(", ")} on the tick ${spec.tickSize}`);
  }
  add("instrument_eligibility", !!cand && !!spec && !!fees, spec && fees ? `specification ${spec.specVersion}, fees ${fees.feeVersion}` : "no versioned specification / fee schedule");
  // EX-06 (step 38, D-027): the position is bound to the management policy in force NOW, the trader's execution; an unreadable policy refuses the entry (nothing is assumed)
  const mp = await (d.managementPolicy ?? (() => latestManagementPolicy(d.eval.db)))().then((p) => ({ ok: true as const, p }), () => ({ ok: false as const, p: null }));
  add("management_policy", mp.ok, !mp.ok ? "the management policy could not be read" : mp.p ? `management-policy-v1 version ${mp.p.version}: its checkpoint reviews and permitted actions apply` : "none approved: the fixed rules (position-rules-v1) only");
  if (checks.some((c) => !c.ok) || !cand || !spec || !fees || !dec0.permittedSize) {
    const reasons = checks.filter((c) => !c.ok).map((c) => `${c.name}: ${c.detail}`);
    await addMonitoringEvent(d.eval.db, o.userId, { accountId: dec0.accountId, decisionId: dec0.id, kind: "ORDER_REJECTED", payload: { reasons, mode: "PAPER" } });
    if (rv.checks.some((c) => !c.ok && ["stop_loss_validation", "risk_evaluation", "size_within_current_limits", "candidate_active"].includes(c.name))) await invalidateDecision(d.eval.db, o.userId, dec0.id, "REVALIDATION_FAILED_AT_EXECUTION", { failed: rv.checks.filter((c) => !c.ok) }, "execution-service");
    return { status: "REFUSED", reasons, checks };
  }
  const { request, created } = await createExecutionRequest(d.eval.db, o.userId, { accountId: dec0.accountId, decisionId: dec0.id, mode: "PAPER", idempotencyKey: o.idempotencyKey, state: "REQUESTED", checks, refusalReasons: [] });
  if (request.state === "REQUESTED") await updateExecutionRequest(d.eval.db, o.userId, request.id, "ELIGIBLE", checks, []);
  const qty = String(dec0.permittedSize.quantity);
  const { order } = await createPaperOrder(d.eval.db, o.userId, { createdAt: injectedTime(d), accountId: dec0.accountId, decisionId: dec0.id, executionRequestId: request.id, positionId: null, purpose: "ENTRY", exitReason: null, instrument: cand.underlying, exchange: cand.exchange, side: cand.side, orderType: stopPx !== null ? (o.limitPrice ? "STOP_LIMIT" : "STOP") : o.limitPrice ? "LIMIT" : "MARKET", quantity: qty, limitPrice: o.limitPrice ?? null, ...(stopPx !== null ? { stopPrice: stopPx } : {}), idempotencyKey: `entry:${dec0.id}` });
  if (order.status === "PROPOSED") await advanceOrderStatus(d.eval.db, o.userId, order.id, "PROPOSED", "SUBMITTED", "submitted to the paper broker"); // compare-and-set: a concurrent caller may already have moved this order on
  const fresh = (await getPaperOrder(d.eval.db, o.userId, order.id)) as PaperOrderRow;
  if (fresh.status === "SUBMITTED") await advanceOrderStatus(d.eval.db, o.userId, order.id, "SUBMITTED", "ACCEPTED", "acknowledged by the paper broker (simulated)"); // a rival that already accepted or filled it makes this step a no-op, not an error
  const res = await fillOrder(d, { userId: o.userId, orderId: order.id, fees, lotSize: spec.lotSize, decision: dec0, rules: rulesFor(d, spec.lotSize, cand, fees, dec0, spec.instrumentType, mp.p?.version ?? null) });
  return { status: res.status, requestId: request.id, orderId: order.id, duplicate: !created, filledQuantity: res.filledQuantity, ...(res.reason ? { reason: res.reason } : {}) };
}

/**
 * Whether a resting ENTRY order must be HELD on this pass of the worker, asked before each fill attempt (`advanceOpenOrders`). A resting entry is filled by a later pass, possibly long after its request
 * passed every check, so the two states that refuse a new entry outright are asked again: the platform kill switch and intake control (the same `evaluateSafety` a request passes), and the trader's
 * own DAILY_LOSS_HALT / DRAWDOWN_HALT (the halts the monitor treats as an emergency). The answer is the reason for the hold, or null. A state that cannot be read holds (fail closed).
 * Step 45 asked it for STOP / STOP_LIMIT entries only; Phase C (TR-13, 2 Dec 2026) asks it for EVERY resting entry: MARKET, LIMIT, STOP, STOP_LIMIT and a partly filled entry's remainder.
 * The platform state is read at most once per run, and only if an entry is about to be attempted. ENTRIES ONLY: nothing here is asked for an exit (reducing risk is never blocked).
 */
export function entryHolds(d: ExecutionDeps, t: Date): (userId: string) => Promise<string | null> {
  let platform: Promise<string | null> | null = null;
  return async (userId) => {
    platform ??= evaluateSafety("intake", "paper.execution").then((x) => (x ? "kill switch or intake control" : null), () => "the safety state could not be read");
    const p = await platform; if (p !== null) return p;
    const halts = await listActiveControls(d.eval.db, userId, t).then((c) => c, () => null);
    if (halts === null) return "the trader's halts could not be read";
    const halt = halts.find((h) => h.scope === "USER" && h.userId === userId && (h.kind === "DAILY_LOSS_HALT" || h.kind === "DRAWDOWN_HALT"));
    return halt ? halt.kind : null;
  };
}
/** Step 45's name for `entryHolds` (kept so nothing that imported it breaks). */
export const stopEntryHolds = entryHolds;

/** EX-06 (step 38): the management-policy version an execution request bound, as its `management_policy` check recorded it (null: none, the fixed rules only; or a request from before step 38). */
export function boundManagementVersion(checks: unknown): number | null {
  const c = Array.isArray(checks) ? (checks as Array<{ name?: unknown; detail?: unknown }>).find((x) => x && x.name === "management_policy") : undefined, m = typeof c?.detail === "string" ? /^management-policy-v1 version (\d{1,9})\b/.exec(c.detail) : null;
  return m ? Number(m[1]) : null;
}
export function rulesFor(d: ExecutionDeps, lotSize: string, cand: { expiry: string | null; strike: number | null; optionType: string | null }, fees: FeeSchedule, _dec: StoredDecision, kind: "equity" | "future" | "option", managementPolicyVersion: number | null = null): PositionRules {
  const isOption = kind === "option";
  return { ...DEFAULT_RULES_BASE, ladder: d.config.ladder, trailAfterR: d.config.trailAfterR, sessionCloseExitMinutes: d.config.sessionCloseExitMinutes, instrumentKind: isOption ? "option" : "equity", stopBasis: isOption ? "premium" : "price", lotSize, expiry: cand.expiry, strike: cand.strike, optionType: cand.optionType, fees, managementPolicyVersion };
}

/** One fill attempt for an open (ACCEPTED / PARTIALLY_FILLED) order at a FRESH observed price. With no usable price the order stays open and nothing is invented. */
export async function fillOrder(d: ExecutionDeps, o: { userId: string; orderId: string; fees: FeeSchedule; lotSize: string; decision: StoredDecision; rules: PositionRules }): Promise<{ status: "ORDER_OPEN" | "PARTIALLY_FILLED" | "FILLED"; filledQuantity: string; reason?: string }> {
  const t = now(d), order = await getPaperOrder(d.eval.db, o.userId, o.orderId);
  if (!order) throw new Error("order not found");
  if (order.status === "FILLED") { await healEntryFill(d, o); return { status: "FILLED", filledQuantity: order.filledQuantity }; } // the fill is committed: make sure the position and the request reflect it (a worker may have died in between)
  if (order.status !== "ACCEPTED" && order.status !== "PARTIALLY_FILLED") return { status: "ORDER_OPEN", filledQuantity: order.filledQuantity, reason: `order is ${order.status}` };
  const px: FreshPrice = await freshPrice(d.prices, priceQueryFor(order.exchange, order.instrument, o.rules), t, d.config.maxPriceAgeSeconds); // an option is filled on its own premium, never on the underlying's price
  if (!px.ok) { d.log?.("execution.no_price", { orderId: order.id, reason: px.reason }); return { status: order.status === "PARTIALLY_FILLED" ? "PARTIALLY_FILLED" : "ORDER_OPEN", filledQuantity: order.filledQuantity, reason: `no usable price: ${px.reason}` }; }
  const priced = fillPriceFor(order, px.price, d.config.slippageBps); // step 45: one pure rule for market, limit, stop and stop-limit; the fill is always the OBSERVED price with slippage
  if (!priced.ok) return { status: order.status === "PARTIALLY_FILLED" ? "PARTIALLY_FILLED" : "ORDER_OPEN", filledQuantity: order.filledQuantity, reason: priced.reason };
  // Phase C (TR-08): a MARKET ENTRY (also a resting remainder) never fills at a price the approval did not cover: outside the plan it waits (it still expires); a plan that cannot be read holds it (fail closed)
  if (order.purpose === "ENTRY" && order.orderType === "MARKET") {
    const plan = await getCandidate(d.eval.db, o.decision.candidateId).catch(() => null);
    const why = plan ? marketEntryWithinPlan(order.side, px.price, { entryLow: plan.entryLow, entryHigh: plan.entryHigh, stopLoss: plan.stopLoss }) : "the approved plan could not be read";
    if (why !== null) { d.log?.("execution.market_entry_held", { orderId: order.id, reason: why }); return { status: order.status === "PARTIALLY_FILLED" ? "PARTIALLY_FILLED" : "ORDER_OPEN", filledQuantity: order.filledQuantity, reason: why }; }
  }
  // step 45: a stop entry is triggered only by a price observed while the order existed. A price observed BEFORE the order was placed (still inside the age limit) proves nothing about a move after it, so the order waits for a newer one.
  const stopEntry = order.orderType === "STOP" || order.orderType === "STOP_LIMIT";
  if (stopEntry && px.asOf.getTime() < order.createdAt.getTime()) return { status: order.status === "PARTIALLY_FILLED" ? "PARTIALLY_FILLED" : "ORDER_OPEN", filledQuantity: order.filledQuantity, reason: STOP_PRICE_PREDATES_ORDER };
  const fill = priced.fill;
  const remaining = dec(order.quantity) - dec(order.filledQuantity), lot = dec(o.lotSize);
  let step = remaining;
  if (d.config.fillFraction < 1) { const part = (mul(dec(order.quantity), dec(d.config.fillFraction), "down") / lot) * lot; step = part < lot ? lot : part; if (step > remaining) step = remaining; } // partial fills, in whole lots
  const costs = legCosts(o.fees, order.side, fill, step / dec(1));
  const applied = await insertPaperFill(d.eval.db, o.userId, { filledAt: injectedTime(d), orderId: order.id, quantity: str(step, 8), price: str(fill, 8), costs: str(costs.total, 2), priceSource: px.source, priceAsOf: px.asOf, expectedFilledQuantity: order.filledQuantity });
  if (applied === null) { // another worker filled this order since we read it: nothing is applied twice; report the order as it now stands
    const now2 = (await getPaperOrder(d.eval.db, o.userId, order.id)) as PaperOrderRow;
    return { status: now2.status === "FILLED" ? "FILLED" : now2.status === "PARTIALLY_FILLED" ? "PARTIALLY_FILLED" : "ORDER_OPEN", filledQuantity: now2.filledQuantity, reason: "order was filled concurrently" };
  }
  // step 45: the evidence of a stop entry's fill (the fill row keeps the fill price, not the price that was observed): one note per applied fill, after the fill, so a failure to write it never undoes or repeats a fill
  if (stopEntry) await addMonitoringEvent(d.eval.db, o.userId, { accountId: order.accountId, decisionId: order.decisionId, kind: "ALERT", payload: { note: STOP_ENTRY_TRIGGERED, orderId: order.id, orderType: order.orderType, side: order.side, stopPrice: order.stopPrice, limitPrice: order.limitPrice, observedPrice: px.price, priceAsOf: px.asOf.toISOString(), priceSource: px.source, provider: px.provider, fillPrice: str(fill, 8), quantity: str(step, 8) } }).catch(() => { d.log?.("execution.stop_entry_note_failed", { orderId: order.id }); });
  const after = await healEntryFill(d, o);
  return { status: after.status === "FILLED" ? "FILLED" : "PARTIALLY_FILLED", filledQuantity: after.filledQuantity };
}

/**
 * The step that follows every committed fill: re-derive the position from ALL fills (idempotent), then complete the entry's execution request once the entry order is FILLED. It is called after a new fill, when an order that is already
 * FILLED is seen again (a retry), and by the recovery sweep, so a worker that died between the fill and this step is repaired by whichever of those comes first, and running it again changes nothing.
 */
export async function healEntryFill(d: ExecutionDeps, o: { userId: string; orderId: string; decision: StoredDecision; rules: PositionRules }): Promise<PaperOrderRow> {
  await syncPosition(d, { userId: o.userId, decision: o.decision, rules: o.rules, filledOrderId: o.orderId }); // step 16: fillOrder syncs through here for exits too: the closing reason is this order's
  const after = (await getPaperOrder(d.eval.db, o.userId, o.orderId)) as PaperOrderRow;
  if (after.purpose === "ENTRY" && after.status === "FILLED") { const rq = await getExecutionRequest(d.eval.db, o.userId, o.decision.id, "PAPER"); if (rq && rq.state === "ELIGIBLE") await updateExecutionRequest(d.eval.db, o.userId, rq.id, "COMPLETED", rq.checks, []); }
  return after;
}

/**
 * Derives the position from the FILLS (the source of truth) and writes only what differs. Idempotent: running it twice, or after a crash between a fill and the position update, converges to the same state.
 * Open quantity = entry fills - exit fills; average entry = entry value / entry quantity; realised P&L = exit value - average entry x exit quantity (direction-signed); costs = all fill costs.
 */
export async function syncPosition(d: ExecutionDeps, o: { userId: string; decision: StoredDecision; rules: PositionRules; /** step 16: the order whose fill this sync applies, when the caller knows it (the closing reason is then that order's) */ filledOrderId?: string }): Promise<PaperPositionRow | null> {
  const db = d.eval.db, t = now(d);
  const tot = await fillTotalsForDecision(db, o.userId, o.decision.id);
  const eq = dec(tot.entryQty), xq = dec(tot.exitQty);
  if (eq === ZERO) return null;
  const avg = div(dec(tot.entryValue), eq, "up"), open = eq - xq;
  const cand = await getCandidate(db, o.decision.candidateId); if (!cand) throw new Error("candidate missing");
  const dirn = cand.side === "BUY" ? dec(1) : dec(-1);
  const rawPnl = mul(dec(tot.exitValue) - mul(avg, xq), dirn), pnl = rawPnl >= ZERO ? floorTo2(rawPnl) : -ceilTo2(-rawPnl), costs = ceilTo2(dec(tot.costs));
  let pos = await getPositionForDecision(db, o.userId, o.decision.id), justOpened = false;
  if (!pos) {
    const entryOrder = (await listPaperOrders(db, o.userId, { decisionId: o.decision.id, limit: 20 })).find((x) => x.purpose === "ENTRY");
    const made = await createPaperPositionOnce(db, o.userId, { openedAt: injectedTime(d), accountId: o.decision.accountId, decisionId: o.decision.id, instrument: cand.underlying, exchange: cand.exchange, side: cand.side, quantity: str(open, 8), initialQuantity: entryOrder?.quantity ?? str(eq, 8), avgEntryPrice: str(avg, 8), stopLoss: String(cand.stopLoss), targets: cand.targets.map(String), rules: { ...o.rules, plannedMaxLoss: o.decision.permittedSize?.maxLossAtStop ?? null } });
    pos = made.position; justOpened = made.created;
    if (made.created) { // only the run that created the position records its opening, so a recovery or a racing worker never duplicates it
      await addPositionEvent(db, o.userId, pos.id, "OPENED", { quantity: str(open, 8), avgEntryPrice: str(avg, 8), decisionId: o.decision.id });
      await addMonitoringEvent(db, o.userId, { accountId: pos.accountId, decisionId: o.decision.id, kind: "ENTRY_FILLED", payload: { quantity: str(open, 8), avgEntryPrice: str(avg, 8) } });
    }
  }
  if (pos && !justOpened && pos.status === "OPEN") { // a position created by this very run already matches the fills; an existing one (earlier run, racing worker) is brought in line
    if (dec(pos.quantity) !== open || dec(pos.avgEntryPrice) !== avg) {
      if (xq === ZERO) await applyPositionEntrySync(db, o.userId, pos.id, { quantity: str(open, 8), avgEntryPrice: str(avg, 8) }); // atomic with its event: one ENTRY_FILL per real change, even with racing workers
    }
    if (xq > ZERO && (dec(pos.quantity) !== open || dec(pos.realizedPnl) !== pnl)) {
      const closing = open === ZERO;
      const exitOrders = (await listPaperOrders(db, o.userId, { decisionId: o.decision.id, limit: 100 })).filter((x) => x.purpose === "EXIT" && dec(x.filledQuantity) > ZERO);
      // step 16: the closing reason is the reason of the exit order whose fill closes the position, when the caller knows it. Otherwise (a repair pass) the last exit order by creation time:
      // in production their times differ; under one fixed test clock they can tie, and the known order decides without a time tiebreak
      const closer = (o.filledOrderId ? exitOrders.find((x) => x.id === o.filledOrderId) : undefined) ?? exitOrders[exitOrders.length - 1];
      const reason = closer ? closer.exitReason ?? "EXIT" : "EXIT";
      // A1 (G-49): the trade outcome is written in the SAME transaction as the close, so a position is never CLOSED without it
      await applyPositionExitSync(db, o.userId, pos.id, { quantity: str(open, 8), realizedPnl: str(pnl, 2), realizedCosts: str(costs, 2), close: closing ? { reason, at: t } : null, eventPayload: { openQuantity: str(open, 8), realizedPnl: str(pnl, 2), realizedCosts: str(costs, 2), reason },
        ...(closing ? { outcome: outcomeOf(pos, { avg, exitValue: dec(tot.exitValue), exitQty: xq, pnl, costs, reason, closedAt: t }) } : {}) });
    }
  }
  // A CLOSED position must have exactly one trade outcome. One closed by an older run that died before writing it (or by any path that did not) is repaired here from the position's own recorded figures; the unique index makes this a no-op when it exists.
  const final = await getPositionForDecision(db, o.userId, o.decision.id);
  if (final && final.status === "CLOSED" && xq > ZERO && final.closedAt) {
    await recordPaperOutcome(db, o.userId, outcomeOf(final, { avg: dec(final.avgEntryPrice), exitValue: dec(tot.exitValue), exitQty: xq, pnl: dec(final.realizedPnl), costs: dec(final.realizedCosts), reason: final.exitReason ?? "EXIT", closedAt: final.closedAt }));
  }
  return final;
}
/** The trade outcome of a closed position. Money is exact; the R-multiple is net P&L over the planned risk at the platform's native 8-decimal scale (never rounded to 2 places). */
function outcomeOf(pos: PaperPositionRow, c: { avg: Dec; exitValue: Dec; exitQty: Dec; pnl: Dec; costs: Dec; reason: string; closedAt: Date }): PaperOutcomeInput {
  const net = c.pnl - c.costs, risk = mul(abs0(dec(pos.avgEntryPrice) - dec(pos.initialStop)), dec(pos.initialQuantity), "up");
  return { accountId: pos.accountId, decisionId: pos.decisionId, positionId: pos.id, instrument: pos.instrument, side: pos.side, quantity: pos.initialQuantity, entryPrice: str(c.avg, 8), exitPrice: str(div(c.exitValue, c.exitQty, "down"), 8), pnl: str(net, 2), rMultiple: risk > ZERO ? str(div(net, risk, "down"), 8) : null, exitReason: c.reason, openedAt: pos.openedAt, closedAt: c.closedAt };
}
const abs0 = (a: Dec): Dec => (a < ZERO ? -a : a);
