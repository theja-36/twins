/**
 * The Integration Hub's PRESENTATION MODEL. Pure functions and plain text only: nothing here calls the network, holds a credential or computes a number.
 *
 *  - CATEGORIES and GUIDES say, in plain words, what each provider is, what TWINS uses it for, what it needs and where it is used. Every sentence restates something the backend's
 *    manifest, its provider-readiness record or the code itself establishes; where TWINS does NOT use a connection yet, the guide says so.
 *  - `hubStatus` maps the server's own facts about a connection (lifecycle dimensions, credential state, proof times, the last verification) onto ten precise statuses.
 *    VERIFIED is returned only when the server recorded real data from the provider with the credential that is stored now; a simulated provider is never VERIFIED.
 *  - `simpleStatus` folds those ten into the six labels a trader reads first (Not connected, Connecting, Connected, Verification needed, Verified, Needs attention). It only groups:
 *    it can never turn a status into Verified. The precise status and its reason stay available behind "View data details".
 *  - `wizardSteps` lists the setup steps that apply to a provider and marks each from the same facts. `expertBrief` answers the questions a person asks when something is wrong.
 */
import type { IntegrationInstanceT, IntegrationManifestT, ReadinessRowT } from "@/api/integrationTypes";
import type { SourceLifecycleT } from "@/api/newsTypes";
import { failureGuide, retryText } from "@/lib/failureGuide";

export const HUB_CATEGORIES = [
  { id: "BROKER", short: "Brokers", title: "Broker & Market Data", blurb: "Read-only market data from your own broker account. TWINS never places an order through a broker." },
  { id: "SIGNALS", short: "Signals", title: "Telegram & Signal Sources", blurb: "Messages from chats you approve, taken in as untrusted evidence." },
  { id: "NEWS", short: "News", title: "News & Research", blurb: "Headlines and research items from feeds an administrator has approved." },
  { id: "AI", short: "AI", title: "AI Gateway", blurb: "OpenRouter, TWINS's single AI provider. Only models the platform owner approved are ever called, within a monthly budget." },
  { id: "ECONOMIC", short: "Economic data", title: "Economic Data", blurb: "Official macro series and reference calendars." },
  { id: "COLLECTION", short: "Data collection", title: "Data Collection Services", blurb: "Paid collectors that run only inside the caps an administrator approves." },
  { id: "NOTIFY", short: "Notifications", title: "Notifications", blurb: "Where TWINS sends messages: each trader's signals and results by Telegram, and operational alerts." },
  { id: "HISTORICAL", short: "Historical data", title: "Historical Data Providers", blurb: "Past prices and option history for research and validation." },
  { id: "SANDBOX", short: "Practice", title: "Sandbox", blurb: "A simulated provider for trying the connection steps. Its data is never real." },
] as const;
export type HubCategoryId = (typeof HUB_CATEGORIES)[number]["id"];
/** Categories with nothing a trader can connect today: the hub says so and points to where that need is met. */
export const EMPTY_CATEGORY_NOTE: Partial<Record<HubCategoryId, { text: string; href: string | null; link: string | null }>> = {
  NOTIFY: { text: "No notification destination can be connected from the hub. Alert delivery uses a deployment-level secret that the operator configures; it is never entered in a browser. Alerts raised for you are on the Alerts screen.", href: "/alerts", link: "Open Alerts" },
  HISTORICAL: { text: "No dedicated historical-data provider can be connected from the hub. Historical candles are a capability of a Kite or Upstox connection, and licensed datasets are imported in the Historical Data Centre.", href: "/quant/data", link: "Open the Historical Data Centre" },
};

/** How real data access is proven for a provider. NONE = TWINS cannot prove it for this provider today (the reason is shown instead of a status it has not earned). */
export type VerifyKind = "TEST" | "MARKET_QUOTE" | "TELEGRAM_DELIVERY" | "NONE";
export interface UsedIn { label: string; href: string | null; active: boolean; note: string }
export interface ProviderGuide {
  category: HubCategoryId; mark: string;
  /** One sentence for the provider's card, and the short checklist shown before setup starts. The longer texts below sit behind "Learn more". */
  purpose: string; need: readonly string[];
  what: string; uses: string; plan: string; needs: readonly string[];
  /** Non-secret settings that the provider needs before it can authenticate; they are asked for in the Connect step. Every other setting belongs to the Configure step. */
  connectFields: readonly string[];
  verify: { kind: VerifyKind; text: string };
  usedIn: readonly UsedIn[];
  /** When an administrator must act before this integration is useful, in plain words. null = nothing is needed from an administrator. */
  admin: string | null;
}
const HUB_ONLY: UsedIn = { label: "Integration Hub: connection health and read-only checks", href: "/integrations", active: true, note: "Available as soon as the connection test passes." };
const NOT_FEEDING: UsedIn = { label: "Market Intelligence, Opportunities and Decisions", href: "/market", active: false, note: "Not yet. Those screens read the platform feed the operator configures; your own broker connection does not feed them." };
const BROKER_ADMIN = null;
const GUIDES: Record<string, ProviderGuide> = {
  kite: { category: "BROKER", mark: "KI", purpose: "Read-only market data checks from your Zerodha account.", need: ["A Kite Connect app", "Its API key and API secret"], what: "Zerodha's official broker API.", uses: "Read-only checks that your account can deliver NIFTY 50, NIFTY BANK and SENSEX quotes with exchange timestamps. No order can be placed through it.", plan: "Kite Connect app. Market data needs the paid Connect plan; the free Personal plan has none.",
    needs: ["A Zerodha account and a Kite Connect app (created in Zerodha's developer console).", "The app's API key and API secret.", "The app's redirect URL set to this hub's address (shown in the Connect step).", "The Connect plan, if you want market data."], connectFields: ["api_key"],
    verify: { kind: "MARKET_QUOTE", text: "One read-only index quote is requested and judged by its exchange timestamp. Outside market hours the quote is old, so it is reported as stale rather than verified." }, usedIn: [HUB_ONLY, NOT_FEEDING], admin: BROKER_ADMIN },
  upstox: { category: "BROKER", mark: "UP", purpose: "A read-only check of your Upstox account.", need: ["An Upstox developer app", "Its API key and API secret"], what: "Upstox's official broker API.", uses: "A read-only account check today. Index quotes from Upstox stay switched off until TWINS has confirmed Upstox's instrument keys.", plan: "An Upstox developer app. Upstox does not state a plan requirement on the pages TWINS read.",
    needs: ["An Upstox account and a developer app.", "The app's API key (client id) and API secret.", "The app's redirect URL set to this hub's address, and the same address saved in this connection."], connectFields: ["client_id", "redirect_uri"],
    verify: { kind: "NONE", text: "TWINS cannot verify Upstox market data yet: its index instrument keys are not confirmed against Upstox's instrument list, so no quote is requested. The connection test proves the sign-in only." }, usedIn: [HUB_ONLY, NOT_FEEDING], admin: BROKER_ADMIN },
  dhan: { category: "BROKER", mark: "DH", purpose: "A read-only check of your Dhan account.", need: ["Your Dhan client ID", "An access token from the Dhan console"], what: "DhanHQ's official broker API.", uses: "A read-only account check that reports your token's validity and whether Dhan's Data API plan is active.", plan: "A Dhan account. Market data needs Dhan's Data API plan.",
    needs: ["Your Dhan client ID.", "An access token generated in the Dhan web console (it has a limited validity)."], connectFields: ["client_id"],
    verify: { kind: "NONE", text: "TWINS cannot verify Dhan market data: Dhan's quotes carry no documented exchange timestamp, so freshness cannot be proven. The connection test proves the token and reports the data plan." }, usedIn: [HUB_ONLY, NOT_FEEDING], admin: BROKER_ADMIN },
  "telegram-signals": { category: "NOTIFY", mark: "TS", purpose: "Send traders their signals, with Approve and Reject buttons.", need: ["A new bot from @BotFather and its token"], what: "A Telegram bot you create with @BotFather, used only to talk to your traders.",
    uses: "Each trader who links their own chat (Capital & Risk, Telegram signals) receives their approval requests with Approve and Reject buttons, and a message when a paper position opens and closes. A button press goes through the same checks as the app. Paper only.", plan: "Free. Telegram does not charge for bots.",
    needs: ["In Telegram, open @BotFather, send /newbot, choose a name and a username ending in bot.", "Copy the token it gives you (digits, a colon, then letters) and paste it here. Use a new bot, not the message-intake bot.", "Turn the connection on. The bot starts within 30 seconds; traders then link their chats from Capital & Risk."], connectFields: [],
    verify: { kind: "TEST", text: "The connection test asks Telegram who the bot is and whether anything blocks TWINS from reading button presses. Verified when both answer. No public web address is needed: TWINS asks Telegram for updates itself." },
    usedIn: [{ label: "Traders: Capital & Risk, Telegram signals", href: "/capital-risk#cr-t", active: true, note: "Each trader links their own chat with a one-time code." }], admin: "Only the platform owner connects it. One bot serves every trader." },
  "telegram-intake": { category: "SIGNALS", mark: "TG", purpose: "Not needed: TWINS reads your channels with its capture client.", need: ["A bot from @BotFather and its token", "The ids of the chats you approve"], what: "A Telegram bot you create with @BotFather.", uses: "Receiving messages from the chats you approve. They enter TWINS's Telegram intake as untrusted evidence and can never place an order or bypass approval.", plan: "Free. You must have the right to ingest the chats you approve.",
    needs: ["A bot created with @BotFather, and its bot token.", "The numeric ids of the chats you approve; the bot must be a member of each.", "A public HTTPS address for this server, configured by the operator, so Telegram can deliver messages."], connectFields: [],
    verify: { kind: "TELEGRAM_DELIVERY", text: "Verified only when a message from an approved chat has actually been delivered to this connection's webhook. A valid bot token alone proves nothing about messages." },
    usedIn: [{ label: "Telegram intake (signal evidence)", href: "/quant/signals", active: true, note: "Messages from approved chats, once the webhook is registered and the connection is enabled." }], admin: "Not needed on this installation: your channels already arrive through the capture client (Advanced, Telegram channels), and this bot type needs a public HTTPS address this server does not have, so it can never be verified here. To send signals to traders, connect \"Telegram signals bot\" under Notifications instead. You may disconnect this one." },
  "news-feed": { category: "NEWS", mark: "RS", purpose: "Collect headlines from a public news feed.", need: ["The feed's https address"], what: "A public RSS or Atom news feed.", uses: "Collecting headlines, links and short excerpts into the news evidence ledger.", plan: "Free to fetch. The content licence belongs to the publisher.",
    needs: ["The feed's https address.", "An administrator's approval of the source's licence before the connection can be enabled."], connectFields: [],
    verify: { kind: "TEST", text: "The connection test fetches the feed once and counts as verified only if at least one item carries a valid publication time." },
    usedIn: [{ label: "Research", href: "/research", active: true, note: "Collected items, after an administrator approves the source and you enable the connection." }], admin: "An administrator must approve this source's licence before it can be enabled. Request it under News sources." },
  "web-crawler": { category: "NEWS", mark: "WB", purpose: "Collect headlines from public websites with TWINS's own crawler.", need: ["The website's start page", "The domains the crawler may contact"], what: "TWINS's self-hosted crawler (Crawlee). No outside service.", uses: "Collecting headlines, links and short excerpts from websites into the news evidence ledger, under extraction rules an administrator approved.", plan: "Free (self-hosted). The website's own terms govern its content.",
    needs: ["The website's start page (https) and the domains the crawler may contact.", "An administrator's approval of the website's terms.", "Extraction rules, previewed on the live site and approved, under Advanced → Web intelligence."], connectFields: [],
    verify: { kind: "TEST", text: "The connection test reads robots.txt and the start page once. Data is proven only by a crawl that produced evidence." },
    usedIn: [{ label: "Web intelligence", href: "/integrations#web", active: true, note: "Rules, previews, crawls and holds." }, { label: "Research", href: "/research", active: true, note: "Collected items, once the source is approved and on." }], admin: "An administrator must approve the website's terms and its extraction rules before it can run. Both are under Advanced → Web intelligence." },
  apify: { category: "COLLECTION", mark: "AP", purpose: "Collect news and research pages with Apify.", need: ["An Apify API token"], what: "Apify, a service that runs page collectors (actors).", uses: "Running administrator-approved actors to collect news and research pages, inside a frozen input, a cost cap and your monthly budget.", plan: "An Apify account. Every actor run is billed by Apify.",
    needs: ["An Apify API token.", "A monthly budget and a daily run limit that you set here.", "An administrator's approval of each actor before it can run."], connectFields: [],
    verify: { kind: "NONE", text: "TWINS does not verify Apify data in the hub: the only way to receive data is a paid actor run, and a paid run is never part of a test. The connection test proves the token only." },
    usedIn: [{ label: "News sources (actor runs)", href: "/integrations#news", active: true, note: "Only actors an administrator has approved, never retried, never above the cap." }], admin: "Optional, and not needed for trading. If you use it for news, approve Apify's own Website Content Crawler for the news pages you have approved, with a small budget. Every actor needs an administrator's approval before it can run." },
  "fred-macro": { category: "ECONOMIC", mark: "FR", purpose: "Official economic data series from FRED.", need: ["A free FRED API key"], what: "FRED, the economic database of the Federal Reserve Bank of St. Louis.", uses: "Collecting the macro series you choose into TWINS's macro evidence records, dated by FRED's own observation date.", plan: "A free FRED API key.",
    needs: ["A FRED account and its API key (32 characters).", "The ids of the series you want to track, for example DEXINUS or DGS10."], connectFields: [],
    verify: { kind: "TEST", text: "The connection test requests one observation of your first tracked series and counts as verified only if FRED returns a real value." },
    usedIn: [{ label: "Macro evidence records", href: null, active: true, note: "Stored series and their freshness are shown in this connection's FRED panel." }], admin: null },
  openai: retiredAi("OA", "OpenAI"), anthropic: retiredAi("AN", "Anthropic"), openrouter: openRouter(),
  "mock-test": { category: "SANDBOX", mark: "TS", purpose: "A practice provider. Nothing here is real.", need: ["A made-up key that starts with valid-key-"], what: "A simulated provider.", uses: "Walking through every connection step without contacting any external service.", plan: "None. Nothing here is real.", needs: ["A made-up key that starts with valid-key-."], connectFields: [],
    verify: { kind: "TEST", text: "The simulated test reports simulated data. It is labelled SIMULATED and is never shown as verified." }, usedIn: [{ label: "Nothing", href: null, active: false, note: "Simulated data is never used by any TWINS feature." }], admin: null },
};
/** D49: OpenRouter is TWINS's single AI gateway: one connection, held by the platform owner, used by every AI agent through the central router. */
function openRouter(): ProviderGuide {
  return { category: "AI", mark: "OR", purpose: "TWINS's single AI gateway.", need: ["An OpenRouter key with credit", "The platform owner's account"], what: "OpenRouter: one key for many approved models.", uses: "Every AI agent in TWINS, through one central router. TWINS itself enforces the monthly AI budget. A model is used only after the platform owner approves it.", plan: "Prepaid OpenRouter credits, billed by OpenRouter. TWINS never buys credits.",
    needs: ["The platform owner signs in with OpenRouter, or pastes a key.", "The owner's approval of each model before any agent uses it."], connectFields: [],
    verify: { kind: "NONE", text: "The connection test proves the key with a real request; a paid call is never part of a test. A credit limit on openrouter.ai is optional. Refreshing the model list is free." },
    usedIn: [{ label: "AI control centre", href: "/admin/ai", active: true, note: "Budget, models, routing, spending and monitoring. AI never approves trades or changes risk controls." }], admin: "Only the platform owner connects OpenRouter, approves models and changes the AI budget." };
}
/** The Stage 10.6 direct providers, retired by D49: an existing connection is shown as history; nothing new can be connected. */
function retiredAi(mark: string, name: string): ProviderGuide {
  return { category: "AI", mark, purpose: `Retired: TWINS uses OpenRouter for AI.`, need: [], what: `A direct ${name} connection from before OpenRouter became the only gateway.`, uses: "Nothing. Disconnect it.", plan: "None.", needs: [], connectFields: [],
    verify: { kind: "NONE", text: "Not used by TWINS any more." }, usedIn: [{ label: "Nothing", href: null, active: false, note: "OpenRouter is the only AI gateway." }], admin: null };
}
const BACKEND_CATEGORY: Record<string, HubCategoryId> = { MARKET_DATA: "BROKER", NEWS: "NEWS", TELEGRAM: "SIGNALS", CHARTS: "BROKER", TECHNICAL_DATA: "BROKER", ECONOMIC_DATA: "ECONOMIC", AI: "AI", NOTIFICATIONS: "NOTIFY", MESSAGING: "SIGNALS", TEST: "SANDBOX" };
const AUTH_TEXT: Record<string, string> = { NONE: "No credential is needed.", API_KEY: "An API key or token that you paste once. It is encrypted on the server and can never be read back.", API_KEY_SECRET: "The provider's own sign-in page, or a token you paste once. Either way the token is encrypted on the server and can never be read back.", OAUTH2: "The provider's own sign-in page (OAuth 2.0).", DEPLOYMENT: "Set up by the operator at deployment level; it cannot be entered in a browser." };
export const authText = (m: Pick<IntegrationManifestT, "authMethod" | "login">): string => (m.login ? "The provider's own sign-in page. Your password is entered there and TWINS never sees it; the token it issues is encrypted on the server and can never be read back." : (AUTH_TEXT[m.authMethod] ?? m.authMethod));
const initials = (name: string): string => name.replace(/[^A-Za-z0-9 ]/g, "").split(" ").filter(Boolean).slice(0, 2).map((w) => w.charAt(0).toUpperCase()).join("") || "?";
/** The guide of a provider. One the hub has no text for is described from its manifest alone, and its data counts as verified only on the server's own record of data receipt. */
export function guideFor(m: IntegrationManifestT): ProviderGuide {
  const g = GUIDES[m.id]; if (g) return g;
  const operator = m.hubSupport !== "FULL";
  return { category: BACKEND_CATEGORY[m.category] ?? "BROKER", mark: initials(m.name), purpose: operator ? "A platform data feed run by the operator." : (m.summary || m.name), need: [], what: m.summary || m.name, uses: operator ? "A platform data feed that the operator runs for every user." : "See the provider's description.", plan: m.licensingNote, needs: operator ? m.externalSteps : [], connectFields: m.login?.requires.config ?? [],
    verify: { kind: operator ? "NONE" : "TEST", text: operator ? "Its status is reported on Data Providers." : "Verified only when the connection test itself receives data from the provider." }, usedIn: operator ? [{ label: "Data Providers", href: "/providers", active: true, note: "Its real status is reported there." }] : [], admin: operator ? "The operator configures this feed; there is nothing for you to connect." : null };
}

export const HUB_STATUSES = ["NOT_CONNECTED", "SETUP_REQUIRED", "AUTHENTICATION_PENDING", "CONNECTED", "VERIFICATION_REQUIRED", "VERIFIED", "DATA_NOT_FLOWING", "AUTHENTICATION_EXPIRED", "CONNECTION_FAILED", "DISCONNECTED", "OPERATOR_MANAGED",
  /* 21 Nov 2026: news feeds and websites (the server's source lifecycle), and "turned on" for every provider */ "WAITING_FOR_DATA", "WAITING_FOR_APPROVAL", "BLOCKED", "ACTIVE", "PAUSED"] as const;
export type HubStatus = (typeof HUB_STATUSES)[number];
export const STATUS_TEXT: Record<HubStatus, { label: string; cls: string; meaning: string }> = {
  NOT_CONNECTED: { label: "Not connected", cls: "b-na", meaning: "You have no connection to this provider." },
  SETUP_REQUIRED: { label: "Setup required", cls: "b-neutral", meaning: "The connection exists but a setup step is unfinished." },
  AUTHENTICATION_PENDING: { label: "Authentication pending", cls: "b-neutral", meaning: "A credential is stored but the provider has not accepted it in a test yet." },
  CONNECTED: { label: "Connected", cls: "b-neutral", meaning: "The provider accepted the credential. That proves the sign-in, not that data is arriving." },
  VERIFICATION_REQUIRED: { label: "Verification required", cls: "b-warn", meaning: "The provider accepted the credential, but no real data has been received with it yet." },
  VERIFIED: { label: "Verified", cls: "b-ok", meaning: "The server recorded real data from this provider with the credential stored now." },
  DATA_NOT_FLOWING: { label: "Data not flowing", cls: "b-warn", meaning: "The sign-in works, but the last data check did not receive fresh data." },
  AUTHENTICATION_EXPIRED: { label: "Authentication expired", cls: "b-warn", meaning: "The credential expired or was revoked. Sign in or store a new one." },
  CONNECTION_FAILED: { label: "Connection failed", cls: "b-warn", meaning: "The last connection test failed." },
  DISCONNECTED: { label: "Disconnected", cls: "b-na", meaning: "You disconnected this integration. TWINS destroyed its copy of the credential; the history is kept." },
  OPERATOR_MANAGED: { label: "Managed by the operator", cls: "b-na", meaning: "A platform feed. It cannot be connected from a browser." },
  WAITING_FOR_DATA: { label: "Waiting for data", cls: "b-warn", meaning: "The source answers, but nothing it lists can be accepted as evidence yet (for example an empty feed, or times without a time zone)." },
  WAITING_FOR_APPROVAL: { label: "Waiting for approval", cls: "b-warn", meaning: "An administrator must approve this source (its licence, or a website's terms and extraction rules) before it can be turned on." },
  BLOCKED: { label: "Blocked by provider", cls: "b-na", meaning: "The publisher refuses automated access, its terms forbid it, or written permission is needed. TWINS never works around it." },
  ACTIVE: { label: "Active", cls: "b-ok", meaning: "Turned on after its connection was proven (and its data, where TWINS can prove data for this provider)." },
  PAUSED: { label: "Paused", cls: "b-neutral", meaning: "Proven and approved, but turned off." },
};
/** Facts recorded outside the connection row itself, all supplied by the server. */
export interface HubEvidence { telegramHealth?: "NOT_RECEIVING" | "WAITING_FOR_FIRST_UPDATE" | "RECEIVING" | "STALE" | null; lastCheck?: { at: string; verdict: string } | null;
  /** A news feed's or website's lifecycle, derived by the server (state, reason, next action, stages). When present it decides the status: the dimensions alone cannot tell approval or data receipt. */
  sourceLifecycle?: SourceLifecycleT | null }
/** The server's source state as a hub status. */
const SOURCE_TO_HUB: Record<SourceLifecycleT["state"], HubStatus> = {
  NOT_CONFIGURED: "SETUP_REQUIRED", CONFIGURED: "SETUP_REQUIRED", CONNECTION_FAILED: "CONNECTION_FAILED", TEST_PASSED: "CONNECTED", WAITING_FOR_DATA: "WAITING_FOR_DATA", VERIFIED: "VERIFIED",
  WAITING_FOR_LICENCE_APPROVAL: "WAITING_FOR_APPROVAL", ACTIVE: "ACTIVE", PAUSED: "PAUSED", BLOCKED: "BLOCKED", DISCONNECTED: "DISCONNECTED",
};
export const isSourceProvider = (providerId: string): boolean => providerId === "news-feed" || providerId === "web-crawler";
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,6})?Z$/;
/** True when both instants are UTC ISO-8601 text and `a` is not before `b`. Text of one shape and length orders the same way the instants do; with different precision only a later whole second counts; anything else is unproven. */
export const notBefore = (a: string | null | undefined, b: string | null | undefined): boolean => typeof a === "string" && typeof b === "string" && ISO.test(a) && ISO.test(b) && (a.length === b.length ? a >= b : a.slice(0, 19) > b.slice(0, 19));
const GOOD_VERDICTS = ["VALID", "AGREE"];
/** The server recorded data from the provider at or after the moment the current credential was stored (a provider that needs no credential has no such moment to compare with). */
export function dataProven(inst: IntegrationInstanceT, m: Pick<IntegrationManifestT, "authMethod">): boolean {
  if (!inst.lastDataAt) return false;
  return m.authMethod === "NONE" ? true : notBefore(inst.lastDataAt, inst.credential.storedAt);
}
export const authProven = (inst: IntegrationInstanceT): boolean => inst.dimensions.auth === "AUTHENTICATED" && inst.dimensions.connectivity === "CONNECTED" && !inst.disconnected;
export function hubStatus(inst: IntegrationInstanceT | null, m: IntegrationManifestT, ev: HubEvidence = {}): HubStatus {
  if (!inst) return m.hubSupport === "FULL" ? "NOT_CONNECTED" : "OPERATOR_MANAGED";
  if (isSourceProvider(m.id) && ev.sourceLifecycle) return SOURCE_TO_HUB[ev.sourceLifecycle.state];
  const s = baseStatus(inst, m, ev);
  // proven AND turned on is Active; proven but off stays Verified / Connected (verified never means active)
  return (s === "VERIFIED" || (s === "CONNECTED" && guideFor(m).verify.kind === "NONE")) && inst.dimensions.admin === "ENABLED" && !inst.testOnly && !isSourceProvider(m.id) ? "ACTIVE" : s;
}
function baseStatus(inst: IntegrationInstanceT, m: IntegrationManifestT, ev: HubEvidence): HubStatus {
  if (inst.disconnected || inst.summary === "DISCONNECTED") return "DISCONNECTED";
  if (inst.summary === "EXPIRED" || inst.credential.expiry?.passed === true) return "AUTHENTICATION_EXPIRED";
  if (inst.summary === "FAILED") return "CONNECTION_FAILED";
  if (inst.summary === "NOT_CONFIGURED" || inst.summary === "CONFIGURED") return "SETUP_REQUIRED";
  if (!authProven(inst)) return "AUTHENTICATION_PENDING";
  if (inst.testOnly) return "CONNECTED"; // simulated data is never "verified"
  if (inst.summary === "DELAYED" || inst.summary === "DEGRADED") return "DATA_NOT_FLOWING";
  const kind = guideFor(m).verify.kind;
  if (kind === "NONE") return "CONNECTED";
  if (kind === "TELEGRAM_DELIVERY") return ev.telegramHealth === "RECEIVING" ? "VERIFIED" : ev.telegramHealth === "STALE" ? "DATA_NOT_FLOWING" : "VERIFICATION_REQUIRED";
  if (dataProven(inst, m)) return "VERIFIED";
  const stored = inst.credential.storedAt;
  if (kind === "MARKET_QUOTE") return ev.lastCheck && !GOOD_VERDICTS.includes(ev.lastCheck.verdict) && (m.authMethod === "NONE" || notBefore(ev.lastCheck.at, stored)) ? "DATA_NOT_FLOWING" : "VERIFICATION_REQUIRED";
  // kind TEST: the connection test itself asks for data, so a passing test that left no record of data means none was delivered
  return inst.lastTest.ok === true && (m.authMethod === "NONE" || notBefore(inst.lastTest.at, stored)) ? "DATA_NOT_FLOWING" : "VERIFICATION_REQUIRED";
}
/** The six labels a trader reads first. Each is a GROUP of the precise statuses above; grouping never upgrades one (only VERIFIED is shown as Verified). */
export const SIMPLE_STATUSES = ["NOT_CONNECTED", "CONNECTING", "CONNECTED", "VERIFICATION_NEEDED", "VERIFIED", "NEEDS_ATTENTION", "WAITING_FOR_DATA", "WAITING_FOR_APPROVAL", "ACTIVE", "PAUSED", "BLOCKED"] as const;
export type SimpleStatus = (typeof SIMPLE_STATUSES)[number];
export const SIMPLE_TEXT: Record<SimpleStatus, { label: string; cls: string }> = {
  NOT_CONNECTED: { label: "Not connected", cls: "b-na" }, CONNECTING: { label: "Connecting", cls: "b-neutral" }, CONNECTED: { label: "Connected", cls: "b-neutral" },
  VERIFICATION_NEEDED: { label: "Verification needed", cls: "b-warn" }, VERIFIED: { label: "Verified", cls: "b-ok" }, NEEDS_ATTENTION: { label: "Needs attention", cls: "b-warn" },
  WAITING_FOR_DATA: { label: "Waiting for data", cls: "b-warn" }, WAITING_FOR_APPROVAL: { label: "Waiting for approval", cls: "b-warn" }, ACTIVE: { label: "Active", cls: "b-ok" }, PAUSED: { label: "Paused", cls: "b-neutral" }, BLOCKED: { label: "Blocked by provider", cls: "b-na" },
};
const SIMPLE_OF: Record<HubStatus, SimpleStatus> = {
  NOT_CONNECTED: "NOT_CONNECTED", DISCONNECTED: "NOT_CONNECTED", OPERATOR_MANAGED: "NOT_CONNECTED", SETUP_REQUIRED: "CONNECTING", AUTHENTICATION_PENDING: "CONNECTING", CONNECTED: "CONNECTED",
  VERIFICATION_REQUIRED: "VERIFICATION_NEEDED", VERIFIED: "VERIFIED", DATA_NOT_FLOWING: "NEEDS_ATTENTION", AUTHENTICATION_EXPIRED: "NEEDS_ATTENTION", CONNECTION_FAILED: "NEEDS_ATTENTION",
  WAITING_FOR_DATA: "WAITING_FOR_DATA", WAITING_FOR_APPROVAL: "WAITING_FOR_APPROVAL", ACTIVE: "ACTIVE", PAUSED: "PAUSED", BLOCKED: "BLOCKED",
};
export const simpleStatus = (s: HubStatus): SimpleStatus => SIMPLE_OF[s];
/** One short sentence that says why a connection has its label. The longer meaning (`STATUS_TEXT`) is shown only in the details. */
export const SHORT_REASON: Record<HubStatus, string> = {
  NOT_CONNECTED: "Not set up yet.", SETUP_REQUIRED: "Setup is not finished.", AUTHENTICATION_PENDING: "Saved, but not tested yet.", CONNECTED: "Your sign-in works.", VERIFICATION_REQUIRED: "Your sign-in works. Data has not been checked yet.",
  VERIFIED: "Real data has been received.", DATA_NOT_FLOWING: "Your sign-in works, but no fresh data arrived.", AUTHENTICATION_EXPIRED: "Your sign-in has expired.", CONNECTION_FAILED: "The last connection test failed.",
  DISCONNECTED: "You disconnected this.", OPERATOR_MANAGED: "Run by the operator.",
  WAITING_FOR_DATA: "It answers, but nothing usable has been listed yet.", WAITING_FOR_APPROVAL: "An administrator must approve it before it is on.", BLOCKED: "The publisher does not allow automated access.",
  ACTIVE: "Proven and turned on.", PAUSED: "Proven, approved and turned off.",
};
export type CardAction = "Connect" | "Continue" | "Manage" | "Fix" | "Reconnect";
/** The one action a provider's card offers. */
export function cardAction(s: HubStatus): CardAction {
  if (s === "DISCONNECTED") return "Reconnect";
  const simple = simpleStatus(s);
  return simple === "NOT_CONNECTED" ? "Connect" : simple === "CONNECTING" || simple === "VERIFICATION_NEEDED" || simple === "WAITING_FOR_APPROVAL" || simple === "WAITING_FOR_DATA" ? "Continue" : simple === "NEEDS_ATTENTION" ? "Fix" : "Manage";
}
const STATUS_RANK: readonly HubStatus[] = ["ACTIVE", "VERIFIED", "PAUSED", "CONNECTED", "WAITING_FOR_APPROVAL", "WAITING_FOR_DATA", "DATA_NOT_FLOWING", "VERIFICATION_REQUIRED", "AUTHENTICATION_PENDING", "SETUP_REQUIRED", "CONNECTION_FAILED", "BLOCKED", "AUTHENTICATION_EXPIRED", "DISCONNECTED", "NOT_CONNECTED", "OPERATOR_MANAGED"];
/** The connection a provider's card describes when a person has several: the one furthest along. */
export function leadConnection<T extends { status: HubStatus }>(xs: readonly T[]): T | null { return [...xs].sort((a, b) => STATUS_RANK.indexOf(a.status) - STATUS_RANK.indexOf(b.status))[0] ?? null; }
export const NEEDS_ATTENTION: readonly HubStatus[] = ["DATA_NOT_FLOWING", "AUTHENTICATION_EXPIRED", "CONNECTION_FAILED", "VERIFICATION_REQUIRED", "AUTHENTICATION_PENDING", "SETUP_REQUIRED"];

export const WIZARD_STEPS = [
  { key: "intro", title: "Start" }, { key: "connect", title: "Connect" }, { key: "configure", title: "Settings" }, { key: "test", title: "Test" }, { key: "verify", title: "Verify" }, { key: "activate", title: "Turn on" },
] as const;
export type WizardStepKey = (typeof WIZARD_STEPS)[number]["key"];
export type WizardStepState = "done" | "current" | "todo";
export interface WizardStep { key: WizardStepKey; title: string; n: number; state: WizardStepState; note: string }
/** Settings asked for in the Connect step (needed to authenticate) and those left for the Settings step. A `label` setting is filled from the connection name. */
export function splitFields(m: IntegrationManifestT): { connect: IntegrationManifestT["fields"]; configure: IntegrationManifestT["fields"]; secret: IntegrationManifestT["fields"]; label: boolean } {
  const first = new Set<string>([...guideFor(m).connectFields, ...(m.login?.requires.config ?? [])]), plain = m.fields.filter((f) => !f.secret && f.key !== "label");
  return { connect: plain.filter((f) => first.has(f.key)), configure: plain.filter((f) => !first.has(f.key)), secret: m.fields.filter((f) => f.secret), label: m.fields.some((f) => !f.secret && f.key === "label") };
}
/** The credential part of Connect is finished: nothing is needed, or a credential is stored and (for a sign-in provider) today's token is among its fields. */
export const credentialReady = (inst: IntegrationInstanceT, m: IntegrationManifestT): boolean => m.authMethod === "NONE" || !m.fields.some((f) => f.secret) || (inst.credential.state === "ACTIVE" && (!inst.login || inst.login.tokenStored));
/** Whether TWINS can prove real data for this provider at all. Where it cannot, there is no Verify step and the connection stops at Connected. */
export const canVerify = (inst: IntegrationInstanceT | null, m: IntegrationManifestT): boolean => guideFor(m).verify.kind !== "NONE" && !m.testOnly && inst?.testOnly !== true;
/**
 * The setup steps that APPLY to this provider, in order, each marked from the server's facts. A step that does not apply is left out, never shown as done: Settings when the provider has
 * no further settings, Verify when TWINS cannot prove real data for it.
 */
export function wizardSteps(inst: IntegrationInstanceT | null, m: IntegrationManifestT, ev: HubEvidence = {}, seen: { intro: boolean } = { intro: false }): WizardStep[] {
  const status = hubStatus(inst, m, ev), d = inst?.dimensions, expired = status === "AUTHENTICATION_EXPIRED"; // an expired credential reopens Connect: sign in again
  const done: Record<WizardStepKey, boolean> = {
    intro: inst ? true : seen.intro, connect: !!inst && !inst.disconnected && !expired && credentialReady(inst, m), configure: !!inst && d?.config === "CONFIGURED",
    test: !!inst && !expired && authProven(inst), verify: ev.sourceLifecycle ? ev.sourceLifecycle.stages.verified === true : status === "VERIFIED" || status === "ACTIVE" || status === "PAUSED", activate: !!inst && !inst.disconnected && d?.admin === "ENABLED",
  };
  const applies = (k: WizardStepKey): boolean => (k === "verify" ? canVerify(inst, m) : k === "configure" ? splitFields(m).configure.length > 0 : true);
  const note: Record<WizardStepKey, string> = { intro: "What you need before you start.", connect: "Sign in, or save your key securely.", configure: "Choose what this connection covers.", test: "Check that the sign-in works.", verify: "Prove that real data arrives.", activate: "Turn it on." };
  let seenCurrent = false;
  return WIZARD_STEPS.filter((s) => applies(s.key)).map((s, i) => { const state: WizardStepState = done[s.key] ? "done" : seenCurrent ? "todo" : "current"; if (state === "current") seenCurrent = true; return { key: s.key, title: s.title, n: i + 1, state, note: note[s.key] }; });
}
/** Setup is complete when every step that applies is done. */
export const setupComplete = (steps: readonly WizardStep[]): boolean => steps.every((s) => s.state === "done");
export const currentStep = (steps: readonly WizardStep[]): WizardStepKey => steps.find((s) => s.state === "current")?.key ?? "activate";

export interface BriefAnswer { q: string; a: string; tone: "ok" | "warn" | "na" }
export interface Brief { headline: string; status: HubStatus; answers: BriefAnswer[]; next: string; adminNeeded: boolean }
const NEXT: Record<HubStatus, string> = {
  NOT_CONNECTED: "Choose Connect on the provider's card and follow the steps.", SETUP_REQUIRED: "Open the connection and finish the step marked as next.", AUTHENTICATION_PENDING: "Run the connection test. If the provider has its own sign-in, complete that first in the Connect step.",
  CONNECTED: "Nothing is required. Turn the connection on if you have not yet.", VERIFICATION_REQUIRED: "Open the Verify step and run the data check.", VERIFIED: "Nothing is required.",
  DATA_NOT_FLOWING: "Open the Verify step and run the data check again. If it keeps failing during market hours, check the provider's plan and its status page.", AUTHENTICATION_EXPIRED: "Open the Connect step and sign in again, or store a new credential, then run the test.",
  CONNECTION_FAILED: "Read the reason below, fix it, then run the connection test again.", DISCONNECTED: "Choose Reconnect, then store a new credential.", OPERATOR_MANAGED: "Nothing: the operator runs this feed.",
  WAITING_FOR_DATA: "Read the reason below: test again once the source lists usable entries, or declare the publisher's time zone when you request approval.", WAITING_FOR_APPROVAL: "Request the approval (or wait for an administrator's decision).",
  BLOCKED: "Nothing inside TWINS: the publisher's permission is needed first.", ACTIVE: "Nothing is required.", PAUSED: "Turn it on again when you want it collected.",
};
/** Answers, from recorded facts only, the six questions a person asks about a connection. No model is involved and nothing is changed. */
export function expertBrief(inst: IntegrationInstanceT | null, m: IntegrationManifestT, ev: HubEvidence, o: { secretStore: boolean; readiness?: ReadinessRowT | null }): Brief {
  const status = hubStatus(inst, m, ev), g = guideFor(m), steps = wizardSteps(inst, m, ev, { intro: true }), open = steps.find((s) => s.state === "current") ?? null;
  const code = inst && inst.lastTest.ok === false ? inst.lastTest.errorCode : null, fg = failureGuide(code);
  const failed = status === "CONNECTION_FAILED" || status === "AUTHENTICATION_EXPIRED";
  const why: BriefAnswer = !inst ? { q: "Why is it not working?", a: "It has not been connected yet.", tone: "na" }
    : status === "AUTHENTICATION_EXPIRED" ? { q: "Why did it fail?", a: inst.credential.expiry?.passed ? "The stored token has passed its expiry time. Broker tokens stop working every day." : "The provider reported that the credential expired, or it was revoked.", tone: "warn" }
    : fg && failed ? { q: "Why did it fail?", a: `${fg.what} ${retryText(fg)}`, tone: "warn" }
    : status === "DATA_NOT_FLOWING" ? { q: "Why is data not arriving?", a: ev.lastCheck && !GOOD_VERDICTS.includes(ev.lastCheck.verdict) ? `The last data check ended ${ev.lastCheck.verdict.toLowerCase().replaceAll("_", " ")}: the provider answered, but not with fresh, exchange-timed data. Outside market hours that is expected.` : "The sign-in works, but the last check did not receive fresh data from the provider.", tone: "warn" }
    : { q: "Did anything fail?", a: "No failure is recorded.", tone: "ok" };
  const step: BriefAnswer = !inst ? { q: "Which setup step is incomplete?", a: "All of them: start with Connect.", tone: "na" } : open ? { q: "Which setup step is incomplete?", a: `Step ${open.n}, ${open.title}. ${open.note}`, tone: "warn" } : { q: "Which setup step is incomplete?", a: "None. Every step that applies to this provider is done.", tone: "ok" };
  const auth: BriefAnswer = !inst ? { q: "Did authentication succeed?", a: "Not attempted.", tone: "na" } : m.authMethod === "NONE" ? { q: "Did authentication succeed?", a: "Not needed: a public source has no sign-in. Reaching it is checked by the connection test.", tone: "ok" } : authProven(inst) ? { q: "Did authentication succeed?", a: "Yes. The provider accepted the stored credential in a connection test.", tone: "ok" }
    : inst.credential.state === "ACTIVE" ? { q: "Did authentication succeed?", a: "Not yet proven. A credential is stored, but no connection test has passed with it.", tone: "warn" } : { q: "Did authentication succeed?", a: "No. No credential is stored.", tone: "warn" };
  const lc = ev.sourceLifecycle ?? null;
  const data: BriefAnswer = !inst ? { q: "Is real data arriving?", a: "No.", tone: "na" }
    : lc ? (lc.stages.dataReceived ? { q: "Is real data arriving?", a: "Yes. A collection stored evidence from this source.", tone: "ok" }
      : { q: "Is real data arriving?", a: lc.stages.data && (lc.stages.data.usable ?? 0) > 0 ? `Not yet. The last test saw ${lc.stages.data.usable} usable entries, but data counts as received only when a collection stores evidence.` : "No. No collection has stored evidence from this source.", tone: "warn" })
    : inst.testOnly ? { q: "Is real data arriving?", a: "No. This is a simulated provider; its data is never real.", tone: "na" }
    // Active means verified only where data CAN be proven (verify kind other than NONE); an Active connection TWINS cannot check stays "cannot be proven here" below
    : status === "VERIFIED" || (status === "ACTIVE" && g.verify.kind !== "NONE" && !inst.testOnly) ? { q: "Is real data arriving?", a: "Yes. The server recorded real data from this provider with the credential stored now.", tone: "ok" }
    : g.verify.kind === "NONE" ? { q: "Is real data arriving?", a: `Not proven, and it cannot be proven here. ${g.verify.text}`, tone: "na" } : { q: "Is real data arriving?", a: `Not proven. ${g.verify.text}`, tone: "warn" };
  const adminWhy = !o.secretStore && m.authMethod !== "NONE" ? "Yes. Secure credential storage is not configured on this server, so no credential can be stored until the operator provides the encryption keys." : fg?.adminAction && failed ? "Yes. This failure needs an administrator." : g.admin ? `For part of it, yes. ${g.admin}` : "No. Everything here is yours to do.";
  const admin: BriefAnswer = { q: "Does an administrator need to act?", a: adminWhy, tone: adminWhy.startsWith("No") ? "ok" : "warn" };
  const next = !o.secretStore && m.authMethod !== "NONE" && (!inst || inst.credential.state !== "ACTIVE") ? "Ask the operator to configure secure credential storage. Until then a credential cannot be stored." : NEXT[status];
  return { headline: `${STATUS_TEXT[status].label}. ${STATUS_TEXT[status].meaning}`, status, answers: [why, step, auth, data, { q: "What should I do next?", a: next, tone: "na" }, admin], next, adminNeeded: !adminWhy.startsWith("No") };
}

/** A connection event in plain words, for the Connection activity list. An event kind this page has no sentence for is shown by its own name, never dropped. */
const ACTIVITY: Record<string, string> = {
  CREATED: "Connection created", CONFIG_CHANGED: "Settings saved", CREDENTIAL_ADDED: "Credential saved", CREDENTIAL_ROTATED: "Credential replaced", CREDENTIAL_REVOKED: "Credential removed", CREDENTIALS_REVOKED: "Credential removed", CREDENTIAL_EXPIRED: "Credential expired", AUTH_FAILED: "Sign-in refused by the provider", AUTH_PENDING: "Credential saved, waiting for a test",
  AUTH_CHANGED: "Sign-in status changed", AUTH_EXPIRED: "Sign-in expired", AUTH_REVOKED: "Credential removed", ENABLED: "Turned on", DISABLED: "Turned off", DISCONNECTED: "Disconnected", RECONNECTED: "Reconnected",
  LOGIN_STARTED: "Provider sign-in started", LOGIN_COMPLETED: "Provider sign-in completed", LOGIN_FAILED: "Provider sign-in failed", MARKET_DATA_CHECKED: "Data check run", TEST_PASSED: "Connection test passed", TEST_FAILED: "Connection test failed",
  FEED_REFRESHED: "Market feed refreshed", FEED_REFRESH_EMPTY: "Market feed refresh read nothing usable", OPTION_DATA_REFRESHED: "Option data refreshed", OPTION_DATA_REFRESH_EMPTY: "Option data refresh read nothing usable", OPTION_DATA_REFRESH_FAILED: "Option data refresh: the provider did not answer", LOGIN_ATTEMPTED: "Provider sign-in returned",
};
export const activityText = (kind: string): string => ACTIVITY[kind] ?? (kind.charAt(0) + kind.slice(1).toLowerCase().replaceAll("_", " "));
export const activityTone = (kind: string): "ok" | "warn" | "na" => (["TEST_FAILED", "LOGIN_FAILED", "AUTH_EXPIRED", "AUTH_FAILED", "CREDENTIAL_EXPIRED", "FEED_REFRESH_EMPTY", "OPTION_DATA_REFRESH_EMPTY", "OPTION_DATA_REFRESH_FAILED"].includes(kind) ? "warn" : ["TEST_PASSED", "ENABLED", "LOGIN_COMPLETED", "FEED_REFRESHED", "OPTION_DATA_REFRESHED"].includes(kind) ? "ok" : "na");
/** A name to offer for a new connection, so the person is not asked to invent one: the provider's name, made unique among the names already in use. */
export function suggestName(m: Pick<IntegrationManifestT, "name">, taken: readonly string[]): string {
  const base = m.name.replace(/[^A-Za-z0-9 _.-]/g, " ").replace(/\s+/g, " ").trim().slice(0, 50) || "Connection";
  if (!taken.includes(base)) return base;
  for (const n of [2, 3, 4, 5, 6, 7, 8, 9]) if (!taken.includes(`${base} ${n}`)) return `${base} ${n}`;
  return base;
}
