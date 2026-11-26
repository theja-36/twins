import type { ProviderReadinessFacts } from "@twins/database";
import type { Catalogue } from "./catalogue.js";
import type { InstanceView } from "./service.js";

/**
 * R4-A / R4-J: PROVIDER READINESS. One entry per external provider TWINS knows, stating from the code and the official documentation (read 2026-11-15) what exists, what it needs, and what has
 * actually been proven. It is merged at request time with the user's OWN connection facts (tests, data flow, provider evidence, verification checks); nothing here claims a state that no
 * recorded fact supports. Rules:
 *  - `verification` is the strongest evidence that exists in THIS repository's records. Historical evidence (a past run) is labelled as such and is never presented as current.
 *  - Capability states: AVAILABLE (implemented and reachable when connected), REQUIRES_PLAN (implemented; the provider gates it behind a plan), DISABLED (implemented but deliberately not
 *    offered: the reason says why), NOT_IMPLEMENTED, UNKNOWN (documentation insufficient).
 *  - A paid call (an AI completion, an Apify actor run) is never part of a connection test; `paidCalls` says how it is gated.
 */
export type CapabilityState = "AVAILABLE" | "REQUIRES_PLAN" | "DISABLED" | "NOT_IMPLEMENTED" | "UNKNOWN";
export interface Capability { name: string; state: CapabilityState; reason: string }
export type VerificationLevel = "NONE" | "OFFLINE_CONTRACT_TESTS" | "HISTORICAL_EVIDENCE_ONLY";
export interface ProviderReadiness {
  id: string; name: string; hubProviderIds: readonly string[]; adapter: "IMPLEMENTED" | "NOT_IMPLEMENTED"; adapterPath: string | null;
  docs: { url: string; checked: string; notes: string };
  authentication: string; credentials: readonly string[]; subscription: string; connectionTest: string;
  capabilities: readonly Capability[]; rateLimits: string; pricing: string; provenance: string; health: string; budget: string; paidCalls: string;
  verification: { level: VerificationLevel; note: string };
  /** 2026-11-25 (full-platform audit, Section 2): WHAT DEPENDS ON THIS PROVIDER, taken from the wiring in the code (the launcher's environment, the worker's provider resolution, the AI
   *  agents' evidence sources and the screens that render its data), never from intent. An empty list means nothing in the code consumes it today. `gate` names the switch or condition
   *  that must also hold before the dependency is live, so a reader never mistakes a wired dependency for an active one. */
  dependents: ProviderDependents;
}
export interface ProviderDependents {
  /** Deterministic research agents (`PRODUCTION_AGENT_IDS`) that read this provider's data, directly or through a file it feeds. */
  agents: readonly string[];
  /** AI agents (`apps/api/src/ai/agents.ts`) whose evidence comes from this provider's data. AI output is advisory only. */
  aiAgents: readonly string[];
  /** Pipelines and jobs that consume it. */
  pipelines: readonly string[];
  /** Screens (navigation paths) that show its data or its state. */
  screens: readonly string[];
  /** What must also be switched on or present before the dependency is live. */
  gate: string;
  /** What a person sees when the provider is unavailable. Nothing downstream is invented: it degrades to UNAVAILABLE or stops. */
  ifUnavailable: string;
}
const CHECKED = "2026-11-15";
const A = (name: string, reason: string): Capability => ({ name, state: "AVAILABLE", reason });
const P = (name: string, reason: string): Capability => ({ name, state: "REQUIRES_PLAN", reason });
const D = (name: string, reason: string): Capability => ({ name, state: "DISABLED", reason });
const N = (name: string, reason: string): Capability => ({ name, state: "NOT_IMPLEMENTED", reason });
const U = (name: string, reason: string): Capability => ({ name, state: "UNKNOWN", reason });

export const PROVIDER_READINESS: readonly ProviderReadiness[] = [
  { id: "kite", name: "Zerodha Kite Connect", hubProviderIds: ["kite"], adapter: "IMPLEMENTED", adapterPath: "packages/kite, apps/api/src/integrations/adapters/kite.ts",
    docs: { url: "https://kite.trade/docs/connect/v3/", checked: CHECKED, notes: "Quote `timestamp` is documented as the exchange timestamp of the quote packet; /quote/ltp and /quote/ohlc carry no timestamp. Rate limits: quote 1/s, historical 3/s, other 10/s. Tokens expire at 06:00 the next day." },
    authentication: "Sign in from the hub (R4.1): Zerodha login -> request_token -> POST /session/token (SHA-256 checksum); or paste today's access token", credentials: ["api_key (configuration; public)", "api_secret", "access_token (issued by the sign-in)", "plan"], subscription: "Market data, WebSocket and historical candles need the paid Connect plan (vendor plan page read 2026-10-31); the Personal plan has none.",
    connectionTest: "GET /user/profile (authentication), then on the Connect plan one GET /quote for NSE:NIFTY 50 judged by its exchange timestamp",
    capabilities: [A("Sign-in from the hub", "R4.1: the one-time request_token is exchanged on the server; the token is stored encrypted and expires at 06:00 IST"), A("Profile / session check", "GET /user/profile"), P("Full quote with exchange timestamp", "Connect plan; refused locally on Personal"), P("Historical candles", "Connect plan; 3 requests/s"), P("WebSocket ticks", "Connect plan; decoding verified for two layouts only (2026-10-31)"), A("Instrument master", "CSV dump; parser reconciled with the real dump of 2026-10-31"), D("LTP / day OHLC as a price", "No upstream timestamp: TWINS refuses to treat them as a dated price"), D("Account snapshot: profile, funds and margins", "Implemented read-only in packages/kite/src/account.ts (25 Nov 2026; GET only, personal fields dropped, no broker timestamp so the local fetch time is labelled as such); not offered in the hub until the owner approves showing broker account data"), D("Holdings and positions", "Read-only reads implemented in the hub layer (apps/api/src/integrations/brokerAccount.ts, 26 Nov 2026; parsers in packages/kite/src/account.ts); packages/kite stays free of portfolio paths; not offered in the hub until the owner approves showing broker account data"), D("Orders, GTT, positions changes", "Read-only by design: the client has no write method")],
    rateLimits: "Quote 1/s, historical 3/s, all other 10/s (exceptions page)", pricing: "Connect plan INR 500/month (vendor page read 2026-10-31); not re-verified", provenance: "LIVE when fresh; STALE/UNVERIFIED otherwise; historical candles HISTORICAL",
    health: "Hub test + quote freshness; feed runtime status file; R3 heartbeats for the feed process", budget: "No per-call cost (subscription)", paidCalls: "None per call",
    dependents: { agents: ["instrument-verification-v1", "technical-structure-v1", "price-action-v1", "liquidity-v1", "options-risk-v1", "historical-pattern-v1"], aiAgents: ["options-explanation"],
      pipelines: ["Owner market feed refresh (price bars, last price, instrument reference)", "Option data refresh (quotes, option quotes, chain with open interest)", "Opportunity scanner (opportunity_queue)", "Contract choice for index candidates (D22)", "Paper fills, marks, exits and stop moves (worker management loop and the API price source)", "Market data verification (hub)"],
      screens: ["/integrations", "/opportunities", "/research", "/paper", "/portfolio"], gate: "The feed owner's daily Kite sign-in (the token ends 06:00 IST) and a press of the refresh buttons; the files are re-read by the worker and the API",
      ifUnavailable: "No price bars, quotes or option data: the scanner finds nothing, the six market agents report UNAVAILABLE, and a paper order cannot fill (a fill needs a price under 60 seconds old)." },
    verification: { level: "HISTORICAL_EVIDENCE_ONLY", note: "One read-only run on 2026-10-31 (closed market, all values stale): authentication, instruments, REST, historical and WebSocket decoding passed. That is past evidence, not current verification." } },
  { id: "dhan", name: "DhanHQ", hubProviderIds: ["dhan"], adapter: "IMPLEMENTED", adapterPath: "apps/api/src/integrations/adapters/dhan.ts, packages/providers/src/dhanOptionChain.ts",
    docs: { url: "https://dhanhq.co/docs/v2/", checked: CHECKED, notes: "Only /marketfeed/quote has `last_trade_time`, with an undefined format (example \"01/01/1980 00:00:00\"). Profile `tokenValidity` has no stated zone; `dataPlan` reports the Data API subscription. Quote APIs 1/s; data APIs 5/s, 100 000/day." },
    authentication: "Access token from the Dhan web console (24 h) or the API key/secret consent flow; headers access-token + client-id", credentials: ["client_id", "access_token"], subscription: "Market data needs Dhan's Data API plan (the profile reports `dataPlan`)",
    connectionTest: "GET /v2/profile: token validity (read conservatively as IST and recorded as the credential's expiry), client id match, data-plan status as evidence",
    capabilities: [A("Profile / token validity", "GET /v2/profile"), D("Quote freshness", "No documented exchange timestamp: receivingData stays null and Dhan quotes never count as fresh"), A("Option chain import (file)", "Owner-run import; provider-reported Greeks and IV labelled as Dhan's"), N("Hub market-data verification", "No exchange timestamp and the index security-id mapping is not verified"), D("Orders", "Never: read-only use only")],
    rateLimits: "Quote 1/s; data 5/s and 100 000/day; non-trading 20/s (docs index)", pricing: "UNKNOWN (not stated on the pages read)", provenance: "UNVERIFIED (no exchange time)",
    health: "Hub test (profile)", budget: "No per-call cost tracked", paidCalls: "None",
    dependents: { agents: [], aiAgents: [], pipelines: ["Owner-run option chain import to a file (npm run options:import-dhan); not wired into the persistent instance"], screens: ["/integrations"],
      gate: "A Dhan connection and an owner-run import", ifUnavailable: "Nothing on the persistent instance depends on Dhan today." },
    verification: { level: "OFFLINE_CONTRACT_TESTS", note: "No real Dhan response has been received in this repository's records." } },
  { id: "upstox", name: "Upstox", hubProviderIds: ["upstox"], adapter: "IMPLEMENTED", adapterPath: "apps/api/src/integrations/adapters/upstox.ts (R4)",
    docs: { url: "https://upstox.com/developer/api-documentation/", checked: CHECKED, notes: "OAuth 2.0 code flow; token expires 03:30 the next day. Quote `timestamp` and candle times are documented inconsistently (described as ms/number, shown as ISO-8601 +05:30): only the unambiguous forms are accepted. Standard APIs 50/s, 500/min, 2000/30 min." },
    authentication: "Sign in from the hub (R4.1): OAuth 2.0 authorization code; or paste a dashboard-generated token. Bearer access token", credentials: ["client_id + redirect_uri (configuration)", "client_secret", "access_token (issued by the sign-in)"], subscription: "Not stated on the pages read; UNKNOWN",
    connectionTest: "GET /v2/user/profile (is_active only). The index quote that would measure data flow is NOT requested until the index keys are confirmed (R4.1)",
    capabilities: [A("Sign-in from the hub", "R4.1: the one-time code is exchanged on the server; the token is stored encrypted and expires at 03:30 IST"), A("Profile / account active", "GET /v2/user/profile; personal fields are discarded"), D("Index quotes from the hub", "R4.1: OFF until the index keys are confirmed against Upstox's instrument master; refused before any request"), A("Full quote", "GET /v2/market-quote/quotes; identity checked by instrument_token (implemented; not offered for indices yet)"), A("Historical candles (v3)", "Client and series validation implemented; not offered in the hub yet"), A("Instrument master parsing", "Identity checks on decompressed records"), U("Index instrument keys", "Format documented; exact index symbols not confirmed against the master"), N("WebSocket market feed", "Protobuf v3 feed; not implemented in R4"), D("Orders", "Never: no order path exists")],
    rateLimits: "Other standard APIs 50/s, 500/min, 2000/30 min per user per API (market-quote APIs not named)", pricing: "UNKNOWN", provenance: "LIVE when fresh by last_trade_time; otherwise STALE/UNVERIFIED",
    health: "Hub test (authentication); market-data verification once the index keys are confirmed", budget: "No per-call cost tracked", paidCalls: "None",
    dependents: { agents: [], aiAgents: [], pipelines: ["Market data verification (hub): the second provider for a two-provider cross-check"], screens: ["/integrations"],
      gate: "An Upstox connection; index quotes stay OFF until the index keys are confirmed (R4.1)", ifUnavailable: "Only the two-provider cross-check of a Kite quote is lost." },
    verification: { level: "OFFLINE_CONTRACT_TESTS", note: "Implemented in R4 and R4.1 against the documentation; no real Upstox response yet." } },
  { id: "apify", name: "Apify", hubProviderIds: ["apify"], adapter: "IMPLEMENTED", adapterPath: "apps/api/src/integrations/adapters/apify.ts",
    docs: { url: "https://docs.apify.com/api/v2", checked: CHECKED, notes: "Bearer token recommended over the query parameter. 250 000 requests/min per user; 60/s per resource; 429 with exponential back-off from 500 ms. /users/me returns profile, e-mail, plan and a proxy password: TWINS reads only `username` and stores nothing from it." },
    authentication: "API token (Bearer)", credentials: ["api_token"], subscription: "Apify account; actor runs are billed per usage", connectionTest: "GET /v2/users/me only: never starts a run",
    capabilities: [A("Token check", "GET /users/me"), A("Actor metadata", "GET /acts/{id}"), A("Run status / dataset items", "Bounded reads"), D("Run actor", "PAID: only an administrator-approved actor, a frozen input, a cost cap, a timeout, a budget reservation and an idempotency key; never retried")],
    rateLimits: "250 000/min per user; 60/s per resource", pricing: "Provider-reported `usageTotalUsd` per run; ESTIMATED until reported", provenance: "News items: provider-collected, publisher terms apply",
    health: "Hub test; R3 budget reconciliation for uncertain runs", budget: "Worst-case reservation per run (R2/R3)", paidCalls: "Actor runs need separate explicit approval",
    dependents: { agents: ["news-sentiment-v1", "index-constituent-impact-v1"], aiAgents: ["news-classification", "news-summary", "sentiment"],
      pipelines: ["Administrator-approved actor runs into the news evidence ledger (news connection: collect)", "Entity annotation of new evidence", "Ledger export to the News agent's file (OFF: ledger-export)"],
      screens: ["/integrations", "/admin/news-approvals", "/admin/data-sources"], gate: "An Apify token (none stored), an approved actor with a frozen input, a per-run cost cap, and ledger-export in agent mode for the research agents",
      ifUnavailable: "No Apify-collected articles: the news agents keep reading whatever other approved sources supplied, or report UNAVAILABLE." },
    verification: { level: "OFFLINE_CONTRACT_TESTS", note: "No real Apify response in this repository's records." } },
  { id: "news-rss", name: "News / RSS feeds", hubProviderIds: ["news-feed"], adapter: "IMPLEMENTED", adapterPath: "apps/api/src/news, apps/api/src/integrations/adapters/newsFeed.ts",
    docs: { url: "https://www.rssboard.org/rss-specification", checked: CHECKED, notes: "Each source's licence is the publisher's; an administrator approves each connection. Google News discovery is never presented as a direct publisher feed." },
    authentication: "None", credentials: [], subscription: "None; publisher terms", connectionTest: "One bounded feed fetch under the controlled egress; at least one item with a valid publication time",
    capabilities: [A("Feed collection", "Catalogue sources restricted to their own hosts; redirects refused"), A("Publisher timestamps", "Items without a valid publication time are not dated by TWINS"), A("Duplicate detection", "Existing news pipeline"), D("Unapproved sources", "Administrator approval required before enable")],
    rateLimits: "Per-source minimum frequency (catalogue)", pricing: "Free to fetch; content licence is the publisher's", provenance: "PUBLISHER item; AI summaries are AI-DERIVED",
    health: "Hub test; per-source health reports", budget: "None", paidCalls: "None",
    dependents: { agents: ["news-sentiment-v1", "index-constituent-impact-v1"], aiAgents: ["news-classification", "news-summary", "sentiment"],
      pipelines: ["Feed collection into the news evidence ledger (approved connections only)", "Entity annotation of new evidence", "Ledger export to the News agent's file (OFF: ledger-export)"],
      screens: ["/integrations", "/admin/news-approvals", "/admin/data-sources"], gate: "An approved, enabled feed connection; ledger-export in agent mode before a research agent reads the ledger",
      ifUnavailable: "No published news evidence: the news-sentiment and index-constituent agents report UNAVAILABLE (advisory until sourced, D18)." },
    verification: { level: "OFFLINE_CONTRACT_TESTS", note: "Fetching a real feed is an external call and is not made without authorisation." } },
  { id: "telegram", name: "Telegram Bot API", hubProviderIds: ["telegram-intake"], adapter: "IMPLEMENTED", adapterPath: "adapters/telegram, apps/api/src/integrations/adapters/telegramBot.ts, apps/api/src/telegram",
    docs: { url: "https://core.telegram.org/bots/api", checked: CHECKED, notes: "Webhook needs HTTPS on 443/80/88/8443; secret_token 1-256 chars [A-Za-z0-9_-] echoed in X-Telegram-Bot-Api-Secret-Token; undelivered updates kept at most 24 h; getUpdates does not work while a webhook is set." },
    authentication: "Bot token (path)", credentials: ["bot_token", "chat_ids"], subscription: "Free", connectionTest: "getMe proves the bot token only; message delivery needs a verified webhook delivery from an approved chat",
    capabilities: [A("getMe / getWebhookInfo", "Idempotent reads"), A("Webhook with constant-time secret check", "Existing intake; approved chats only"), A("Edited messages and duplicate updates", "Revision ids and update-id dedupe in the existing intake"), D("Sending messages", "No unsolicited messages; approval-bot replies only in its own flow")],
    rateLimits: "Not documented as fixed numbers on the page read", pricing: "Free", provenance: "UNTRUSTED evidence (Telegram intake)", health: "Capture gap and restart-loop alerts; R3 heartbeats", budget: "None", paidCalls: "None",
    dependents: { agents: ["signal-integrity-v1"], aiAgents: ["telegram-extraction", "signal-classification"],
      pipelines: ["Bot API webhook intake (signal_queue, durable intake outbox)", "Deterministic signal parser", "Telegram candidate cycle (paper pipeline)"],
      screens: ["/integrations", "/channels", "/admin/data-sources"], gate: "A bot token, an approved chat and a public HTTPS webhook (none configured); the TDLib capture client is the path actually used on the instance",
      ifUnavailable: "No bot-delivered messages; channel capture through the TDLib client is unaffected." },
    verification: { level: "OFFLINE_CONTRACT_TESTS", note: "No real getMe or webhook delivery is recorded for R4; delivery needs an authorised, controlled test chat." } },
  { id: "fred", name: "FRED (St. Louis Fed)", hubProviderIds: ["fred-macro"], adapter: "IMPLEMENTED", adapterPath: "apps/api/src/integrations/adapters/fred.ts, apps/api/src/fred",
    docs: { url: "https://fred.stlouisfed.org/docs/api/fred/series_observations.html", checked: CHECKED, notes: "api_key is 32 lowercase alphanumerics; output_type 1-4 (4 = initial release only); realtime_start/end describe the vintage window, NOT a release date; the page does not state how a missing value is written." },
    authentication: "API key (query parameter)", credentials: ["api_key"], subscription: "Free key", connectionTest: "One observation (limit 1) of the first tracked series",
    capabilities: [A("Series search / metadata / observations", "Bounded reads"), A("Missing values kept missing", "Any non-numeric value is MISSING, never filled"), A("Vintages (initial release)", "output_type 4"), U("Release dates", "Not returned by the observations endpoint; never claimed")],
    rateLimits: "429 above the documented per-minute limit (adapter retries once with Retry-After)", pricing: "Free", provenance: "OFFICIAL macro series; dated by observation date", health: "Hub test; frequency-aware freshness", budget: "None", paidCalls: "None",
    dependents: { agents: ["macro-global-v1"], aiAgents: [], pipelines: ["Macro series collection (hub connection)"], screens: ["/integrations"],
      gate: "A FRED key (none stored) and a macro file configured for the macro agent (TWINS_AGENT_MACRO_PROVIDER)", ifUnavailable: "The macro agent reports UNAVAILABLE (advisory until sourced, D18)." },
    verification: { level: "OFFLINE_CONTRACT_TESTS", note: "No real FRED response in this repository's records." } },
  { id: "openrouter", name: "OpenRouter", hubProviderIds: ["openrouter"], adapter: "IMPLEMENTED", adapterPath: "apps/api/src/integrations/adapters/aiProviders.ts, apps/api/src/ai",
    docs: { url: "https://openrouter.ai/docs/api-reference/list-available-models", checked: CHECKED, notes: "/api/v1/models is a public catalogue (auth optional); price strings' unit is not stated on that page (-1 = dynamic router, 0 = free): a non-numeric or negative price stays UNKNOWN. GET /api/v1/key reports limit, usage and usage_daily." },
    authentication: "API key (Bearer)", credentials: ["api_key"], subscription: "Prepaid credits", connectionTest: "GET /api/v1/key (R4: the model catalogue is public, so before R4 a wrong key could pass the test; /key requires the key)",
    capabilities: [A("Key check", "GET /api/v1/key: the key's credit limit, reset period and month usage are recorded as OpenRouter's own figures (never the key)"), A("Model catalogue with prices", "Public list, refreshed by the AI gateway; a price older than 72 hours is stale and not used"), D("Completion", "PAID: THE platform gateway (D49): owner-approved model, policy budget reservation, provider-reported cost (ACTUAL)")],
    rateLimits: "Free models 20/min; per-IP burst limits (unquantified)", pricing: "Per-request `usage.cost` reported (ACTUAL)", provenance: "AI-DERIVED", health: "Hub test; AI gateway (model health, request history)", budget: "D49 policy: $9 monthly inference ceiling, weekly and daily targets, per-agent allowances, per-request ceilings (database-enforced)", paidCalls: "Separate explicit approval",
    dependents: { agents: [], aiAgents: ["telegram-extraction", "signal-classification", "news-classification", "news-summary", "sentiment", "research-synthesis", "challenger", "options-explanation", "learning-explanation", "admin-assistant"],
      pipelines: ["AI gateway (D49) under the internal budget (D50)", "Model registry refresh"], screens: ["/admin/ai", "/admin/experts", "/integrations"],
      gate: "The platform owner's OpenRouter connection, owner-approved models and the AI routes switched on (OFF on the instance; $10 monthly hard stop)",
      ifUnavailable: "AI explanations and proposals are not produced. No deterministic stage depends on AI: research, risk, sizing, approval and paper trading run unchanged." },
    verification: { level: "OFFLINE_CONTRACT_TESTS", note: "No real OpenRouter response in this repository's records. D49: TWINS's single AI gateway; direct OpenAI and Anthropic integrations are retired." } },
  { id: "notifications", name: "External notifications (alert relay / webhook)", hubProviderIds: [], adapter: "IMPLEMENTED", adapterPath: "packages/alerting (relay, Telegram sender)",
    docs: { url: "https://core.telegram.org/bots/api#sendmessage", checked: CHECKED, notes: "Operational alerts are delivered through the configured relay or bot; delivery is claimed only on the provider's confirmation (R3)." },
    authentication: "Deployment-level secret (relay token / bot token)", credentials: ["TWINS_ALERT_RELAY_URL + TWINS_ALERT_RELAY_TOKEN, or TWINS_ALERT_WEBHOOK_URL + TWINS_ALERT_WEBHOOK_SECRET"], subscription: "Depends on the destination", connectionTest: "None from the hub: deployment-level configuration",
    capabilities: [A("In-app alerts", "Operations Centre (R3)"), A("External delivery with confirmation", "Delivered only on 2xx from the destination"), D("Hub configuration", "Deployment-level secrets are never entered in the browser")],
    rateLimits: "Destination-specific", pricing: "Destination-specific", provenance: "TWINS operational alert", health: "R3 alert delivery state", budget: "None", paidCalls: "None",
    dependents: { agents: [], aiAgents: [], pipelines: ["Operational alert delivery (R3)"], screens: ["/admin/alerts", "/admin/operations"],
      gate: "A relay or webhook secret at deployment level (none configured)", ifUnavailable: "Alerts stay in-app (Operations Centre); nothing is delivered outside TWINS." },
    verification: { level: "NONE", note: "No external destination is configured in this environment (R3: NOT_CONFIGURED)." } },
];

export interface ReadinessRow extends ProviderReadiness {
  you: {
    connections: number; credentialMissing: boolean; summary: string | null; provenance: string | null; auth: string | null; connectivity: string | null; ingestion: string | null;
    lastSuccessfulTestAt: string | null; lastDataAt: string | null; dataFreshness: "RECENT" | "NOT_RECENT" | "NEVER"; lastErrorCode: string | null; evidence: Record<string, string | number | boolean | null> | null;
    lastCheckAt: string | null; lastCheckVerdict: string | null; hubSupport: "FULL" | "STATUS_ONLY" | "NONE";
  };
}
const RANK = ["RECEIVING_DATA", "CONNECTED", "AUTHENTICATED", "DELAYED", "DEGRADED", "DISABLED", "AUTHENTICATION_PENDING", "CONFIGURED", "FAILED", "EXPIRED", "NOT_CONFIGURED", "DISCONNECTED"];
export function readinessView(catalogue: Catalogue, instances: readonly InstanceView[], facts: readonly ProviderReadinessFacts[], now: Date): ReadinessRow[] {
  return PROVIDER_READINESS.map((p) => {
    const mine = instances.filter((i) => p.hubProviderIds.includes(i.providerId)), f = facts.filter((x) => p.hubProviderIds.includes(x.providerId));
    const best = [...mine].sort((a, b) => RANK.indexOf(a.summary) - RANK.indexOf(b.summary))[0] ?? null;
    const latest = (k: "lastSuccessfulTestAt" | "lastDataAt" | "lastCheckAt"): string | null => f.map((x) => x[k]).filter((v): v is string => v !== null).sort().pop() ?? null;
    const lastDataAt = latest("lastDataAt"), lastCheckAt = latest("lastCheckAt"), checkFact = f.find((x) => x.lastCheckAt === lastCheckAt) ?? null;
    const evFact = [...f].filter((x) => x.lastEvidence !== null).sort((a, b) => String(a.lastSuccessfulTestAt).localeCompare(String(b.lastSuccessfulTestAt))).pop() ?? null;
    const failed = [...mine].filter((i) => i.lastTest.ok === false && i.lastTest.at).sort((a, b) => String(a.lastTest.at).localeCompare(String(b.lastTest.at))).pop() ?? null;
    const manifest = catalogue.manifests.find((m) => p.hubProviderIds.includes(m.id));
    return { ...p, you: {
      connections: mine.length, credentialMissing: mine.some((i) => !i.disconnected && i.credential.state !== "ACTIVE" && manifest?.authMethod !== "NONE"),
      summary: best?.summary ?? null, provenance: best?.provenance ?? null, auth: best?.dimensions.auth ?? null, connectivity: best?.dimensions.connectivity ?? null, ingestion: best?.dimensions.ingestion ?? null,
      lastSuccessfulTestAt: latest("lastSuccessfulTestAt"), lastDataAt, dataFreshness: lastDataAt === null ? "NEVER" : now.getTime() - Date.parse(lastDataAt) <= 15 * 60_000 ? "RECENT" : "NOT_RECENT",
      lastErrorCode: failed?.lastTest.errorCode ?? null, evidence: evFact?.lastEvidence ?? null, lastCheckAt, lastCheckVerdict: checkFact?.lastCheckVerdict ?? null,
      hubSupport: manifest ? manifest.hubSupport : "NONE",
    } };
  });
}
