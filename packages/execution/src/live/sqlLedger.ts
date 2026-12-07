import { randomUUID } from "node:crypto";
import { appendLiveOrderEventRow, getLiveOrderRow, insertLiveOrderRow, listLiveOrderRows, type Db, type LiveOrderRow } from "@twins/database";
import type { BrokerPlaceRequest } from "./adapter";
import { hashLiveEvent, LIVE_GENESIS_HASH, TERMINAL_LIVE_STATES, type LiveEvent, type LiveOrderLedger, type LiveOrderRecord, type LiveOrderState } from "./ledger";

/**
 * The live order ledger on PostgreSQL (migration 0112): the same contract and the same SHA-256 event chain as `memoryLiveLedger`, persisted per trader under row-level security.
 * One instance serves ONE trader's broker connection (`connectionId`): `list(null)` (an operator's run over every user) is refused, because row-level security keeps each trader's
 * orders their own; the worker visits traders one by one instead. Every event is also written to audit_events by the store, in the same transaction.
 */
const toRecord = (r: LiveOrderRow): LiveOrderRecord => ({
  id: r.id, userId: r.userId, decisionId: r.decisionRef, approvalId: r.approvalRef, key: r.key, previewHash: r.previewHash, adapterKind: r.adapterKind, adapterName: r.adapterName,
  request: r.request as BrokerPlaceRequest, state: r.state as LiveOrderState, brokerOrderId: r.brokerOrderId, filledQuantity: r.filledQuantity, averagePrice: r.averagePrice,
  events: r.events.map((e) => ({ seq: e.seq, at: e.at, type: e.type as LiveEvent["type"], detail: e.detail, prevHash: e.prevHash, hash: e.hash })),
});
export function sqlLiveLedger(db: Pick<Db, "transaction">, connectionId: string): LiveOrderLedger {
  const get = async (userId: string, id: string): Promise<LiveOrderRecord | null> => { const r = await getLiveOrderRow(db, userId, { id }); return r && r.connectionId === connectionId ? toRecord(r) : null; };
  return {
    byKey: async (u, key) => { const r = await getLiveOrderRow(db, u, { key }); return r ? toRecord(r) : null; },
    get,
    list: async (u, o = {}) => {
      if (u === null) throw new Error("sqlLiveLedger: list(null) is not available under row-level security; visit each trader");
      return (await listLiveOrderRows(db, u, { connectionId, ...(o.openOnly ? { openOnly: true } : {}) })).map(toRecord).filter((r) => !o.openOnly || !TERMINAL_LIVE_STATES.includes(r.state));
    },
    create: async (r, first) => {
      const id = randomUUID(), base = { seq: 1, at: first.at.toISOString(), type: "SUBMIT_REQUESTED" as const, detail: first.detail, prevHash: LIVE_GENESIS_HASH };
      await insertLiveOrderRow(db, r.userId, { id, connectionId, decisionRef: r.decisionId, approvalRef: r.approvalId, key: r.key, previewHash: r.previewHash, adapterKind: r.adapterKind, adapterName: r.adapterName, request: r.request, state: "SUBMITTING" },
        { ...base, hash: hashLiveEvent(id, base) });
      const out = await get(r.userId, id); if (!out) throw new Error("live order not readable after create"); return out;
    },
    append: async (u, id, e) => {
      const cur = await get(u, id); if (!cur) throw new Error("no such live order");
      const last = cur.events.at(-1), base = { seq: cur.events.length + 1, at: e.at.toISOString(), type: e.type, detail: e.detail, prevHash: last?.hash ?? LIVE_GENESIS_HASH };
      await appendLiveOrderEventRow(db, u, id, { ...base, hash: hashLiveEvent(id, base) }, e.patch ?? {});
      const out = await get(u, id); if (!out) throw new Error("live order not readable after append"); return out;
    },
  };
}
