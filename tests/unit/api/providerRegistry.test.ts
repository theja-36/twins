/** Stage 10: the provider registry and the single place a data label is decided. Pure: no network, no files. */
import { describe, expect, it } from "vitest";
import type { SnapshotReport } from "@twins/agents";
import { DATA_LABELS, PROVIDER_REGISTRY, evaluateProviders, labelFor, priceLabelForSource, type EvaluateInput, type ProviderStatus } from "../../../apps/api/src/providerRegistry";
import type { ProviderHealth } from "@twins/providers";

const NOW = new Date("2026-11-16T05:30:00.000Z");
const rep = (kind: string, status: SnapshotReport["status"], ageHours: number | null, extra: Partial<SnapshotReport> = {}): SnapshotReport => ({ kind: kind as never, label: kind, file: `${kind}.json`, required: false, status, code: status === "OK" ? "" : status === "MISSING" ? "SNAPSHOT_FILE_MISSING" : "X", detail: "", asOf: ageHours === null ? null : new Date(NOW.getTime() - ageHours * 3_600_000).toISOString(), ageHours, warnHours: 0.1, maxHours: 0.5, bytes: 1, sha256: "a".repeat(64), coverage: { entries: 3, keys: [], from: null, to: null }, configuredSource: "file", servesFromDirectory: true, ...extra });
const ph = (provider: string, status: ProviderHealth["status"], age: number | null, source: string | null): ProviderHealth => ({ provider: provider as never, status, reasons: status === "OK" ? [] : [status === "MISSING" ? "file_missing" : "data_stale"], asOf: age === null ? null : new Date(NOW.getTime() - age * 1000).toISOString(), dataAgeSeconds: age, modifiedAt: age === null ? null : new Date(NOW.getTime() - age * 1000).toISOString(), exportAgeSeconds: age, count: 4, source, lastPass: null, consecutiveFailures: 0, usable: status === "OK" });
const base = (o: Partial<EvaluateInput> = {}): EvaluateInput => ({ now: NOW, env: {}, snapshots: [], snapshotSources: {}, providerFiles: [], ...o });
const by = (v: ReturnType<typeof evaluateProviders>, id: string): ProviderStatus => v.providers.find((p) => p.id === id) as ProviderStatus;

describe("registry integrity", () => {
  it("declares every domain once or more, with unique ids, an https documentation link or an owner-file origin, and honest evidence notes", () => {
    const ids = PROVIDER_REGISTRY.map((d) => d.id); expect(new Set(ids).size).toBe(ids.length);
    for (const d of PROVIDER_REGISTRY) { expect(d.docUrl === null ? d.origin === "OWNER_FILE" : d.docUrl.startsWith("https://"), d.id).toBe(true); expect(d.evidenceNote.length, d.id).toBeGreaterThan(15); expect(d.limitations.length, d.id).toBeGreaterThan(0); expect(d.fields.length, d.id).toBeGreaterThan(0); for (const e of d.credentials.env) expect(e, d.id).toMatch(/^[A-Z][A-Z0-9_]+$/); }
    for (const dom of ["PRICES", "INSTRUMENTS", "OPTIONS", "TELEGRAM", "NEWS", "SENTIMENT", "CALENDAR", "MACRO"] as const) expect(PROVIDER_REGISTRY.some((d) => d.domain === dom) || (dom === "CALENDAR" && PROVIDER_REGISTRY.some((d) => d.id === "fred-macro")), dom).toBe(true);
  });
  it("never claims more verification than the repository's records support", () => {
    // telegram-user-capture: 140 real messages from 3 owner-approved channels, routed end to end (docs/twins/TELEGRAM_RECOVERY_AUDIT_2026-12-03.md, section 2)
    const verified = PROVIDER_REGISTRY.filter((d) => d.evidence === "REAL_DATA_VERIFIED").map((d) => d.id); expect(verified).toEqual(["kite-instruments", "telegram-user-capture"]);
    for (const d of PROVIDER_REGISTRY.filter((x) => x.evidence === "REAL_DATA_VERIFIED" || x.evidence === "REAL_RESPONSE_SEEN")) expect(d.evidenceNote, d.id).toMatch(/docs\/twins\//);
  });
});

describe("labels: a fixture is never LIVE, a stale real feed is DELAYED, nothing missing is anything but UNAVAILABLE", () => {
  const kite = PROVIDER_REGISTRY.find((d) => d.id === "kite-market-data")!;
  it("labelFor", () => {
    expect(labelFor(kite, { status: "OK", source: "kite-websocket" })).toBe("LIVE"); expect(labelFor(kite, { status: "OK", source: "kite-rest" })).toBe("LIVE");
    expect(labelFor(kite, { status: "STALE", source: "kite-rest" })).toBe("DELAYED");
    for (const s of ["EXPIRED", "MISSING", "MALFORMED", "UNSAFE"] as const) expect(labelFor(kite, { status: s, source: "kite-rest" })).toBe("UNAVAILABLE");
    for (const src of ["DEMO-SYNTHETIC-FIXTURE", "fixture", "memory-fixture", "test-feed", "sample", "SYNTHETIC"]) expect(labelFor(kite, { status: "OK", source: src }), src).toBe("FIXTURE");
    expect(labelFor(kite, { status: "OK", source: "some-vendor" })).toBe("FIXTURE"); expect(labelFor(kite, { status: "OK", source: null })).toBe("FIXTURE"); // unrecognised or absent: never LIVE
    expect(labelFor(PROVIDER_REGISTRY.find((d) => d.id === "nse-holidays")!, { status: "OK", source: "owner-csv" })).toBe("DELAYED");
  });
  it("priceLabelForSource: LIVE only for a registered real price source", () => {
    expect(priceLabelForSource("kite-websocket")).toBe("LIVE"); expect(priceLabelForSource("kite-rest")).toBe("LIVE");
    for (const s of ["DEMO-SYNTHETIC-FIXTURE", "dhan-option-chain", "gdelt-doc", "kite-websocket-fixture", "", null, undefined, "other"]) expect(priceLabelForSource(s as never), String(s)).toBe("FIXTURE");
  });
});

describe("evaluateProviders", () => {
  it("with nothing on disk and no credentials: every provider UNAVAILABLE, nothing claims a connection, and no credential VALUE can appear", () => {
    const v = evaluateProviders(base({ env: { TWINS_KITE_API_KEY: "SECRETSECRET1234" } })); expect(v.counts.UNAVAILABLE).toBe(v.providers.length); expect(v.grantsApproval).toBe(false);
    expect(JSON.stringify(v)).not.toContain("SECRETSECRET1234"); const k = by(v, "kite-market-data"); expect(k.credentials.find((c) => c.env === "TWINS_KITE_API_KEY")?.state).toBe("set"); expect(k.credentials.find((c) => c.env === "TWINS_KITE_API_SECRET")?.state).toBe("unset");
    expect(k.configuration).toBe("CREDENTIALS_MISSING"); expect(k.connection).toBe("NOT_CONFIGURED"); expect(by(v, "gdelt-news").connection).toBe("NEVER_CONNECTED"); expect(by(v, "gdelt-news").configuration).toBe("NOT_REQUIRED");
  });
  it("a fresh Kite snapshot is LIVE and CONNECTED; the same data past its warn window is DELAYED; past its max it is UNAVAILABLE", () => {
    const mk = (age: number, st: SnapshotReport["status"]) => evaluateProviders(base({ env: { TWINS_KITE_API_KEY: "k".repeat(12), TWINS_KITE_API_SECRET: "s".repeat(12) }, snapshots: ["last-price", "quotes", "ohlc"].map((k) => rep(k, st, age)), snapshotSources: { "last-price": "kite-websocket", quotes: "kite-websocket", ohlc: "kite-websocket" } }));
    const live = by(mk(0.01, "OK"), "kite-market-data"); expect(live.label).toBe("LIVE"); expect(live.connection).toBe("CONNECTED"); expect(live.dataAgeSeconds).toBe(36); expect(live.lastSourceTimestamp).not.toBeNull(); expect(live.configuration).toBe("CONFIGURED");
    const late = by(mk(0.3, "STALE"), "kite-market-data"); expect(late.label).toBe("DELAYED"); expect(late.connection).toBe("STALE");
    const dead = by(mk(5, "EXPIRED"), "kite-market-data"); expect(dead.label).toBe("UNAVAILABLE");
  });
  it("a fresh FIXTURE snapshot is labelled FIXTURE, never LIVE; an unrecognised source is FIXTURE with a note", () => {
    const f = by(evaluateProviders(base({ snapshots: [rep("last-price", "OK", 0.01)], snapshotSources: { "last-price": "DEMO-SYNTHETIC-FIXTURE" } })), "kite-market-data"); expect(f.feeds.find((x) => x.kind === "last-price")?.label).toBe("FIXTURE"); expect(f.label).not.toBe("LIVE");
    const u = by(evaluateProviders(base({ snapshots: [rep("last-price", "OK", 0.01)], snapshotSources: { "last-price": "some-vendor" } })), "kite-market-data"); expect(u.feeds[0]!.label).toBe("FIXTURE"); expect(u.notes.join()).toMatch(/not a recognised kite-market-data source/);
  });
  it("the provider is never shown fresher than its stalest feed (worst label wins) and one missing feed makes it PARTIAL", () => {
    const v = by(evaluateProviders(base({ snapshots: [rep("last-price", "OK", 0.01), rep("quotes", "STALE", 0.3)], snapshotSources: { "last-price": "kite-rest", quotes: "kite-rest" } })), "kite-market-data");
    expect(v.label).toBe("UNAVAILABLE"); // ohlc has no snapshot at all: the worst feed decides
    expect(v.connection).toBe("PARTIAL");
  });
  it("an option-chain file served by Dhan is not credited to Kite, and vice versa", () => {
    const v = evaluateProviders(base({ snapshots: [rep("option-chain", "OK", 0.01), rep("option-quotes", "OK", 0.01)], snapshotSources: { "option-chain": "dhan-option-chain", "option-quotes": "dhan-option-chain" } }));
    expect(by(v, "dhan-option-chain").connection).toBe("CONNECTED"); expect(by(v, "dhan-option-chain").label).toBe("LIVE"); const k = by(v, "kite-option-chain"); expect(k.feeds.every((f) => f.status === "MISSING" && f.code === "SERVED_BY_DHAN_OPTION_CHAIN")).toBe(true); expect(k.connection).toBe("NOT_CONFIGURED"); // no Kite credentials in this input
  });
  it("provider files: a fresh GDELT news file is LIVE; stale is DELAYED; missing UNAVAILABLE; an invalid file is INVALID and UNAVAILABLE", () => {
    const n = (h: ProviderHealth) => by(evaluateProviders(base({ providerFiles: [h] })), "gdelt-news");
    expect(n(ph("news", "OK", 120, "gdelt-doc")).label).toBe("LIVE"); expect(n(ph("news", "OK", 120, "gdelt-doc")).connection).toBe("CONNECTED"); expect(n(ph("news", "STALE", 90_000, "gdelt-doc")).label).toBe("DELAYED");
    expect(n(ph("news", "MISSING", null, null)).label).toBe("UNAVAILABLE"); expect(n(ph("news", "INVALID", null, null)).connection).toBe("INVALID");
  });
  it("owner-supplied reference files are origin OWNER_FILE, never LIVE", () => {
    const v = by(evaluateProviders(base({ providerFiles: [ph("holidays", "OK", 60, "owner-csv")] })), "nse-holidays"); expect(v.origin).toBe("OWNER_FILE"); expect(v.configuration).toBe("OWNER_FILE"); expect(v.label).toBe("DELAYED");
  });
  it("Telegram: no message yet is UNAVAILABLE; a recent message LIVE; one older than a day DELAYED; credentials are reported by presence only", () => {
    const t = (last: string | null | undefined) => by(evaluateProviders(base({ env: { TELEGRAM_WEBHOOK_SECRET: "x".repeat(20), TWINS_TELEGRAM_ALLOWED_CHAT_IDS: "1" }, telegram: last === undefined ? null : { lastMessageAt: last } })), "telegram-intake");
    expect(t(undefined).label).toBe("UNAVAILABLE"); expect(t(null).label).toBe("UNAVAILABLE"); expect(t(null).feeds[0]!.code).toBe("NO_MESSAGE_YET"); expect(t(new Date(NOW.getTime() - 600_000).toISOString()).label).toBe("LIVE"); expect(t(new Date(NOW.getTime() - 3 * 86_400_000).toISOString()).label).toBe("DELAYED");
    expect(t(null).configuration).toBe("CONFIGURED");
  });
  it("Telegram: the owner's own-account capture (TDLib) and the Bot API webhook are separate providers; capture freshness is never attributed to the webhook", () => {
    const env = { TELEGRAM_WEBHOOK_SECRET: "x".repeat(20), TWINS_TELEGRAM_ALLOWED_CHAT_IDS: "1", TWINS_CAPTURE_INGEST_TOKEN: "y".repeat(48) };
    const recent = new Date(NOW.getTime() - 600_000).toISOString();
    const v = evaluateProviders(base({ env, telegram: { lastMessageAt: null }, telegramCapture: { lastMessageAt: recent } }));
    const cap = by(v, "telegram-user-capture"), hook = by(v, "telegram-intake");
    expect(cap.label).toBe("LIVE"); expect(cap.feeds[0]).toMatchObject({ kind: "capture", source: "telegram-user-capture", status: "OK" }); expect(cap.configuration).toBe("CONFIGURED");
    expect(hook.label).toBe("UNAVAILABLE"); expect(hook.feeds[0]).toMatchObject({ source: "telegram-webhook", code: "NO_MESSAGE_YET" });
    const stale = by(evaluateProviders(base({ env, telegramCapture: { lastMessageAt: new Date(NOW.getTime() - 3 * 86_400_000).toISOString() } })), "telegram-user-capture"); expect(stale.label).toBe("DELAYED");
    expect(by(evaluateProviders(base({ env: {} })), "telegram-user-capture").configuration).toBe("CREDENTIALS_MISSING");
  });
  it("counts add up and every label is one of the four allowed", () => {
    const v = evaluateProviders(base()); expect(Object.values(v.counts).reduce((a, b) => a + b, 0)).toBe(v.providers.length); for (const p of v.providers) { expect(DATA_LABELS).toContain(p.label); for (const f of p.feeds) expect(DATA_LABELS).toContain(f.label); }
  });
});
