import { sql } from "drizzle-orm";
import { ingestMacroObservations } from "@twins/ingestion";
import { PlatformError } from "@twins/types";
import type { MacroProvider, NormalizedMacroObservation } from "@twins/types";
import { addIngestErrors, finishCollectionRun, getActiveIntegrationEnvelope, getIntegrationInstance, listCollectionRuns, listIngestErrors, startCollectionRun, updateIntegrationInstance, type CollectionRunRow, type IntegrationInstanceRow } from "@twins/database";
import type { EnvelopeCipher } from "../integrations/secretCipher.js";
import { secretAad } from "../integrations/secretCipher.js";
import { SERIES_ID, classifyFreshness, createFredApi, type FredSeriesMeta } from "../integrations/adapters/fred.js";

type Db = Parameters<typeof getIntegrationInstance>[0] & { execute: (q: unknown) => Promise<unknown>; select: (...a: never[]) => never };
export interface FredServiceDeps { db: Db; cipher: EnvelopeCipher; now?: () => Date; fetch?: typeof fetch; sleep?: (ms: number) => Promise<void>; minGapMinutes?: number; liveRate?: { max: number; windowMs: number } }
const KEY = /^[A-Za-z0-9_.:-]{8,128}$/, PER_SERIES = 24;
const bad = (m: string, d?: string[]): PlatformError => new PlatformError("VALIDATION", m, d);
class Window { private readonly hits = new Map<string, number[]>(); constructor(private readonly max: number, private readonly windowMs: number, private readonly now: () => number) {} allow(k: string): boolean { const t = this.now(), l = (this.hits.get(k) ?? []).filter((x) => t - x < this.windowMs); if (l.length >= this.max) { this.hits.set(k, l); return false; } l.push(t); this.hits.set(k, l); return true; } }

/**
 * FRED integration (Stage 10.5) on top of the control plane: catalogue search, series metadata, collection into the EXISTING macro evidence table (`ingestMacroObservations`: same dedupe key, same revision-conflict rule) and a history/freshness
 * read from that table. Rules: the observation's own reference date is `observed_at` (TWINS's clock only in `received_at`); a value FRED does not give as a number is MISSING and is recorded as an ingest error, never stored, filled or interpolated;
 * FRED supplies no release date on these calls, so `publishedAt` is stored as null with that reason rather than guessed; a value that differs from the stored one is a REVISION: the original is kept and the conflict is reported, never overwritten.
 */
export class FredService {
  private readonly now: () => Date; private readonly live: Window;
  constructor(private readonly d: FredServiceDeps) { this.now = d.now ?? (() => new Date()); const r = d.liveRate ?? { max: 12, windowMs: 60_000 }; this.live = new Window(r.max, r.windowMs, () => this.now().getTime()); }
  private audit(userId: string, eventType: string, id: string, meta: Record<string, string | number | boolean | null>): Promise<unknown> { return this.d.db.execute(sql`insert into audit_events (id, event_type, entity_type, entity_id, actor_type, actor_id, metadata) values (gen_random_uuid(), ${eventType}, 'integration_instance', ${id}::uuid, 'user', ${userId}, ${JSON.stringify(meta)}::jsonb)`); }
  private async instance(userId: string, id: string): Promise<IntegrationInstanceRow> { const i = await getIntegrationInstance(this.d.db, userId, id); if (!i || i.providerId !== "fred-macro") throw new PlatformError("NOT_FOUND", "not found"); return i; }
  private async api(userId: string, inst: IntegrationInstanceRow) {
    if (inst.disconnectedAt !== null) throw new PlatformError("CONFLICT", "reconnect the connection first", ["disconnected"]);
    const env = await getActiveIntegrationEnvelope(this.d.db, userId, inst.id); if (!env) throw new PlatformError("CONFLICT", "add a credential first", ["no_credential"]);
    if (!this.d.cipher.configured) throw new PlatformError("DEPENDENCY_UNAVAILABLE", "secure credential storage is not configured on this server", ["secret_store_not_configured"]);
    let key: string | undefined; try { key = this.d.cipher.open(env.envelope, secretAad({ userId, instanceId: inst.id, version: env.version, providerId: inst.providerId }))["api_key"]; } catch { /* below */ }
    if (!key) throw new PlatformError("DEPENDENCY_UNAVAILABLE", "the stored credential could not be opened", ["decrypt_failed"]);
    return createFredApi({ apiKey: key, maxAttempts: 2, ...(this.d.fetch ? { fetch: this.d.fetch } : {}), ...(this.d.sleep ? { sleep: this.d.sleep } : {}) });
  }
  private limit(userId: string): void { if (!this.live.allow(`live:${userId}`)) throw new PlatformError("DEPENDENCY_UNAVAILABLE", "too many requests, try again shortly", ["rate_limited"]); }
  private fail(code: string): PlatformError { return new PlatformError(code === "RATE_LIMITED" || code === "TIMEOUT" || code === "NETWORK" || code === "SERVER_ERROR" ? "DEPENDENCY_UNAVAILABLE" : "CONFLICT", "FRED refused or could not answer the request", [code.toLowerCase()]); }
  private tracked(inst: IntegrationInstanceRow): string[] { return String(inst.config["series"] ?? "").split(",").map((s) => s.trim()).filter((s) => SERIES_ID.test(s)).slice(0, 10); }

  async search(userId: string, id: string, q: unknown, limit: unknown) {
    const inst = await this.instance(userId, id); const text = typeof q === "string" ? q.trim() : "", n = limit === undefined ? 20 : Number(limit);
    if (text.length < 2 || text.length > 100 || /[\u0000-\u001f]/.test(text)) throw bad("the search text must be 2-100 characters"); if (!Number.isInteger(n) || n < 1 || n > 50) throw bad("limit must be 1-50");
    this.limit(userId); const r = await (await this.api(userId, inst)).search(text, n); if (!r.ok) throw this.fail(r.code);
    return { query: text, total: r.value.total, series: r.value.series, tracked: this.tracked(inst) };
  }
  /** Live metadata plus the latest observations of one series, with the freshness classification (observation-date based). */
  async series(userId: string, id: string, seriesId: unknown) {
    const inst = await this.instance(userId, id); if (typeof seriesId !== "string" || !SERIES_ID.test(seriesId)) throw bad("series must be a FRED series id such as DGS10");
    this.limit(userId); const api = await this.api(userId, inst), m = await api.series(seriesId); if (!m.ok) throw this.fail(m.code);
    const o = await api.observations(seriesId, { limit: 12 }); if (!o.ok) throw this.fail(o.code);
    const have = o.value.observations.filter((x) => x.value !== null), latest = have[0]?.date ?? null;
    return { series: m.value, observations: o.value.observations.map((x) => ({ date: x.date, value: x.value, missing: x.value === null })), freshness: { ...classifyFreshness(m.value.frequency, latest, this.now()), latestObservation: latest, basis: "observation date (FRED supplies no release date on this call)" }, tracked: this.tracked(inst).includes(seriesId) };
  }
  /** The evidence TWINS holds (macro_observations), newest first, with freshness. */
  async history(userId: string, id: string, seriesId: unknown, limit: unknown) {
    await this.instance(userId, id); if (typeof seriesId !== "string" || !SERIES_ID.test(seriesId)) throw bad("series must be a FRED series id such as DGS10");
    const n = limit === undefined ? 24 : Number(limit); if (!Number.isInteger(n) || n < 1 || n > 200) throw bad("limit must be 1-200");
    const res = await this.d.db.execute(sql`select observed_at, received_at, value::text as value, unit, data_quality_status, raw_payload->>'frequency' as frequency from macro_observations where source = 'FRED' and series_code = ${seriesId} order by observed_at desc limit ${n}`);
    const rows = (Array.isArray(res) ? res : ((res as { rows?: unknown[] }).rows ?? [])) as Array<Record<string, unknown>>;
    const latest = rows[0] ? new Date(rows[0]["observed_at"] as string).toISOString().slice(0, 10) : null;
    return { seriesId, observations: rows.map((r) => ({ date: new Date(r["observed_at"] as string).toISOString().slice(0, 10), value: r["value"] as string, unit: (r["unit"] as string | null) ?? null, receivedAt: new Date(r["received_at"] as string).toISOString(), quality: r["data_quality_status"] as string })),
      freshness: { ...classifyFreshness(String(rows[0]?.["frequency"] ?? ""), latest, this.now()), latestObservation: latest, basis: "observation date (no release date is stored: none was supplied)" }, provenance: rows.length ? "LIVE" : "UNAVAILABLE", source: "FRED (St. Louis Fed); original series sources are named in each series' notes" };
  }
  async runs(userId: string, id: string): Promise<CollectionRunRow[]> { await this.instance(userId, id); return listCollectionRuns(this.d.db, userId, id); }
  async errors(userId: string, id: string) { await this.instance(userId, id); return listIngestErrors(this.d.db, userId, id); }

  async collect(userId: string, id: string, idempotencyKey: unknown): Promise<{ run: CollectionRunRow; created: boolean }> {
    if (typeof idempotencyKey !== "string" || !KEY.test(idempotencyKey)) throw bad("idempotencyKey must be 8-128 characters (letters, digits, _ . : -)");
    const inst = await this.instance(userId, id);
    if (inst.disconnectedAt !== null) throw new PlatformError("CONFLICT", "reconnect the connection first", ["disconnected"]);
    if (inst.adminState !== "ENABLED") throw new PlatformError("CONFLICT", "the connection is disabled", ["disabled"]);
    if (inst.configState !== "CONFIGURED") throw new PlatformError("CONFLICT", "complete the configuration first", ["not_configured"]);
    const started = await startCollectionRun(this.d.db, userId, { instanceId: id, sourceId: "fred-macro", idempotencyKey }); if (!started) throw new PlatformError("CONFLICT", "could not record the run", ["run_not_recorded"]);
    if (!started.created) return { run: started.run, created: false };
    let run = started.run; await this.audit(userId, "FRED_COLLECTION_STARTED", id, { series: this.tracked(inst).length });
    const gap = (this.d.minGapMinutes ?? 15) * 60_000, recent = (await listCollectionRuns(this.d.db, userId, id, 5)).find((r) => r.id !== run.id && r.status !== "BLOCKED" && this.now().getTime() - Date.parse(r.startedAt) < gap);
    const finish = async (o: Parameters<typeof finishCollectionRun>[3]): Promise<CollectionRunRow> => (await finishCollectionRun(this.d.db, userId, run.id, o)) ?? run;
    if (recent) { run = await finish({ status: "BLOCKED", fetched: 0, inserted: 0, duplicates: 0, rejected: 0, errorCode: "TOO_SOON", provenance: "UNAVAILABLE" }); return { run, created: true }; }
    const api = await this.api(userId, inst).catch(async (e) => { run = await finish({ status: "BLOCKED", fetched: 0, inserted: 0, duplicates: 0, rejected: 0, errorCode: "NO_CREDENTIAL", provenance: "UNAVAILABLE" }); throw e; });
    const region = String(inst.config["region"] ?? "US"), errors: Array<{ ref: string | null; reason: string }> = []; let fetched = 0, inserted = 0, dup = 0, rejected = 0, failedSeries = 0, accepted = 0, freshAny = false, firstFail: string | null = null;
    for (const sid of this.tracked(inst)) {
      const m = await api.series(sid); if (!m.ok) { failedSeries++; firstFail ??= m.code; errors.push({ ref: sid, reason: `SERIES_${m.code}` }); continue; }
      const o = await api.observations(sid, { limit: PER_SERIES }); if (!o.ok) { failedSeries++; firstFail ??= o.code; errors.push({ ref: sid, reason: `OBSERVATIONS_${o.code}` }); continue; }
      const meta: FredSeriesMeta = m.value, obs: NormalizedMacroObservation[] = [];
      for (const x of o.value.observations) {
        if (x.value === null) { rejected++; errors.push({ ref: `${sid}@${x.date}`, reason: "MISSING_VALUE" }); continue; }
        obs.push({ source: "FRED", region, seriesCode: sid, observedAt: new Date(`${x.date}T00:00:00Z`), value: x.value, unit: meta.units, rawPayload: { collector: "twins-fred", connectionId: id, frequency: meta.frequency, seasonalAdjustment: meta.seasonalAdjustment, title: meta.title, realtimeStart: x.realtimeStart, realtimeEnd: x.realtimeEnd, publishedAt: null, publishedAtReason: "not supplied by series/observations; never inferred" } });
      }
      fetched += o.value.observations.length;
      const provider: MacroProvider = { providerName: "fred", fetchSeries: async () => obs, getHealth: async () => ({ providerName: "fred", providerType: "macro", status: "healthy", checkedAt: this.now() } as never) };
      const s = await ingestMacroObservations(this.d.db as never, provider, { region, seriesCode: sid });
      inserted += s.inserted; dup += s.duplicates; rejected += s.rejectedInvalid; accepted += s.inserted + s.duplicates;
      for (let i = 0; i < s.conflicts; i++) errors.push({ ref: sid, reason: "REVISION_CONFLICT" }); rejected += s.conflicts;
      const latest = o.value.observations.find((x) => x.value !== null)?.date ?? null, f = classifyFreshness(meta.frequency, latest, this.now()).state; if (f === "FRESH" || f === "DELAYED") freshAny = true;
    }
    await addIngestErrors(this.d.db, userId, run.id, errors);
    const total = this.tracked(inst).length, status = total === 0 || failedSeries === total ? "FAILED" : failedSeries > 0 || rejected > 0 ? "PARTIAL" : "SUCCEEDED";
    run = await finish({ status, fetched, inserted, duplicates: dup, rejected, errorCode: status === "FAILED" ? (firstFail ?? "NO_SERIES") : null, provenance: accepted > 0 ? "LIVE" : "UNAVAILABLE" });
    await this.audit(userId, "FRED_COLLECTION_FINISHED", id, { status, inserted, rejected, failedSeries });
    const ing = status === "FAILED" ? (inst.ingestionState === "RECEIVING" ? "DELAYED" : inst.ingestionState) : accepted > 0 ? (freshAny ? "RECEIVING" : "STALE") : inst.ingestionState;
    await updateIntegrationInstance(this.d.db, userId, id, { dims: { ingestionState: ing as never, qualityState: (status === "FAILED" ? "INVALID" : status === "PARTIAL" ? "DEGRADED" : "OK") as never }, errorCode: run.errorCode, events: [{ kind: `COLLECTION_${status}`, dimension: "INGESTION", from: inst.ingestionState, to: ing, detail: { inserted, duplicates: dup, rejected, failedSeries }, actor: `user:${userId.slice(0, 8)}` }] });
    return { run, created: true };
  }
}
