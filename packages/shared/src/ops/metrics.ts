/**
 * R3: an in-process metrics registry, built in-house (no new dependency). Counters, gauges and histograms with FIXED buckets, plus a bounded sliding-window reservoir per histogram series for
 * p50 / p95 / p99. Everything is bounded:
 *  - metric names are fixed at registration and must match METRIC_NAME;
 *  - label NAMES are fixed per metric; label VALUES must match LABEL_VALUE (anything else becomes "invalid") and anything that looks like a credential becomes "redacted";
 *  - each metric holds at most `maxSeries` label combinations; further combinations are folded into ONE series whose every label is "__overflow__" (and counted in twins_metrics_series_overflow_total);
 *  - each reservoir keeps at most `reservoir` recent observations (a ring) and quantiles use only those inside `windowMs`.
 * Nothing here records a request body, a header, a query string, a user id or any free text: callers pass route TEMPLATES and fixed codes. The registry never throws on a bad label (it degrades the label).
 */
export type Labels = Readonly<Record<string, string | number | boolean>>;
export const OVERFLOW = "__overflow__";
const METRIC_NAME = /^[a-z_][a-z0-9_]{2,80}$/;
const LABEL_NAME = /^[a-z_][a-z0-9_]{0,30}$/;
const LABEL_VALUE = /^[A-Za-z0-9_.:/{}*-]{1,80}$/;
// credential-shaped values: bearer prefixes, the platform's session-token prefix and common key prefixes, JWT-like triples; plus long opaque runs mixing many letters and digits (see looksOpaque)
const SECRET_PREFIX = /(^bearer\b|^tws_|^sk-|^xox|^ghp_|^eyJ[A-Za-z0-9_-]{6,}\.)/i;
const looksOpaque = (s: string): boolean => (s.match(/[A-Za-z0-9+=_-]{32,}/g) ?? []).some((run) => (run.match(/[0-9]/g)?.length ?? 0) >= 6 && (run.match(/[A-Za-z]/g)?.length ?? 0) >= 6);

/** True for a value that must never be recorded as a label (or logged): a credential prefix or a long opaque token-like run. */
export function looksSecret(s: string): boolean { return SECRET_PREFIX.test(s) || looksOpaque(s); }

export function sanitizeLabelValue(v: string | number | boolean | undefined | null): string {
  if (v === undefined || v === null) return "none";
  const s = String(v);
  if (looksSecret(s)) return "redacted";
  return LABEL_VALUE.test(s) ? s : "invalid";
}

export const DEFAULT_LATENCY_BUCKETS_MS = [5, 10, 25, 50, 100, 250, 500, 1000, 2500, 5000, 10000] as const;

interface MetricBase { readonly name: string; readonly help: string; readonly labelNames: readonly string[]; readonly type: "counter" | "gauge" | "histogram" }
interface Ring { values: Float64Array; at: Float64Array; next: number; size: number }
interface HistSeries { labels: Record<string, string>; counts: number[]; sum: number; count: number; ring: Ring | null }

export interface QuantileSummary { samples: number; p50: number | null; p95: number | null; p99: number | null; max: number | null }
export interface SeriesSnapshot { labels: Record<string, string>; value?: number; count?: number; sum?: number; buckets?: Array<{ le: number | "+Inf"; count: number }>; quantiles?: QuantileSummary }
export interface MetricSnapshot { name: string; help: string; type: MetricBase["type"]; series: SeriesSnapshot[] }

export interface RegistryOptions { maxSeries?: number; reservoir?: number; windowMs?: number; now?: () => number }

export class MetricsRegistry {
  private readonly metrics = new Map<string, Counter | Gauge | Histogram>();
  readonly maxSeries: number; readonly reservoir: number; readonly windowMs: number; readonly now: () => number;
  private overflowed = new Map<string, number>();
  constructor(o: RegistryOptions = {}) {
    this.maxSeries = Math.max(1, Math.min(o.maxSeries ?? 200, 2000));
    this.reservoir = Math.max(16, Math.min(o.reservoir ?? 512, 4096));
    this.windowMs = Math.max(1000, Math.min(o.windowMs ?? 300_000, 3_600_000));
    this.now = o.now ?? Date.now;
  }
  private add<T extends Counter | Gauge | Histogram>(m: T): T {
    if (!METRIC_NAME.test(m.name)) throw new Error(`invalid metric name ${m.name}`);
    for (const l of m.labelNames) if (!LABEL_NAME.test(l)) throw new Error(`invalid label name ${l}`);
    const existing = this.metrics.get(m.name);
    if (existing) { if (existing.type !== m.type || existing.labelNames.join() !== m.labelNames.join()) throw new Error(`metric ${m.name} re-registered differently`); return existing as T; }
    this.metrics.set(m.name, m); return m;
  }
  counter(name: string, help: string, labelNames: readonly string[] = []): Counter { return this.add(new Counter(this, name, help, labelNames)); }
  gauge(name: string, help: string, labelNames: readonly string[] = []): Gauge { return this.add(new Gauge(this, name, help, labelNames)); }
  histogram(name: string, help: string, labelNames: readonly string[] = [], buckets: readonly number[] = DEFAULT_LATENCY_BUCKETS_MS, quantiles = true): Histogram { return this.add(new Histogram(this, name, help, labelNames, buckets, quantiles)); }
  /** @internal */ noteOverflow(name: string): void { this.overflowed.set(name, (this.overflowed.get(name) ?? 0) + 1); }
  overflowCounts(): Record<string, number> { return Object.fromEntries(this.overflowed); }
  get(name: string): Counter | Gauge | Histogram | undefined { return this.metrics.get(name); }
  snapshot(): MetricSnapshot[] {
    const out = [...this.metrics.values()].map((m) => m.snapshot());
    out.push({ name: "twins_metrics_series_overflow_total", help: "Label combinations folded into the overflow series because a metric reached its series cap.", type: "counter", series: Object.entries(this.overflowCounts()).map(([metric, value]) => ({ labels: { metric }, value })) });
    return out;
  }
  /** Prometheus text exposition (version 0.0.4). Quantiles are NOT exported here (the buckets are); they are served by snapshot(). */
  renderPrometheus(): string {
    const esc = (v: string): string => v.replace(/\\/g, "\\\\").replace(/\n/g, "\\n").replace(/"/g, '\\"');
    const lbl = (l: Record<string, string>, extra?: [string, string]): string => { const e = Object.entries(l); if (extra) e.push(extra); return e.length ? `{${e.map(([k, v]) => `${k}="${esc(v)}"`).join(",")}}` : ""; };
    const lines: string[] = [];
    for (const m of this.snapshot()) {
      lines.push(`# HELP ${m.name} ${m.help.replace(/\n/g, " ")}`, `# TYPE ${m.name} ${m.type}`);
      for (const s of m.series) {
        if (m.type === "histogram") {
          for (const b of s.buckets ?? []) lines.push(`${m.name}_bucket${lbl(s.labels, ["le", String(b.le)])} ${b.count}`);
          lines.push(`${m.name}_sum${lbl(s.labels)} ${s.sum ?? 0}`, `${m.name}_count${lbl(s.labels)} ${s.count ?? 0}`);
        } else lines.push(`${m.name}${lbl(s.labels)} ${s.value ?? 0}`);
      }
    }
    return lines.join("\n") + "\n";
  }
}

abstract class Metric<S> implements MetricBase {
  abstract readonly type: MetricBase["type"];
  protected readonly series = new Map<string, S>();
  constructor(protected readonly reg: MetricsRegistry, readonly name: string, readonly help: string, readonly labelNames: readonly string[]) {}
  protected key(labels: Labels | undefined): { key: string; labels: Record<string, string> } {
    const l: Record<string, string> = {};
    for (const n of this.labelNames) l[n] = sanitizeLabelValue(labels?.[n] as string | undefined);
    const key = this.labelNames.map((n) => l[n]).join("\u0001");
    if (this.series.has(key) || this.series.size < this.reg.maxSeries) return { key, labels: l };
    this.reg.noteOverflow(this.name);
    const o: Record<string, string> = {}; for (const n of this.labelNames) o[n] = OVERFLOW;
    return { key: this.labelNames.map(() => OVERFLOW).join("\u0001"), labels: o };
  }
  seriesCount(): number { return this.series.size; }
  abstract snapshot(): MetricSnapshot;
}

export class Counter extends Metric<{ labels: Record<string, string>; value: number }> {
  readonly type = "counter" as const;
  inc(labels?: Labels, n = 1): void {
    if (!Number.isFinite(n) || n < 0) return; // a counter only goes up
    const k = this.key(labels); const s = this.series.get(k.key);
    if (s) s.value += n; else this.series.set(k.key, { labels: k.labels, value: n });
  }
  value(labels?: Labels): number { return this.series.get(this.key(labels).key)?.value ?? 0; }
  total(): number { let t = 0; for (const s of this.series.values()) t += s.value; return t; }
  snapshot(): MetricSnapshot { return { name: this.name, help: this.help, type: this.type, series: [...this.series.values()].map((s) => ({ labels: s.labels, value: s.value })) }; }
}

export class Gauge extends Metric<{ labels: Record<string, string>; value: number }> {
  readonly type = "gauge" as const;
  private collectors: Array<() => void> = [];
  set(labels: Labels | undefined, v: number): void { if (!Number.isFinite(v)) return; const k = this.key(labels); const s = this.series.get(k.key); if (s) s.value = v; else this.series.set(k.key, { labels: k.labels, value: v }); }
  /** Called at snapshot time to refresh the gauge (e.g. pool counts read at collection). A collector that throws is ignored. */
  onCollect(fn: () => void): void { this.collectors.push(fn); }
  value(labels?: Labels): number | undefined { return this.series.get(this.key(labels).key)?.value; }
  snapshot(): MetricSnapshot { for (const c of this.collectors) { try { c(); } catch { /* a failed collector leaves the previous value */ } } return { name: this.name, help: this.help, type: this.type, series: [...this.series.values()].map((s) => ({ labels: s.labels, value: s.value })) }; }
}

export class Histogram extends Metric<HistSeries> {
  readonly type = "histogram" as const;
  readonly buckets: readonly number[];
  constructor(reg: MetricsRegistry, name: string, help: string, labelNames: readonly string[], buckets: readonly number[], private readonly withQuantiles: boolean) {
    super(reg, name, help, labelNames);
    const b = [...buckets].filter((x) => Number.isFinite(x)).sort((a, z) => a - z);
    if (!b.length || new Set(b).size !== b.length) throw new Error(`histogram ${name} needs distinct finite buckets`);
    this.buckets = b;
  }
  observe(labels: Labels | undefined, value: number): void {
    if (!Number.isFinite(value) || value < 0) return;
    const k = this.key(labels); let s = this.series.get(k.key);
    if (!s) { s = { labels: k.labels, counts: new Array(this.buckets.length).fill(0), sum: 0, count: 0, ring: this.withQuantiles ? { values: new Float64Array(this.reg.reservoir), at: new Float64Array(this.reg.reservoir), next: 0, size: 0 } : null }; this.series.set(k.key, s); }
    for (let i = 0; i < this.buckets.length; i++) if (value <= this.buckets[i]!) { s.counts[i]! += 1; break; }
    s.sum += value; s.count += 1;
    if (s.ring) { s.ring.values[s.ring.next] = value; s.ring.at[s.ring.next] = this.reg.now(); s.ring.next = (s.ring.next + 1) % s.ring.values.length; s.ring.size = Math.min(s.ring.size + 1, s.ring.values.length); }
  }
  /** Nearest-rank quantiles over the reservoir's observations inside the window (null when there are none). */
  quantiles(labels?: Labels): QuantileSummary { const s = this.series.get(this.key(labels).key); return s ? this.q(s) : { samples: 0, p50: null, p95: null, p99: null, max: null }; }
  /** Quantiles over EVERY series of this metric merged (e.g. the whole API). */
  quantilesAll(filter?: (labels: Record<string, string>) => boolean): QuantileSummary {
    const cutoff = this.reg.now() - this.reg.windowMs; const vals: number[] = [];
    for (const s of this.series.values()) if (s.ring && (!filter || filter(s.labels))) for (let i = 0; i < s.ring.size; i++) if (s.ring.at[i]! >= cutoff) vals.push(s.ring.values[i]!);
    return summarise(vals);
  }
  private q(s: HistSeries): QuantileSummary {
    if (!s.ring) return { samples: 0, p50: null, p95: null, p99: null, max: null };
    const cutoff = this.reg.now() - this.reg.windowMs; const vals: number[] = [];
    for (let i = 0; i < s.ring.size; i++) if (s.ring.at[i]! >= cutoff) vals.push(s.ring.values[i]!);
    return summarise(vals);
  }
  snapshot(): MetricSnapshot {
    return { name: this.name, help: this.help, type: this.type, series: [...this.series.values()].map((s) => {
      let cum = 0; const buckets: Array<{ le: number | "+Inf"; count: number }> = this.buckets.map((le, i) => { cum += s.counts[i]!; return { le, count: cum }; });
      buckets.push({ le: "+Inf", count: s.count });
      return { labels: s.labels, count: s.count, sum: s.sum, buckets, ...(s.ring ? { quantiles: this.q(s) } : {}) };
    }) };
  }
}

function summarise(vals: number[]): QuantileSummary {
  if (!vals.length) return { samples: 0, p50: null, p95: null, p99: null, max: null };
  vals.sort((a, z) => a - z);
  const at = (p: number): number => vals[Math.min(vals.length - 1, Math.max(0, Math.ceil(p * vals.length) - 1))]!;
  return { samples: vals.length, p50: at(0.5), p95: at(0.95), p99: at(0.99), max: vals[vals.length - 1]! };
}
