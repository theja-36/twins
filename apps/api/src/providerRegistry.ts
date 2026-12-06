import type { SnapshotReport } from "@twins/agents";
import type { ProviderHealth } from "@twins/providers";
import { LIVE_PRICE_SOURCES } from "@twins/execution";

/**
 * PROVIDER REGISTRY (Stage 10). One declaration per external data source TWINS can use: what it supplies, which credentials it needs (variable NAMES only), its published limits, what it does NOT supply, and how far its
 * connectivity has actually been verified. Declarations are STATIC FACTS taken from the repository's adapters and its recorded verification runs; nothing here calls a network, and nothing is inferred from a provider's marketing.
 * `evaluateProviders` combines a declaration with what is on disk now (snapshot / provider files, credential presence) into a status a person can read. It stores nothing, grants no approval and is not read by any risk control.
 */
export const DATA_LABELS = ["LIVE", "DELAYED", "FIXTURE", "UNAVAILABLE"] as const;
export type DataLabel = (typeof DATA_LABELS)[number];
export const DOMAINS = ["PRICES", "INSTRUMENTS", "OPTIONS", "TELEGRAM", "NEWS", "SENTIMENT", "CALENDAR", "MACRO", "REFERENCE"] as const;
export type Domain = (typeof DOMAINS)[number];
/** How far connectivity is PROVEN (never higher than the evidence): NOT_VERIFIED < CODE_AND_TESTS_ONLY < REAL_RESPONSE_SEEN < REAL_DATA_VERIFIED. */
export type Evidence = "NOT_VERIFIED" | "CODE_AND_TESTS_ONLY" | "REAL_RESPONSE_SEEN" | "REAL_DATA_VERIFIED";
export type Origin = "PROVIDER_API" | "OWNER_FILE" | "INTERNAL";

export interface Feed { /** `snapshot` = <snapshotDir>/<kind>.json, `provider` = <providersDir>/<file> */ from: "snapshot" | "provider"; kind: string; file: string }
export interface ProviderDeclaration {
  id: string; name: string; domain: Domain; origin: Origin;
  /** Official documentation (checked by a person; the repository does not fetch it). */
  docUrl: string | null;
  credentials: { env: readonly string[]; required: boolean };
  rateLimit: string;
  /** Source strings (the `source` field of the data file) that mean "this came from the real provider". Anything else is NEVER labelled LIVE. */
  liveSources: readonly string[];
  feeds: readonly Feed[];
  fields: readonly string[];
  limitations: readonly string[];
  evidence: Evidence; evidenceNote: string;
}

const snap = (kind: string): Feed => ({ from: "snapshot", kind, file: `${kind}.json` });
const prov = (kind: string, file: string): Feed => ({ from: "provider", kind, file });
export const PROVIDER_REGISTRY: readonly ProviderDeclaration[] = [
  { id: "kite-market-data", name: "Zerodha Kite Connect: quotes, last price, candles", domain: "PRICES", origin: "PROVIDER_API", docUrl: "https://kite.trade/docs/connect/v3/",
    credentials: { env: ["TWINS_KITE_API_KEY", "TWINS_KITE_API_SECRET", "TWINS_KITE_ACCESS_TOKEN"], required: true }, rateLimit: "quote 1 req/s, historical 3 req/s, everything else 10 req/s (per the repository's limiter)",
    liveSources: [...LIVE_PRICE_SOURCES], feeds: [snap("last-price"), snap("quotes"), snap("ohlc")], // the ONE list the worker's paper prices are labelled by too (@twins/execution, E2E-02)
    fields: ["last price (indices and the subscribed option window)", "bid / ask / depth (full quote)", "volume, open interest", "day OHLC and historical candles"],
    limitations: ["The feed subscribes to indices and the option window only: there are no stock-level quotes", "The access token is a daily, owner-completed login; it is never stored by TWINS", "Freshness is judged from the exchange timestamp, not from an open socket"],
    evidence: "REAL_RESPONSE_SEEN", evidenceNote: "docs/twins/KITE_LIVE_CONNECTIVITY_RUN.md (2026-10-31): REST, historical and WebSocket answered for the owner's app; every value was stale (weekend). Not re-run in Stage 10." },
  { id: "kite-instruments", name: "Zerodha Kite Connect: instrument master", domain: "INSTRUMENTS", origin: "PROVIDER_API", docUrl: "https://kite.trade/docs/connect/v3/market-quotes/#instruments",
    credentials: { env: ["TWINS_KITE_API_KEY", "TWINS_KITE_API_SECRET", "TWINS_KITE_ACCESS_TOKEN"], required: true }, rateLimit: "default 10 req/s; the dump is a daily CSV",
    liveSources: ["kite-instruments-dump"], feeds: [snap("instrument-reference")],
    fields: ["exchange, trading symbol, instrument token", "lot size, tick size, expiry, strike, option type"], limitations: ["Validated against the real dump on 2026-10-31 (110,311 rows); symbol-to-token mapping is only as fresh as the last dump"],
    evidence: "REAL_DATA_VERIFIED", evidenceNote: "docs/twins/KITE_LIVE_CONNECTIVITY_RUN.md: real dump parsed, 5,629 in-scope rows, 0 rejected. Not re-run in Stage 10." },
  { id: "kite-option-chain", name: "Zerodha Kite Connect: option quotes and chain", domain: "OPTIONS", origin: "PROVIDER_API", docUrl: "https://kite.trade/docs/connect/v3/market-quotes/",
    credentials: { env: ["TWINS_KITE_API_KEY", "TWINS_KITE_API_SECRET", "TWINS_KITE_ACCESS_TOKEN"], required: true }, rateLimit: "quote 1 req/s",
    liveSources: ["kite-rest", "kite-websocket"], feeds: [snap("option-quotes"), snap("option-chain")],
    fields: ["premium, bid / ask", "open interest, volume", "IV, Greeks only where the quote carries them (never invented)"], limitations: ["Full-quote responses carry no IV or Greeks: they are present only when a source supplies them"],
    evidence: "CODE_AND_TESTS_ONLY", evidenceNote: "One near-the-money NIFTY call quote was read on 2026-10-31 (stale); the chain export has not run against live data." },
  { id: "dhan-option-chain", name: "Dhan option chain (import)", domain: "OPTIONS", origin: "PROVIDER_API", docUrl: "https://dhanhq.co/docs/v2/option-chain/",
    credentials: { env: [], required: false }, rateLimit: "per the provider's published option-chain limit (owner-run import, one request per run)",
    liveSources: ["dhan-option-chain"], feeds: [snap("option-chain"), snap("option-quotes")],
    fields: ["strike, CE / PE last price", "open interest, volume", "implied volatility", "delta, gamma, theta, vega"], limitations: ["Imported on request by the owner (scripts/options-import-dhan.ts); it is a snapshot, not a stream"],
    evidence: "CODE_AND_TESTS_ONLY", evidenceNote: "Mapper tested against the documented response shape; no live Dhan response has been recorded in this repository." },
  { id: "gdelt-news", name: "GDELT DOC 2.0 article list", domain: "NEWS", origin: "PROVIDER_API", docUrl: "https://blog.gdeltproject.org/gdelt-doc-2-0-api-debuts/",
    credentials: { env: [], required: false }, rateLimit: "one request every 5 s (the exporter spaces 5.5 s, stops after the first 429)",
    liveSources: ["gdelt-doc"], feeds: [prov("news", "news.json")],
    fields: ["headline, URL, domain, first-seen time"], limitations: ["Discovery metadata only: sentiment, impact and category are written as NEUTRAL / LOW / unclassified, never inferred", "Often answers 429"],
    evidence: "REAL_RESPONSE_SEEN", evidenceNote: "docs/twins/PROVIDERS.md: one real article list was seen on 2026-11-05 and matches the parser." },
  { id: "gdelt-sentiment", name: "GDELT DOC 2.0 average tone", domain: "SENTIMENT", origin: "PROVIDER_API", docUrl: "https://blog.gdeltproject.org/gdelt-doc-2-0-api-debuts/",
    credentials: { env: [], required: false }, rateLimit: "one request every 5 s",
    liveSources: ["gdelt-doc"], feeds: [prov("sentiment", "sentiment.json")],
    fields: ["average tone timeline and volume per watch-list entry"], limitations: ["Aggregate media tone, not a trading signal", "Every timeline request answered 429 in the recorded attempts"],
    evidence: "CODE_AND_TESTS_ONLY", evidenceNote: "docs/twins/PROVIDERS.md: NOT verified live (all attempts rate-limited)." },
  { id: "fred-macro", name: "FRED daily series and release dates", domain: "MACRO", origin: "PROVIDER_API", docUrl: "https://fred.stlouisfed.org/docs/api/fred/",
    credentials: { env: ["TWINS_FRED_API_KEY"], required: true }, rateLimit: "exporter spaces requests 600 ms; the provider's limit applies",
    liveSources: ["fred"], feeds: [prov("macro", "macro-context.json"), prov("calendar", "economic-calendar.json")],
    fields: ["S&P 500, Nasdaq, Dow, Nikkei, USD/INR daily closes", "US release dates (CPI, jobs, GDP, PPI, retail sales, PCE, JOLTS)", "fixed FOMC decision days (owner-confirmed yearly)"], limitations: ["Daily, end-of-day data only", "No India-specific calendar: NSE holidays come from an owner-supplied file", "Requires a free API key"],
    evidence: "CODE_AND_TESTS_ONLY", evidenceNote: "docs/twins/PROVIDERS.md: host reachable (HTTP 400 without a key); no keyed response has been recorded." },
  { id: "nse-holidays", name: "NSE holiday calendar (owner-supplied CSV)", domain: "REFERENCE", origin: "OWNER_FILE", docUrl: null,
    credentials: { env: [], required: false }, rateLimit: "not applicable", liveSources: [], feeds: [prov("holidays", "holiday-calendar.json")],
    fields: ["date, kind, name, early close"], limitations: ["No reliable free machine-readable NSE source exists: the owner supplies and confirms the dates"], evidence: "CODE_AND_TESTS_ONLY", evidenceNote: "Strict CSV importer; the data is only as good as the file the owner provides." },
  { id: "index-constituents", name: "Index constituents (owner-supplied CSV)", domain: "REFERENCE", origin: "OWNER_FILE", docUrl: null,
    credentials: { env: [], required: false }, rateLimit: "not applicable", liveSources: [], feeds: [prov("constituents", "index-constituents.json")],
    fields: ["symbol, weight, sector, recent change"], limitations: ["No free source publishes index weights; equal weights are never invented"], evidence: "CODE_AND_TESTS_ONLY", evidenceNote: "Strict CSV importer." },
  { id: "telegram-intake", name: "Telegram signal intake (Bot API webhook)", domain: "TELEGRAM", origin: "PROVIDER_API", docUrl: "https://core.telegram.org/bots/api#setwebhook",
    credentials: { env: ["TELEGRAM_WEBHOOK_SECRET", "TWINS_TELEGRAM_ALLOWED_CHAT_IDS"], required: true }, rateLimit: "inbound webhook: Telegram retries until a 200; the API answers 200 for refused chats",
    liveSources: ["telegram-webhook"], feeds: [], fields: ["message text, chat and message ids, source timestamp", "per-channel provenance"], limitations: ["Only approved chat ids are ingested; an empty allow-list ingests nothing", "Signals are claims, never approvals", "Optional: TWINS captures channels with the owner's own account (telegram-user-capture), not with this webhook; only webhook-delivered messages count here"],
    evidence: "CODE_AND_TESTS_ONLY", evidenceNote: "Durable intake outbox and approved-chat policy are tested; live delivery depends on the owner's bot and webhook." },
  { id: "telegram-user-capture", name: "Telegram channel capture (the owner's own account, TDLib)", domain: "TELEGRAM", origin: "PROVIDER_API", docUrl: "https://core.telegram.org/tdlib",
    credentials: { env: ["TWINS_CAPTURE_INGEST_TOKEN"], required: true }, rateLimit: "TWINS caps: 60 requests/minute, 600 live messages/hour, 2,000 history messages/day; Telegram flood waits are honoured",
    liveSources: ["telegram-user-capture"], feeds: [], fields: ["message text or caption, chat and message ids, source timestamp, edits and permanent deletions", "forward origin (channels only) and reply links"], limitations: ["Only channels the owner follows AND approved in the channel registry", "Broadcast channels only; protected-content channels are refused", "Telegram-sourced content is never sent to AI models (compliance gate)"],
    evidence: "REAL_DATA_VERIFIED", evidenceNote: "docs/twins/TELEGRAM_RECOVERY_AUDIT_2026-12-03.md: 109 live and 31 history messages from 3 owner-approved channels, routed to news evidence and the signal parser (Mac instance, until 3 Dec 2026)." },
];

// ── status ───────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
export type Configuration = "CONFIGURED" | "CREDENTIALS_MISSING" | "NOT_REQUIRED" | "OWNER_FILE";
export type Connection = "CONNECTED" | "PARTIAL" | "STALE" | "INVALID" | "NEVER_CONNECTED" | "NOT_CONFIGURED";
export interface FeedStatus { kind: string; file: string; status: "OK" | "STALE" | "EXPIRED" | "MALFORMED" | "UNSAFE" | "MISSING"; code: string; asOf: string | null; ageSeconds: number | null; source: string | null; entries: number | null; label: DataLabel }
export interface RuntimeView { state: string; updatedAt: string; ageSeconds: number; missing: string[]; lastSuccessAt: string | null; lastErrorCode: string | null; lastErrorAt: string | null; consecutiveFailures: number; rateLimit: { lastSeenAt: string | null; count: number }; instrumentMaster: { loadedAt: string | null; instruments: number | null; indices: number | null }; ticker: { state: string | null; ticksAccepted: number | null }; generation: { lastPublished: string | null; lastPublishedAt: string | null; kinds: string[]; lastNotPublishedReason: string | null } }
/** The newest price a provider's published snapshot holds, with BOTH times: the exchange (source) timestamp and the moment the file was ingested. `price` is the text exactly as published. */
export interface QuoteView { key: string; price: string; exchangeTimestamp: string; ingestedAt: string; ageSeconds: number; source: string | null; label: DataLabel }
export interface FieldAvailability { available: string[]; unavailable: string[]; instruments: number }
export interface ProviderExtras { runtime?: RuntimeView | null; latestQuote?: QuoteView | null; quoteFields?: FieldAvailability | null }
export interface ProviderStatus {
  id: string; name: string; domain: Domain; origin: Origin; docUrl: string | null; rateLimit: string; fields: readonly string[]; limitations: readonly string[]; evidence: Evidence; evidenceNote: string;
  credentials: Array<{ env: string; state: "set" | "unset" }>; configuration: Configuration; connection: Connection;
  /** The WORST label across the feeds that exist, so a provider is never shown fresher than its stalest feed. */
  label: DataLabel; lastSourceTimestamp: string | null; dataAgeSeconds: number | null; lastIngestedAt: string | null;
  lastPass: { at: string; outcome: string; reason: string | null } | null; consecutiveFailures: number | null;
  feeds: FeedStatus[]; notes: string[];
  /** What the connection process itself last recorded (state, last error code, rate limit, instrument-master load); null when no process has recorded one. */
  runtime: RuntimeView | null; latestQuote: QuoteView | null; quoteFields: FieldAvailability | null;
}
export interface ProviderStatusView { generatedAt: string; providers: ProviderStatus[]; counts: Record<DataLabel, number>; /** Always false: provider status is evidence, never an approval or a trading signal. */ grantsApproval: false }

const FIXTURE_MARK = /fixture|demo|synthetic|test|memory|sample|mock/i;
/**
 * The ONE place a data label is decided. LIVE needs BOTH a source the registry lists as the real provider AND a snapshot that is within its freshness policy; a stale one from a real provider is DELAYED; a source that names itself a
 * fixture (or anything not in the provider's list) is FIXTURE; a missing, expired, malformed or unsafe feed is UNAVAILABLE. A fixture can never become LIVE by being fresh.
 */
export function labelFor(decl: Pick<ProviderDeclaration, "liveSources" | "origin">, feed: { status: FeedStatus["status"]; source: string | null }): DataLabel {
  if (feed.status === "MISSING" || feed.status === "EXPIRED" || feed.status === "MALFORMED" || feed.status === "UNSAFE") return "UNAVAILABLE";
  const src = feed.source ?? "";
  if (FIXTURE_MARK.test(src)) return "FIXTURE";
  if (decl.origin === "OWNER_FILE") return "DELAYED"; // supplied by the owner as of a date; it is never real-time
  if (!decl.liveSources.includes(src)) return "FIXTURE"; // an unrecognised source is NOT treated as live (conservative, and said so in `notes`)
  return feed.status === "OK" ? "LIVE" : "DELAYED";
}
const SEVERITY: Record<DataLabel, number> = { UNAVAILABLE: 3, FIXTURE: 2, DELAYED: 1, LIVE: 0 };

export interface EvaluateInput {
  now: Date; env: Record<string, string | undefined>;
  /** Snapshot reports (from `listSnapshots`) and the `source` of each snapshot file, by kind. */
  snapshots: readonly SnapshotReport[]; snapshotSources: Readonly<Record<string, string | null>>;
  /** Provider-file health (from `buildSourceHealth`) keyed by provider-file kind, with the file's `source`. */
  providerFiles: readonly ProviderHealth[];
  /** Bot API webhook messages only (capture_method bot_webhook). */
  telegram?: { lastMessageAt: string | null } | null;
  /** The owner's own-account TDLib capture (capture_method api_live / api_history). */
  telegramCapture?: { lastMessageAt: string | null } | null;
  /** Per-provider extras read from disk by the status surface (runtime status, latest quote, field availability). */
  extras?: Readonly<Record<string, ProviderExtras>>;
  registry?: readonly ProviderDeclaration[];
}
export function evaluateProviders(i: EvaluateInput): ProviderStatusView {
  const reg = i.registry ?? PROVIDER_REGISTRY, now = i.now.getTime();
  const providers = reg.map((d): ProviderStatus => {
    const credentials = d.credentials.env.map((env) => ({ env, state: (i.env[env] ? "set" : "unset") as "set" | "unset" }));
    const optionalToken = (e: string): boolean => e === "TWINS_KITE_ACCESS_TOKEN";
    const missing = d.credentials.required && credentials.some((c) => c.state === "unset" && !optionalToken(c.env));
    const configuration: Configuration = d.origin === "OWNER_FILE" ? "OWNER_FILE" : d.credentials.required ? (missing ? "CREDENTIALS_MISSING" : "CONFIGURED") : "NOT_REQUIRED";
    const notes: string[] = [];
    const feeds: FeedStatus[] = d.feeds.map((f) => {
      if (f.from === "snapshot") {
        const r = i.snapshots.find((s) => s.kind === f.kind), source = i.snapshotSources[f.kind] ?? null;
        const base = { kind: f.kind, file: f.file, source };
        const other = source !== null && !d.liveSources.includes(source) ? reg.find((o) => o.id !== d.id && o.liveSources.includes(source) && o.feeds.some((x) => x.kind === f.kind)) : undefined;
        if (other) return { ...base, status: "MISSING", code: `SERVED_BY_${other.id.toUpperCase().replace(/-/g, "_")}`, asOf: null, ageSeconds: null, entries: null, label: "UNAVAILABLE" }; // this file belongs to another provider's feed
        if (!r) { const s = { ...base, status: "MISSING" as const, code: "NOT_INSPECTED", asOf: null, ageSeconds: null, entries: null }; return { ...s, label: "UNAVAILABLE" }; }
        const s = { ...base, status: r.status as FeedStatus["status"], code: r.code, asOf: r.asOf, ageSeconds: r.ageHours === null ? null : Math.max(0, Math.round(r.ageHours * 3600)), entries: r.coverage ? r.coverage.entries : null };
        return { ...s, label: labelFor(d, s) };
      }
      const h = i.providerFiles.find((p) => p.provider === f.kind), source = h?.source ?? null;
      const status: FeedStatus["status"] = !h || h.status === "MISSING" ? "MISSING" : h.status === "INVALID" ? "MALFORMED" : h.status === "STALE" ? "STALE" : "OK";
      const s = { kind: f.kind, file: f.file, source, status, code: h ? (h.reasons[0] ?? "") : "file_missing", asOf: h?.asOf ?? null, ageSeconds: h?.dataAgeSeconds ?? null, entries: h?.count ?? null };
      return { ...s, label: labelFor(d, s) };
    });
    for (const f of feeds) if (f.status !== "MISSING" && d.origin !== "OWNER_FILE" && f.source !== null && !FIXTURE_MARK.test(f.source) && !d.liveSources.includes(f.source)) notes.push(`${f.kind}: source "${f.source.slice(0, 40)}" is not a recognised ${d.id} source, so it is not labelled LIVE`);
    if (d.id === "telegram-intake") {
      const t = i.telegram ?? null, age = t?.lastMessageAt ? Math.max(0, Math.round((now - Date.parse(t.lastMessageAt)) / 1000)) : null;
      const status: FeedStatus["status"] = t === null || t.lastMessageAt === null ? "MISSING" : age !== null && age > 86_400 ? "STALE" : "OK";
      feeds.push({ kind: "intake", file: "telegram_messages", source: "telegram-webhook", status, code: t === null ? "NOT_INSPECTED" : t.lastMessageAt === null ? "NO_MESSAGE_YET" : "", asOf: t?.lastMessageAt ?? null, ageSeconds: age, entries: null, label: labelFor(d, { status, source: "telegram-webhook" }) });
    }
    if (d.id === "telegram-user-capture") {
      const t = i.telegramCapture ?? null, age = t?.lastMessageAt ? Math.max(0, Math.round((now - Date.parse(t.lastMessageAt)) / 1000)) : null;
      const status: FeedStatus["status"] = t === null || t.lastMessageAt === null ? "MISSING" : age !== null && age > 86_400 ? "STALE" : "OK";
      feeds.push({ kind: "capture", file: "telegram_messages", source: "telegram-user-capture", status, code: t === null ? "NOT_INSPECTED" : t.lastMessageAt === null ? "NO_MESSAGE_YET" : "", asOf: t?.lastMessageAt ?? null, ageSeconds: age, entries: null, label: labelFor(d, { status, source: "telegram-user-capture" }) });
    }
    const usable = feeds.filter((f) => f.status !== "MISSING");
    const connection: Connection = configuration === "CREDENTIALS_MISSING" && usable.length === 0 ? "NOT_CONFIGURED" : usable.length === 0 ? "NEVER_CONNECTED"
      : usable.some((f) => f.status === "MALFORMED" || f.status === "UNSAFE") ? "INVALID" : usable.every((f) => f.status === "OK") ? (usable.length === feeds.length ? "CONNECTED" : "PARTIAL") : usable.some((f) => f.status === "OK") ? "PARTIAL" : "STALE";
    const label = feeds.length === 0 ? "UNAVAILABLE" : feeds.reduce<DataLabel>((w, f) => (SEVERITY[f.label] > SEVERITY[w] ? f.label : w), "LIVE");
    const stamps = usable.map((f) => f.asOf).filter((x): x is string => x !== null).sort();
    const ph = d.feeds.filter((f) => f.from === "provider").map((f) => i.providerFiles.find((p) => p.provider === f.kind)).filter((p): p is ProviderHealth => !!p);
    const last = ph.map((p) => p.lastPass).filter((p): p is NonNullable<ProviderHealth["lastPass"]> => p !== null).sort((a, b) => (a.at < b.at ? 1 : -1))[0] ?? null;
    return {
      id: d.id, name: d.name, domain: d.domain, origin: d.origin, docUrl: d.docUrl, rateLimit: d.rateLimit, fields: d.fields, limitations: d.limitations, evidence: d.evidence, evidenceNote: d.evidenceNote,
      credentials, configuration, connection, label, lastSourceTimestamp: stamps.length ? stamps[0]! : null, dataAgeSeconds: usable.length ? Math.max(...usable.map((f) => f.ageSeconds ?? 0)) : null,
      lastIngestedAt: ph.map((p) => p.modifiedAt).filter((x): x is string => x !== null).sort().reverse()[0] ?? null, lastPass: last, consecutiveFailures: ph.length ? Math.max(...ph.map((p) => p.consecutiveFailures ?? 0)) : null, feeds, notes,
      runtime: i.extras?.[d.id]?.runtime ?? null, latestQuote: i.extras?.[d.id]?.latestQuote ?? null, quoteFields: i.extras?.[d.id]?.quoteFields ?? null,
    };
  });
  const counts = Object.fromEntries(DATA_LABELS.map((l) => [l, providers.filter((p) => p.label === l).length])) as Record<DataLabel, number>;
  return { generatedAt: i.now.toISOString(), providers, counts, grantsApproval: false };
}

/** The price-source label for the paper-execution price provider: LIVE only for a source the registry lists as a real provider's, FIXTURE otherwise (including anything unrecognised). */
export function priceLabelForSource(source: string | null | undefined, registry: readonly ProviderDeclaration[] = PROVIDER_REGISTRY): "LIVE" | "FIXTURE" {
  if (!source || FIXTURE_MARK.test(source)) return "FIXTURE";
  return registry.some((d) => d.domain === "PRICES" && d.liveSources.includes(source)) ? "LIVE" : "FIXTURE";
}
