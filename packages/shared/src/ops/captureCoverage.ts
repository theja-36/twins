/**
 * TG-14 / TG-15 (Phase 9 step 22): Telegram capture coverage, capture delay and message-sequence gaps, computed from the STORED rows only
 * (telegram_messages and the observed deletions). Pure: the store reads the rows, this decides. Nothing is estimated.
 *
 * - SEQUENCE. A channel's server message ids are one sequence per channel (the User API capture accepts channels only). An id between two
 *   stored messages that TWINS does not hold is a GAP. A gap is never read as "no messages": it is ids NOT STORED. It is explained only where
 *   a deletion of that id was observed; otherwise the reason is unknown (deleted before capture saw it, a message without text or a service
 *   message, neither of which is stored, or missed). Ids before the first and after the last stored message of the window cannot be checked.
 * - DELAY. How long after its own timestamp a LIVE message was accepted (observed_at − message time), and how long it then waited for the
 *   worker (received_at − observed_at). A message first seen already edited, a history import and the Bot API path are not measured.
 * - COVERAGE. Per capture method, the stored range (all time) with what that method cannot see.
 */
export const CAPTURE_COVERAGE_VERSION = "telegram-capture-coverage-v1";
/** Engineering defaults the owner may tighten. A breach only raises a WARNING; nothing is blocked or changed. */
export const CAPTURE_POLICY = { delayBudgetSeconds: 300, gapAlertMinIds: 20, maxGapsListed: 20, maxDelaysListed: 5 } as const;

export type CaptureMethod = "api_live" | "api_history" | "bot_webhook";
/** One stored ORIGINAL message (not a revision row) of the window. `id` is the channel's server message id. */
export interface StoredMessage { id: number; at: string; method: CaptureMethod; observedAt: string | null; receivedAt: string; firstSeenEdited: boolean }
/** All-time aggregate of one capture method for one source (read by the store). */
export interface MethodSpan { method: CaptureMethod; messages: number; firstAt: string | null; lastAt: string | null; lowestId: number | null; highestId: number | null; firstSeenEdited: number }
export interface CoverageInput { sourceId: string | null; channel: string; from: string; to: string; messages: readonly StoredMessage[]; deletedIds: readonly number[]; spans: readonly MethodSpan[]; truncated: boolean; /** rows of the window on a path that is not checked (the Bot API) */ uncheckedInWindow?: number }

export interface CaptureGap { afterId: number; beforeId: number; missing: number; deletedObserved: number; unexplained: number; afterAt: string; beforeAt: string }
export interface DelayedMessage { id: number; at: string; delaySeconds: number }
export type CoverageState = "OK" | "GAPS" | "DELAYED" | "GAPS_AND_DELAYED" | "NOTHING_STORED" | "NOT_CHECKABLE";
export interface SourceCoverage {
  sourceId: string | null; channel: string; policyVersion: string; window: { from: string; to: string };
  state: CoverageState;
  spans: Array<MethodSpan & { blindSpots: string[] }>;
  sequence: { stored: number; lowestId: number | null; highestId: number | null; missing: number; deletedObserved: number; unexplained: number; gapCount: number; alertGaps: number; gaps: CaptureGap[] };
  delay: { measured: number; p50Seconds: number | null; p95Seconds: number | null; maxSeconds: number | null; overBudget: number; clockAhead: number; queueP95Seconds: number | null; budgetSeconds: number; worst: DelayedMessage[] };
  truncated: boolean;
  notes: string[];
}

export const BLIND_SPOTS: Record<CaptureMethod, string[]> = {
  api_live: ["only while the capture client is connected", "a deletion is seen only while connected", "messages without text and service messages are not stored"],
  api_history: ["a deletion before the import cannot be seen", "a message edited before the import is stored only in its later form (first seen edited)", "messages without text and service messages are not stored"],
  bot_webhook: ["a deletion is never reported to a bot", "no acceptance time is recorded, so capture delay cannot be measured"],
};

const secs = (a: string, b: string): number => (Date.parse(b) - Date.parse(a)) / 1000;
/** Nearest-rank percentile of an ascending list. */
const rank = (sorted: readonly number[], p: number): number | null => (sorted.length ? (sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil(p * sorted.length) - 1))] as number) : null);
const r1 = (v: number | null): number | null => (v === null ? null : Math.round(v * 10) / 10);

export function captureCoverage(i: CoverageInput, policy: { delayBudgetSeconds: number; gapAlertMinIds: number; maxGapsListed: number; maxDelaysListed: number } = CAPTURE_POLICY): SourceCoverage {
  const byId = new Map<number, StoredMessage>();
  for (const m of i.messages) if (Number.isSafeInteger(m.id) && m.id > 0 && !byId.has(m.id)) byId.set(m.id, m);
  const ids = [...byId.keys()].sort((a, b) => a - b), deleted = [...new Set(i.deletedIds)].filter((x) => Number.isSafeInteger(x) && x > 0).sort((a, b) => a - b);
  const deletedBetween = (lo: number, hi: number): number => { let n = 0; for (const d of deleted) { if (d <= lo) continue; if (d >= hi) break; n += 1; } return n; };
  const gaps: CaptureGap[] = [];
  for (let k = 1; k < ids.length; k++) {
    const a = ids[k - 1] as number, b = ids[k] as number, missing = b - a - 1;
    if (missing <= 0) continue;
    const del = deletedBetween(a, b);
    gaps.push({ afterId: a, beforeId: b, missing, deletedObserved: del, unexplained: missing - del, afterAt: byId.get(a)?.at ?? "", beforeAt: byId.get(b)?.at ?? "" }); // both ids are stored: never empty
  }
  const missing = gaps.reduce((s, g) => s + g.missing, 0), deletedObserved = gaps.reduce((s, g) => s + g.deletedObserved, 0);
  const alertGaps = gaps.filter((g) => g.unexplained >= policy.gapAlertMinIds).length;
  const listed = [...gaps].filter((g) => g.unexplained > 0).sort((x, y) => y.unexplained - x.unexplained || x.afterId - y.afterId).slice(0, policy.maxGapsListed);

  const delays: DelayedMessage[] = [], queue: number[] = []; let clockAhead = 0;
  for (const m of byId.values()) {
    if (m.method !== "api_live" || m.firstSeenEdited || m.observedAt === null) continue;
    const d = secs(m.at, m.observedAt);
    if (!Number.isFinite(d)) continue;
    if (d < 0) { clockAhead += 1; continue; } // the source's time is ahead of TWINS's clock: not a delay, and not hidden
    delays.push({ id: m.id, at: m.at, delaySeconds: r1(d) as number });
    const q = secs(m.observedAt, m.receivedAt); if (Number.isFinite(q) && q >= 0) queue.push(q);
  }
  const sortedD = delays.map((x) => x.delaySeconds).sort((a, b) => a - b), sortedQ = queue.sort((a, b) => a - b);
  const overBudget = delays.filter((x) => x.delaySeconds > policy.delayBudgetSeconds).length;
  const worst = [...delays].filter((x) => x.delaySeconds > policy.delayBudgetSeconds).sort((a, b) => b.delaySeconds - a.delaySeconds || a.id - b.id).slice(0, policy.maxDelaysListed);

  const notes: string[] = [];
  const unchecked = i.uncheckedInWindow ?? 0;
  const state: CoverageState = ids.length === 0 ? (unchecked > 0 ? "NOT_CHECKABLE" : "NOTHING_STORED") : alertGaps > 0 && overBudget > 0 ? "GAPS_AND_DELAYED" : alertGaps > 0 ? "GAPS" : overBudget > 0 ? "DELAYED" : "OK";
  if (ids.length === 0 && unchecked > 0) notes.push(`${unchecked} message(s) of the window came through the Bot API path, whose ids and delay are not checked.`);
  else if (ids.length === 0) notes.push(i.sourceId === null ? "This ACTIVE channel has never had a message stored. That is not evidence that it posted nothing: capture may not have reached it." : "No message from this channel is stored for the window. That is not evidence that the channel posted nothing: capture may have been stopped.");
  else {
    notes.push("Ids before the first and after the last stored message of the window cannot be checked.");
    if (gaps.some((g) => g.unexplained > 0)) notes.push(`An id not stored is not a missed message by itself: messages without text and service messages are not stored. A run of ${policy.gapAlertMinIds} or more unexplained ids raises a warning.`);
  }
  if (clockAhead > 0) notes.push(`${clockAhead} live message(s) carry a time later than TWINS accepted them (the clocks disagree); they are not counted as delays.`);
  if (i.truncated) notes.push("Only the newest stored messages of the window were checked (the row limit was reached).");
  return {
    sourceId: i.sourceId, channel: i.channel, policyVersion: CAPTURE_COVERAGE_VERSION, window: { from: i.from, to: i.to }, state,
    spans: [...i.spans].sort((a, b) => a.method.localeCompare(b.method)).map((s) => ({ ...s, blindSpots: BLIND_SPOTS[s.method] ?? [] })),
    sequence: { stored: ids.length, lowestId: ids[0] ?? null, highestId: ids[ids.length - 1] ?? null, missing, deletedObserved, unexplained: missing - deletedObserved, gapCount: gaps.length, alertGaps, gaps: listed },
    delay: { measured: delays.length, p50Seconds: r1(rank(sortedD, 0.5)), p95Seconds: r1(rank(sortedD, 0.95)), maxSeconds: r1(sortedD.length ? (sortedD[sortedD.length - 1] as number) : null), overBudget, clockAhead, queueP95Seconds: r1(rank(sortedQ, 0.95)), budgetSeconds: policy.delayBudgetSeconds, worst },
    truncated: i.truncated, notes,
  };
}

/** The order the Operations view lists channels in: warnings first, then silence, then what cannot be checked, then the rest; within one state the most recently active first (the store's order). */
export const CAPTURE_STATE_ORDER: readonly CoverageState[] = ["GAPS_AND_DELAYED", "GAPS", "DELAYED", "NOTHING_STORED", "NOT_CHECKABLE", "OK"];
export function problemsFirst(cs: readonly SourceCoverage[], limit: number): SourceCoverage[] {
  return cs.map((c, i) => ({ c, i })).sort((a, b) => CAPTURE_STATE_ORDER.indexOf(a.c.state) - CAPTURE_STATE_ORDER.indexOf(b.c.state) || a.i - b.i).slice(0, limit).map((x) => x.c);
}
/** What the alert pass needs from one source's coverage. */
export interface CaptureFacts { sourceId: string | null; channel: string; alertGaps: number; largestUnexplained: number; overBudget: number; worstDelaySeconds: number | null }
export const captureFactsOf = (c: SourceCoverage): CaptureFacts => ({ sourceId: c.sourceId, channel: c.channel, alertGaps: c.sequence.alertGaps, largestUnexplained: c.sequence.gaps[0]?.unexplained ?? 0, overBudget: c.delay.overBudget, worstDelaySeconds: c.delay.worst[0]?.delaySeconds ?? null });
