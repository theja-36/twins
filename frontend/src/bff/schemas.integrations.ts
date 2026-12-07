/**
 * Stage 10.2: STRICT relay schemas for the Integration Hub. Responses: undeclared fields are stripped, so even if the backend ever returned a secret or ciphertext field it could not reach the browser. Requests: the BFF rebuilds the upstream body from the
 * parsed values; a secret is accepted ONLY as a map of bounded strings with no whitespace; nothing here can name a user or an owner. Credentials are write-only: no response schema has a field that could carry one.
 */
import { z } from "zod";

const txt = (n = 300) => z.string().max(n), id = z.string().max(64), ts = z.string().max(40);
export const IntegrationManifest = z.object({
  id: txt(40), name: txt(120), version: txt(20), category: z.enum(["MARKET_DATA", "NEWS", "TELEGRAM", "CHARTS", "TECHNICAL_DATA", "ECONOMIC_DATA", "AI", "NOTIFICATIONS", "MESSAGING", "TEST"]),
  classification: z.enum(["OFFICIAL_API", "THIRD_PARTY_SERVICE", "OPEN_SOURCE", "LICENSED_SERVICE", "PUBLIC_DATA", "INTERNAL", "TEST_ONLY"]), hubSupport: z.enum(["FULL", "STATUS_ONLY"]),
  authMethod: z.enum(["NONE", "API_KEY", "API_KEY_SECRET", "OAUTH2", "DEPLOYMENT"]), capabilities: z.array(txt(40)).max(20), docUrl: z.string().url().max(200).nullable(), summary: txt(400), testOnly: z.boolean(), externalSteps: z.array(txt(300)).max(10), licensingNote: txt(400),
  fields: z.array(z.object({ key: txt(40), label: txt(80), type: z.enum(["string", "number", "boolean", "enum"]), required: z.boolean(), secret: z.boolean(), enumValues: z.array(txt(40)).max(20).nullable(), maxLength: z.number().int().nullable(), help: txt(300).nullable() })).max(20),
  /* R4.1: provider sign-in metadata and the documented daily token expiry (text only; no credential). */
  login: z.object({ codeParam: z.enum(["request_token", "code"]), requires: z.object({ config: z.array(txt(40)).max(6), secret: z.array(txt(40)).max(6) }), produces: txt(40), steps: z.array(txt(300)).max(8), headless: z.boolean().optional() }).nullable().default(null),
  tokenExpiry: z.object({ field: txt(40), dailyCutoffIst: z.string().regex(/^\d{2}:\d{2}$/) }).nullable().default(null),
});
export const IntegrationCatalogueRelay = z.object({ manifests: z.array(IntegrationManifest).max(100), secretStore: z.object({ configured: z.boolean() }), grantsApproval: z.literal(false) });
export const IntegrationInstance = z.object({
  id, providerId: txt(40), providerName: txt(120), name: txt(80), scope: z.literal("USER"), hubSupport: z.enum(["FULL", "STATUS_ONLY"]), testOnly: z.boolean(), config: z.record(z.string(), z.union([z.string().max(200), z.number(), z.boolean()])),
  dimensions: z.object({ config: txt(30), auth: txt(30), connectivity: txt(30), ingestion: txt(30), quality: txt(30), admin: txt(30) }),
  summary: z.enum(["NOT_CONFIGURED", "CONFIGURED", "AUTHENTICATION_PENDING", "AUTHENTICATED", "CONNECTED", "RECEIVING_DATA", "DELAYED", "DEGRADED", "FAILED", "EXPIRED", "DISCONNECTED", "DISABLED"]), provenance: z.enum(["LIVE", "DELAYED", "SIMULATED", "UNAVAILABLE"]), disconnected: z.boolean(),
  /* R4.1: credential METADATA only. `hint` is at most the last four characters of a stored field (only where the provider manifest allows it); the schema cannot carry more than four. */
  credential: z.object({ state: z.enum(["NONE", "ACTIVE", "REVOKED"]), activeVersion: z.number().int().nullable(), versions: z.number().int().nonnegative(), storedAt: ts.nullable().default(null),
    fields: z.array(z.object({ key: z.string().regex(/^[a-z][a-z0-9_]{0,40}$/), hint: z.string().regex(/^[\x21-\x7e]{4}$/).nullable() })).max(12).default([]),
    expiry: z.object({ at: ts, basis: z.enum(["PROVIDER_REPORTED", "DOCUMENTED_DAILY_CUTOFF", /* 0116: one year from the stated generation day (Upstox Analytics Token), or 24 hours from when a Dhan token was stored or renewed */ "DOCUMENTED_VALIDITY"]), passed: z.boolean() }).nullable().default(null),
    /* 0116 (Dhan): when TWINS last renewed the token by itself and, while the latest try is a failure, when and why. Times and a fixed code only; null = the provider has no renewal. */
    renewal: z.object({ lastAt: ts.nullable(), lastFailedAt: ts.nullable(), lastErrorCode: txt(60).nullable() }).nullable().optional() }),
  login: z.object({ codeParam: z.enum(["request_token", "code"]), headless: z.boolean().optional(), ready: z.boolean(), missing: z.array(z.string().regex(/^(config|secret):[a-z][a-z0-9_]{0,40}$/)).max(12), tokenStored: z.boolean(), steps: z.array(txt(300)).max(8), /* the installation's own callback receiver: a literal loopback address, or null (the hub's return page) */ returnUrl: z.string().regex(/^http:\/\/127\.0\.0\.1:\d{4,5}(\/[A-Za-z0-9._~-]{1,60}){1,4}$/).nullable().default(null) }).nullable().default(null),
  marketData: z.object({ instruments: z.array(z.object({ id: txt(60), verified: z.boolean() })).max(20) }).nullable().default(null),
  lastTest: z.object({ at: ts.nullable(), ok: z.boolean().nullable(), errorCode: txt(60).nullable() }), lastVerifiedAt: ts.nullable().default(null), lastDataAt: ts.nullable().default(null), createdAt: ts, updatedAt: ts,
});
export const IntegrationInstancesRelay = z.object({ instances: z.array(IntegrationInstance).max(200) });
export const IntegrationInstanceRelay = z.object({ instance: IntegrationInstance });
export const IntegrationCreateRelay = z.object({ instance: IntegrationInstance, created: z.boolean() });
export const IntegrationCredentialRelay = z.object({ instance: IntegrationInstance, version: z.number().int(), created: z.boolean() });
const Evidence = z.record(z.string().regex(/^[A-Za-z]{2,30}$/), z.union([z.string().max(64), z.number().int().min(0).max(100_000), z.boolean(), z.null()])).refine((o) => Object.keys(o).length <= 12, "too many evidence fields");
export const IntegrationTestRelay = z.object({ instance: IntegrationInstance, result: z.object({ ok: z.boolean(), errorCode: txt(60).nullable(), latencyMs: z.number().int().nullable(), authenticated: z.boolean(), receivingData: z.boolean().nullable(), evidence: Evidence.optional() }) });

/** R4-J: provider readiness. Documented capability text plus the user's own connection facts; no credential value can appear (credential NAMES only). */
const Capability = z.object({ name: txt(80), state: z.enum(["AVAILABLE", "REQUIRES_PLAN", "DISABLED", "NOT_IMPLEMENTED", "UNKNOWN"]), reason: txt(200) });
export const ReadinessRow = z.object({
  id: txt(40), name: txt(120), hubProviderIds: z.array(txt(40)).max(5), adapter: z.enum(["IMPLEMENTED", "NOT_IMPLEMENTED"]), adapterPath: txt(200).nullable(),
  docs: z.object({ url: z.string().url().max(200), checked: txt(10), notes: txt(600) }), authentication: txt(200), credentials: z.array(txt(120)).max(6), subscription: txt(300), connectionTest: txt(300),
  capabilities: z.array(Capability).max(12), rateLimits: txt(200), pricing: txt(200), provenance: txt(200), health: txt(200), budget: txt(200), paidCalls: txt(200),
  verification: z.object({ level: z.enum(["NONE", "OFFLINE_CONTRACT_TESTS", "HISTORICAL_EVIDENCE_ONLY"]), note: txt(400) }),
  /** Full-platform audit (25 Nov 2026), Section 2: what depends on this provider. Optional so a server answer recorded before it existed still relays (the stub's captured fixture). */
  dependents: z.object({
    agents: z.array(z.string().regex(/^[a-z0-9-]{3,40}$/)).max(15), aiAgents: z.array(z.string().regex(/^[a-z0-9-]{3,40}$/)).max(15), pipelines: z.array(txt(200)).max(10),
    screens: z.array(z.string().regex(/^\/[a-z0-9/-]{0,40}$/)).max(12), gate: txt(300), ifUnavailable: txt(300),
  }).optional(),
  you: z.object({
    connections: z.number().int().nonnegative(), credentialMissing: z.boolean(), summary: txt(30).nullable(), provenance: txt(20).nullable(), auth: txt(30).nullable(), connectivity: txt(30).nullable(), ingestion: txt(30).nullable(),
    lastSuccessfulTestAt: ts.nullable(), lastDataAt: ts.nullable(), dataFreshness: z.enum(["RECENT", "NOT_RECENT", "NEVER"]), lastErrorCode: txt(60).nullable(), evidence: Evidence.nullable(), lastCheckAt: ts.nullable(), lastCheckVerdict: txt(20).nullable(), hubSupport: z.enum(["FULL", "STATUS_ONLY", "NONE"]),
  }),
});
export const IntegrationReadinessRelay = z.object({ providers: z.array(ReadinessRow).max(30) });
const dec = z.string().max(40).regex(/^-?\d+(\.\d+)?$/).nullable();
export const CanonicalObservation = z.object({
  provider: txt(40), providerInstrumentId: txt(80), canonicalInstrumentId: txt(60), exchange: txt(10), segment: txt(20), symbol: txt(40), type: z.enum(["QUOTE", "CANDLE", "OPTION_SNAPSHOT"]),
  values: z.object({ last: dec, open: dec, high: dec, low: dec, close: dec, volume: dec, openInterest: dec, bid: dec, ask: dec }), currency: txt(8), interval: txt(10).nullable(),
  exchangeTimestamp: ts.nullable(), providerTimestamp: ts.nullable(), ingestedAt: ts, provenance: z.enum(["LIVE", "DELAYED", "HISTORICAL", "FIXTURE", "SIMULATED"]), quality: z.enum(["VALID", "STALE", "UNVERIFIED", "INVALID"]),
  issues: z.array(z.object({ code: txt(40), field: txt(40).optional(), detail: txt(120).optional() })).max(30), responseRef: txt(80).nullable(),
});
export const MarketDataCheck = z.object({
  id, instrument: txt(60), observationType: z.enum(["QUOTE", "CANDLE", "OPTION_SNAPSHOT"]), providers: z.array(txt(40)).max(4), verdict: z.enum(["VALID", "STALE", "UNVERIFIED", "INVALID", "UNAVAILABLE", "AGREE", "CONFLICT", "NOT_COMPARABLE"]),
  observations: z.array(z.object({ provider: txt(40), instanceId: id, ok: z.boolean(), latencyMs: z.number().int().nonnegative().nullable(), errorCode: txt(60).optional(), observation: CanonicalObservation.optional() })).max(4),
  issues: z.array(z.object({ code: txt(40), provider: txt(40).optional(), detail: txt(120).optional() })).max(40), toleranceBps: z.number().int().nullable(), differenceBps: z.string().max(30).nullable(), createdAt: ts,
});
export const MarketDataChecksRelay = z.object({ checks: z.array(MarketDataCheck).max(100) });
export const MarketDataCheckRelay = z.object({ check: MarketDataCheck });
export const IntegrationHistoryRelay = z.object({
  events: z.array(z.object({ at: ts, kind: txt(40), dimension: txt(20).nullable(), from: txt(40).nullable(), to: txt(40).nullable(), detail: z.record(z.string(), z.union([z.string().max(100), z.number(), z.boolean(), z.null()])), actor: txt(80) })).max(100),
  tests: z.array(z.object({ at: ts, ok: z.boolean(), errorCode: txt(60).nullable(), latencyMs: z.number().int().nullable() })).max(100),
  credentials: z.array(z.object({ version: z.number().int(), status: z.enum(["ACTIVE", "ROTATED", "REVOKED"]), keyId: txt(40), createdAt: ts, statusChangedAt: ts })).max(100),
});
/**
 * 26 Nov 2026: MY BROKER ACCOUNT (read-only, the caller's own connection). Every field is a parsed, bounded value from the server; no credential, no e-mail, no name (the server drops them).
 * Amounts are decimal TEXT as the provider sent them. A failed part carries a fixed code only.
 */
const amount = z.string().max(32).regex(/^-?\d+(\.\d+)?(e[+-]?\d+)?$/i).nullable();
const qty = z.number().int().min(-1e12).max(1e12).nullable();
const part = <T extends z.ZodTypeAny>(v: T) => z.union([z.object({ ok: z.literal(true), value: v }), z.object({ ok: z.literal(false), code: txt(40) })]);
const Rejected = z.array(z.object({ index: z.number().int().min(0), reason: txt(40) })).max(500);
const Holding = z.object({ tradingSymbol: txt(60), exchange: txt(8), instrumentToken: z.number().int().positive(), isin: txt(20).nullable(), product: txt(20).nullable(), quantity: z.number().int(), t1Quantity: qty, usedQuantity: qty, authorisedQuantity: qty, openingQuantity: qty, collateralQuantity: qty,
  averagePrice: z.string().max(32), lastPrice: amount, closePrice: amount, pnl: amount, dayChange: amount, dayChangePercentage: amount, authorisedDate: txt(40).nullable(), discrepancy: z.boolean().nullable() });
const Position = z.object({ tradingSymbol: txt(60), exchange: txt(8), instrumentToken: z.number().int().positive(), product: txt(20).nullable(), quantity: z.number().int(), overnightQuantity: qty, multiplier: qty, averagePrice: amount, lastPrice: amount, closePrice: amount, value: amount, pnl: amount, m2m: amount, unrealised: amount, realised: amount,
  buyQuantity: qty, buyPrice: amount, buyValue: amount, sellQuantity: qty, sellPrice: amount, sellValue: amount, dayBuyQuantity: qty, daySellQuantity: qty });
const SegmentMargins = z.object({ enabled: z.boolean(), net: z.string().max(32), available: z.record(z.string().max(40), amount), utilised: z.record(z.string().max(40), amount), missing: z.array(txt(60)).max(30) });
export const BrokerAccountSnapshot = z.object({
  provenance: z.literal("BROKER_ACCOUNT_READ"), fetchedAt: ts, note: txt(300),
  profile: part(z.object({ accountRef: z.string().regex(/^[0-9a-f]{12}$/), userType: txt(30).nullable(), broker: txt(30).nullable(), exchanges: z.array(txt(40)).max(30), products: z.array(txt(40)).max(30), orderTypes: z.array(txt(40)).max(30), dematConsent: txt(20).nullable() })),
  margins: part(z.object({ equity: SegmentMargins.nullable().optional(), commodity: SegmentMargins.nullable().optional() })),
  holdings: part(z.object({ holdings: z.array(Holding).max(500), rejected: Rejected })),
  positions: part(z.object({ net: z.array(Position).max(500), day: z.array(Position).max(500), rejected: Rejected })),
});
export const IntegrationBrokerAccountRelay = z.object({ account: BrokerAccountSnapshot.nullable(), errorCode: txt(60).nullable(), latencyMs: z.number().int().nonnegative() });
/**
 * T4 (5 Dec 2026, kite-session-v1): the one-click Kite sign-in target (GET /integrations/kite/sign-in). STRICT: which of the caller's own Kite connections the page signs in and why; never a
 * credential. The only path the page will POST to is this connection's own login-start route, and the only link it shows is an in-app path.
 */
export const KiteSignInRelay = z.object({
  version: txt(40), state: z.enum(["SIGNED_IN", "SIGN_IN_REQUIRED", "NOT_YET_PROVEN", "NO_KITE_CONNECTION", "MORE_THAN_ONE_CONNECTION"]), instanceId: z.string().uuid().nullable(),
  sessionEndsAt: ts.nullable(), nextCutoffAt: ts, cutoffIst: z.literal("06:00 IST"),
  loginStartPath: z.string().regex(/^\/integrations\/instances\/[0-9a-fA-F-]{36}\/login\/start$/).nullable(), connectionsPath: z.string().regex(/^\/[a-z][a-z0-9/-]{0,79}$/),
});
/**
 * 0116 (7 Dec 2026): which read-only market-data source feeds TWINS (Kite, Upstox or Dhan). STRICT: the caller's OWN choice (KITE when none was made), when it was made, and whether the caller is the market feed owner
 * (the only one who may change it). Never a credential, never another account's choice.
 */
export const MarketDataSourceRelay = z.object({ version: txt(40), source: z.enum(["KITE", "UPSTOX", "DHAN"]), chosenAt: ts.nullable(), feedOwner: z.boolean(), upstoxValidityDays: z.number().int().min(1).max(3650), dhanValidityHours: z.number().int().min(1).max(8760) });
export const INTEGRATION_RELAY_SCHEMAS = { "integrations.marketDataSource": MarketDataSourceRelay, "integrations.kiteSignIn": KiteSignInRelay, "integrations.catalogue": IntegrationCatalogueRelay, "integrations.list": IntegrationInstancesRelay, "integrations.get": IntegrationInstanceRelay, "integrations.history": IntegrationHistoryRelay, "integrations.brokerAccount": IntegrationBrokerAccountRelay, "integrations.readiness": IntegrationReadinessRelay, "integrations.marketDataChecks": MarketDataChecksRelay } as const;

const KEY = /^[A-Za-z0-9_.:-]{8,128}$/;
const ConfigValue = z.union([z.string().min(1).max(200), z.number().finite(), z.boolean()]);
const Config = z.record(z.string().regex(/^[a-z][a-z0-9_]{0,40}$/), ConfigValue).refine((o) => Object.keys(o).length <= 20, "too many fields");
const Secret = z.record(z.string().regex(/^[a-z][a-z0-9_]{0,40}$/), z.string().min(4).max(2048).regex(/^\S+$/)) /* R4: 2048 = the longest manifest field (Dhan, Upstox access tokens) */.refine((o) => Object.keys(o).length >= 1 && Object.keys(o).length <= 10, "1-10 fields");
export const IntegrationCreateBody = z.object({ providerId: z.string().regex(/^[a-z0-9][a-z0-9-]{1,40}$/), name: z.string().trim().min(1).max(80), config: Config.optional() }).strict();
export const IntegrationConfigBody = z.object({ config: Config }).strict();
export const IntegrationCredentialBody = z.object({ secret: Secret, idempotencyKey: z.string().regex(KEY) }).strict();
export const IntegrationEmptyBody = z.object({}).strict();
/** R4.1: provider sign-in. The one-time code and the state are short, fixed-alphabet strings; the sign-in address the browser is sent to can ONLY be on a provider's own sign-in host. */
const LOGIN_STATE = /^[A-Za-z0-9._-]{8,200}$/;
export const IntegrationLoginCompleteBody = z.object({ code: z.string().regex(/^[A-Za-z0-9_-]{4,128}$/), state: z.string().regex(LOGIN_STATE) }).strict();
export const IntegrationLoginStartRelay = z.object({ url: z.string().url().max(800).regex(/^https:\/\/(kite\.zerodha\.com\/connect\/login|api\.upstox\.com\/v2\/login\/authorization\/dialog|openrouter\.ai\/auth)\?/), state: z.string().regex(LOGIN_STATE), expiresAt: ts, codeParam: z.enum(["request_token", "code"]) });
export const IntegrationLoginCompleteRelay = z.object({ instance: IntegrationInstance, result: z.object({ ok: z.boolean(), errorCode: txt(60).nullable(), version: z.number().int().nullable() }) });
export const MarketDataCheckBody = z.object({ instrument: z.enum(["NSE:NIFTY 50", "NSE:NIFTY BANK", "BSE:SENSEX"]), instanceIds: z.array(z.string().uuid()).min(1).max(2) }).strict();
/** Owner feed refresh (owner decisions D3 / D13): the browser names ONE of the user's own connections and nothing else; instruments are fixed on the server. */
export const OwnerFeedRefreshBody = z.object({ instanceId: z.string().uuid() }).strict();
export const OwnerFeedRefreshRelay = z.object({
  status: z.enum(["WRITTEN", "NOTHING_USABLE"]), version: z.string().max(40), provider: z.string().max(60), asOf: z.string().max(40), written: z.array(z.enum(["ohlc", "last-price"])).max(2),
  instruments: z.array(z.object({ instrument: z.string().max(60), status: z.enum(["OK", "NO_DATA", "MALFORMED", "STALE", "PROVIDER_ERROR", "BAD_INSTRUMENT"]), bars: z.number().int().min(0), lastBarAt: z.string().max(40).nullable(), detail: z.string().max(200).nullable() })).max(200),
});
/** Option-data refresh (owner decision D15, a separate button): the browser names ONE of the user's own connections and nothing else; underlyings, expiries and strikes are fixed on the server. No price is relayed, only what was written and why something was left out. */
const OptionKind = z.enum(["instrument-reference", "quotes", "option-quotes", "option-chain"]), sha256 = z.string().regex(/^[0-9a-f]{64}$/);
const OptionFeedBase = { version: z.string().max(40), provider: z.string().max(60), asOf: z.string().max(40) };
export const OwnerOptionFeedRefreshRelay = z.discriminatedUnion("status", [
  z.object({ status: z.literal("PROVIDER_ERROR"), ...OptionFeedBase, stage: z.enum(["REQUEST", "INSTRUMENTS", "INDEX_QUOTES", "OPTION_QUOTES"]), errorCode: z.string().max(40), written: z.array(OptionKind).max(0) }),
  z.object({ status: z.enum(["WRITTEN", "NOTHING_USABLE"]), ...OptionFeedBase, requests: z.number().int().min(0).max(10), referenceAsOf: z.string().max(40), instruments: z.object({ inScope: z.number().int().min(0), rejected: z.number().int().min(0) }),
    underlyings: z.array(z.object({ underlying: z.string().max(30), status: z.enum(["OK", "NO_INDEX_QUOTE", "NO_EXPIRY_LISTED"]), detail: z.string().max(60).nullable(), expiries: z.array(z.string().max(12)).max(2), contracts: z.number().int().min(0) })).max(3),
    kinds: z.array(z.object({ kind: OptionKind, status: z.enum(["included", "omitted", "not_requested"]), requested: z.number().int().min(0), included: z.number().int().min(0), asOf: z.string().max(40).nullable(), missing: z.array(z.object({ reason: z.string().max(60), count: z.number().int().min(0) })).max(8) })).max(4),
    written: z.array(OptionKind).max(4), snapshots: z.object({ "instrument-reference": sha256, quotes: sha256, "option-quotes": sha256, "option-chain": sha256 }).partial().strict() }),
]);
/** 0116: the feed owner names a source and nothing else. */
export const MarketDataSourceBody = z.object({ source: z.enum(["KITE", "UPSTOX", "DHAN"]) }).strict();
export const INTEGRATION_WRITE_BODIES = { "integrations.marketDataSourceSet": MarketDataSourceBody, "integrations.marketFeedRefresh": OwnerFeedRefreshBody, "integrations.optionDataRefresh": OwnerFeedRefreshBody, "integrations.create": IntegrationCreateBody, "integrations.configure": IntegrationConfigBody, "integrations.credentials": IntegrationCredentialBody, "integrations.credentialsRevoke": IntegrationEmptyBody, "integrations.test": IntegrationEmptyBody, "integrations.enable": IntegrationEmptyBody, "integrations.disable": IntegrationEmptyBody, "integrations.disconnect": IntegrationEmptyBody, "integrations.reconnect": IntegrationEmptyBody, "integrations.marketDataCheck": MarketDataCheckBody, "integrations.loginStart": IntegrationEmptyBody, "integrations.loginComplete": IntegrationLoginCompleteBody } as const;
export const INTEGRATION_WRITE_RESPONSES = { "integrations.marketDataSourceSet": MarketDataSourceRelay, "integrations.marketFeedRefresh": OwnerFeedRefreshRelay, "integrations.optionDataRefresh": OwnerOptionFeedRefreshRelay, "integrations.create": IntegrationCreateRelay, "integrations.configure": IntegrationInstanceRelay, "integrations.credentials": IntegrationCredentialRelay, "integrations.credentialsRevoke": IntegrationInstanceRelay, "integrations.test": IntegrationTestRelay, "integrations.enable": IntegrationInstanceRelay, "integrations.disable": IntegrationInstanceRelay, "integrations.disconnect": IntegrationInstanceRelay, "integrations.reconnect": IntegrationInstanceRelay, "integrations.marketDataCheck": MarketDataCheckRelay, "integrations.loginStart": IntegrationLoginStartRelay, "integrations.loginComplete": IntegrationLoginCompleteRelay } as const;
