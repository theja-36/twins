import { closeSync, fstatSync, openSync, readSync } from "node:fs";
import { readRuntimeStatus } from "@twins/kite";
import { join } from "node:path";
import type { FastifyInstance } from "fastify";
import { listSnapshots, loadSnapshotConfig, snapshotFileName, SNAPSHOT_KINDS } from "@twins/agents";
import { buildSourceHealth, observeProviderFiles } from "@twins/providers";
import type { AuthService } from "@twins/auth";
import { sharedGet } from "./telegramIntelApi.js";
import { evaluateProviders, labelFor, PROVIDER_REGISTRY, type DataLabel, type FieldAvailability, type ProviderExtras, type ProviderStatusView, type QuoteView, type RuntimeView } from "./providerRegistry.js";
import { query } from "./userApi.js";

/**
 * The provider status surface (Stage 10): READ-ONLY. It reads what is already on disk (snapshot and provider files; never their content beyond the `source`, `as_of` and counts) plus credential PRESENCE, and combines it with the registry's
 * static declarations. It makes no network request, stores nothing, and its output grants no approval. Shared data (not per-user): any signed-in role may read it.
 */
const MAX = 2_000_000;
/** The `source` string of a snapshot file, read safely (regular file, bounded size, JSON object). Anything unreadable is null: the label then falls back to FIXTURE/UNAVAILABLE, never LIVE. */
export function readSource(path: string): string | null {
  let fd: number | null = null;
  try {
    fd = openSync(path, "r"); const st = fstatSync(fd); if (!st.isFile() || st.size === 0 || st.size > MAX) return null;
    const buf = Buffer.alloc(st.size); readSync(fd, buf, 0, st.size, 0);
    const doc = JSON.parse(buf.toString("utf8")) as Record<string, unknown>;
    return typeof doc["source"] === "string" ? doc["source"].slice(0, 60) : null;
  } catch { return null; } finally { if (fd !== null) closeSync(fd); }
}

const rec = (v: unknown): Record<string, unknown> | null => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
function readDoc(path: string): { doc: Record<string, unknown>; mtime: Date } | null {
  let fd: number | null = null;
  try { fd = openSync(path, "r"); const st = fstatSync(fd); if (!st.isFile() || st.size === 0 || st.size > MAX) return null; const buf = Buffer.alloc(st.size); readSync(fd, buf, 0, st.size, 0); const doc = rec(JSON.parse(buf.toString("utf8"))); return doc ? { doc, mtime: st.mtime } : null; } catch { return null; } finally { if (fd !== null) closeSync(fd); }
}
const isoOf = (v: unknown): string | null => (typeof v === "string" && /^\d{4}-\d{2}-\d{2}T/.test(v) && !Number.isNaN(Date.parse(v)) ? new Date(v).toISOString() : null);
/** The newest index spot price a snapshot holds, with its exchange timestamp and the file's ingestion time. A price is shown only when its own timestamp is valid; nothing is computed or converted. */
export function readLatestQuote(snapshotDir: string, now: Date, label: (source: string | null, ageSeconds: number) => DataLabel): QuoteView | null {
  const f = readDoc(join(snapshotDir, "last-price.json")); if (!f) return null;
  const prices = rec(f.doc["prices"]); if (!prices) return null;
  const source = typeof f.doc["source"] === "string" ? (f.doc["source"] as string).slice(0, 60) : null;
  const rows = Object.entries(prices).map(([key, v]) => ({ key, e: rec(v) })).filter((r): r is { key: string; e: Record<string, unknown> } => !!r.e && typeof r.e["price"] === "number" && Number.isFinite(r.e["price"] as number) && isoOf(r.e["as_of"]) !== null).sort((a, b) => (a.key < b.key ? -1 : 1));
  const pick = rows.find((r) => /^[A-Z]+:NIFTY( 50)?$/.test(r.key)) ?? rows[0]; if (!pick) return null;
  const ex = isoOf(pick.e["as_of"]) as string, age = Math.max(0, Math.round((now.getTime() - Date.parse(ex)) / 1000));
  return { key: pick.key.slice(0, 40), price: String(pick.e["price"]), exchangeTimestamp: ex, ingestedAt: f.mtime.toISOString(), ageSeconds: age, source, label: label(source, age) };
}
const QUOTE_FIELDS = ["last", "bid", "ask", "volume", "avg_volume", "open_interest", "bid_depth", "ask_depth"] as const;
/** Which quote fields the provider actually populated (any instrument), and which it did not: an unavailable field is reported as such, never filled in. */
export function readFieldAvailability(snapshotDir: string): FieldAvailability | null {
  const f = readDoc(join(snapshotDir, "quotes.json")); const q = f ? rec(f.doc["quotes"]) : null; if (!q) return null;
  const rows = Object.values(q).map(rec).filter((r): r is Record<string, unknown> => !!r);
  if (rows.length === 0) return null;
  const has = (k: string): boolean => rows.some((r) => r[k] !== null && r[k] !== undefined);
  return { available: QUOTE_FIELDS.filter(has), unavailable: QUOTE_FIELDS.filter((k) => !has(k)), instruments: rows.length };
}
function runtimeView(path: string, now: Date): RuntimeView | null {
  const r = readRuntimeStatus(path); if (!r) return null;
  return { state: r.state, updatedAt: r.updatedAt, ageSeconds: Math.max(0, Math.round((now.getTime() - Date.parse(r.updatedAt)) / 1000)), missing: r.missing, lastSuccessAt: r.lastSuccessAt, lastErrorCode: r.lastErrorCode, lastErrorAt: r.lastErrorAt, consecutiveFailures: r.consecutiveFailures, rateLimit: r.rateLimit, instrumentMaster: r.instrumentMaster, ticker: r.ticker, generation: r.generation };
}

export interface ProviderStatusDeps { env: Record<string, string | undefined>; snapshotDir: string; providersDir: string; now?: () => Date; telegramLastMessageAt?: () => Promise<string | null>; telegramCaptureLastMessageAt?: () => Promise<string | null> }
export async function buildProviderStatus(d: ProviderStatusDeps): Promise<ProviderStatusView> {
  const now = (d.now ?? (() => new Date()))(), cfg = { ...loadSnapshotConfig({ ...d.env, TWINS_AGENT_SNAPSHOT_DIR: d.snapshotDir }), required: [] as never[] };
  const snapshots = listSnapshots(cfg, now).reports, snapshotSources: Record<string, string | null> = {};
  for (const k of SNAPSHOT_KINDS) snapshotSources[k] = readSource(join(d.snapshotDir, snapshotFileName(k)));
  const providerFiles = buildSourceHealth({ now, observations: observeProviderFiles(d.providersDir) }).providers;
  let telegram: { lastMessageAt: string | null } | null = null;
  if (d.telegramLastMessageAt) { try { telegram = { lastMessageAt: await d.telegramLastMessageAt() }; } catch { telegram = null; } }
  let telegramCapture: { lastMessageAt: string | null } | null = null;
  if (d.telegramCaptureLastMessageAt) { try { telegramCapture = { lastMessageAt: await d.telegramCaptureLastMessageAt() }; } catch { telegramCapture = null; } }
  const kite = PROVIDER_REGISTRY.find((x) => x.id === "kite-market-data") as (typeof PROVIDER_REGISTRY)[number];
  const runtime = runtimeView(d.env["TWINS_KITE_RUNTIME_FILE"] || join(d.providersDir, "kite-runtime.json"), now);
  const quote = readLatestQuote(d.snapshotDir, now, (source, age) => { const rep = snapshots.find((x) => x.kind === "last-price"); return labelFor(kite, { status: (rep?.status ?? "MISSING") as never, source: source ?? null }); void age; });
  const extras: Record<string, ProviderExtras> = { "kite-market-data": { runtime, latestQuote: quote, quoteFields: readFieldAvailability(d.snapshotDir) }, "kite-instruments": { runtime } };
  return evaluateProviders({ now, env: d.env, snapshots, snapshotSources, providerFiles, telegram, telegramCapture, extras });
}
export function registerProviderStatusRoutes(app: FastifyInstance, deps: { auth: AuthService; status: () => Promise<ProviderStatusView> }): void {
  sharedGet(app, deps.auth)("/data-providers", "market:read", async (req) => { query(req as never, []); return deps.status(); });
}
