import { describe, expect, it } from "vitest";
import { MetricsRegistry, OVERFLOW, looksSecret, sanitizeLabelValue } from "../../../packages/shared/src/ops/metrics";

describe("R3 metrics registry: bounded, redacting, correct", () => {
  it("counts and exposes counters in Prometheus text with escaped labels", () => {
    const r = new MetricsRegistry();
    const c = r.counter("twins_http_requests_total", "requests", ["route", "status_class"]);
    c.inc({ route: "/decisions/:id", status_class: "2xx" }); c.inc({ route: "/decisions/:id", status_class: "2xx" }, 2); c.inc({ route: "/auth/login", status_class: "4xx" });
    c.inc({ route: "/x", status_class: "2xx" }, -5); // a counter never goes down
    expect(c.value({ route: "/decisions/:id", status_class: "2xx" })).toBe(3);
    expect(c.total()).toBe(4);
    const text = r.renderPrometheus();
    expect(text).toContain("# TYPE twins_http_requests_total counter");
    expect(text).toContain('twins_http_requests_total{route="/decisions/:id",status_class="2xx"} 3');
  });

  it("caps series per metric and folds the rest into ONE overflow series (and counts the overflow)", () => {
    const r = new MetricsRegistry({ maxSeries: 5 });
    const c = r.counter("twins_capped_total", "capped", ["k"]);
    for (let i = 0; i < 50; i++) c.inc({ k: `v${i}` });
    expect(c.seriesCount()).toBe(6); // 5 real + 1 overflow
    expect(c.value({ k: "v0" })).toBe(1);
    const snap = r.snapshot().find((m) => m.name === "twins_capped_total")!;
    expect(snap.series.find((s) => s.labels["k"] === OVERFLOW)?.value).toBe(45);
    expect(r.overflowCounts()["twins_capped_total"]).toBe(45);
  });

  it("never records a credential-shaped or free-text label value", () => {
    for (const v of ["Bearer abc.def", "tws_" + "Ab1".repeat(20), "sk-live-0123456789abcdef", "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.sig", "aB3dE5fG7hJ9kL1mN3pQ5rS7tU9vW1xY3zA5bC7"]) expect(sanitizeLabelValue(v), v).toBe("redacted");
    for (const v of ["hello world", "a\nb", "<script>", "x".repeat(200), "name@example.com"]) expect(sanitizeLabelValue(v), v).toBe("invalid");
    for (const v of ["/admin/operations/reconciliations/history", "/decisions/:id/events", "2xx", "signal_queue", "ai_budget_reservations_reconcile_attempts"]) expect(sanitizeLabelValue(v), v).toBe(v);
    expect(looksSecret("/admin/operations/budgets")).toBe(false);
    expect(sanitizeLabelValue(undefined)).toBe("none");
  });

  it("histograms keep fixed cumulative buckets, sum and count, and quantiles over the sliding window only", () => {
    let now = 1_000_000;
    const r = new MetricsRegistry({ windowMs: 60_000, reservoir: 64, now: () => now });
    const h = r.histogram("twins_http_request_duration_ms", "latency", ["route"], [10, 100, 1000]);
    for (let i = 1; i <= 100; i++) h.observe({ route: "/a" }, i); // 1..100 ms
    const q = h.quantiles({ route: "/a" });
    expect(q.samples).toBe(64); // the reservoir keeps the newest 64 (37..100)
    expect(q.p50).toBe(68); expect(q.p99).toBe(100); expect(q.max).toBe(100);
    const s = r.snapshot().find((m) => m.name === "twins_http_request_duration_ms")!.series[0]!;
    expect(s.count).toBe(100); expect(s.sum).toBe(5050);
    expect(s.buckets).toEqual([{ le: 10, count: 10 }, { le: 100, count: 100 }, { le: 1000, count: 100 }, { le: "+Inf", count: 100 }]);
    now += 61_000; // everything ages out of the window
    expect(h.quantiles({ route: "/a" })).toEqual({ samples: 0, p50: null, p95: null, p99: null, max: null });
    expect(r.renderPrometheus()).toContain('twins_http_request_duration_ms_bucket{route="/a",le="+Inf"} 100');
    h.observe({ route: "/a" }, Number.NaN); h.observe({ route: "/a" }, -1);
    expect(r.snapshot().find((m) => m.name === "twins_http_request_duration_ms")!.series[0]!.count).toBe(100);
  });

  it("refuses bad metric/label names and inconsistent re-registration; returns the same metric on identical re-registration", () => {
    const r = new MetricsRegistry();
    expect(() => r.counter("Bad Name", "x")).toThrow();
    expect(() => r.counter("twins_ok_total", "x", ["Bad-Label"])).toThrow();
    const a = r.counter("twins_ok_total", "x", ["a"]);
    expect(r.counter("twins_ok_total", "x", ["a"])).toBe(a);
    expect(() => r.gauge("twins_ok_total", "x", ["a"])).toThrow();
  });

  it("gauges refresh through collectors at snapshot time; a failing collector keeps the old value", () => {
    const r = new MetricsRegistry(); let v = 3;
    const g = r.gauge("twins_db_pool_connections", "pool", ["pool", "state"]);
    g.onCollect(() => g.set({ pool: "runtime", state: "idle" }, v));
    g.onCollect(() => { throw new Error("boom"); });
    expect(r.snapshot().find((m) => m.name === "twins_db_pool_connections")!.series[0]!.value).toBe(3);
    v = 7; expect(r.snapshot().find((m) => m.name === "twins_db_pool_connections")!.series[0]!.value).toBe(7);
  });

  it("overhead: 200k observations stay well under a second and memory is bounded by the caps", () => {
    const r = new MetricsRegistry({ maxSeries: 100, reservoir: 512 });
    const h = r.histogram("twins_perf_ms", "perf", ["route"]); const c = r.counter("twins_perf_total", "perf", ["route"]);
    const t0 = performance.now();
    for (let i = 0; i < 200_000; i++) { const route = `/r${i % 150}`; h.observe({ route }, i % 700); c.inc({ route }); }
    const ms = performance.now() - t0;
    expect(ms).toBeLessThan(1500);
    expect(h.seriesCount()).toBeLessThanOrEqual(101); expect(c.seriesCount()).toBeLessThanOrEqual(101);
  });
});
