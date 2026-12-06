import { createHash, randomUUID } from "node:crypto";
import type { BrokerPlaceRequest, BrokerExecutionAdapter } from "./adapter";

/**
 * The live order ledger: one record per order TWINS asked a broker to place, and an APPEND-ONLY list of events on it, each chained to the previous one by
 * SHA-256 (the same idea as the audit trail). A record's state is never edited without an event saying why; `verifyLiveChain` detects any change to a past event.
 * The store is behind an interface: `memoryLiveLedger` here (tests, demonstrations); the database-backed one is `sqlLiveLedger` (sqlLedger.ts, migration 0112).
 */
export type LiveOrderState = "SUBMITTING" | "UNKNOWN" | "OPEN" | "PARTIALLY_FILLED" | "FILLED" | "CANCELLED" | "REJECTED" | "NOT_PLACED";
export const TERMINAL_LIVE_STATES: readonly LiveOrderState[] = ["FILLED", "CANCELLED", "REJECTED", "NOT_PLACED"];
export type LiveEventType =
  | "SUBMIT_REQUESTED" | "ACKNOWLEDGED" | "REJECTED" | "OUTCOME_UNKNOWN" | "FOUND_BY_RECONCILIATION" | "NOT_PLACED" | "PARTIALLY_FILLED" | "FILLED"
  | "MODIFY_REQUESTED" | "MODIFIED" | "MODIFY_REFUSED" | "CANCEL_REQUESTED" | "CANCELLED" | "CANCEL_REFUSED" | "BROKER_STATE_CHANGED";
export interface LiveEvent { seq: number; at: string; type: LiveEventType; detail: Record<string, string | number | boolean | null>; prevHash: string; hash: string }
export interface LiveOrderRecord {
  id: string; userId: string; decisionId: string; approvalId: string; key: string; previewHash: string;
  /** Which kind of broker the order went to. A MOCK order is never a real order and is never shown as one. */
  adapterKind: BrokerExecutionAdapter["kind"]; adapterName: string;
  request: BrokerPlaceRequest; state: LiveOrderState; brokerOrderId: string | null; filledQuantity: number; averagePrice: number | null; events: LiveEvent[];
}
export interface LiveOrderLedger {
  byKey(userId: string, key: string): Promise<LiveOrderRecord | null>;
  get(userId: string, id: string): Promise<LiveOrderRecord | null>;
  list(userId: string | null, o?: { openOnly?: boolean }): Promise<LiveOrderRecord[]>;
  /** Creates the record with its first event. Refuses a second record with the same user and key (the idempotency key). */
  create(r: Omit<LiveOrderRecord, "id" | "events" | "state" | "brokerOrderId" | "filledQuantity" | "averagePrice">, first: { at: Date; detail: LiveEvent["detail"] }): Promise<LiveOrderRecord>;
  append(userId: string, id: string, e: { at: Date; type: LiveEventType; detail: LiveEvent["detail"]; patch?: Partial<Pick<LiveOrderRecord, "state" | "brokerOrderId" | "filledQuantity" | "averagePrice">> }): Promise<LiveOrderRecord>;
}
export const LIVE_GENESIS_HASH = "0".repeat(64);
const GENESIS = LIVE_GENESIS_HASH;
const canon = (v: unknown): string => JSON.stringify(v, (_k, x) => (x && typeof x === "object" && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : 1))) : x));
export const hashLiveEvent = (recordId: string, e: Omit<LiveEvent, "hash">): string => createHash("sha256").update(canon({ recordId, ...e })).digest("hex");
export function verifyLiveChain(r: LiveOrderRecord): { ok: boolean; brokenAt: number | null } {
  let prev = GENESIS;
  for (const e of r.events) { const { hash, ...rest } = e; if (e.prevHash !== prev || hashLiveEvent(r.id, rest) !== hash) return { ok: false, brokenAt: e.seq }; prev = hash; }
  return { ok: true, brokenAt: null };
}
const copy = (r: LiveOrderRecord): LiveOrderRecord => structuredClone(r);

export function memoryLiveLedger(): LiveOrderLedger & { raw: Map<string, LiveOrderRecord> } {
  const raw = new Map<string, LiveOrderRecord>();
  const event = (r: LiveOrderRecord, at: Date, type: LiveEventType, detail: LiveEvent["detail"]): void => {
    const prevHash = r.events.at(-1)?.hash ?? GENESIS, base = { seq: r.events.length + 1, at: at.toISOString(), type, detail, prevHash };
    r.events.push({ ...base, hash: hashLiveEvent(r.id, base) });
  };
  return {
    raw,
    byKey: async (u, k) => { const r = [...raw.values()].find((x) => x.userId === u && x.key === k); return r ? copy(r) : null; },
    get: async (u, id) => { const r = raw.get(id); return r && r.userId === u ? copy(r) : null; },
    list: async (u, o = {}) => [...raw.values()].filter((r) => (u === null || r.userId === u) && (!o.openOnly || !TERMINAL_LIVE_STATES.includes(r.state))).map(copy),
    create: async (r, first) => {
      if ([...raw.values()].some((x) => x.userId === r.userId && x.key === r.key)) throw new Error("live order key already used");
      const rec: LiveOrderRecord = { ...structuredClone(r), id: randomUUID(), events: [], state: "SUBMITTING", brokerOrderId: null, filledQuantity: 0, averagePrice: null };
      event(rec, first.at, "SUBMIT_REQUESTED", first.detail); raw.set(rec.id, rec); return copy(rec);
    },
    append: async (u, id, e) => { const r = raw.get(id); if (!r || r.userId !== u) throw new Error("no such live order"); event(r, e.at, e.type, e.detail); Object.assign(r, e.patch ?? {}); return copy(r); },
  };
}
