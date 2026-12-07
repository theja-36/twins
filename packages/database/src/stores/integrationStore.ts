import { sql } from "drizzle-orm";
import type { Db } from "../client";
import { withUser } from "../withUser";

/**
 * Persistence for the Integration Control Plane (Stage 10.1, migration 0050). Every call runs under `withUser`, so row-level security binds it to the authenticated user; no function takes an owner from anywhere else.
 * Credentials are stored ONLY as an opaque, already-encrypted envelope: this layer never sees a secret, and `listCredentialVersions` / every read except `getActiveEnvelope` omits even the ciphertext.
 */
type X = Pick<Db, "execute">;
const x = (tx: unknown): X => tx as X;
const row = (r: unknown): Record<string, unknown> => r as Record<string, unknown>;
const rowsOf = (r: unknown): Array<Record<string, unknown>> => (Array.isArray(r) ? r : ((r as { rows?: unknown[] }).rows ?? [])) as Array<Record<string, unknown>>;
const iso = (v: unknown): string | null => (v === null || v === undefined ? null : new Date(v as string).toISOString());

export const CONFIG_STATES = ["NOT_CONFIGURED", "CONFIGURED"] as const;
export const AUTH_STATES = ["NONE", "PENDING", "AUTHENTICATED", "EXPIRED", "REVOKED"] as const;
export const CONNECTIVITY_STATES = ["UNKNOWN", "CONNECTED", "FAILED"] as const;
export const INGESTION_STATES = ["NONE", "RECEIVING", "DELAYED", "STALE"] as const;
export const QUALITY_STATES = ["UNKNOWN", "OK", "DEGRADED", "INVALID"] as const;
export const ADMIN_STATES = ["ENABLED", "DISABLED"] as const;
export interface IntegrationDimensions { configState: (typeof CONFIG_STATES)[number]; authState: (typeof AUTH_STATES)[number]; connectivityState: (typeof CONNECTIVITY_STATES)[number]; ingestionState: (typeof INGESTION_STATES)[number]; qualityState: (typeof QUALITY_STATES)[number]; adminState: (typeof ADMIN_STATES)[number] }
export const EXPIRY_BASES = ["PROVIDER_REPORTED", "DOCUMENTED_DAILY_CUTOFF", /* 0116: a documented validity period counted from the day the person says the token was generated (Upstox Analytics Token: one year) or from the moment it was stored or renewed (Dhan access token: 24 hours) */ "DOCUMENTED_VALIDITY"] as const;
export type ExpiryBasis = (typeof EXPIRY_BASES)[number];
/** R4.1 (migration 0065): NON-SECRET credential metadata. `credentialFields` maps each stored secret field to its hint (the last four characters where the manifest allows it, otherwise ""). */
export interface IntegrationInstanceRow extends IntegrationDimensions { id: string; providerId: string; name: string; scope: "USER"; config: Record<string, unknown>; disconnectedAt: string | null; lastTestAt: string | null; lastTestOk: boolean | null; lastErrorCode: string | null; createdAt: string; updatedAt: string;
  credentialFields: Record<string, string>; credentialExpiresAt: string | null; credentialExpiryBasis: ExpiryBasis | null; lastVerifiedAt: string | null; lastDataAt: string | null }
const instOf = (r: Record<string, unknown>): IntegrationInstanceRow => ({
  id: r["id"] as string, providerId: r["provider_id"] as string, name: r["name"] as string, scope: "USER", config: (r["config"] ?? {}) as Record<string, unknown>,
  configState: r["config_state"] as IntegrationDimensions["configState"], authState: r["auth_state"] as IntegrationDimensions["authState"], connectivityState: r["connectivity_state"] as IntegrationDimensions["connectivityState"],
  ingestionState: r["ingestion_state"] as IntegrationDimensions["ingestionState"], qualityState: r["quality_state"] as IntegrationDimensions["qualityState"], adminState: r["admin_state"] as IntegrationDimensions["adminState"],
  disconnectedAt: iso(r["disconnected_at"]), lastTestAt: iso(r["last_test_at"]), lastTestOk: (r["last_test_ok"] ?? null) as boolean | null, lastErrorCode: (r["last_error_code"] ?? null) as string | null, createdAt: iso(r["created_at"]) as string, updatedAt: iso(r["updated_at"]) as string,
  credentialFields: (r["credential_fields"] ?? {}) as Record<string, string>, credentialExpiresAt: iso(r["credential_expires_at"]), credentialExpiryBasis: (r["credential_expiry_basis"] ?? null) as ExpiryBasis | null, lastVerifiedAt: iso(r["last_verified_at"]), lastDataAt: iso(r["last_data_at"]),
});
export interface IntegrationEventInput { kind: string; dimension?: "CONFIG" | "AUTH" | "CONNECTIVITY" | "INGESTION" | "QUALITY" | "ADMIN" | null; from?: string | null; to?: string | null; detail?: Record<string, string | number | boolean | null>; actor: string }
async function addEventTx(tx: unknown, userId: string, instanceId: string, e: IntegrationEventInput): Promise<void> {
  await x(tx).execute(sql`insert into integration_events (id, user_id, instance_id, kind, dimension, from_state, to_state, detail, actor) values (gen_random_uuid(), ${userId}::uuid, ${instanceId}::uuid, ${e.kind}, ${e.dimension ?? null}, ${e.from ?? null}, ${e.to ?? null}, ${JSON.stringify(e.detail ?? {})}::jsonb, ${e.actor})`);
}

export async function createIntegrationInstance(db: Pick<Db, "transaction">, userId: string, o: { providerId: string; name: string; config: Record<string, unknown>; configState: IntegrationDimensions["configState"] }): Promise<{ instance: IntegrationInstanceRow; created: boolean }> {
  return withUser(db, userId, async (tx) => {
    const ex = rowsOf(await x(tx).execute(sql`select * from integration_instances where user_id = ${userId}::uuid and provider_id = ${o.providerId} and name = ${o.name}`))[0];
    if (ex) return { instance: instOf(ex), created: false };
    const r = row(rowsOf(await x(tx).execute(sql`insert into integration_instances (id, user_id, provider_id, name, config, config_state) values (gen_random_uuid(), ${userId}::uuid, ${o.providerId}, ${o.name}, ${JSON.stringify(o.config)}::jsonb, ${o.configState}) returning *`))[0]);
    await addEventTx(tx, userId, r["id"] as string, { kind: "CREATED", dimension: "CONFIG", from: null, to: o.configState, detail: { reason: "user_created", evidence: "audit:INTEGRATION_CREATED" }, actor: `user:${userId.slice(0, 8)}` });
    return { instance: instOf(r), created: true };
  });
}
export async function getIntegrationInstance(db: Pick<Db, "transaction">, userId: string, id: string): Promise<IntegrationInstanceRow | null> {
  return withUser(db, userId, async (tx) => { const r = rowsOf(await x(tx).execute(sql`select * from integration_instances where id = ${id}::uuid and user_id = ${userId}::uuid`))[0]; return r ? instOf(r) : null; });
}
export async function listIntegrationInstances(db: Pick<Db, "transaction">, userId: string): Promise<IntegrationInstanceRow[]> {
  return withUser(db, userId, async (tx) => rowsOf(await x(tx).execute(sql`select * from integration_instances where user_id = ${userId}::uuid order by created_at, id limit 200`)).map(instOf));
}

/** Applies state-dimension changes (and any recorded events) to one instance in ONE transaction, with a row lock so concurrent lifecycle calls serialise. `guard` sees the locked row and may refuse by returning a reason code. */
export async function updateIntegrationInstance(db: Pick<Db, "transaction">, userId: string, id: string, o: {
  config?: Record<string, unknown>; dims?: Partial<IntegrationDimensions>; disconnected?: boolean | null; test?: { at: Date; ok: boolean; errorCode: string | null }; errorCode?: string | null; events?: IntegrationEventInput[];
  /** R4.1: undefined keeps the stored value. `credentialFields: {}` clears the hints; `expiry: null` clears a known expiry. `verifiedAt` / `dataAt` only ever move a proof time forward to the given instant. */
  credentialFields?: Record<string, string>; expiry?: { at: Date; basis: ExpiryBasis } | null; verifiedAt?: Date; dataAt?: Date;
  guard?: (current: IntegrationInstanceRow) => string | null;
}): Promise<{ ok: true; instance: IntegrationInstanceRow } | { ok: false; reason: string }> {
  return withUser(db, userId, async (tx) => {
    const cur = rowsOf(await x(tx).execute(sql`select * from integration_instances where id = ${id}::uuid and user_id = ${userId}::uuid for update`))[0];
    if (!cur) return { ok: false as const, reason: "NOT_FOUND" };
    const before = instOf(cur), refusal = o.guard ? o.guard(before) : null; if (refusal) return { ok: false as const, reason: refusal };
    const d = o.dims ?? {}, p = (v: string | undefined, c: string): string => v ?? c;
    const r = row(rowsOf(await x(tx).execute(sql`update integration_instances set
      config = ${o.config === undefined ? JSON.stringify(before.config) : JSON.stringify(o.config)}::jsonb, config_state = ${p(d.configState, before.configState)}, auth_state = ${p(d.authState, before.authState)}, connectivity_state = ${p(d.connectivityState, before.connectivityState)},
      ingestion_state = ${p(d.ingestionState, before.ingestionState)}, quality_state = ${p(d.qualityState, before.qualityState)}, admin_state = ${p(d.adminState, before.adminState)},
      disconnected_at = ${o.disconnected === undefined ? before.disconnectedAt : o.disconnected ? new Date().toISOString() : null}::timestamptz,
      last_test_at = ${o.test ? o.test.at.toISOString() : before.lastTestAt}::timestamptz, last_test_ok = ${o.test ? o.test.ok : before.lastTestOk}, last_error_code = ${o.errorCode !== undefined ? o.errorCode : o.test ? o.test.errorCode : before.lastErrorCode},
      credential_fields = ${JSON.stringify(o.credentialFields ?? before.credentialFields)}::jsonb, credential_expires_at = ${o.expiry === undefined ? before.credentialExpiresAt : o.expiry === null ? null : o.expiry.at.toISOString()}::timestamptz,
      credential_expiry_basis = ${o.expiry === undefined ? before.credentialExpiryBasis : o.expiry === null ? null : o.expiry.basis}, last_verified_at = ${o.verifiedAt ? o.verifiedAt.toISOString() : before.lastVerifiedAt}::timestamptz, last_data_at = ${o.dataAt ? o.dataAt.toISOString() : before.lastDataAt}::timestamptz
      where id = ${id}::uuid and user_id = ${userId}::uuid returning *`))[0]);
    for (const e of o.events ?? []) await addEventTx(tx, userId, id, e);
    return { ok: true as const, instance: instOf(r) };
  });
}

export interface CredentialVersionMeta { version: number; status: "ACTIVE" | "ROTATED" | "REVOKED"; keyId: string; createdAt: string; statusChangedAt: string }
/** Stores a new credential version. Idempotent per (instance, idempotencyKey): a replay returns the existing version and writes nothing. The previous ACTIVE version becomes ROTATED in the same transaction. */
export async function appendIntegrationCredential(db: Pick<Db, "transaction">, userId: string, o: { instanceId: string; envelope: (version: number) => { envelope: string; keyId: string }; idempotencyKey: string; actor: string }): Promise<{ ok: true; version: number; created: boolean; secretRef: string } | { ok: false; reason: string }> {
  return withUser(db, userId, async (tx) => {
    const inst = rowsOf(await x(tx).execute(sql`select id from integration_instances where id = ${o.instanceId}::uuid and user_id = ${userId}::uuid for update`))[0];
    if (!inst) return { ok: false as const, reason: "NOT_FOUND" };
    const prior = rowsOf(await x(tx).execute(sql`select version, secret_ref from integration_credentials where instance_id = ${o.instanceId}::uuid and idempotency_key = ${o.idempotencyKey}`))[0];
    if (prior) return { ok: true as const, version: Number(prior["version"]), created: false, secretRef: prior["secret_ref"] as string };
    const next = Number(rowsOf(await x(tx).execute(sql`select coalesce(max(version), 0) + 1 as n from integration_credentials where instance_id = ${o.instanceId}::uuid`))[0]?.["n"] ?? 1);
    const sealed = o.envelope(next), ref = `secretref:integration/${o.instanceId}/v${next}`;
    await x(tx).execute(sql`update integration_credentials set status = 'ROTATED' where instance_id = ${o.instanceId}::uuid and status = 'ACTIVE'`);
    await x(tx).execute(sql`insert into integration_credentials (id, user_id, instance_id, version, envelope, key_id, secret_ref, idempotency_key, status) values (gen_random_uuid(), ${userId}::uuid, ${o.instanceId}::uuid, ${next}, ${sealed.envelope}, ${sealed.keyId}, ${ref}, ${o.idempotencyKey}, 'ACTIVE')`);
    await addEventTx(tx, userId, o.instanceId, { kind: next === 1 ? "CREDENTIAL_ADDED" : "CREDENTIAL_ROTATED", detail: { version: next, reason: next === 1 ? "credential_stored" : "credential_replaced", evidence: ref }, actor: o.actor });
    return { ok: true as const, version: next, created: true, secretRef: ref };
  });
}
/** The ONLY read that returns ciphertext: the active envelope, for the adapter runtime to open in memory. Never exposed through an API. */
export async function getActiveIntegrationEnvelope(db: Pick<Db, "transaction">, userId: string, instanceId: string): Promise<{ version: number; envelope: string; keyId: string; secretRef: string } | null> {
  return withUser(db, userId, async (tx) => { const r = rowsOf(await x(tx).execute(sql`select version, envelope, key_id, secret_ref from integration_credentials where instance_id = ${instanceId}::uuid and user_id = ${userId}::uuid and status = 'ACTIVE'`))[0]; return r ? { version: Number(r["version"]), envelope: r["envelope"] as string, keyId: r["key_id"] as string, secretRef: r["secret_ref"] as string } : null; });
}
export async function listIntegrationCredentialVersions(db: Pick<Db, "transaction">, userId: string, instanceId: string): Promise<CredentialVersionMeta[]> {
  return withUser(db, userId, async (tx) => rowsOf(await x(tx).execute(sql`select version, status, key_id, created_at, status_changed_at from integration_credentials where instance_id = ${instanceId}::uuid and user_id = ${userId}::uuid order by version desc limit 50`)).map((r) => ({ version: Number(r["version"]), status: r["status"] as CredentialVersionMeta["status"], keyId: r["key_id"] as string, createdAt: iso(r["created_at"]) as string, statusChangedAt: iso(r["status_changed_at"]) as string })));
}
/** Revokes every non-revoked version; returns how many changed (0 on a repeat). */
export async function revokeIntegrationCredentials(db: Pick<Db, "transaction">, userId: string, instanceId: string, actor: string): Promise<number> {
  return withUser(db, userId, async (tx) => {
    const r = rowsOf(await x(tx).execute(sql`update integration_credentials set status = 'REVOKED' where instance_id = ${instanceId}::uuid and user_id = ${userId}::uuid and status <> 'REVOKED' returning version`));
    if (r.length > 0) await addEventTx(tx, userId, instanceId, { kind: "CREDENTIALS_REVOKED", detail: { versions: r.length, reason: "credentials_revoked", evidence: "audit:INTEGRATION_CREDENTIAL_REVOKE" }, actor });
    return r.length;
  });
}
/** Returns the new row's id: R4.1 lifecycle events cite it as their evidence reference. */
export async function recordIntegrationTestRun(db: Pick<Db, "transaction">, userId: string, o: { instanceId: string; ok: boolean; errorCode: string | null; latencyMs: number | null }): Promise<string> {
  return withUser(db, userId, async (tx) => rowsOf(await x(tx).execute(sql`insert into integration_test_runs (id, user_id, instance_id, ok, error_code, latency_ms) values (gen_random_uuid(), ${userId}::uuid, ${o.instanceId}::uuid, ${o.ok}, ${o.errorCode}, ${o.latencyMs}) returning id`))[0]?.["id"] as string);
}
/**
 * R4.1: validates and CONSUMES a provider sign-in state in ONE transaction under the instance row lock, so two simultaneous completions cannot both pass. The state is valid only when the latest
 * LOGIN_STARTED / LOGIN_ATTEMPTED event of the instance is a LOGIN_STARTED carrying this hash and an unexpired `expiresAt`. Consuming appends LOGIN_ATTEMPTED (history is append-only).
 */
export async function consumeIntegrationLoginState(db: Pick<Db, "transaction">, userId: string, instanceId: string, o: { stateHash: string; now: Date; actor: string }): Promise<"OK" | "NOT_FOUND" | "INVALID" | "EXPIRED"> {
  return withUser(db, userId, async (tx) => {
    const inst = rowsOf(await x(tx).execute(sql`select id from integration_instances where id = ${instanceId}::uuid and user_id = ${userId}::uuid for update`))[0];
    if (!inst) return "NOT_FOUND" as const;
    const r = rowsOf(await x(tx).execute(sql`select kind, detail from integration_events where instance_id = ${instanceId}::uuid and user_id = ${userId}::uuid and kind in ('LOGIN_STARTED', 'LOGIN_ATTEMPTED') order by created_at desc, id desc limit 1`))[0];
    const d = (r?.["detail"] ?? {}) as Record<string, unknown>;
    if (!r || r["kind"] !== "LOGIN_STARTED" || d["stateHash"] !== o.stateHash) return "INVALID" as const;
    const exp = typeof d["expiresAt"] === "string" ? Date.parse(d["expiresAt"]) : NaN;
    await addEventTx(tx, userId, instanceId, { kind: "LOGIN_ATTEMPTED", dimension: "AUTH", detail: { stateHash: o.stateHash, reason: "sign_in_code_received", evidence: "audit:INTEGRATION_LOGIN_COMPLETE" }, actor: o.actor }); // consumed whether or not it was still in time
    return Number.isFinite(exp) && exp > o.now.getTime() ? ("OK" as const) : ("EXPIRED" as const);
  });
}
export async function listIntegrationTestRuns(db: Pick<Db, "transaction">, userId: string, instanceId: string, limit = 20): Promise<Array<{ at: string; ok: boolean; errorCode: string | null; latencyMs: number | null }>> {
  return withUser(db, userId, async (tx) => rowsOf(await x(tx).execute(sql`select ok, error_code, latency_ms, created_at from integration_test_runs where instance_id = ${instanceId}::uuid and user_id = ${userId}::uuid order by created_at desc limit ${limit}`)).map((r) => ({ at: iso(r["created_at"]) as string, ok: r["ok"] as boolean, errorCode: (r["error_code"] ?? null) as string | null, latencyMs: r["latency_ms"] === null ? null : Number(r["latency_ms"]) })));
}
export async function addIntegrationEvent(db: Pick<Db, "transaction">, userId: string, instanceId: string, e: IntegrationEventInput): Promise<void> { await withUser(db, userId, (tx) => addEventTx(tx, userId, instanceId, e)); }
export async function listIntegrationEvents(db: Pick<Db, "transaction">, userId: string, instanceId: string, limit = 50): Promise<Array<{ at: string; kind: string; dimension: string | null; from: string | null; to: string | null; detail: Record<string, unknown>; actor: string }>> {
  return withUser(db, userId, async (tx) => rowsOf(await x(tx).execute(sql`select kind, dimension, from_state, to_state, detail, actor, created_at from integration_events where instance_id = ${instanceId}::uuid and user_id = ${userId}::uuid order by created_at desc, id limit ${limit}`)).map((r) => ({ at: iso(r["created_at"]) as string, kind: r["kind"] as string, dimension: (r["dimension"] ?? null) as string | null, from: (r["from_state"] ?? null) as string | null, to: (r["to_state"] ?? null) as string | null, detail: (r["detail"] ?? {}) as Record<string, unknown>, actor: r["actor"] as string })));
}
/**
 * The newest event of each given kind for one of the caller's own connections (at most one row per kind). Used to say when a credential was last renewed by TWINS and whether the latest try
 * failed, without paging through a busy connection's history. Never a credential: events carry codes and references only.
 */
export async function latestIntegrationEvents(db: Pick<Db, "transaction">, userId: string, instanceId: string, kinds: readonly string[]): Promise<Array<{ at: string; kind: string; detail: Record<string, unknown> }>> {
  if (kinds.length === 0 || kinds.length > 8 || kinds.some((k) => !/^[A-Z_]{3,40}$/.test(k))) throw new Error("invalid event kinds");
  return withUser(db, userId, async (tx) => rowsOf(await x(tx).execute(sql`select distinct on (kind) kind, detail, created_at from integration_events where instance_id = ${instanceId}::uuid and user_id = ${userId}::uuid and kind in (${sql.join(kinds.map((k) => sql`${k}`), sql`, `)}) order by kind, created_at desc, id desc`)).map((r) => ({ at: iso(r["created_at"]) as string, kind: r["kind"] as string, detail: (r["detail"] ?? {}) as Record<string, unknown> })));
}

/**
 * 0116 (7 Dec 2026): the market feed owner's choice of read-only market-data source: KITE, UPSTOX (the Analytics Token) or DHAN (the Data API). Append-only; the newest row is the choice and
 * NO row means KITE (the behaviour before 0116). Row-level security binds both calls to the authenticated user: nobody can read or set another person's choice.
 */
export const MARKET_DATA_SOURCES = ["KITE", "UPSTOX", "DHAN"] as const;
export type MarketDataSource = (typeof MARKET_DATA_SOURCES)[number];
export interface MarketDataSourceChoice { source: MarketDataSource; chosenAt: string | null; actor: string | null }
const choiceOf = (r: Record<string, unknown> | undefined): MarketDataSourceChoice => (r && (r["source"] === "KITE" || r["source"] === "UPSTOX" || r["source"] === "DHAN") ? { source: r["source"], chosenAt: iso(r["created_at"]), actor: typeof r["actor"] === "string" ? r["actor"] : null } : { source: "KITE", chosenAt: null, actor: null });
export async function getMarketDataSourceChoice(db: Pick<Db, "transaction">, userId: string): Promise<MarketDataSourceChoice> {
  return withUser(db, userId, async (tx) => choiceOf(rowsOf(await x(tx).execute(sql`select source, actor, created_at from market_data_source_choices where user_id = ${userId}::uuid order by created_at desc, id desc limit 1`))[0]));
}
export async function recordMarketDataSourceChoice(db: Pick<Db, "transaction">, userId: string, source: MarketDataSource, actor: string): Promise<MarketDataSourceChoice> {
  if (!MARKET_DATA_SOURCES.includes(source)) throw new Error("invalid market data source");
  return withUser(db, userId, async (tx) => choiceOf(rowsOf(await x(tx).execute(sql`insert into market_data_source_choices (id, user_id, source, actor) values (gen_random_uuid(), ${userId}::uuid, ${source}, ${actor}) returning source, actor, created_at`))[0]));
}
