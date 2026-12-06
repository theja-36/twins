/**
 * Per-trader broker connections, encrypted broker secrets, broker sign-in states, live risk settings, live order tickets and the persisted live order ledger
 * (migrations 0109-0113; owner decision 5 Dec 2026: each trader connects their own broker and chooses Paper or Live).
 * Every function runs inside `withUser` (row-level security: a trader's own rows only). Secrets are stored and read ONLY as envelopes sealed by the caller's cipher;
 * no function here returns an envelope except `readBrokerSecrets`, which the server-side vault uses and no route exposes. Audit rows carry no secret.
 */
import { sql } from "drizzle-orm";
import type { Db } from "../client";
import { withUser, type UserTx } from "../withUser";

type Dbt = Pick<Db, "transaction">;
const rowsOf = (r: unknown): Array<Record<string, unknown>> => (Array.isArray(r) ? r : ((r as { rows?: unknown[] }).rows ?? [])) as Array<Record<string, unknown>>;
const iso = (v: unknown): string | null => (v === null || v === undefined ? null : new Date(v as string).toISOString());
const isoReq = (v: unknown): string => new Date(v as string).toISOString();
const numOrNull = (v: unknown): number | null => (v === null || v === undefined ? null : Number(v));
const ex = async (tx: UserTx, q: unknown): Promise<Array<Record<string, unknown>>> => rowsOf(await tx.execute(q));
export class BrokerStoreError extends Error { constructor(readonly code: "NOT_FOUND" | "CONCURRENT_CHANGE" | "ALREADY_CONNECTED" | "STATE_INVALID", m: string) { super(m); this.name = "BrokerStoreError"; } }

export type BrokerIdName = "kite" | "upstox" | "dhan" | "angelone" | "groww";
export type BrokerConnectionStatus = "PENDING" | "CONNECTED" | "VERIFIED" | "EXPIRED" | "ERROR" | "DISCONNECTED";
export interface BrokerConnectionRow {
  id: string; userId: string; broker: BrokerIdName; label: string; status: BrokerConnectionStatus; accountRef: string | null; sessionExpiresAt: string | null; verifiedAt: string | null;
  lastErrorCode: string | null; createdAt: string; updatedAt: string; disconnectedAt: string | null; hasAppCredentials: boolean; hasSession: boolean;
}
const connOf = (r: Record<string, unknown>): BrokerConnectionRow => ({
  id: String(r["id"]), userId: String(r["user_id"]), broker: r["broker"] as BrokerIdName, label: String(r["label"]), status: r["status"] as BrokerConnectionStatus, accountRef: (r["account_ref"] as string | null) ?? null,
  sessionExpiresAt: iso(r["session_expires_at"]), verifiedAt: iso(r["verified_at"]), lastErrorCode: (r["last_error_code"] as string | null) ?? null, createdAt: isoReq(r["created_at"]), updatedAt: isoReq(r["updated_at"]),
  disconnectedAt: iso(r["disconnected_at"]), hasAppCredentials: r["has_app"] === true, hasSession: r["has_session"] === true,
});
const CONN_COLS = sql`c.id, c.user_id, c.broker, c.label, c.status, c.account_ref, c.session_expires_at, c.verified_at, c.last_error_code, c.created_at, c.updated_at, c.disconnected_at,
  (s.app_envelope is not null) as has_app, (s.session_envelope is not null) as has_session`;

async function audit(tx: UserTx, userId: string, type: string, entityType: string, entityId: string, meta: Record<string, unknown>): Promise<void> {
  await tx.execute(sql`insert into audit_events (id, event_type, entity_type, entity_id, actor_type, actor_id, metadata) values (gen_random_uuid(), ${type}, ${entityType}, ${entityId}::uuid, 'user', ${userId}, ${JSON.stringify(meta)}::jsonb)`);
}
/** Records one live-trading audit event for the trader (no secret, ever). */
export async function recordLiveAudit(db: Dbt, userId: string, type: string, entityType: string, entityId: string, meta: Record<string, unknown>): Promise<void> {
  await withUser(db, userId, (tx) => audit(tx, userId, type, entityType, entityId, meta));
}

export async function listBrokerConnections(db: Dbt, userId: string, o: { includeDisconnected?: boolean } = {}): Promise<BrokerConnectionRow[]> {
  return withUser(db, userId, async (tx) => (await ex(tx, sql`select ${CONN_COLS} from trader_broker_connections c left join trader_broker_secrets s on s.connection_id = c.id
    where c.user_id = ${userId}::uuid and (${o.includeDisconnected === true} or c.status <> 'DISCONNECTED') order by c.created_at desc limit 50`)).map(connOf));
}
export async function getBrokerConnection(db: Dbt, userId: string, id: string): Promise<BrokerConnectionRow | null> {
  return withUser(db, userId, async (tx) => { const r = (await ex(tx, sql`select ${CONN_COLS} from trader_broker_connections c left join trader_broker_secrets s on s.connection_id = c.id where c.user_id = ${userId}::uuid and c.id = ${id}::uuid`))[0]; return r ? connOf(r) : null; });
}
export async function createBrokerConnection(db: Dbt, userId: string, o: { broker: BrokerIdName; label: string }): Promise<BrokerConnectionRow> {
  return withUser(db, userId, async (tx) => {
    const dup = await ex(tx, sql`select 1 from trader_broker_connections where user_id = ${userId}::uuid and broker = ${o.broker} and status <> 'DISCONNECTED'`);
    if (dup.length) throw new BrokerStoreError("ALREADY_CONNECTED", "a connection to this broker already exists: disconnect it first");
    const c = (await ex(tx, sql`insert into trader_broker_connections (user_id, broker, label) values (${userId}::uuid, ${o.broker}, ${o.label}) returning id`))[0] as Record<string, unknown>;
    await tx.execute(sql`insert into trader_broker_secrets (connection_id, user_id, broker) values (${c["id"] as string}::uuid, ${userId}::uuid, ${o.broker})`);
    await audit(tx, userId, "broker.connection_created", "trader_broker_connection", String(c["id"]), { broker: o.broker });
    return connOf((await ex(tx, sql`select ${CONN_COLS} from trader_broker_connections c left join trader_broker_secrets s on s.connection_id = c.id where c.id = ${c["id"] as string}::uuid`))[0] as Record<string, unknown>);
  });
}
export interface ConnectionPatch { status?: BrokerConnectionStatus; accountRef?: string | null; sessionExpiresAt?: Date | null; verifiedAt?: Date | null; lastErrorCode?: string | null }
export async function updateBrokerConnection(db: Dbt, userId: string, id: string, p: ConnectionPatch, auditType: string, meta: Record<string, unknown> = {}): Promise<BrokerConnectionRow> {
  return withUser(db, userId, async (tx) => {
    const cur = (await ex(tx, sql`select status from trader_broker_connections where id = ${id}::uuid and user_id = ${userId}::uuid for update`))[0];
    if (!cur) throw new BrokerStoreError("NOT_FOUND", "no such connection");
    if (cur["status"] === "DISCONNECTED") throw new BrokerStoreError("STATE_INVALID", "the connection is disconnected");
    await tx.execute(sql`update trader_broker_connections set
      status = coalesce(${p.status ?? null}, status),
      account_ref = case when ${p.accountRef !== undefined} then ${p.accountRef ?? null} else account_ref end,
      session_expires_at = case when ${p.sessionExpiresAt !== undefined} then ${p.sessionExpiresAt ? p.sessionExpiresAt.toISOString() : null}::timestamptz else session_expires_at end,
      verified_at = case when ${p.verifiedAt !== undefined} then ${p.verifiedAt ? p.verifiedAt.toISOString() : null}::timestamptz else verified_at end,
      last_error_code = case when ${p.lastErrorCode !== undefined} then ${p.lastErrorCode ?? null} else last_error_code end,
      updated_at = now() where id = ${id}::uuid`);
    await audit(tx, userId, auditType, "trader_broker_connection", id, { ...meta, status: p.status ?? cur["status"] });
    return connOf((await ex(tx, sql`select ${CONN_COLS} from trader_broker_connections c left join trader_broker_secrets s on s.connection_id = c.id where c.id = ${id}::uuid`))[0] as Record<string, unknown>);
  });
}
export type SecretKind = "APP" | "SESSION";
/** Seals and stores one secret as the next version. `seal(version)` is the caller's cipher (the AAD binds the version). Never logs or returns the secret. */
export async function storeBrokerSecret(db: Dbt, userId: string, id: string, kind: SecretKind, seal: (version: number) => { envelope: string; keyId: string }): Promise<number> {
  return withUser(db, userId, async (tx) => {
    const cur = (await ex(tx, sql`select s.app_version, s.session_version, c.status, c.broker from trader_broker_secrets s join trader_broker_connections c on c.id = s.connection_id where s.connection_id = ${id}::uuid and s.user_id = ${userId}::uuid for update`))[0];
    if (!cur) throw new BrokerStoreError("NOT_FOUND", "no such connection");
    if (cur["status"] === "DISCONNECTED") throw new BrokerStoreError("STATE_INVALID", "the connection is disconnected");
    const v = Number(kind === "APP" ? cur["app_version"] : cur["session_version"]) + 1, sealed = seal(v);
    if (kind === "APP") await tx.execute(sql`update trader_broker_secrets set app_version = ${v}, app_envelope = ${sealed.envelope}, key_id = ${sealed.keyId}, updated_at = now() where connection_id = ${id}::uuid`);
    else await tx.execute(sql`update trader_broker_secrets set session_version = ${v}, session_envelope = ${sealed.envelope}, key_id = ${sealed.keyId}, updated_at = now() where connection_id = ${id}::uuid`);
    await audit(tx, userId, kind === "APP" ? "broker.app_credentials_stored" : "broker.session_stored", "trader_broker_connection", id, { broker: cur["broker"], version: v });
    return v;
  });
}
export interface BrokerSecretsRow { connectionId: string; broker: BrokerIdName; appVersion: number; appEnvelope: string | null; sessionVersion: number; sessionEnvelope: string | null }
/** SERVER-SIDE ONLY (the vault): the envelopes of one connection. Never sent to a browser. */
export async function readBrokerSecrets(db: Dbt, userId: string, id: string): Promise<BrokerSecretsRow | null> {
  return withUser(db, userId, async (tx) => {
    const r = (await ex(tx, sql`select connection_id, broker, app_version, app_envelope, session_version, session_envelope from trader_broker_secrets where connection_id = ${id}::uuid and user_id = ${userId}::uuid`))[0];
    return r ? { connectionId: String(r["connection_id"]), broker: r["broker"] as BrokerIdName, appVersion: Number(r["app_version"]), appEnvelope: (r["app_envelope"] as string | null) ?? null, sessionVersion: Number(r["session_version"]), sessionEnvelope: (r["session_envelope"] as string | null) ?? null } : null;
  });
}
/** Ends the broker session only (sign-in again later); the app credentials stay. */
export async function clearBrokerSession(db: Dbt, userId: string, id: string, status: "EXPIRED" | "ERROR", code: string | null): Promise<void> {
  await withUser(db, userId, async (tx) => {
    await tx.execute(sql`update trader_broker_secrets set session_envelope = null, updated_at = now() where connection_id = ${id}::uuid and user_id = ${userId}::uuid`);
    await tx.execute(sql`update trader_broker_connections set status = ${status}, session_expires_at = null, last_error_code = ${code}, updated_at = now() where id = ${id}::uuid and user_id = ${userId}::uuid and status <> 'DISCONNECTED'`);
    await audit(tx, userId, "broker.session_cleared", "trader_broker_connection", id, { status, code });
  });
}
/** Disconnects: the status becomes DISCONNECTED and BOTH envelopes are ERASED (set to NULL). The row and its audit history stay. */
export async function disconnectBrokerConnection(db: Dbt, userId: string, id: string): Promise<boolean> {
  return withUser(db, userId, async (tx) => {
    const r = await ex(tx, sql`update trader_broker_connections set status = 'DISCONNECTED', disconnected_at = now(), session_expires_at = null, updated_at = now() where id = ${id}::uuid and user_id = ${userId}::uuid and status <> 'DISCONNECTED' returning broker`);
    if (!r.length) return false;
    await tx.execute(sql`update trader_broker_secrets set app_envelope = null, session_envelope = null, key_id = null, updated_at = now() where connection_id = ${id}::uuid`);
    await audit(tx, userId, "broker.disconnected", "trader_broker_connection", id, { broker: r[0]?.["broker"] ?? null, secretsErased: true });
    return true;
  });
}
export async function createOAuthState(db: Dbt, userId: string, connectionId: string, stateSha256: string, ttlSeconds: number): Promise<void> {
  await withUser(db, userId, async (tx) => {
    await tx.execute(sql`insert into trader_broker_oauth_states (user_id, connection_id, state_sha256, expires_at) values (${userId}::uuid, ${connectionId}::uuid, ${stateSha256}, now() + make_interval(secs => ${Math.min(Math.max(ttlSeconds, 60), 900)}))`);
    await audit(tx, userId, "broker.sign_in_started", "trader_broker_connection", connectionId, {});
  });
}
/** Uses a sign-in state once: returns its connection when it is the trader's, unexpired and unused; null otherwise. */
export async function consumeOAuthState(db: Dbt, userId: string, stateSha256: string): Promise<string | null> {
  return withUser(db, userId, async (tx) => {
    const r = (await ex(tx, sql`update trader_broker_oauth_states set used_at = now() where state_sha256 = ${stateSha256} and user_id = ${userId}::uuid and used_at is null and expires_at > now() returning connection_id`))[0];
    return r ? String(r["connection_id"]) : null;
  });
}

// ── trading mode (0107 + 0110) ───────────────────────────────────────────────────────────────────────────────────────────────────────
export interface ModeSelectionRow { id: string; version: number; requestedMode: "PAPER" | "LIVE"; brokerConnectionId: string | null; createdAt: string }
const modeOf = (r: Record<string, unknown>): ModeSelectionRow => ({ id: String(r["id"]), version: Number(r["version"]), requestedMode: r["requested_mode"] === "LIVE" ? "LIVE" : "PAPER", brokerConnectionId: (r["broker_connection_id"] as string | null) ?? null, createdAt: isoReq(r["created_at"]) });
export async function latestModeSelection(db: Dbt, userId: string): Promise<ModeSelectionRow | null> {
  return withUser(db, userId, async (tx) => { const r = (await ex(tx, sql`select id, version, requested_mode, broker_connection_id, created_at from trader_trading_mode_selections where user_id = ${userId}::uuid order by version desc limit 1`))[0]; return r ? modeOf(r) : null; });
}
/** Appends the trader's mode selection as the next version against the version they saw. LIVE needs the connection and the typed confirmation (the table refuses LIVE without them). */
export async function appendModeSelection(db: Dbt, userId: string, o: { mode: "PAPER" | "LIVE"; expectedLatest: number; brokerConnectionId: string | null; confirmation: string | null; effectiveMode: "PAPER" | "LIVE"; unmet: readonly string[] }): Promise<ModeSelectionRow> {
  return withUser(db, userId, async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${"trader_trading_mode_selections:" + userId}, 0))`);
    const cur = Number((await ex(tx, sql`select coalesce(max(version), 0) as v from trader_trading_mode_selections where user_id = ${userId}::uuid`))[0]?.["v"] ?? 0);
    if (cur !== o.expectedLatest) throw new BrokerStoreError("CONCURRENT_CHANGE", `your selection is at version ${cur}, not ${o.expectedLatest}`);
    const row = (await ex(tx, sql`insert into trader_trading_mode_selections (user_id, version, requested_mode, broker_connection_id, confirmation) values (${userId}::uuid, ${cur + 1}, ${o.mode}, ${o.brokerConnectionId}::uuid, ${o.confirmation}) returning id, version, requested_mode, broker_connection_id, created_at`))[0] as Record<string, unknown>;
    await audit(tx, userId, "trading_mode.selected", "trader_trading_mode_selection", String(row["id"]), { version: cur + 1, requestedMode: o.mode, effectiveMode: o.effectiveMode, outcome: "RECORDED", unmet: o.unmet.slice(0, 20), brokerConnectionId: o.brokerConnectionId });
    return modeOf(row);
  });
}

// ── live risk settings (0111) ───────────────────────────────────────────────────────────────────────────────────────────────────────
export interface LiveRiskSettingsRow { version: number; dailyLossLimit: number; maxOrderValue: number; maxOpenPositions: number; marketOrdersAllowed: boolean; liveAutoExecute: boolean; defaultLots: number; createdAt: string }
const riskOf = (r: Record<string, unknown>): LiveRiskSettingsRow => ({ version: Number(r["version"]), dailyLossLimit: Number(r["daily_loss_limit"]), maxOrderValue: Number(r["max_order_value"]), maxOpenPositions: Number(r["max_open_positions"]),
  marketOrdersAllowed: r["market_orders_allowed"] === true, liveAutoExecute: r["live_auto_execute"] === true, defaultLots: Number(r["default_lots"]), createdAt: isoReq(r["created_at"]) });
export async function latestLiveRiskSettings(db: Dbt, userId: string): Promise<LiveRiskSettingsRow | null> {
  return withUser(db, userId, async (tx) => { const r = (await ex(tx, sql`select * from trader_live_risk_settings where user_id = ${userId}::uuid order by version desc limit 1`))[0]; return r ? riskOf(r) : null; });
}
export async function appendLiveRiskSettings(db: Dbt, userId: string, o: Omit<LiveRiskSettingsRow, "version" | "createdAt"> & { expectedLatest: number }): Promise<LiveRiskSettingsRow> {
  return withUser(db, userId, async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${"trader_live_risk_settings:" + userId}, 0))`);
    const cur = Number((await ex(tx, sql`select coalesce(max(version), 0) as v from trader_live_risk_settings where user_id = ${userId}::uuid`))[0]?.["v"] ?? 0);
    if (cur !== o.expectedLatest) throw new BrokerStoreError("CONCURRENT_CHANGE", `your live limits are at version ${cur}, not ${o.expectedLatest}`);
    const row = (await ex(tx, sql`insert into trader_live_risk_settings (user_id, version, daily_loss_limit, max_order_value, max_open_positions, market_orders_allowed, live_auto_execute, default_lots)
      values (${userId}::uuid, ${cur + 1}, ${o.dailyLossLimit}, ${o.maxOrderValue}, ${o.maxOpenPositions}, ${o.marketOrdersAllowed}, ${o.liveAutoExecute}, ${o.defaultLots}) returning *`))[0] as Record<string, unknown>;
    await audit(tx, userId, "live.limits_set", "trader_live_risk_settings", String(row["id"]), { version: cur + 1, dailyLossLimit: o.dailyLossLimit, maxOrderValue: o.maxOrderValue, maxOpenPositions: o.maxOpenPositions, marketOrdersAllowed: o.marketOrdersAllowed, liveAutoExecute: o.liveAutoExecute, defaultLots: o.defaultLots });
    return riskOf(row);
  });
}

// ── live order tickets (0112) ───────────────────────────────────────────────────────────────────────────────────────────────────────
export interface LiveTicketRow { id: string; userId: string; connectionId: string; decisionId: string | null; approvalRef: string; origin: "TRADER" | "AUTO"; terms: unknown; termsSha256: string; preview: unknown; state: "PREVIEWED" | "SUBMITTED" | "EXPIRED" | "REFUSED"; liveOrderId: string | null; createdAt: string; expiresAt: string }
const ticketOf = (r: Record<string, unknown>): LiveTicketRow => ({ id: String(r["id"]), userId: String(r["user_id"]), connectionId: String(r["connection_id"]), decisionId: (r["decision_id"] as string | null) ?? null, approvalRef: String(r["approval_ref"]), origin: r["origin"] as "TRADER" | "AUTO",
  terms: r["terms"], termsSha256: String(r["terms_sha256"]), preview: r["preview"], state: r["state"] as LiveTicketRow["state"], liveOrderId: (r["live_order_id"] as string | null) ?? null, createdAt: isoReq(r["created_at"]), expiresAt: isoReq(r["expires_at"]) });
export async function createLiveTicket(db: Dbt, userId: string, o: { connectionId: string; decisionId: string | null; approvalRef: string; origin: "TRADER" | "AUTO"; terms: unknown; termsSha256: string; preview: unknown; ttlSeconds: number }): Promise<LiveTicketRow> {
  return withUser(db, userId, async (tx) => {
    const r = (await ex(tx, sql`insert into live_order_tickets (user_id, connection_id, decision_id, approval_ref, origin, terms, terms_sha256, preview, expires_at)
      values (${userId}::uuid, ${o.connectionId}::uuid, ${o.decisionId}::uuid, ${o.approvalRef}, ${o.origin}, ${JSON.stringify(o.terms)}::jsonb, ${o.termsSha256}, ${JSON.stringify(o.preview)}::jsonb, now() + make_interval(secs => ${Math.min(Math.max(o.ttlSeconds, 10), 600)})) returning *`))[0] as Record<string, unknown>;
    await audit(tx, userId, "live.order_previewed", "live_order_ticket", String(r["id"]), { origin: o.origin, termsSha256: o.termsSha256, decisionId: o.decisionId });
    return ticketOf(r);
  });
}
export async function getLiveTicket(db: Dbt, userId: string, id: string): Promise<LiveTicketRow | null> {
  return withUser(db, userId, async (tx) => { const r = (await ex(tx, sql`select * from live_order_tickets where id = ${id}::uuid and user_id = ${userId}::uuid`))[0]; return r ? ticketOf(r) : null; });
}
/** Moves a PREVIEWED ticket to its final state once (a second decision on the same ticket is refused). Returns false when the ticket was no longer PREVIEWED. */
export async function decideLiveTicket(db: Dbt, userId: string, id: string, state: "SUBMITTED" | "EXPIRED" | "REFUSED", liveOrderId: string | null, meta: Record<string, unknown> = {}): Promise<boolean> {
  return withUser(db, userId, async (tx) => {
    const r = await ex(tx, sql`update live_order_tickets set state = ${state}, live_order_id = ${liveOrderId}::uuid, decided_at = now() where id = ${id}::uuid and user_id = ${userId}::uuid and state = 'PREVIEWED' returning id`);
    if (r.length) await audit(tx, userId, `live.ticket_${state.toLowerCase()}`, "live_order_ticket", id, { ...meta, liveOrderId });
    return r.length > 0;
  });
}
export async function listLiveTickets(db: Dbt, userId: string, limit = 50): Promise<LiveTicketRow[]> {
  return withUser(db, userId, async (tx) => (await ex(tx, sql`select * from live_order_tickets where user_id = ${userId}::uuid order by created_at desc limit ${Math.min(Math.max(limit, 1), 200)}`)).map(ticketOf));
}

// ── the persisted live order ledger (0112) ───────────────────────────────────────────────────────────────────────────────────────────
export interface LiveOrderEventRow { seq: number; at: string; type: string; detail: Record<string, string | number | boolean | null>; prevHash: string; hash: string }
export interface LiveOrderRow {
  id: string; userId: string; connectionId: string; decisionRef: string; approvalRef: string; key: string; previewHash: string; adapterKind: "MOCK" | "BROKER"; adapterName: string; request: unknown;
  state: string; brokerOrderId: string | null; filledQuantity: number; averagePrice: number | null; createdAt: string; updatedAt: string; events: LiveOrderEventRow[];
}
const orderOf = (r: Record<string, unknown>, events: LiveOrderEventRow[]): LiveOrderRow => ({ id: String(r["id"]), userId: String(r["user_id"]), connectionId: String(r["connection_id"]), decisionRef: String(r["decision_ref"]), approvalRef: String(r["approval_ref"]),
  key: String(r["order_key"]), previewHash: String(r["preview_sha256"]), adapterKind: r["adapter_kind"] as "MOCK" | "BROKER", adapterName: String(r["adapter_name"]), request: r["request"], state: String(r["state"]),
  brokerOrderId: (r["broker_order_id"] as string | null) ?? null, filledQuantity: Number(r["filled_quantity"]), averagePrice: numOrNull(r["average_price"]), createdAt: isoReq(r["created_at"]), updatedAt: isoReq(r["updated_at"]), events });
const eventOf = (r: Record<string, unknown>): LiveOrderEventRow => ({ seq: Number(r["seq"]), at: isoReq(r["at"]), type: String(r["event_type"]), detail: r["detail"] as LiveOrderEventRow["detail"], prevHash: String(r["prev_hash"]), hash: String(r["hash"]) });
async function eventsFor(tx: UserTx, ids: string[]): Promise<Map<string, LiveOrderEventRow[]>> {
  const m = new Map<string, LiveOrderEventRow[]>(); if (!ids.length) return m;
  const rows = await ex(tx, sql`select live_order_id, seq, at, event_type, detail, prev_hash, hash from live_order_events where live_order_id in (${sql.join(ids.map((i) => sql`${i}::uuid`), sql`, `)}) order by live_order_id, seq`);
  for (const r of rows) { const k = String(r["live_order_id"]); const l = m.get(k) ?? []; l.push(eventOf(r)); m.set(k, l); }
  return m;
}
const OPEN_STATES = sql`('SUBMITTING', 'UNKNOWN', 'OPEN', 'PARTIALLY_FILLED')`;
export async function listLiveOrderRows(db: Dbt, userId: string, o: { openOnly?: boolean; connectionId?: string; limit?: number } = {}): Promise<LiveOrderRow[]> {
  return withUser(db, userId, async (tx) => {
    const rows = await ex(tx, sql`select * from live_orders where user_id = ${userId}::uuid ${o.openOnly ? sql`and state in ${OPEN_STATES}` : sql``} ${o.connectionId ? sql`and connection_id = ${o.connectionId}::uuid` : sql``} order by created_at desc limit ${Math.min(Math.max(o.limit ?? 500, 1), 2000)}`);
    const ev = await eventsFor(tx, rows.map((r) => String(r["id"])));
    return rows.map((r) => orderOf(r, ev.get(String(r["id"])) ?? []));
  });
}
export async function getLiveOrderRow(db: Dbt, userId: string, by: { id: string } | { key: string }): Promise<LiveOrderRow | null> {
  return withUser(db, userId, async (tx) => {
    const r = (await ex(tx, "id" in by ? sql`select * from live_orders where user_id = ${userId}::uuid and id = ${by.id}::uuid` : sql`select * from live_orders where user_id = ${userId}::uuid and order_key = ${by.key}`))[0];
    if (!r) return null;
    return orderOf(r, (await eventsFor(tx, [String(r["id"])])).get(String(r["id"])) ?? []);
  });
}
/** Creates the order with its first event in one transaction; a second order with the same key for the trader is refused by the unique constraint. */
export async function insertLiveOrderRow(db: Dbt, userId: string, o: { id: string; connectionId: string; decisionRef: string; approvalRef: string; key: string; previewHash: string; adapterKind: "MOCK" | "BROKER"; adapterName: string; request: unknown; state: string },
  first: LiveOrderEventRow): Promise<void> {
  await withUser(db, userId, async (tx) => {
    await tx.execute(sql`insert into live_orders (id, user_id, connection_id, decision_ref, approval_ref, order_key, preview_sha256, adapter_kind, adapter_name, request, state)
      values (${o.id}::uuid, ${userId}::uuid, ${o.connectionId}::uuid, ${o.decisionRef}, ${o.approvalRef}, ${o.key}, ${o.previewHash}, ${o.adapterKind}, ${o.adapterName}, ${JSON.stringify(o.request)}::jsonb, ${o.state})`);
    await tx.execute(sql`insert into live_order_events (live_order_id, user_id, seq, at, event_type, detail, prev_hash, hash) values (${o.id}::uuid, ${userId}::uuid, ${first.seq}, ${first.at}::timestamptz, ${first.type}, ${JSON.stringify(first.detail)}::jsonb, ${first.prevHash}, ${first.hash})`);
    await audit(tx, userId, "live.order_submit_requested", "live_order", o.id, { key: o.key, adapter: o.adapterName, kind: o.adapterKind });
  });
}
/** Appends one event (its seq must be the next) and applies the state patch in the same transaction. Every event is audit-logged. */
export async function appendLiveOrderEventRow(db: Dbt, userId: string, id: string, e: LiveOrderEventRow, patch: { state?: string; brokerOrderId?: string | null; filledQuantity?: number; averagePrice?: number | null }): Promise<void> {
  await withUser(db, userId, async (tx) => {
    const cur = (await ex(tx, sql`select coalesce(max(seq), 0) as s, (select hash from live_order_events where live_order_id = ${id}::uuid order by seq desc limit 1) as h from live_order_events where live_order_id = ${id}::uuid`))[0];
    if (Number(cur?.["s"] ?? 0) + 1 !== e.seq || (cur?.["h"] ?? null) !== (e.seq === 1 ? null : e.prevHash)) throw new BrokerStoreError("CONCURRENT_CHANGE", "the live order changed since it was read");
    await tx.execute(sql`insert into live_order_events (live_order_id, user_id, seq, at, event_type, detail, prev_hash, hash) values (${id}::uuid, ${userId}::uuid, ${e.seq}, ${e.at}::timestamptz, ${e.type}, ${JSON.stringify(e.detail)}::jsonb, ${e.prevHash}, ${e.hash})`);
    await tx.execute(sql`update live_orders set state = coalesce(${patch.state ?? null}, state),
      broker_order_id = case when ${patch.brokerOrderId !== undefined} then ${patch.brokerOrderId ?? null} else broker_order_id end,
      filled_quantity = coalesce(${patch.filledQuantity ?? null}::integer, filled_quantity),
      average_price = case when ${patch.averagePrice !== undefined} then ${patch.averagePrice ?? null}::numeric else average_price end,
      updated_at = now() where id = ${id}::uuid and user_id = ${userId}::uuid`);
    await audit(tx, userId, `live.order_${e.type.toLowerCase()}`, "live_order", id, { seq: e.seq, ...e.detail });
  });
}
/** The traders the worker must visit (0113 door): a live order not yet final, or a latest selection of LIVE. User ids only. */
export async function listLiveTraderUsers(db: Pick<Db, "execute">, limit = 1000): Promise<string[]> {
  return rowsOf(await db.execute(sql`select l_user_id from twins_live_trader_users(${limit})`)).map((r) => String(r["l_user_id"]));
}
