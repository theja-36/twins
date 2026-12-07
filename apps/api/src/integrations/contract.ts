/**
 * THE COMMON PROVIDER CONTRACT (Stage 10.1). A provider is described by a MANIFEST (identity, how it authenticates, the typed configuration it needs, the capabilities it really has) and, when the hub can drive it, an ADAPTER that tests a
 * connection. Capabilities are OPTIONAL interfaces: a provider implements only what it supports (no forced stubs). Adapters are isolated, receive configuration and secrets as plain arguments (never from the database or the environment),
 * must not log them, and report outcomes as FIXED error codes. `hubSupport` is honest: FULL = the hub can configure, authenticate and test it; STATUS_ONLY = shown with real status but not connectable from the browser (deployment-level secrets or a login flow that is not a form).
 */
export const AUTH_METHODS = ["NONE", "API_KEY", "API_KEY_SECRET", "OAUTH2", "DEPLOYMENT"] as const;
export type AuthMethod = (typeof AUTH_METHODS)[number];
export const CATEGORIES = ["MARKET_DATA", "NEWS", "TELEGRAM", "CHARTS", "TECHNICAL_DATA", "ECONOMIC_DATA", "AI", "NOTIFICATIONS", "MESSAGING", "TEST"] as const;
export type Category = (typeof CATEGORIES)[number];
export const CLASSIFICATIONS = ["OFFICIAL_API", "THIRD_PARTY_SERVICE", "OPEN_SOURCE", "LICENSED_SERVICE", "PUBLIC_DATA", "INTERNAL", "TEST_ONLY"] as const;
export type Classification = (typeof CLASSIFICATIONS)[number];

export interface ConfigField {
  key: string; label: string; type: "string" | "number" | "boolean" | "enum";
  required: boolean;
  /** true = a SECRET: written only through the credential endpoint, encrypted, never returned. false = plain configuration, stored and returned as is. */
  secret: boolean;
  /** Regular-expression source a string value must match (anchored by the validator). */
  pattern?: string; maxLength?: number; min?: number; max?: number; enumValues?: readonly string[]; help?: string;
  /** R4.1: for a SECRET field only. "LAST4" lets the hub remember the last four characters (and only when the value has at least 24) so a person can recognise which credential is stored. Absent = nothing about the value is kept. */
  hint?: "LAST4";
}
export const CAPABILITIES = ["API_KEY", "OAUTH", "STREAMING", "WEBHOOK", "POLLING", "USAGE_REPORTING", "COST_REPORTING", "CREDENTIAL_ROTATION", "DISCONNECT", "TEST_CONNECTION"] as const;
export type Capability = (typeof CAPABILITIES)[number];

export interface ProviderManifest {
  id: string; version: string; name: string; category: Category; classification: Classification; hubSupport: "FULL" | "STATUS_ONLY";
  authMethod: AuthMethod; fields: readonly ConfigField[]; capabilities: readonly Capability[];
  docUrl: string | null; summary: string;
  /** Never offered outside a deployment that opts in (a test double must not appear in production). */
  testOnly?: boolean;
  /** How data receipt is PROVEN. "COLLECTION" (news feeds, websites): only a collection that stored evidence counts; a connection test that saw usable entries proves the source can be read, not
   *  that data was received, so it never sets ingestion, quality or the last-data time. Absent = the connection test itself fetches the data (brokers). */
  dataProof?: "COLLECTION";
  /** For STATUS_ONLY: what a person must do outside the hub, in plain words. */
  externalSteps?: readonly string[];
  /** Honest statement of cost / licensing: unknown stays unknown. */
  licensingNote: string;
  /** R4.1: the provider DOCUMENTS that the named secret field stops working every day at this IST time ("HH:MM"). Used only to record the earliest plausible expiry; never to extend trust. */
  tokenExpiry?: { field: string; dailyCutoffIst: string; source: string };
  /** The provider DOCUMENTS that the named secret field is valid for `days` days from the day it was generated (Upstox Analytics Token: one year). The day is the non-secret configuration field
   *  `generatedOnConfig` (YYYY-MM-DD, as the person states it); without it, the day the credential was stored. The recorded expiry is the START (IST) of the anniversary day: the earliest plausible end. */
  tokenValidity?: { field: string; days: number; generatedOnConfig: string; source: string };
  /** The provider DOCUMENTS that the named secret field is valid for `hours` hours from the moment it is ISSUED (Dhan access token: 24 hours). Recorded only when the credential is stored or
   *  renewed and the provider reported no time of its own; a later passing test never extends it. A pasted token may have been generated earlier, so this is an upper bound until the provider
   *  reports the real time or TWINS renews the token (then it is exact). */
  tokenLifetime?: { field: string; hours: number; source: string };
  /** R4.1: the provider has an official browser sign-in that issues `produces` (a secret field). `requires` are the configuration and secret fields that must exist before sign-in can start; `codeParam` is the query parameter the provider sends back. */
  login?: { codeParam: "request_token" | "code"; requires: { config: readonly string[]; secret: readonly string[] }; produces: string; steps: readonly string[]; /** OAuth PKCE (S256): no app secret; the server derives the verifier from the single-use state. */ pkce?: true; /** the provider shows the code for the person to paste back (no callback receiver involved). */ headless?: true };
}

export const ERROR_CODES = ["AUTH_FAILED", "PERMISSION_DENIED", "CREDENTIAL_EXPIRED", "RATE_LIMITED", "TIMEOUT", "NETWORK", "SERVER_ERROR", "BAD_RESPONSE", "NOT_SUPPORTED"] as const;
export type ErrorCode = (typeof ERROR_CODES)[number];
export interface TestContext { config: Readonly<Record<string, string | number | boolean>>; secret: Readonly<Record<string, string>>; now: () => Date; signal: AbortSignal }
/** `authenticated` and `receivingData` are separate facts: a successful login says nothing about data flowing (`receivingData: null` = not measured). */
export interface TestResult {
  ok: boolean; errorCode: ErrorCode | null; latencyMs: number; authenticated: boolean; receivingData: boolean | null;
  /** R4: bounded, NON-PERSONAL facts the provider itself reported during the test (e.g. Dhan's data-plan status), as fixed enum strings. Never a credential, a name, an e-mail or an account id. */
  evidence?: Readonly<Record<string, string | number | boolean | null>>;
  /** R4.1: when the PROVIDER itself states when this credential stops working (ISO-8601 UTC). Never an estimate. */
  credentialExpiresAt?: string;
}
export interface ProviderAdapter { readonly manifest: ProviderManifest; test(ctx: TestContext): Promise<TestResult> }
/** Evidence keys and values an adapter may report (anything else is dropped before it is stored). */
export const EVIDENCE_KEYS: Readonly<Record<string, readonly (string | boolean | null)[]>> = {
  dataPlan: ["ACTIVE", "INACTIVE", "UNKNOWN"], accountActive: [true, false, null], tokenExpiry: ["VALID", "EXPIRED", "UNKNOWN"], quoteTimestamp: ["EXCHANGE", "PROVIDER_ONLY", "ABSENT", "UNPARSABLE", "NOT_REQUESTED"], plan: ["personal", "connect"],
  /** D49/D50: whether the OpenRouter key carries a provider-side credit limit and how it resets (never the amount or the usage). Informational: TWINS's own budget never depends on it. */ keyLimit: ["MONTHLY", "OTHER_RESET", "NO_RESET", "NOT_SET"],
  /** Web Intelligence: which check a website connection test stopped at, and the site's HTTP answer when it refused (adapters/webCrawler.ts). */
  webCheck: ["REACHED", "SETTINGS_INVALID", "START_PAGE_NOT_ALLOWED", "ROBOTS_DISALLOWED", "ROBOTS_REFUSED", "ROBOTS_UNREACHABLE", "ROBOTS_TOO_LARGE", "PAGE_REFUSED", "PAGE_RATE_LIMITED", "PAGE_SERVER_ERROR", "PAGE_BAD_RESPONSE", "ADDRESS_REFUSED", "RESPONSE_TOO_LARGE", "EGRESS_REFUSED", "TIMEOUT", "NETWORK", /* Phase 2.1: refused before any request, the terms are not eligible */ "TERMS_NOT_APPROVED", "TERMS_OUTDATED", "TERMS_EVIDENCE_MISSING"],
  webHttpStatus: ["401", "403", "429", "451", "OTHER_4XX", "5XX", "OTHER"],
  /** RSS / Atom (21 Nov 2026): how the feed answered (news/feedFetch.ts FEED_RESPONSE_CLASSES) and the HTTP status class, so a test says what actually happened. */
  feedCheck: ["FEED_OK", "FEED_EMPTY", "NOT_MODIFIED", "NOT_A_FEED", "FEED_UNSAFE_CONSTRUCT", "FEED_TOO_LARGE", "REDIRECTED", "HTTP_REFUSED", "RATE_LIMITED", "SERVER_ERROR", "HTTP_ERROR", "ADDRESS_REFUSED", "NETWORK_ERROR", "TIMEOUT"],
  feedHttp: ["2XX", "304", "3XX", "401", "403", "418", "429", "451", "OTHER_4XX", "5XX", "NONE"],
  feedRedirectAllowed: [true, false, null],
};
/** Counts an adapter may report (non-negative integers, bounded): entries a feed listed, how many would be accepted as evidence, how many have a time without a zone. */
export const EVIDENCE_COUNTS: ReadonlySet<string> = new Set(["feedItems", "feedUsable", "feedNoZone", "feedNoTime", "feedBadTime"]);
/** A host name an adapter may report (where a feed redirects to). Only a plain host name passes; never a path or a query. */
export const EVIDENCE_HOSTS: ReadonlySet<string> = new Set(["feedRedirectHost"]);
const HOST_VALUE = /^(?=.{1,64}$)[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/;
export function cleanEvidence(e: TestResult["evidence"]): Record<string, string | number | boolean | null> {
  const out: Record<string, string | number | boolean | null> = {};
  for (const [k, v] of Object.entries(e ?? {})) {
    if (EVIDENCE_COUNTS.has(k)) { if (typeof v === "number" && Number.isInteger(v) && v >= 0 && v <= 100_000) out[k] = v; continue; }
    if (EVIDENCE_HOSTS.has(k)) { if (typeof v === "string" && HOST_VALUE.test(v)) out[k] = v; continue; }
    if (typeof v !== "number" && EVIDENCE_KEYS[k]?.includes(v)) out[k] = v;
  }
  return out;
}

/**
 * R4-E: an adapter that can fetch ONE canonical observation (read-only) for an allow-listed instrument. The observation is built and validated by the shared canonical contract
 * (@twins/shared marketdata); an observation that fails validation is still returned (quality INVALID, with its issues) so the person sees exactly why it was refused.
 */
export type ObserveResult = { ok: true; observation: import("@twins/shared").CanonicalObservation; latencyMs: number } | { ok: false; errorCode: ErrorCode; latencyMs: number };
export interface MarketDataCapable { observe(ctx: TestContext, canonicalInstrumentId: string): Promise<ObserveResult> }
/**
 * Historical price bars for one canonical instrument through the user's OWN authenticated connection (owner decision D13: used only by the owner feed, on the feed owner's own refresh action).
 * Read-only. The bar still forming at the time of the call is dropped (`openBarDropped`): its values are still changing. A malformed answer fails the whole series; nothing is repaired.
 */
export interface CandleBar { t: string; o: number; h: number; l: number; c: number; v: number | null }
export type CandlesResult = { ok: true; bars: CandleBar[]; openBarDropped: boolean; latencyMs: number } | { ok: false; errorCode: ErrorCode; latencyMs: number };
export interface CandleCapable { candles(ctx: TestContext, canonicalInstrumentId: string, q: { intervalSeconds: number; from: Date; to: Date }): Promise<CandlesResult> }
export const isCandleCapable = (a: ProviderAdapter): a is ProviderAdapter & CandleCapable => typeof (a as Partial<CandleCapable>).candles === "function";
/**
 * A user's OWN broker account, read-only (26 Nov 2026, admin/trader integration correction): profile (personal fields dropped), funds and margins, holdings and positions, read through the
 * user's own connection and token only. Nothing here places, modifies or cancels anything. Kite supplies no timestamp for these reads, so `fetchedAt` is TWINS's local clock.
 */
export type AccountPart<T> = { ok: true; value: T } | { ok: false; code: string };
export interface BrokerAccountSnapshot {
  provenance: "BROKER_ACCOUNT_READ"; fetchedAt: string; note: string;
  profile: AccountPart<unknown>; margins: AccountPart<unknown>; holdings: AccountPart<unknown>; positions: AccountPart<unknown>;
}
export type AccountResult = { ok: true; snapshot: BrokerAccountSnapshot; latencyMs: number } | { ok: false; errorCode: ErrorCode; latencyMs: number };
export interface AccountCapable { account(ctx: TestContext): Promise<AccountResult> }
export const isAccountCapable = (a: ProviderAdapter): a is ProviderAdapter & AccountCapable => typeof (a as Partial<AccountCapable>).account === "function";
/**
 * OPTION DATA through the user's OWN authenticated connection (owner decision D15: used only by the owner feed's option refresh, on the feed owner's own button press; a SEPARATE action from the
 * price-bar refresh). Read-only. The adapter returns finished snapshot documents in the engines' own formats, already validated by the engines' parsers, plus a report of what was left out and why.
 * It derives nothing: a provider that publishes no implied volatility or greeks leaves them null.
 */
export const OPTION_DOCUMENT_KINDS = ["instrument-reference", "quotes", "option-quotes", "option-chain"] as const;
export type OptionDocumentKind = (typeof OPTION_DOCUMENT_KINDS)[number];
export interface OptionDataQuery { /** Underlyings as the engines name them (`NIFTY`, `BANKNIFTY`). */ underlyings: readonly string[]; optionExpiries: number; quoteStrikesEachSide: number; chainStrikesEachSide: number; underlyingWindowMs: number; maxQuoteAgeMs: number; futureToleranceMs: number }
export interface OptionKindReport { kind: OptionDocumentKind; status: "included" | "omitted" | "not_requested"; requested: number; included: number; asOf: string | null; /** Fixed reason codes with how many entries each left out (never provider text). */ missing: Array<{ reason: string; count: number }> }
export interface OptionUnderlyingReport { underlying: string; status: "OK" | "NO_INDEX_QUOTE" | "NO_EXPIRY_LISTED"; detail: string | null; expiries: string[]; contracts: number }
export type OptionDataResult =
  | { ok: true; documents: Partial<Record<OptionDocumentKind, Record<string, unknown>>>; kinds: OptionKindReport[]; underlyings: OptionUnderlyingReport[]; referenceAsOf: string; instruments: { inScope: number; rejected: number }; requests: number; latencyMs: number }
  | { ok: false; errorCode: ErrorCode; stage: "REQUEST" | "INSTRUMENTS" | "INDEX_QUOTES" | "OPTION_QUOTES"; latencyMs: number };
export interface OptionDataCapable { optionData(ctx: TestContext, q: OptionDataQuery): Promise<OptionDataResult> }
export const isOptionDataCapable = (a: ProviderAdapter): a is ProviderAdapter & OptionDataCapable => typeof (a as Partial<OptionDataCapable>).optionData === "function";
export const isMarketDataCapable = (a: ProviderAdapter): a is ProviderAdapter & MarketDataCapable => typeof (a as Partial<MarketDataCapable>).observe === "function";

/**
 * R4.1: an adapter whose provider has an official browser sign-in. `loginUrl` builds the provider's sign-in address from NON-SECRET configuration and an opaque state (null when the configuration
 * is incomplete). `exchange` swaps the provider's one-time code for a token, server-side, using the stored app secret; it returns ONLY the secret fields to add (never personal data from the
 * provider's answer). Neither may log, echo or persist anything.
 */
export type ExchangeResult = { ok: true; secret: Record<string, string>; latencyMs: number } | { ok: false; errorCode: ErrorCode; latencyMs: number };
export interface LoginCapable { loginUrl(config: Readonly<Record<string, string | number | boolean>>, state: string, codeChallenge?: string): string | null; exchange(ctx: TestContext, code: string, codeVerifier?: string): Promise<ExchangeResult> }
export const isLoginCapable = (a: ProviderAdapter): a is ProviderAdapter & LoginCapable => typeof (a as Partial<LoginCapable>).loginUrl === "function" && typeof (a as Partial<LoginCapable>).exchange === "function";

/**
 * An adapter whose provider DOCUMENTS a call that renews a still-valid credential (Dhan: GET /v2/RenewToken, "another 24 hours of validity"). `renew` makes that call with the stored credential
 * and then PROVES the new credential with one read-only call before reporting success: `secret` holds ONLY the secret fields to replace. Any other answer (malformed, another account's, or a
 * new credential the provider then refuses) is a failure and nothing is to be stored: the old credential stays. It never logs, echoes or persists anything, and never signs in.
 */
export type RenewResult = { ok: true; secret: Record<string, string>; /** When the PROVIDER states the renewed credential stops working (ISO-8601 UTC); absent = it stated none. */ credentialExpiresAt?: string; latencyMs: number } | { ok: false; errorCode: ErrorCode; /** Where it stopped: the renewal call itself, or the proof of the new credential. */ stage: "RENEW" | "VERIFY"; latencyMs: number };
export interface RenewCapable { renew(ctx: TestContext): Promise<RenewResult> }
export const isRenewCapable = (a: ProviderAdapter): a is ProviderAdapter & RenewCapable => typeof (a as Partial<RenewCapable>).renew === "function";

// optional capability interfaces (implemented only by adapters that support them)
export interface OAuthCapable { authorizeUrl(state: string, redirectUri: string): string; exchangeCode(code: string, verifier: string, redirectUri: string): Promise<{ ok: boolean }> }
export interface StreamingCapable { startStream(ctx: TestContext): Promise<{ stop(): void }> }
export interface WebhookCapable { verifySignature(headers: Record<string, string>, rawBody: string, secret: string, now: Date): boolean }
export interface UsageReportingCapable { usage(ctx: TestContext, since: Date): Promise<{ requests: number | null; asReportedBy: "provider" | "twins-estimate" }> }
export interface CredentialRotationCapable { validateRotation(ctx: TestContext): Promise<TestResult> }

const KEY = /^[a-z][a-z0-9_]{0,40}$/;
/** Validates configuration (NON-secret fields only) against the manifest. Unknown keys are refused; types, patterns, bounds and enums are enforced. Returns the cleaned config. */
export function validateConfig(m: ProviderManifest, input: unknown): { ok: true; config: Record<string, string | number | boolean>; complete: boolean } | { ok: false; reasons: string[] } {
  if (typeof input !== "object" || input === null || Array.isArray(input)) return { ok: false, reasons: ["config must be an object"] };
  const fields = m.fields.filter((f) => !f.secret), known = new Map(fields.map((f) => [f.key, f])), out: Record<string, string | number | boolean> = {}, reasons: string[] = [];
  for (const [k, v] of Object.entries(input as Record<string, unknown>)) {
    if (!KEY.test(k)) { reasons.push(`invalid key: ${k.slice(0, 30)}`); continue; }
    const f = known.get(k); if (!f) { reasons.push(m.fields.some((x) => x.key === k && x.secret) ? `secret field ${k} is written through the credential endpoint, not configuration` : `unknown field: ${k}`); continue; }
    if (f.type === "string") { if (typeof v !== "string" || v.length === 0 || v.length > (f.maxLength ?? 200) || /[\u0000-\u001f]/.test(v) || (f.pattern && !new RegExp(`^(?:${f.pattern})$`).test(v))) reasons.push(`invalid value for ${k}`); else out[k] = v; }
    else if (f.type === "number") { if (typeof v !== "number" || !Number.isFinite(v) || (f.min !== undefined && v < f.min) || (f.max !== undefined && v > f.max)) reasons.push(`invalid value for ${k}`); else out[k] = v; }
    else if (f.type === "boolean") { if (typeof v !== "boolean") reasons.push(`invalid value for ${k}`); else out[k] = v; }
    else if (typeof v !== "string" || !f.enumValues?.includes(v)) reasons.push(`invalid value for ${k}`); else out[k] = v;
  }
  if (reasons.length) return { ok: false, reasons };
  return { ok: true, config: out, complete: fields.every((f) => !f.required || out[f.key] !== undefined) };
}
/** Validates a SECRET payload: exactly the manifest's secret fields (required ones present), strings only, bounded. */
export function validateSecret(m: ProviderManifest, input: unknown): { ok: true; secret: Record<string, string> } | { ok: false; reasons: string[] } {
  if (typeof input !== "object" || input === null || Array.isArray(input)) return { ok: false, reasons: ["secret must be an object"] };
  const fields = m.fields.filter((f) => f.secret), known = new Map(fields.map((f) => [f.key, f])), out: Record<string, string> = {}, reasons: string[] = [];
  for (const [k, v] of Object.entries(input as Record<string, unknown>)) {
    const f = known.get(k); if (!f) { reasons.push(`unknown secret field: ${k.slice(0, 30)}`); continue; }
    if (typeof v !== "string" || v.length < 4 || v.length > (f.maxLength ?? 512) || /[\u0000-\u001f\s]/.test(v) || (f.pattern && !new RegExp(`^(?:${f.pattern})$`).test(v))) reasons.push(`invalid value for ${k}`); else out[k] = v;
  }
  for (const f of fields) if (f.required && out[f.key] === undefined) reasons.push(`missing: ${f.key}`);
  if (fields.length > 0 && reasons.length === 0 && Object.keys(out).length === 0) reasons.push("missing: credential"); // R4.1: a manifest whose secret fields are all optional (sign-in providers) still needs at least one
  return reasons.length ? { ok: false, reasons } : { ok: true, secret: out };
}
