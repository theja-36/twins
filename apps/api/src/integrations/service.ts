import type { OwnerFeedSource } from "./ownerFeed.js";
import { kiteSignInTarget, type KiteSignInTarget } from "./kiteSession.js";
import type { OwnerOptionSource } from "./ownerOptionFeed.js";
import { createHash, createHmac, randomBytes } from "node:crypto";
import { sql } from "drizzle-orm";
import { PlatformError } from "@twins/types";
import { CANONICAL_INDICES, canonicalIndex, reconcileObservations, type CanonicalObservation } from "@twins/shared";
import { pickDhanConnection, pickUpstoxConnection } from "./marketDataSource.js";
import { getMarketDataSourceChoice, latestIntegrationEvents, recordMarketDataSourceChoice, type MarketDataSourceChoice, addIntegrationEvent, appendIntegrationCredential, consumeIntegrationLoginState, listMarketDataChecks, providerReadinessFacts, recordMarketDataCheck, type MarketCheckVerdict, type MarketDataCheckRow, createIntegrationInstance, getActiveIntegrationEnvelope, getIntegrationInstance, listIntegrationCredentialVersions, listIntegrationEvents, listIntegrationInstances, listIntegrationTestRuns, recordIntegrationTestRun, revokeIntegrationCredentials, updateIntegrationInstance, type Db, type IntegrationInstanceRow } from "@twins/database";
import type { Catalogue } from "./catalogue.js";
import { cleanEvidence, isAccountCapable, isCandleCapable, isLoginCapable, isMarketDataCapable, isOptionDataCapable, isRenewCapable, validateConfig, validateSecret, type BrokerAccountSnapshot, type ErrorCode, type MarketDataCapable, type ObserveResult, type ExchangeResult, type ProviderAdapter, type ProviderManifest, type RenewResult, type TestResult } from "./contract.js";
import { credentialHints, expiryFor } from "./credentialMeta.js";
import { FRESH_DIMENSIONS, canEnable, deriveSummary, onCredentialStored, onCredentialsRevoked, onDisconnected, onReconnected, onTestResult, provenanceFor } from "./lifecycle.js";
import { EnvelopeCipher, SecretStoreError, redact, secretAad } from "./secretCipher.js";
import { readinessView, type ReadinessRow } from "./readiness.js";

/**
 * The Integration Control Plane service (Stage 10.1). The ONLY place that combines validation, encryption, the lifecycle and audit. Rules that hold for every method:
 *  - the user id is a parameter supplied by the route from the VERIFIED SESSION; nothing here reads an owner from input;
 *  - a secret exists in plaintext only inside this call (to seal it, or to hand it to an adapter's test) and never reaches a log, an event, an audit row, an error or a return value;
 *  - sensitive operations write the global hash-chained audit row BEFORE changing state: if the audit write fails, the operation does not happen;
 *  - lifecycle changes go through one row-locked update, so concurrent calls serialise and every repeat is a no-op;
 *  - without a configured key ring, credentials cannot be stored (fail closed).
 */
export interface ServiceDeps { db: Db; catalogue: Catalogue; cipher: EnvelopeCipher; /** The whole option-data read (three requests, one of them the instrument list) is given this long before it is abandoned. */ optionReadTimeoutMs?: number; /** Stage 10.4: a provider-specific gate evaluated before ENABLE (e.g. an administrator's licence approval). Returns a refusal reason code, or null to allow. */ /** Phase 2.1: a provider-specific gate evaluated BEFORE a connection test contacts anything (a website is contacted only once its terms are eligible). A refusal is recorded as a failed test with its evidence, and nothing is sent. */ testGuard?: (userId: string, instance: IntegrationInstanceRow) => Promise<{ errorCode: TestResult["errorCode"]; evidence: Record<string, string> } | null>; enableGuard?: (userId: string, instance: IntegrationInstanceRow, manifest: ProviderManifest) => Promise<string | null>; /** Web Intelligence: told after a connection's settings changed (a website terms approval is revoked when the connection now points at another website). */ afterConfigure?: (userId: string, before: IntegrationInstanceRow, after: IntegrationInstanceRow) => Promise<void>; /** D49: a provider-specific gate evaluated before CREATE and RECONNECT (OpenRouter: the platform owner only, and one connection). Returns a refusal reason code, or null to allow. */ connectGuard?: (userId: string, manifest: ProviderManifest, instanceId: string | null) => Promise<string | null>; now?: () => Date; testTimeoutMs?: number; rateLimit?: { max: number; windowMs: number };
  /** The provider callback receiver (callbackReceiver.ts), when this installation has one: the ONE address a provider's sign-in returns to, and a live check that it is answering. A sign-in is never started while it is not. */ loginCallback?: { url: string; ready(): Promise<{ ok: true } | { ok: false; reason: string }> };
  /** R4.1: whether a provider's key for a canonical instrument is CONFIRMED. Default: the registry's `verified` flag (Kite yes; Upstox no, until its keys are confirmed against the instrument master). An unconfirmed key is refused before any external call. */
  instrumentVerified?: (providerId: string, canonicalId: string) => boolean }
class Window { private readonly hits = new Map<string, number[]>(); constructor(private readonly max: number, private readonly windowMs: number, private readonly now: () => number) {} allow(key: string): boolean { const t = this.now(), l = (this.hits.get(key) ?? []).filter((x) => t - x < this.windowMs); if (l.length >= this.max) { this.hits.set(key, l); return false; } l.push(t); this.hits.set(key, l); return true; } }

export interface InstanceView { id: string; providerId: string; providerName: string; name: string; scope: "USER"; hubSupport: ProviderManifest["hubSupport"]; testOnly: boolean; config: Record<string, unknown>; dimensions: { config: string; auth: string; connectivity: string; ingestion: string; quality: string; admin: string }; summary: string; provenance: string; disconnected: boolean; /** R4.1: `fields` are the stored secret fields with a hint (last four characters) only where the manifest allows it; `expiry.passed` is computed at read time. Never a credential value. */
  credential: { state: "NONE" | "ACTIVE" | "REVOKED"; activeVersion: number | null; versions: number; storedAt: string | null; fields: Array<{ key: string; hint: string | null }>; expiry: { at: string; basis: string; passed: boolean } | null;
    /** Only for a provider whose credential TWINS renews by itself (Dhan): when it last did, and, while the latest try is a failure newer than both that and the stored credential, when and why it failed. null = the provider has no renewal. */
    renewal: { lastAt: string | null; lastFailedAt: string | null; lastErrorCode: string | null } | null };
  /** R4.1: provider sign-in from the hub. null = the provider has none. `missing` lists what must be saved first ("config:<key>" / "secret:<key>"). */
  login: { codeParam: string; headless: boolean; ready: boolean; missing: string[]; tokenStored: boolean; steps: string[]; /** The address to save at the provider when this installation runs its own callback receiver; null = the hub's own return page. */ returnUrl: string | null } | null;
  /** R4.1: canonical instruments this connection could fetch, and whether its provider's key for each is CONFIRMED. null = not a market-data provider. */
  marketData: { instruments: Array<{ id: string; verified: boolean }> } | null;
  lastTest: { at: string | null; ok: boolean | null; errorCode: string | null }; lastVerifiedAt: string | null; lastDataAt: string | null; createdAt: string; updatedAt: string }
const LOGIN_STATE_MS = 10 * 60_000;
const dimsOf = (c: IntegrationInstanceRow) => ({ configState: c.configState, authState: c.authState, connectivityState: c.connectivityState, ingestionState: c.ingestionState, qualityState: c.qualityState, adminState: c.adminState });

/** The engines' instrument key for each index the owner feed may read, and the canonical instrument it is. Nothing else can be requested through the feed. */
/** The instrument registry (CANONICAL_INDICES) keys a provider by its broker: the Upstox Analytics Token connection reads the same Upstox instrument keys as the daily Upstox connection. */
export const registryProvider = (providerId: string): string => (providerId === "upstox-analytics" ? "upstox" : providerId === "dhan-data" ? "dhan" : providerId);
/** Who a renewal is recorded as: the schedule acts for the owner, but no person pressed anything. */
const RENEW_ACTOR = "system:credential-renewal", RENEW_TIMEOUT_MS = 30_000;
export const FEED_INSTRUMENTS: Readonly<Record<string, string>> = { "NSE:NIFTY": "NSE:NIFTY 50", "NSE:BANKNIFTY": "NSE:NIFTY BANK", "BSE:SENSEX": "BSE:SENSEX" };
export class IntegrationService {
  private readonly now: () => Date; private readonly tests: Window; private readonly writes: Window;
  constructor(private readonly d: ServiceDeps) { this.now = d.now ?? (() => new Date()); const rl = d.rateLimit ?? { max: 12, windowMs: 60_000 }; this.tests = new Window(rl.max, rl.windowMs, () => this.now().getTime()); this.writes = new Window(rl.max * 2, rl.windowMs, () => this.now().getTime()); }
  private hooks: { beforeDisconnect?: (userId: string, instance: IntegrationInstanceRow) => Promise<void> } = {};
  /** Stage 10.5: provider-specific side effects that need the credential while it still exists (e.g. removing a Telegram webhook before the credential is revoked). */
  attachHooks(h: { beforeDisconnect?: (userId: string, instance: IntegrationInstanceRow) => Promise<void> }): void { this.hooks = { ...this.hooks, ...h }; }
  private manifest(providerId: string): ProviderManifest { const m = this.d.catalogue.manifests.find((x) => x.id === providerId); if (!m) throw new PlatformError("NOT_FOUND", "not found"); return m; }
  private adapterFor(m: ProviderManifest): ProviderAdapter { const a = this.d.catalogue.adapters.get(m.id); if (!a || m.hubSupport !== "FULL") throw new PlatformError("CONFLICT", "this provider cannot be connected from the hub", ["status_only"]); return a; }
  private async audit(userId: string, eventType: string, instanceId: string, meta: Record<string, string | number | boolean | null>): Promise<void> {
    await this.d.db.execute(sql`insert into audit_events (id, event_type, entity_type, entity_id, actor_type, actor_id, metadata) values (gen_random_uuid(), ${eventType}, 'integration_instance', ${instanceId}::uuid, 'user', ${userId}, ${JSON.stringify(meta)}::jsonb)`);
  }
  private actor(userId: string): string { return `user:${userId.slice(0, 8)}`; }
  private verified(providerId: string, canonicalId: string): boolean { return this.d.instrumentVerified ? this.d.instrumentVerified(providerId, canonicalId) : (canonicalIndex(canonicalId)?.providers as Record<string, { verified: boolean } | undefined> | undefined)?.[registryProvider(providerId)]?.verified === true; }
  /**
   * OAuth PKCE (S256) for a provider without an app secret (OpenRouter): the verifier is an HMAC of the single-use state under a key that exists only in this process's memory, so nothing secret is
   * stored and a stolen state alone cannot be exchanged. A restart between start and completion simply means starting again (the state is short-lived anyway).
   */
  private readonly pkceKey = randomBytes(32);
  private pkceVerifier(state: string): string { return createHmac("sha256", this.pkceKey).update(state).digest("base64url"); }
  private pkceChallenge(state: string): string { return createHash("sha256").update(this.pkceVerifier(state)).digest("base64url"); }
  private loginNeeds(m: ProviderManifest, i: IntegrationInstanceRow): string[] { const l = m.login; if (!l) return []; return [...l.requires.config.filter((k) => i.config[k] === undefined || i.config[k] === "").map((k) => `config:${k}`), ...l.requires.secret.filter((k) => !Object.prototype.hasOwnProperty.call(i.credentialFields, k)).map((k) => `secret:${k}`)]; }
  /**
   * R4.1: a credential whose known expiry has passed is no longer treated as authenticated. The change is made once, under the row lock, with an event that states the basis; a later passing test
   * restores it. Nothing external is called. An expiry is only ever a provider-reported time or a provider-documented daily cutoff (credentialMeta.ts).
   */
  private async sweep(userId: string, i: IntegrationInstanceRow): Promise<IntegrationInstanceRow> {
    const due = (c: IntegrationInstanceRow): boolean => c.credentialExpiresAt !== null && Date.parse(c.credentialExpiresAt) <= this.now().getTime() && c.disconnectedAt === null && (c.authState === "AUTHENTICATED" || c.authState === "PENDING");
    if (!due(i)) return i;
    const r = await updateIntegrationInstance(this.d.db, userId, i.id, { dims: { authState: "EXPIRED", connectivityState: "UNKNOWN", ingestionState: "NONE", qualityState: "UNKNOWN", adminState: "DISABLED" }, guard: (c) => (due(c) ? null : "ALREADY"),
      events: [{ kind: "AUTH_EXPIRED", dimension: "AUTH", from: i.authState, to: "EXPIRED", detail: { reason: "validity_window_passed", evidence: `expiry:${i.credentialExpiryBasis}`, expiredAt: i.credentialExpiresAt }, actor: "system:expiry" }] });
    return r.ok ? r.instance : (await getIntegrationInstance(this.d.db, userId, i.id)) ?? i;
  }
  private async view(userId: string, i: IntegrationInstanceRow): Promise<InstanceView> {
    const m = this.d.catalogue.manifests.find((x) => x.id === i.providerId) ?? ({ name: i.providerId, hubSupport: "STATUS_ONLY", testOnly: false } as ProviderManifest);
    const dims = { configState: i.configState, authState: i.authState, connectivityState: i.connectivityState, ingestionState: i.ingestionState, qualityState: i.qualityState, adminState: i.adminState }, disc = i.disconnectedAt !== null, summary = deriveSummary(dims, disc);
    const versions = await listIntegrationCredentialVersions(this.d.db, userId, i.id), active = versions.find((v) => v.status === "ACTIVE") ?? null;
    const renewing = this.d.catalogue.adapters.get(i.providerId), renewal = renewing && isRenewCapable(renewing) ? await this.renewalFacts(userId, i.id, active?.createdAt ?? null) : null;
    return { id: i.id, providerId: i.providerId, providerName: m.name, name: i.name, scope: "USER", hubSupport: m.hubSupport, testOnly: m.testOnly === true, config: i.config, dimensions: { config: i.configState, auth: i.authState, connectivity: i.connectivityState, ingestion: i.ingestionState, quality: i.qualityState, admin: i.adminState }, summary, provenance: provenanceFor(summary, dims, m), disconnected: disc,
      credential: { state: active ? "ACTIVE" : versions.length ? "REVOKED" : "NONE", activeVersion: active?.version ?? null, versions: versions.length, storedAt: active?.createdAt ?? null,
        fields: active ? Object.entries(i.credentialFields).map(([key, h]) => ({ key, hint: typeof h === "string" && h.length === 4 ? h : null })) : [],
        expiry: active && i.credentialExpiresAt && i.credentialExpiryBasis ? { at: i.credentialExpiresAt, basis: i.credentialExpiryBasis, passed: Date.parse(i.credentialExpiresAt) <= this.now().getTime() } : null, renewal },
      login: m.login && m.hubSupport === "FULL" ? { returnUrl: m.login.headless ? null : (this.d.loginCallback?.url ?? null), headless: m.login.headless === true, codeParam: m.login.codeParam, ready: !disc && this.loginNeeds(m, i).length === 0, missing: this.loginNeeds(m, i), tokenStored: Object.prototype.hasOwnProperty.call(i.credentialFields, m.login.produces), steps: [...m.login.steps] } : null,
      marketData: this.d.catalogue.adapters.get(i.providerId) && isMarketDataCapable(this.d.catalogue.adapters.get(i.providerId) as ProviderAdapter) ? { instruments: CANONICAL_INDICES.filter((c) => (c.providers as Record<string, unknown>)[registryProvider(i.providerId)] !== undefined).map((c) => ({ id: c.id, verified: this.verified(i.providerId, c.id) })) } : null,
      lastTest: { at: i.lastTestAt, ok: i.lastTestOk, errorCode: i.lastErrorCode }, lastVerifiedAt: i.lastVerifiedAt, lastDataAt: i.lastDataAt, createdAt: i.createdAt, updatedAt: i.updatedAt };
  }
  /** When TWINS last renewed this connection's credential, and whether the latest try failed (a failure older than the last success, or than the credential now stored, is history, not a problem). */
  private async renewalFacts(userId: string, id: string, storedAt: string | null): Promise<NonNullable<InstanceView["credential"]["renewal"]>> {
    const ev = await latestIntegrationEvents(this.d.db, userId, id, ["CREDENTIAL_RENEWED", "CREDENTIAL_RENEW_FAILED"]), ok = ev.find((e) => e.kind === "CREDENTIAL_RENEWED") ?? null, bad = ev.find((e) => e.kind === "CREDENTIAL_RENEW_FAILED") ?? null;
    const failing = bad !== null && (ok === null || bad.at > ok.at) && (storedAt === null || bad.at > storedAt), code = bad?.detail["errorCode"];
    return { lastAt: ok?.at ?? null, lastFailedAt: failing ? (bad?.at ?? null) : null, lastErrorCode: failing && typeof code === "string" ? code.slice(0, 60) : null };
  }
  private async load(userId: string, id: string): Promise<IntegrationInstanceRow> { const i = await getIntegrationInstance(this.d.db, userId, id); if (!i) throw new PlatformError("NOT_FOUND", "not found"); return this.sweep(userId, i); }

  /** T4 (kite-session-v1): which of the caller's OWN Kite connections the one-click sign-in link signs in, and the session's 06:00 IST end. Nothing external is called; no credential. */
  async kiteSignIn(userId: string): Promise<KiteSignInTarget> { return kiteSignInTarget(await Promise.all((await listIntegrationInstances(this.d.db, userId)).map((i) => this.sweep(userId, i))), this.now()); }
  /** 0116: the caller's OWN market-data source choice (KITE when none was ever made). Nothing external is called. */
  async marketDataSource(userId: string): Promise<MarketDataSourceChoice> { return getMarketDataSourceChoice(this.d.db, userId); }
  /**
   * 0116: records the caller's market-data source choice. The ROUTE checks that the caller is the market feed owner first. UPSTOX is accepted only while the caller has exactly ONE switched-on,
   * proven Upstox Analytics Token connection, and DHAN only while they have exactly ONE switched-on, proven Dhan connection (otherwise TWINS would be left without data); KITE (the default) is
   * always accepted. The audit row is written BEFORE the choice; a repeat is a no-op.
   */
  async chooseMarketDataSource(userId: string, source: unknown): Promise<MarketDataSourceChoice> {
    if (source !== "KITE" && source !== "UPSTOX" && source !== "DHAN") throw new PlatformError("VALIDATION", "choose KITE, UPSTOX or DHAN", ["invalid: source"]);
    if (!this.writes.allow(`w:${userId}`)) throw new PlatformError("DEPENDENCY_UNAVAILABLE", "too many requests, try again shortly", ["rate_limited"]);
    const before = await getMarketDataSourceChoice(this.d.db, userId);
    if (before.source === source && before.chosenAt !== null) return before;
    if (source === "UPSTOX") { const p = pickUpstoxConnection(await Promise.all((await listIntegrationInstances(this.d.db, userId)).map((i) => this.sweep(userId, i))), this.now()); if (!p.ok) throw new PlatformError("CONFLICT", "connect a working Upstox Analytics Token first", ["upstox_not_ready", p.reason.toLowerCase()]); }
    if (source === "DHAN") { const p = pickDhanConnection(await Promise.all((await listIntegrationInstances(this.d.db, userId)).map((i) => this.sweep(userId, i))), this.now()); if (!p.ok) throw new PlatformError("CONFLICT", "connect a working Dhan access token first", ["dhan_not_ready", p.reason === "NO_DHAN_CONNECTION" ? "no_dhan_connection" : `dhan_${p.reason.toLowerCase()}`]); }
    await this.d.db.execute(sql`insert into audit_events (id, event_type, entity_type, entity_id, actor_type, actor_id, metadata) values (gen_random_uuid(), 'MARKET_DATA_SOURCE_CHOSEN', 'market_data_source', ${userId}::uuid, 'user', ${userId}, ${JSON.stringify({ from: before.source, to: source })}::jsonb)`);
    return recordMarketDataSourceChoice(this.d.db, userId, source, this.actor(userId));
  }
  async list(userId: string): Promise<InstanceView[]> { return Promise.all((await listIntegrationInstances(this.d.db, userId)).map(async (i) => this.view(userId, await this.sweep(userId, i)))); }
  async get(userId: string, id: string): Promise<InstanceView> { return this.view(userId, await this.load(userId, id)); }
  async history(userId: string, id: string): Promise<{ events: Awaited<ReturnType<typeof listIntegrationEvents>>; tests: Awaited<ReturnType<typeof listIntegrationTestRuns>>; credentials: Awaited<ReturnType<typeof listIntegrationCredentialVersions>> }> {
    await this.load(userId, id);
    return { events: await listIntegrationEvents(this.d.db, userId, id), tests: await listIntegrationTestRuns(this.d.db, userId, id), credentials: await listIntegrationCredentialVersions(this.d.db, userId, id) };
  }

  async create(userId: string, o: { providerId: string; name: string; config?: unknown }): Promise<{ instance: InstanceView; created: boolean }> {
    if (!this.writes.allow(`w:${userId}`)) throw new PlatformError("DEPENDENCY_UNAVAILABLE", "too many requests, try again shortly", ["rate_limited"]);
    const m = this.manifest(o.providerId); this.adapterFor(m);
    if (typeof o.name !== "string" || o.name.trim().length < 1 || o.name.length > 80 || /[\u0000-\u001f]/.test(o.name)) throw new PlatformError("VALIDATION", "the name must be 1-80 characters");
    const c = validateConfig(m, o.config ?? {}); if (!c.ok) throw new PlatformError("VALIDATION", "the configuration is not valid", c.reasons);
    const refusal = this.d.connectGuard ? await this.d.connectGuard(userId, m, null) : null; if (refusal) throw new PlatformError("CONFLICT", "this connection cannot be created", [refusal]);
    const r = await createIntegrationInstance(this.d.db, userId, { providerId: m.id, name: o.name.trim(), config: c.config, configState: c.complete ? "CONFIGURED" : "NOT_CONFIGURED" });
    if (r.created) await this.audit(userId, "INTEGRATION_CREATED", r.instance.id, { providerId: m.id });
    return { instance: await this.view(userId, r.instance), created: r.created };
  }
  async configure(userId: string, id: string, config: unknown): Promise<InstanceView> {
    const cur = await this.load(userId, id), m = this.manifest(cur.providerId), c = validateConfig(m, config); if (!c.ok) throw new PlatformError("VALIDATION", "the configuration is not valid", c.reasons);
    await this.audit(userId, "INTEGRATION_CONFIGURED", id, { providerId: m.id });
    const dims = c.complete ? { configState: "CONFIGURED" as const } : { ...onCredentialsRevoked({ ...FRESH_DIMENSIONS() }), configState: "NOT_CONFIGURED" as const };
    const r = await updateIntegrationInstance(this.d.db, userId, id, { config: c.config, dims: c.complete ? { configState: "CONFIGURED", authState: cur.authState === "AUTHENTICATED" ? "PENDING" : cur.authState, connectivityState: "UNKNOWN", ingestionState: "NONE", qualityState: "UNKNOWN", adminState: "DISABLED" } : dims, events: [{ kind: "CONFIG_CHANGED", dimension: "CONFIG", from: cur.configState, to: c.complete ? "CONFIGURED" : "NOT_CONFIGURED", detail: { reason: "configuration_saved", evidence: "audit:INTEGRATION_CONFIGURED" }, actor: this.actor(userId) }] }); // a changed configuration invalidates what a test proved
    if (!r.ok) throw new PlatformError("NOT_FOUND", "not found");
    if (this.d.afterConfigure) await this.d.afterConfigure(userId, cur, r.instance);
    return this.view(userId, r.instance);
  }

  /** Stores a credential version: validated against the manifest, sealed with AAD, appended; the integration is switched off and must be re-tested. Returns metadata only. */
  async putCredential(userId: string, id: string, o: { secret: unknown; idempotencyKey: string }): Promise<{ instance: InstanceView; version: number; created: boolean }> {
    if (!this.writes.allow(`w:${userId}`)) throw new PlatformError("DEPENDENCY_UNAVAILABLE", "too many requests, try again shortly", ["rate_limited"]);
    const cur = await this.load(userId, id), m = this.manifest(cur.providerId); this.adapterFor(m);
    if (cur.disconnectedAt !== null) throw new PlatformError("CONFLICT", "reconnect the integration first", ["disconnected"]);
    const s = validateSecret(m, o.secret); if (!s.ok) throw new PlatformError("VALIDATION", "the credential is not valid", s.reasons);
    if (!this.d.cipher.configured) throw new PlatformError("DEPENDENCY_UNAVAILABLE", "secure credential storage is not configured on this server", ["secret_store_not_configured"]);
    await this.audit(userId, "INTEGRATION_CREDENTIAL_WRITE", id, { providerId: m.id, idempotency: true });
    let res;
    try { res = await appendIntegrationCredential(this.d.db, userId, { instanceId: id, idempotencyKey: o.idempotencyKey, actor: this.actor(userId), envelope: (version) => this.d.cipher.seal(s.secret, secretAad({ userId, instanceId: id, version, providerId: m.id })) }); }
    catch (e) { if (e instanceof SecretStoreError) throw new PlatformError("DEPENDENCY_UNAVAILABLE", "secure credential storage failed", [e.code.toLowerCase()]); throw e; }
    if (!res.ok) throw new PlatformError("NOT_FOUND", "not found");
    if (res.created) { const fields = credentialHints(m, s.secret); // R4.1: which fields are stored (+ last four where allowed) and the earliest plausible expiry; never the value
      const u = await updateIntegrationInstance(this.d.db, userId, id, { dims: onCredentialStored(dimsOf(cur)), errorCode: null, credentialFields: fields, expiry: expiryFor(m, fields, this.now(), undefined, cur.config), events: [{ kind: "AUTH_PENDING", dimension: "AUTH", from: cur.authState, to: "PENDING", detail: { version: res.version, reason: "credential_stored_not_yet_proven", evidence: res.secretRef }, actor: this.actor(userId) }] }); if (!u.ok) throw new PlatformError("NOT_FOUND", "not found"); }
    for (const k of Object.keys(s.secret)) s.secret[k] = "";
    return { instance: await this.get(userId, id), version: res.version, created: res.created };
  }
  /**
   * TOKEN RENEWAL (Dhan, 0116): renews the active credential of one of the caller's OWN connections through the provider's own documented renewal call. Called by the owner-feed schedule,
   * bound as the feed owner; nothing else calls it. Order: every local check first (a disconnected, expired or missing credential is refused before any external call); the audit row BEFORE the
   * provider is contacted; then ONE renewal under a timeout, in which the adapter PROVES the new credential before reporting it. Only a proven credential is sealed and appended as a new
   * version; on ANY failure nothing is stored and the old credential stays active. The connection is not switched off (the proof is part of the renewal). No secret reaches the audit row, the
   * event, a log, an error or the answer.
   */
  async renewCredential(userId: string, id: string): Promise<{ ok: boolean; errorCode: string | null; stage: "RENEW" | "VERIFY" | "STORE" | null; expiresAt: string | null; version: number | null }> {
    if (!this.tests.allow(`t:${userId}`)) throw new PlatformError("DEPENDENCY_UNAVAILABLE", "too many requests, try again shortly", ["rate_limited"]);
    const cur = await this.load(userId, id), m = this.manifest(cur.providerId), adapter = this.adapterFor(m);
    if (!isRenewCapable(adapter)) throw new PlatformError("CONFLICT", "this provider's credential cannot be renewed", ["renewal_not_supported"]);
    if (cur.disconnectedAt !== null) throw new PlatformError("CONFLICT", "reconnect the integration first", ["disconnected"]);
    if (cur.configState !== "CONFIGURED") throw new PlatformError("CONFLICT", "complete the configuration first", ["not_configured"]);
    if (cur.authState === "REVOKED" || cur.authState === "NONE") throw new PlatformError("CONFLICT", "add a credential first", ["no_credential"]);
    if (cur.authState === "EXPIRED" || (cur.credentialExpiresAt !== null && Date.parse(cur.credentialExpiresAt) <= this.now().getTime())) throw new PlatformError("CONFLICT", "an expired credential cannot be renewed: store a new one", ["credential_expired"]);
    if (!this.d.cipher.configured) throw new PlatformError("DEPENDENCY_UNAVAILABLE", "secure credential storage is not configured on this server", ["secret_store_not_configured"]);
    const env = await getActiveIntegrationEnvelope(this.d.db, userId, id); if (!env) throw new PlatformError("CONFLICT", "add a credential first", ["no_credential"]);
    let secret: Record<string, string>;
    try { secret = this.d.cipher.open(env.envelope, secretAad({ userId, instanceId: id, version: env.version, providerId: m.id })); } catch { throw new PlatformError("DEPENDENCY_UNAVAILABLE", "the stored credential could not be opened", ["credential_unreadable"]); }
    const wipe = (o: Record<string, string>): void => { for (const k of Object.keys(o)) o[k] = ""; };
    try { await this.audit(userId, "INTEGRATION_CREDENTIAL_RENEW", id, { providerId: m.id, stage: "started", fromVersion: env.version }); } catch (e) { wipe(secret); throw e; } // audited before the provider is contacted
    const ac = new AbortController(), started = this.now().getTime(); let timer: ReturnType<typeof setTimeout> | undefined, r: RenewResult;
    try { r = await Promise.race([adapter.renew({ config: cur.config as Record<string, string | number | boolean>, secret, now: this.now, signal: ac.signal }), new Promise<never>((_, rej) => { timer = setTimeout(() => { ac.abort(); rej(new Error("timeout")); }, RENEW_TIMEOUT_MS); })]); }
    catch { r = { ok: false, errorCode: ac.signal.aborted ? "TIMEOUT" : "NETWORK", stage: "RENEW", latencyMs: this.now().getTime() - started }; }
    finally { if (timer) clearTimeout(timer); }
    const failed = async (errorCode: string, stage: "RENEW" | "VERIFY" | "STORE") => {
      await addIntegrationEvent(this.d.db, userId, id, { kind: "CREDENTIAL_RENEW_FAILED", dimension: "AUTH", detail: { errorCode, stage, fromVersion: env.version, reason: `provider_renewal_failed_${errorCode.toLowerCase()}`.slice(0, 100), evidence: "audit:INTEGRATION_CREDENTIAL_RENEW" }, actor: RENEW_ACTOR });
      await this.audit(userId, "INTEGRATION_CREDENTIAL_RENEW", id, { providerId: m.id, stage: "finished", ok: false, errorCode, at: stage });
      return { ok: false, errorCode, stage, expiresAt: cur.credentialExpiresAt, version: null };
    };
    if (!r.ok) { wipe(secret); return failed(r.errorCode, r.stage); } // nothing is stored: the old credential stays active
    const next: Record<string, string> = { ...secret, ...r.secret }, v = validateSecret(m, next);
    wipe(secret);
    if (!v.ok) { wipe(next); wipe(r.secret); return failed("BAD_RESPONSE", "RENEW"); }
    let res, fields: Record<string, string>;
    try { fields = credentialHints(m, next); res = await appendIntegrationCredential(this.d.db, userId, { instanceId: id, idempotencyKey: `renew.from-v${env.version}`, actor: RENEW_ACTOR, envelope: (version) => this.d.cipher.seal(next, secretAad({ userId, instanceId: id, version, providerId: m.id })) }); }
    catch { return failed("NOT_STORED", "STORE"); } // the proven credential could not be sealed or written: said plainly; the old one is still the active one
    finally { wipe(next); wipe(r.secret); }
    if (!res.ok) throw new PlatformError("NOT_FOUND", "not found");
    const at = this.now(), exp = expiryFor(m, fields, at, r.credentialExpiresAt ? { credentialExpiresAt: r.credentialExpiresAt } : undefined, cur.config);
    if (res.created) { // a replay (the same stored version renewed twice at once) wrote nothing and changes nothing
      const u = await updateIntegrationInstance(this.d.db, userId, id, { credentialFields: fields, verifiedAt: at, ...(exp ? { expiry: exp } : {}),
        events: [{ kind: "CREDENTIAL_RENEWED", dimension: "AUTH", from: cur.authState, to: cur.authState, detail: { version: res.version, fromVersion: env.version, expiresAt: exp ? exp.at.toISOString() : null, basis: exp ? exp.basis : null, reason: "provider_renewed_the_credential_and_the_new_one_was_proven", evidence: res.secretRef }, actor: RENEW_ACTOR }] });
      if (!u.ok) throw new PlatformError("NOT_FOUND", "not found");
    }
    await this.audit(userId, "INTEGRATION_CREDENTIAL_RENEW", id, { providerId: m.id, stage: "finished", ok: true, version: res.version, created: res.created });
    return { ok: true, errorCode: null, stage: null, expiresAt: exp ? exp.at.toISOString() : null, version: res.version };
  }
  async revokeCredentials(userId: string, id: string): Promise<InstanceView> {
    const cur = await this.load(userId, id); await this.audit(userId, "INTEGRATION_CREDENTIAL_REVOKE", id, { providerId: cur.providerId });
    const n = await revokeIntegrationCredentials(this.d.db, userId, id, this.actor(userId));
    if (n > 0) await updateIntegrationInstance(this.d.db, userId, id, { dims: onCredentialsRevoked(dimsOf(cur)), credentialFields: {}, expiry: null, events: [{ kind: "AUTH_REVOKED", dimension: "AUTH", from: cur.authState, to: "NONE", detail: { reason: "credentials_revoked", evidence: "audit:INTEGRATION_CREDENTIAL_REVOKE" }, actor: this.actor(userId) }] });
    return this.get(userId, id);
  }

  /** Opens the active credential in memory, runs the adapter's connection test under a timeout and an abort signal, records the outcome and folds it into the lifecycle. The secret never leaves this function. */
  async test(userId: string, id: string): Promise<{ instance: InstanceView; result: { ok: boolean; errorCode: string | null; latencyMs: number | null; authenticated: boolean; receivingData: boolean | null; evidence: Record<string, string | number | boolean | null> } }> {
    if (!this.tests.allow(`t:${userId}`)) throw new PlatformError("DEPENDENCY_UNAVAILABLE", "too many connection tests, try again shortly", ["rate_limited"]);
    const cur = await this.load(userId, id), m = this.manifest(cur.providerId), adapter = this.adapterFor(m);
    if (cur.disconnectedAt !== null) throw new PlatformError("CONFLICT", "reconnect the integration first", ["disconnected"]);
    if (cur.configState !== "CONFIGURED") throw new PlatformError("CONFLICT", "complete the configuration first", ["not_configured"]);
    // a provider that needs no authentication (authMethod NONE, e.g. a public feed) is tested without a stored credential
    const noAuth = m.authMethod === "NONE", env = noAuth ? null : await getActiveIntegrationEnvelope(this.d.db, userId, id); if (!noAuth && !env) throw new PlatformError("CONFLICT", "add a credential first", ["no_credential"]);
    // R4.1: a sign-in provider whose stored credential holds the app secret but no token yet cannot be tested: say so before any external call
    if (m.login && Object.keys(cur.credentialFields).length > 0 && !Object.prototype.hasOwnProperty.call(cur.credentialFields, m.login.produces)) throw new PlatformError("CONFLICT", "sign in with the provider first", ["login_required"]);
    if (!noAuth && !this.d.cipher.configured) throw new PlatformError("DEPENDENCY_UNAVAILABLE", "secure credential storage is not configured on this server", ["secret_store_not_configured"]);
    let secret: Record<string, string>;
    try { secret = noAuth || !env ? {} : this.d.cipher.open(env.envelope, secretAad({ userId, instanceId: id, version: env.version, providerId: m.id })); } catch (e) { throw new PlatformError("DEPENDENCY_UNAVAILABLE", "the stored credential could not be opened", [e instanceof SecretStoreError ? e.code.toLowerCase() : "decrypt_failed"]); }
    const ac = new AbortController(), timeout = this.d.testTimeoutMs ?? 10_000, started = this.now().getTime();
    let result: TestResult;
    const refused = this.d.testGuard ? await this.d.testGuard(userId, cur) : null;
    if (refused) { for (const k of Object.keys(secret)) secret[k] = ""; result = { ok: false, errorCode: refused.errorCode, latencyMs: 0, authenticated: false, receivingData: null, evidence: refused.evidence }; }
    else try {
      result = await Promise.race([adapter.test({ config: cur.config as Record<string, string | number | boolean>, secret, now: this.now, signal: ac.signal }), new Promise<never>((_, rej) => setTimeout(() => { ac.abort(); rej(new Error("timeout")); }, timeout))]);
    } catch (e) { result = { ok: false, errorCode: (e as Error)?.message === "timeout" ? "TIMEOUT" : "NETWORK", latencyMs: this.now().getTime() - started, authenticated: false, receivingData: null }; }
    finally { for (const k of Object.keys(secret)) secret[k] = ""; }
    const dims = onTestResult({ configState: cur.configState, authState: cur.authState, connectivityState: cur.connectivityState, ingestionState: cur.ingestionState, qualityState: cur.qualityState, adminState: cur.adminState }, result, m.dataProof ? { dataProof: m.dataProof } : {});
    const runId = await recordIntegrationTestRun(this.d.db, userId, { instanceId: id, ok: result.ok, errorCode: result.errorCode, latencyMs: result.latencyMs });
    const evidence = cleanEvidence(result.evidence); // R4: only fixed, non-personal provider facts survive (contract.ts EVIDENCE_KEYS)
    // R4.1: every transition cites its reason and the test run that proved it; a passing authenticated test moves the proof times and re-derives the earliest plausible expiry
    const proven = result.ok && result.authenticated, at = this.now(), exp = proven ? expiryFor(m, m.tokenExpiry ? { [m.tokenExpiry.field]: "" } : m.tokenValidity && typeof cur.config[m.tokenValidity.generatedOnConfig] === "string" ? { [m.tokenValidity.field]: "" } : {}, at, result, cur.config) : null, ref = { reason: result.ok ? (m.authMethod === "NONE" ? "provider_reached_no_credential_needed" : "provider_accepted_the_credential") : `provider_test_failed_${(result.errorCode ?? "error").toLowerCase()}`, evidence: `testrun:${runId}` };
    const u = await updateIntegrationInstance(this.d.db, userId, id, { dims, test: { at, ok: result.ok, errorCode: result.errorCode }, ...(proven ? { verifiedAt: at } : {}), ...(result.ok && result.receivingData === true && m.dataProof !== "COLLECTION" ? { dataAt: at } : {}), ...(exp ? { expiry: exp } : {}),
      events: [{ kind: result.ok ? "TEST_PASSED" : "TEST_FAILED", dimension: "CONNECTIVITY", from: cur.connectivityState, to: dims.connectivityState, detail: { errorCode: result.errorCode, authenticated: result.authenticated, receivingData: result.receivingData, ...Object.fromEntries(Object.entries(evidence).map(([k, v]) => [`ev_${k}`, v])), ...ref }, actor: this.actor(userId) },
        ...(dims.authState !== cur.authState ? [{ kind: "AUTH_CHANGED", dimension: "AUTH" as const, from: cur.authState, to: dims.authState, detail: ref, actor: this.actor(userId) }] : [])] });
    if (!u.ok) throw new PlatformError("NOT_FOUND", "not found");
    await this.audit(userId, "INTEGRATION_TESTED", id, { providerId: m.id, ok: result.ok, errorCode: result.errorCode });
    return { instance: await this.view(userId, u.instance), result: { ok: result.ok, errorCode: result.errorCode, latencyMs: result.latencyMs, authenticated: result.authenticated, receivingData: result.receivingData, evidence } };
  }

  /**
   * R4-E: a READ-ONLY market-data verification from the user's OWN connections. One or two connections of DIFFERENT market-data providers each fetch one canonical quote for an allow-listed index;
   * each observation is validated by the shared canonical contract; two VALID observations are reconciled (AGREE / CONFLICT / NOT_COMPARABLE, never a winner). Every eligibility check (ownership,
   * provider capability, configuration, credential, rate limit) passes BEFORE any external call. The secrets exist only inside this call. The result is recorded (owner-only, append-only) and audited.
   */
  /**
   * Owner decision D13: a source of price bars for the OWNER FEED over ONE of the caller's own connections. Called only by the feed owner's own refresh action; nothing schedules it.
   * The stored credential is opened once per instrument read, used for that single read-only call and wiped; it never leaves this method. Everything is checked before the first call:
   * ownership (the connection is loaded for this user), a provider that serves price bars, a connected and configured connection that is switched on, and a stored credential.
   */
  /** What both feed reads (price bars, option data) require of a connection, checked in this order before any external call. `capable` is the provider capability the read needs. */
  private async feedConnection<A extends ProviderAdapter>(userId: string, instanceId: string, capable: (a: ProviderAdapter) => a is A, refusal: { message: string; reason: string }): Promise<{ cur: IntegrationInstanceRow; m: ProviderManifest; adapter: A; env: NonNullable<Awaited<ReturnType<typeof getActiveIntegrationEnvelope>>> }> {
    const cur = await this.load(userId, instanceId), m = this.manifest(cur.providerId), adapter = this.adapterFor(m);
    if (!capable(adapter)) throw new PlatformError("CONFLICT", refusal.message, [refusal.reason]);
    if (cur.disconnectedAt !== null) throw new PlatformError("CONFLICT", "reconnect the integration first", ["disconnected"]);
    if (cur.configState !== "CONFIGURED") throw new PlatformError("CONFLICT", "complete the configuration first", ["not_configured"]);
    if (cur.adminState !== "ENABLED") throw new PlatformError("CONFLICT", "turn the connection on first", ["not_enabled"]);
    if (cur.authState === "EXPIRED" || cur.authState === "REVOKED") throw new PlatformError("CONFLICT", "sign in to the provider again first", [cur.authState === "EXPIRED" ? "credential_expired" : "credential_revoked"]);
    if (!this.d.cipher.configured) throw new PlatformError("DEPENDENCY_UNAVAILABLE", "secure credential storage is not configured on this server", ["secret_store_not_configured"]);
    const env = await getActiveIntegrationEnvelope(this.d.db, userId, instanceId); if (!env) throw new PlatformError("CONFLICT", "add a credential first", ["no_credential"]);
    return { cur, m, adapter, env };
  }
  /**
   * Owner decision D15: the OPTION-DATA source for the owner feed over ONE of the caller's own connections (instrument list, index quotes, near-the-money option quotes). Called only by the feed
   * owner's own "refresh option data" action, which is a separate button from the price-bar refresh; nothing schedules it. Same rules as `feedSource`: every eligibility check passes before any
   * external call; the stored credential is opened once, used for that one read and wiped; a failure is reported as a fixed code and stage, never as the provider's text.
   */
  async optionFeedSource(userId: string, instanceId: string): Promise<OwnerOptionSource> {
    const { cur, m, adapter, env } = await this.feedConnection(userId, instanceId, isOptionDataCapable, { message: "this connection cannot supply option data", reason: "no_option_data" });
    return {
      provider: m.id,
      read: async (q) => {
        if (!this.tests.allow(`t:${userId}`)) return { ok: false, errorCode: "RATE_LIMITED", stage: "REQUEST", latencyMs: 0 };
        let secret: Record<string, string>;
        try { secret = this.d.cipher.open(env.envelope, secretAad({ userId, instanceId, version: env.version, providerId: m.id })); } catch { return { ok: false, errorCode: "AUTH_FAILED", stage: "REQUEST", latencyMs: 0 }; } // a credential that cannot be opened is not usable; nothing was sent
        const ac = new AbortController(), started = this.now().getTime(); let timer: ReturnType<typeof setTimeout> | undefined;
        try {
          return await Promise.race([adapter.optionData({ config: cur.config as Record<string, string | number | boolean>, secret, now: this.now, signal: ac.signal }, q),
            new Promise<never>((_, rej) => { timer = setTimeout(() => { ac.abort(); rej(new Error("TIMEOUT")); }, this.d.optionReadTimeoutMs ?? 60_000); })]);
        } catch { return { ok: false, errorCode: ac.signal.aborted ? "TIMEOUT" : "NETWORK", stage: "REQUEST", latencyMs: this.now().getTime() - started }; }
        finally { if (timer) clearTimeout(timer); for (const k of Object.keys(secret)) secret[k] = ""; }
      },
    };
  }
  /**
   * MY BROKER ACCOUNT (26 Nov 2026, admin/trader integration correction): the caller's OWN connection only. The instance is loaded under the caller's identity (row-level security: another
   * user's connection - a trader's for an administrator, or another trader's - does not exist for them, 404). Refused before any external call when the connection is not enabled, not
   * authenticated or past its documented daily expiry. ONE read sequence under a timeout; the token is opened only in this process and wiped after; the answer carries no credential and the
   * audit row carries no account data. Read-only: the Kite client used has no write method.
   */
  async brokerAccount(userId: string, instanceId: string): Promise<{ account: BrokerAccountSnapshot | null; errorCode: ErrorCode | null; latencyMs: number }> {
    if (!this.tests.allow(`t:${userId}`)) throw new PlatformError("DEPENDENCY_UNAVAILABLE", "too many requests, try again shortly", ["rate_limited"]);
    // the daily expiry first: loading applies it (and switches the connection off), so without this the person would be told "turn it on" instead of "sign in again"
    const pre = await this.load(userId, instanceId);
    if (pre.authState === "EXPIRED" || (pre.credentialExpiresAt !== null && Date.parse(pre.credentialExpiresAt) <= this.now().getTime())) throw new PlatformError("CONFLICT", "sign in to the provider again first", ["credential_expired"]);
    const { cur, m, adapter, env } = await this.feedConnection(userId, instanceId, isAccountCapable, { message: "this connection has no broker account to read", reason: "no_broker_account" });
    let secret: Record<string, string>;
    try { secret = this.d.cipher.open(env.envelope, secretAad({ userId, instanceId, version: env.version, providerId: m.id })); } catch { throw new PlatformError("DEPENDENCY_UNAVAILABLE", "the stored credential could not be opened", ["credential_unreadable"]); }
    await this.audit(userId, "INTEGRATION_ACCOUNT_READ", instanceId, { providerId: m.id });
    const ac = new AbortController(); let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const r = await Promise.race([adapter.account({ config: cur.config as Record<string, string | number | boolean>, secret, now: this.now, signal: ac.signal }), new Promise<never>((_, rej) => { timer = setTimeout(() => { ac.abort(); rej(new Error("timeout")); }, 30_000); })]);
      return r.ok ? { account: r.snapshot, errorCode: null, latencyMs: r.latencyMs } : { account: null, errorCode: r.errorCode, latencyMs: r.latencyMs };
    } catch { return { account: null, errorCode: "TIMEOUT", latencyMs: 30_000 }; }
    finally { if (timer) clearTimeout(timer); for (const k of Object.keys(secret)) secret[k] = ""; }
  }
  async feedSource(userId: string, instanceId: string): Promise<OwnerFeedSource> {
    const { cur, m, adapter, env } = await this.feedConnection(userId, instanceId, isCandleCapable, { message: "this connection cannot supply price bars", reason: "no_price_bars" });
    return {
      provider: m.id,
      bars: async (q) => {
        const canonical = FEED_INSTRUMENTS[q.instrument];
        if (!canonical || !this.verified(m.id, canonical)) throw new Error("NOT_SUPPORTED"); // only the confirmed index keys, refused before any external call
        if (!this.tests.allow(`t:${userId}`)) throw new Error("RATE_LIMITED");
        let secret: Record<string, string>;
        try { secret = this.d.cipher.open(env.envelope, secretAad({ userId, instanceId, version: env.version, providerId: m.id })); } catch { throw new Error("CREDENTIAL_UNREADABLE"); }
        const ac = new AbortController(); let timer: ReturnType<typeof setTimeout> | undefined;
        try {
          const r = await Promise.race([adapter.candles({ config: cur.config as Record<string, string | number | boolean>, secret, now: this.now, signal: ac.signal }, canonical, { intervalSeconds: q.intervalSeconds, from: q.from, to: q.to }), new Promise<never>((_, rej) => { timer = setTimeout(() => { ac.abort(); rej(new Error("TIMEOUT")); }, this.d.testTimeoutMs ?? 10_000); })]);
          if (!r.ok) throw new Error(r.errorCode);
          return r.bars;
        } finally { if (timer) clearTimeout(timer); for (const k of Object.keys(secret)) secret[k] = ""; }
      },
    };
  }
  async checkMarketData(userId: string, o: { instrument: unknown; instanceIds: unknown }): Promise<{ check: MarketDataCheckRow }> {
    if (typeof o.instrument !== "string" || !canonicalIndex(o.instrument)) throw new PlatformError("VALIDATION", "choose one of the supported indices", CANONICAL_INDICES.map((i) => i.id));
    const instrument = o.instrument, ids = Array.isArray(o.instanceIds) ? o.instanceIds : null;
    if (!ids || ids.length < 1 || ids.length > 2 || new Set(ids).size !== ids.length || ids.some((i) => typeof i !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(i))) throw new PlatformError("VALIDATION", "choose one or two of your own market-data connections");
    const prepared: Array<{ cur: IntegrationInstanceRow; m: ProviderManifest; adapter: ProviderAdapter & MarketDataCapable; env: NonNullable<Awaited<ReturnType<typeof getActiveIntegrationEnvelope>>> }> = [];
    for (const id of ids as string[]) {
      const cur = await this.load(userId, id), m = this.manifest(cur.providerId), adapter = this.adapterFor(m);
      if (!isMarketDataCapable(adapter)) throw new PlatformError("CONFLICT", "this connection cannot fetch market data", ["not_market_data"]);
      if (!this.verified(m.id, instrument)) throw new PlatformError("CONFLICT", "this provider's key for the instrument is not confirmed yet", ["instrument_unverified"]); // R4.1: refused before any external call
      if (cur.disconnectedAt !== null) throw new PlatformError("CONFLICT", "reconnect the integration first", ["disconnected"]);
      if (cur.configState !== "CONFIGURED") throw new PlatformError("CONFLICT", "complete the configuration first", ["not_configured"]);
      if (!this.d.cipher.configured) throw new PlatformError("DEPENDENCY_UNAVAILABLE", "secure credential storage is not configured on this server", ["secret_store_not_configured"]);
      const env = await getActiveIntegrationEnvelope(this.d.db, userId, id); if (!env) throw new PlatformError("CONFLICT", "add a credential first", ["no_credential"]);
      prepared.push({ cur, m, adapter, env });
    }
    if (new Set(prepared.map((p) => p.m.id)).size !== prepared.length) throw new PlatformError("VALIDATION", "compare two DIFFERENT providers", ["same_provider"]);
    for (let i = 0; i < prepared.length; i++) if (!this.tests.allow(`t:${userId}`)) throw new PlatformError("DEPENDENCY_UNAVAILABLE", "too many connection tests, try again shortly", ["rate_limited"]);
    const results: Array<{ providerId: string; instanceId: string; r: ObserveResult }> = [];
    for (const p of prepared) {
      let secret: Record<string, string>;
      try { secret = this.d.cipher.open(p.env.envelope, secretAad({ userId, instanceId: p.cur.id, version: p.env.version, providerId: p.m.id })); } catch (e) { throw new PlatformError("DEPENDENCY_UNAVAILABLE", "the stored credential could not be opened", [e instanceof SecretStoreError ? e.code.toLowerCase() : "decrypt_failed"]); }
      const ac = new AbortController(), started = this.now().getTime(); let timer: ReturnType<typeof setTimeout> | undefined, r: ObserveResult;
      try { r = await Promise.race([p.adapter.observe({ config: p.cur.config as Record<string, string | number | boolean>, secret, now: this.now, signal: ac.signal }, instrument), new Promise<never>((_, rej) => { timer = setTimeout(() => { ac.abort(); rej(new Error("timeout")); }, this.d.testTimeoutMs ?? 10_000); })]); }
      catch (e) { r = { ok: false, errorCode: (e as Error)?.message === "timeout" ? "TIMEOUT" : "NETWORK", latencyMs: this.now().getTime() - started }; }
      finally { if (timer) clearTimeout(timer); for (const k of Object.keys(secret)) secret[k] = ""; }
      results.push({ providerId: p.m.id, instanceId: p.cur.id, r });
    }
    const obs = results.flatMap((x) => (x.r.ok ? [x.r.observation] : [])) as CanonicalObservation[];
    const issues: Array<{ code: string; provider?: string; detail?: string }> = results.flatMap((x): Array<{ code: string; provider?: string; detail?: string }> => (x.r.ok ? x.r.observation.issues.map((i) => ({ code: i.code, provider: x.providerId, ...(i.field ? { detail: i.field } : {}) })) : [{ code: "PROVIDER_ERROR", provider: x.providerId, detail: x.r.errorCode as ErrorCode }]));
    let verdict: MarketCheckVerdict, toleranceBps: number | null = null, differenceBps: string | null = null;
    if (obs.length === 0) verdict = "UNAVAILABLE";
    else if (results.length === 1) verdict = (obs[0] as CanonicalObservation).quality;
    else if (obs.length === 1) verdict = "NOT_COMPARABLE";
    else { const rec = reconcileObservations(obs[0] as CanonicalObservation, obs[1] as CanonicalObservation); verdict = rec.verdict; toleranceBps = rec.toleranceBps; differenceBps = rec.differenceBps; for (const reason of rec.reasons) issues.push({ code: "RECONCILIATION", detail: reason }); }
    const observations = results.map((x) => (x.r.ok ? { provider: x.providerId, instanceId: x.instanceId, ok: true, latencyMs: x.r.latencyMs, observation: x.r.observation } : { provider: x.providerId, instanceId: x.instanceId, ok: false, latencyMs: x.r.latencyMs, errorCode: x.r.errorCode }));
    const row = await recordMarketDataCheck(this.d.db, userId, { instrument, observationType: "QUOTE", providers: results.map((x) => x.providerId), verdict, observations, issues: issues.slice(0, 40), toleranceBps, differenceBps });
    for (const x of results) {
      const fresh = x.r.ok && x.r.observation.quality === "VALID"; // R4.1: data receipt is proven only by a VALID (fresh, exchange-timed) observation
      await updateIntegrationInstance(this.d.db, userId, x.instanceId, { ...(fresh ? { dataAt: this.now() } : {}), events: [{ kind: "MARKET_DATA_CHECKED", dimension: "QUALITY", detail: { instrument, verdict, observation: x.r.ok ? x.r.observation.quality : null, errorCode: x.r.ok ? null : x.r.errorCode, reason: fresh ? "fresh_observation_received" : "no_fresh_observation", evidence: `marketcheck:${row.id}` }, actor: this.actor(userId) }] });
    }
    await this.audit(userId, "MARKET_DATA_CHECK", results[0]?.instanceId as string, { instrument, providers: results.map((x) => x.providerId).join(","), verdict });
    return { check: row };
  }
  async marketDataChecks(userId: string, limit = 20): Promise<MarketDataCheckRow[]> { return listMarketDataChecks(this.d.db, userId, limit); }
  /** R4-J: every provider's documented readiness merged with the user's OWN connection facts. */
  async readiness(userId: string): Promise<ReadinessRow[]> { return readinessView(this.d.catalogue, await this.list(userId), await providerReadinessFacts(this.d.db, userId), this.now()); }

  /**
   * THE OWNER FEED'S AUDIT TRAIL (found missing by the first real refresh, 19 November 2026). A refresh reads a provider with a stored credential, so it is recorded like every other use of one:
   * `feedRefreshStarting` writes the audit row BEFORE the provider is contacted (a crash mid-read still leaves a trace); `feedRefreshFinished` records what came back on the connection's own history
   * (per-instrument outcome, newest bar, the written documents' hashes) and, when something usable was read, the connection's "last data" time. No price and no credential is recorded.
   */
  async feedRefreshStarting(userId: string, id: string): Promise<void> { await this.audit(userId, "INTEGRATION_FEED_REFRESH", id, { stage: "started" }); }
  /**
   * THE OPTION REFRESH'S AUDIT TRAIL (same rule as the price-bar refresh): the audit row is written BEFORE the provider is contacted; afterwards the connection's own history records what was read
   * (requests sent, per-document outcome, the written documents' hashes) and, when something was written, the "last data" time. A provider failure is recorded too. No price and no credential is recorded.
   */
  async optionRefreshStarting(userId: string, id: string): Promise<void> { await this.audit(userId, "INTEGRATION_OPTION_REFRESH", id, { stage: "started" }); }
  async optionRefreshFinished(userId: string, id: string, r: { status: "WRITTEN" | "NOTHING_USABLE" | "PROVIDER_ERROR"; asOf: string; requests?: number; stage?: string; errorCode?: string; referenceAsOf?: string; instruments?: { inScope: number; rejected: number }; kinds?: ReadonlyArray<{ kind: string; status: string; requested: number; included: number }>; underlyings?: ReadonlyArray<{ underlying: string; status: string; contracts: number }>; written: readonly string[]; snapshots?: Partial<Record<string, string>> }): Promise<void> {
    const ok = r.status === "WRITTEN", failed = r.status === "PROVIDER_ERROR";
    const hashes = Object.fromEntries(Object.entries(r.snapshots ?? {}).filter((e): e is [string, string] => typeof e[1] === "string").slice(0, 4).map(([k, v]) => [`${k.replace(/-([a-z])/g, (_x, c: string) => c.toUpperCase())}Sha256`, v]));
    const detail = { asOf: r.asOf, ...(failed ? { stage: String(r.stage ?? "REQUEST").slice(0, 20), errorCode: String(r.errorCode ?? "NETWORK").slice(0, 30) } : { requests: r.requests ?? 0, referenceAsOf: r.referenceAsOf ?? null, ...(r.instruments ? { listRowsInScope: r.instruments.inScope, listRowsRefused: r.instruments.rejected } : {}), // how much of the provider's instrument list was usable: refused rows are counted, never repaired
      documents: (r.kinds ?? []).slice(0, 4).map((k) => `${k.kind}=${k.status}:${k.included}/${k.requested}`).join("; ").slice(0, 300), underlyings: (r.underlyings ?? []).slice(0, 3).map((u) => `${u.underlying.slice(0, 30)}=${u.status}:${u.contracts}`).join("; ").slice(0, 200), ...hashes }),
      reason: ok ? "owner_refreshed_option_data" : failed ? "owner_option_refresh_provider_error" : "owner_option_refresh_read_nothing_usable", evidence: "audit:INTEGRATION_OPTION_REFRESH" };
    const u = await updateIntegrationInstance(this.d.db, userId, id, { ...(ok ? { dataAt: new Date(r.asOf) } : {}), events: [{ kind: ok ? "OPTION_DATA_REFRESHED" : failed ? "OPTION_DATA_REFRESH_FAILED" : "OPTION_DATA_REFRESH_EMPTY", dimension: "INGESTION", detail, actor: this.actor(userId) }] });
    if (!u.ok) throw new PlatformError("NOT_FOUND", "not found");
    await this.audit(userId, "INTEGRATION_OPTION_REFRESH", id, { stage: "finished", status: r.status, written: r.written.length, requests: r.requests ?? 0, ...(failed ? { errorCode: String(r.errorCode ?? "NETWORK").slice(0, 30) } : {}) });
  }
  async feedRefreshFinished(userId: string, id: string, r: { status: "WRITTEN" | "NOTHING_USABLE"; asOf: string; instruments: ReadonlyArray<{ instrument: string; status: string; bars: number; lastBarAt: string | null }>; snapshots?: Partial<Record<string, string>> }): Promise<void> {
    const ok = r.status === "WRITTEN", newest = r.instruments.map((i) => i.lastBarAt).filter((x): x is string => x !== null).sort().pop() ?? null;
    const detail = { asOf: r.asOf, instruments: r.instruments.slice(0, 12).map((i) => `${i.instrument.slice(0, 30)}=${i.status}:${i.bars}`).join("; ").slice(0, 600), newestBarAt: newest, ...(r.snapshots?.["ohlc"] ? { ohlcSha256: r.snapshots["ohlc"] } : {}), ...(r.snapshots?.["last-price"] ? { lastPriceSha256: r.snapshots["last-price"] } : {}), reason: ok ? "owner_refreshed_market_feed" : "owner_refresh_read_nothing_usable", evidence: "audit:INTEGRATION_FEED_REFRESH" };
    const u = await updateIntegrationInstance(this.d.db, userId, id, { ...(ok ? { dataAt: new Date(r.asOf) } : {}), events: [{ kind: ok ? "FEED_REFRESHED" : "FEED_REFRESH_EMPTY", dimension: "INGESTION", detail, actor: this.actor(userId) }] });
    if (!u.ok) throw new PlatformError("NOT_FOUND", "not found");
    await this.audit(userId, "INTEGRATION_FEED_REFRESH", id, { stage: "finished", status: r.status, usable: r.instruments.filter((i) => i.status === "OK").length, instruments: r.instruments.length });
  }

  /**
   * R4.1: PROVIDER SIGN-IN FROM THE HUB (Kite login, Upstox OAuth 2.0). `loginStart` returns the provider's official sign-in address, built from public configuration and a random state bound to
   * this connection (10 minutes, single use; only its SHA-256 is recorded). No secret is opened and nothing external is called.
   */
  async loginStart(userId: string, id: string): Promise<{ url: string; state: string; expiresAt: string; codeParam: string }> {
    if (!this.writes.allow(`w:${userId}`)) throw new PlatformError("DEPENDENCY_UNAVAILABLE", "too many requests, try again shortly", ["rate_limited"]);
    const cur = await this.load(userId, id), m = this.manifest(cur.providerId), adapter = this.adapterFor(m);
    if (!m.login || !isLoginCapable(adapter)) throw new PlatformError("CONFLICT", "this provider has no sign-in from the hub", ["login_not_supported"]);
    if (cur.disconnectedAt !== null) throw new PlatformError("CONFLICT", "reconnect the integration first", ["disconnected"]);
    const missing = this.loginNeeds(m, cur); if (missing.length) throw new PlatformError("CONFLICT", "save the configuration and the app secret first", [missing.some((x) => x.startsWith("config:")) ? "login_config_missing" : "login_secret_missing"]);
    // PRE-LOGIN HEALTH CHECK: the provider will send the browser to the callback receiver. If it is not really answering right now, the provider's page is not opened at all (no state is issued, nothing is recorded as started).
    if (this.d.loginCallback && !m.login.headless) { const r = await this.d.loginCallback.ready(); if (!r.ok) throw new PlatformError("DEPENDENCY_UNAVAILABLE", "the address the provider returns to is not accepting connections, so the sign-in was not started", ["callback_receiver_not_ready", /^[a-z_]{3,40}$/.test(r.reason) ? r.reason : "not_ready"]); }
    const state = `${id}.${randomBytes(24).toString("base64url")}`, url = adapter.loginUrl(cur.config as Record<string, string | number | boolean>, state, m.login.pkce ? this.pkceChallenge(state) : undefined);
    if (!url) throw new PlatformError("CONFLICT", "save the configuration first", ["login_config_missing"]);
    const expiresAt = new Date(this.now().getTime() + LOGIN_STATE_MS).toISOString();
    await this.audit(userId, "INTEGRATION_LOGIN_START", id, { providerId: m.id });
    await addIntegrationEvent(this.d.db, userId, id, { kind: "LOGIN_STARTED", dimension: "AUTH", detail: { stateHash: createHash("sha256").update(state).digest("hex").slice(0, 48), expiresAt, reason: "user_started_provider_sign_in", evidence: "audit:INTEGRATION_LOGIN_START" }, actor: this.actor(userId) });
    return { url, state, expiresAt, codeParam: m.login.codeParam };
  }
  /**
   * Exchanges the provider's one-time code for a token, SERVER-SIDE, with the stored app secret, and stores the result as a new encrypted credential version. Order: every local check and the
   * single-use state first (no external call on a refusal); then ONE exchange under a timeout, never retried; the plaintext exists only inside this call. Authentication stays PENDING until a
   * connection test proves the token, exactly as for a pasted credential. The response carries no credential.
   */
  async loginComplete(userId: string, id: string, o: { code: unknown; state: unknown }): Promise<{ instance: InstanceView; result: { ok: boolean; errorCode: string | null; version: number | null } }> {
    if (!this.tests.allow(`t:${userId}`)) throw new PlatformError("DEPENDENCY_UNAVAILABLE", "too many requests, try again shortly", ["rate_limited"]);
    if (typeof o.code !== "string" || !/^[A-Za-z0-9_-]{4,128}$/.test(o.code) || typeof o.state !== "string" || !/^[A-Za-z0-9._-]{8,200}$/.test(o.state)) throw new PlatformError("VALIDATION", "the sign-in code or state is not valid");
    const code = o.code, state = o.state, cur = await this.load(userId, id), m = this.manifest(cur.providerId), adapter = this.adapterFor(m);
    if (!m.login || !isLoginCapable(adapter)) throw new PlatformError("CONFLICT", "this provider has no sign-in from the hub", ["login_not_supported"]);
    if (cur.disconnectedAt !== null) throw new PlatformError("CONFLICT", "reconnect the integration first", ["disconnected"]);
    if (this.loginNeeds(m, cur).length) throw new PlatformError("CONFLICT", "save the configuration and the app secret first", ["login_secret_missing"]);
    if (!state.startsWith(`${id}.`)) throw new PlatformError("CONFLICT", "this sign-in was not started for this connection; start again", ["login_state_invalid"]);
    if (!this.d.cipher.configured) throw new PlatformError("DEPENDENCY_UNAVAILABLE", "secure credential storage is not configured on this server", ["secret_store_not_configured"]);
    const env = m.login.pkce ? null : await getActiveIntegrationEnvelope(this.d.db, userId, id); if (!m.login.pkce && !env) throw new PlatformError("CONFLICT", "add a credential first", ["no_credential"]); // PKCE: no app secret exists before the sign-in
    const stateHash = createHash("sha256").update(state).digest("hex").slice(0, 48);
    await this.audit(userId, "INTEGRATION_LOGIN_COMPLETE", id, { providerId: m.id });
    const used = await consumeIntegrationLoginState(this.d.db, userId, id, { stateHash, now: this.now(), actor: this.actor(userId) });
    if (used !== "OK") throw used === "NOT_FOUND" ? new PlatformError("NOT_FOUND", "not found") : new PlatformError("CONFLICT", "this sign-in has expired or was already used; start again", [used === "EXPIRED" ? "login_state_expired" : "login_state_invalid"]);
    let secret: Record<string, string>;
    try { secret = env ? this.d.cipher.open(env.envelope, secretAad({ userId, instanceId: id, version: env.version, providerId: m.id })) : {}; } catch (e) { throw new PlatformError("DEPENDENCY_UNAVAILABLE", "the stored credential could not be opened", [e instanceof SecretStoreError ? e.code.toLowerCase() : "decrypt_failed"]); }
    const ac = new AbortController(), started = this.now().getTime(); let timer: ReturnType<typeof setTimeout> | undefined, ex: ExchangeResult;
    try { ex = await Promise.race([adapter.exchange({ config: cur.config as Record<string, string | number | boolean>, secret, now: this.now, signal: ac.signal }, code, m.login.pkce ? this.pkceVerifier(state) : undefined), new Promise<never>((_, rej) => { timer = setTimeout(() => { ac.abort(); rej(new Error("timeout")); }, this.d.testTimeoutMs ?? 10_000); })]); }
    catch (e) { ex = { ok: false, errorCode: (e as Error)?.message === "timeout" ? "TIMEOUT" : "NETWORK", latencyMs: this.now().getTime() - started }; }
    finally { if (timer) clearTimeout(timer); }
    if (!ex.ok) {
      for (const k of Object.keys(secret)) secret[k] = "";
      await addIntegrationEvent(this.d.db, userId, id, { kind: "LOGIN_FAILED", dimension: "AUTH", detail: { errorCode: ex.errorCode, reason: `provider_refused_the_sign_in_code_${ex.errorCode.toLowerCase()}`, evidence: "audit:INTEGRATION_LOGIN_COMPLETE" }, actor: this.actor(userId) });
      return { instance: await this.get(userId, id), result: { ok: false, errorCode: ex.errorCode, version: null } };
    }
    const next: Record<string, string> = { ...secret, ...ex.secret }, v = validateSecret(m, next);
    let res;
    try {
      if (!v.ok) throw new PlatformError("DEPENDENCY_UNAVAILABLE", "the provider's answer could not be stored", ["bad_response"]);
      res = await appendIntegrationCredential(this.d.db, userId, { instanceId: id, idempotencyKey: `login.${stateHash}`, actor: this.actor(userId), envelope: (version) => this.d.cipher.seal(next, secretAad({ userId, instanceId: id, version, providerId: m.id })) });
    } catch (e) { if (e instanceof SecretStoreError) throw new PlatformError("DEPENDENCY_UNAVAILABLE", "secure credential storage failed", [e.code.toLowerCase()]); throw e; }
    finally { for (const k of Object.keys(secret)) secret[k] = ""; for (const k of Object.keys(ex.secret)) ex.secret[k] = ""; }
    if (!res.ok) throw new PlatformError("NOT_FOUND", "not found");
    const fields = credentialHints(m, next); for (const k of Object.keys(next)) next[k] = "";
    const u = await updateIntegrationInstance(this.d.db, userId, id, { dims: onCredentialStored(dimsOf(cur)), errorCode: null, credentialFields: fields, expiry: expiryFor(m, fields, this.now()),
      events: [{ kind: "LOGIN_COMPLETED", dimension: "AUTH", from: cur.authState, to: "PENDING", detail: { version: res.version, reason: "provider_issued_a_token_not_yet_proven", evidence: res.secretRef }, actor: this.actor(userId) }] });
    if (!u.ok) throw new PlatformError("NOT_FOUND", "not found");
    return { instance: await this.view(userId, u.instance), result: { ok: true, errorCode: null, version: res.version } };
  }

  async enable(userId: string, id: string, by?: { actor: "system:news-feed-schedule"; reason: "enabled_automatically_after_licence_approval" }): Promise<InstanceView> {
    const cur = await this.load(userId, id); this.adapterFor(this.manifest(cur.providerId));
    if (cur.adminState === "ENABLED") return this.view(userId, cur);
    if (this.d.enableGuard) { const why = await this.d.enableGuard(userId, cur, this.manifest(cur.providerId)); if (why) throw new PlatformError("CONFLICT", "an administrator's approval is required before this can be enabled", [why]); }
    await this.audit(userId, "INTEGRATION_ENABLE", id, { providerId: cur.providerId, ...(by ? { by: by.actor, reason: by.reason } : {}) });
    const r = await updateIntegrationInstance(this.d.db, userId, id, { dims: { adminState: "ENABLED" }, guard: (c) => (c.adminState === "ENABLED" ? "ALREADY" : canEnable({ configState: c.configState, authState: c.authState, connectivityState: c.connectivityState, ingestionState: c.ingestionState, qualityState: c.qualityState, adminState: c.adminState }, c.disconnectedAt !== null)), events: [{ kind: "ENABLED", dimension: "ADMIN", from: "DISABLED", to: "ENABLED", detail: { reason: by?.reason ?? "user_enabled_after_passing_test", evidence: "audit:INTEGRATION_ENABLE" }, actor: by?.actor ?? this.actor(userId) }] });
    if (!r.ok && r.reason === "ALREADY") return this.get(userId, id); // a concurrent call already did it: nothing more to record
    if (!r.ok) throw r.reason === "NOT_FOUND" ? new PlatformError("NOT_FOUND", "not found") : new PlatformError("CONFLICT", r.reason === "TEST_REQUIRED" ? "run a successful connection test before enabling" : "the integration cannot be enabled in its current state", [r.reason.toLowerCase()]);
    return this.view(userId, r.instance);
  }
  async disable(userId: string, id: string): Promise<InstanceView> {
    const cur = await this.load(userId, id); if (cur.adminState === "DISABLED") return this.view(userId, cur);
    await this.audit(userId, "INTEGRATION_DISABLE", id, { providerId: cur.providerId });
    const r = await updateIntegrationInstance(this.d.db, userId, id, { dims: { adminState: "DISABLED" }, guard: (c) => (c.adminState === "DISABLED" ? "ALREADY" : null), events: [{ kind: "DISABLED", dimension: "ADMIN", from: "ENABLED", to: "DISABLED", detail: { reason: "user_disabled", evidence: "audit:INTEGRATION_DISABLE" }, actor: this.actor(userId) }] });
    if (!r.ok && r.reason === "ALREADY") return this.get(userId, id);
    if (!r.ok) throw new PlatformError("NOT_FOUND", "not found"); return this.view(userId, r.instance);
  }
  /** Revokes every credential, clears measured state and switches off. History stays; the instance is never deleted. A repeat is a no-op. */
  async disconnect(userId: string, id: string): Promise<InstanceView> {
    const cur = await this.load(userId, id); if (cur.disconnectedAt !== null) return this.view(userId, cur);
    await this.audit(userId, "INTEGRATION_DISCONNECT", id, { providerId: cur.providerId });
    try { await this.hooks.beforeDisconnect?.(userId, cur); } catch { /* best effort: the connection is refused locally once disconnected */ }
    await revokeIntegrationCredentials(this.d.db, userId, id, this.actor(userId));
    const r = await updateIntegrationInstance(this.d.db, userId, id, { dims: onDisconnected(dimsOf(cur)), disconnected: true, errorCode: null, credentialFields: {}, expiry: null, guard: (c) => (c.disconnectedAt !== null ? "ALREADY" : null), events: [{ kind: "DISCONNECTED", dimension: "AUTH", from: cur.authState, to: "REVOKED", detail: { reason: "user_disconnected", evidence: "audit:INTEGRATION_DISCONNECT" }, actor: this.actor(userId) }] });
    if (!r.ok && r.reason === "ALREADY") return this.get(userId, id);
    if (!r.ok) throw new PlatformError("NOT_FOUND", "not found"); return this.view(userId, r.instance);
  }
  async reconnect(userId: string, id: string): Promise<InstanceView> {
    const cur = await this.load(userId, id); if (cur.disconnectedAt === null) return this.view(userId, cur);
    const m = this.d.catalogue.manifests.find((x) => x.id === cur.providerId), refusal = m && this.d.connectGuard ? await this.d.connectGuard(userId, m, id) : null; if (refusal) throw new PlatformError("CONFLICT", "this connection cannot be reconnected", [refusal]);
    await this.audit(userId, "INTEGRATION_RECONNECT", id, { providerId: cur.providerId });
    const r = await updateIntegrationInstance(this.d.db, userId, id, { dims: onReconnected({ configState: cur.configState, authState: cur.authState, connectivityState: cur.connectivityState, ingestionState: cur.ingestionState, qualityState: cur.qualityState, adminState: cur.adminState }), disconnected: null, guard: (c) => (c.disconnectedAt === null ? "ALREADY" : null), events: [{ kind: "RECONNECTED", dimension: "AUTH", from: "REVOKED", to: "NONE", detail: { reason: "user_reconnected", evidence: "audit:INTEGRATION_RECONNECT" }, actor: this.actor(userId) }] });
    if (!r.ok && r.reason === "ALREADY") return this.get(userId, id);
    if (!r.ok) throw new PlatformError("NOT_FOUND", "not found"); return this.view(userId, r.instance);
  }
}
void redact;
