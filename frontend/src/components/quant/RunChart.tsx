"use client";
import { useEffect, useRef, useState } from "react";
import { useTheme } from "@/lib/useTheme";
import type { QuantRunChartT } from "@/api/quantTypes";
import { useQuantRunChart } from "@/api/quantHooks";
import { deriveState } from "@/state/dataState";
import { DataRegion } from "@/ui/state";

/**
 * A backtest run on a candlestick chart (TradingView Lightweight Charts, Apache-2.0: the library requires crediting TradingView, so the chart keeps its attribution link; see
 * docs/frontend/THIRD_PARTY_NOTICES.md). Candles, volume, indicators, support/resistance levels and higher timeframes all come from the SERVER (computed from the run's own dataset);
 * the browser only plots them and converts each timestamp to the chart's time unit. The trade table below the chart remains the accessible record of every trade.
 */
type Overlay = "sma20" | "sma50" | "ema20" | "bb" | "vwap" | "levels";
type Lower = "none" | "rsi" | "macd" | "atr";
/** A drawing the reader adds on the chart: kept only while the page is open (never saved, never sent), and listed below the chart as text so it can be read and removed without a pointer. */
export type Drawing = { id: number; kind: "trend"; a: { time: number; price: number }; b: { time: number; price: number } } | { id: number; kind: "level"; price: number };
type Tool = "none" | "trend" | "level";
const px = (v: number): string => v.toFixed(2);
const OVERLAYS: ReadonlyArray<[Overlay, string]> = [["sma20", "SMA 20"], ["sma50", "SMA 50"], ["ema20", "EMA 20"], ["bb", "Bollinger"], ["vwap", "VWAP"], ["levels", "Support / resistance"]];
const TF_LABEL = (s: number): string => (s % 86_400 === 0 ? `${s / 86_400}D` : s % 3600 === 0 ? `${s / 3600}H` : `${s / 60}m`);
const css = (name: string, fallback: string): string => { if (typeof window === "undefined") return fallback; const v = getComputedStyle(document.documentElement).getPropertyValue(name).trim(); return v || fallback; };
/** Chart time is UTC seconds; stored bar and trade times are whole seconds, so this is a unit change only. */
const secs = (iso: string): number => Date.parse(iso) / 1000;

function Chart({ data, on, lower, drawings, tool, onPoint }: { data: QuantRunChartT; on: ReadonlySet<Overlay>; lower: Lower; drawings: readonly Drawing[]; tool: Tool; onPoint: (p: { time: number; price: number }) => void }) {
  const el = useRef<HTMLDivElement>(null), toolRef = useRef(tool), pointRef = useRef(onPoint), theme = useTheme();
  toolRef.current = tool; pointRef.current = onPoint;
  useEffect(() => {
    const host = el.current; if (!host || data.bars.length === 0) return;
    let disposed = false, cleanup: (() => void) | null = null;
    void import("lightweight-charts").then(({ createChart, CandlestickSeries, HistogramSeries, LineSeries, LineStyle, createSeriesMarkers, ColorType }) => {
      if (disposed) return;
      const gain = css("--gain", "#15803d"), loss = css("--loss", "#c2261d"), tx = css("--tx3", "#5e6b7f"), line = css("--line", "#e5e7eb"), bg = css("--s1", "#ffffff"), accent = css("--accent", "#2563eb"), warn = css("--warn", "#95560a");
      const chart = createChart(host, { autoSize: true, layout: { background: { type: ColorType.Solid, color: bg }, textColor: tx, attributionLogo: false /* the logo injects an inline <style> the CSP refuses; the notice and link are printed under the chart */, panes: { separatorColor: line } }, grid: { vertLines: { color: line }, horzLines: { color: line } }, timeScale: { timeVisible: true, borderColor: line }, rightPriceScale: { borderColor: line } });
      const times = data.bars.map((b) => secs(b.t));
      const candles = chart.addSeries(CandlestickSeries, { upColor: gain, downColor: loss, borderUpColor: gain, borderDownColor: loss, wickUpColor: gain, wickDownColor: loss });
      candles.setData(data.bars.map((b, i) => ({ time: times[i] as never, open: Number(b.o), high: Number(b.h), low: Number(b.l), close: Number(b.c) })));
      if (data.bars.some((b) => b.v !== null && b.v !== undefined)) {
        const vol = chart.addSeries(HistogramSeries, { priceScaleId: "", priceFormat: { type: "volume" }, color: line });
        vol.priceScale().applyOptions({ scaleMargins: { top: 0.82, bottom: 0 } });
        vol.setData(data.bars.flatMap((b, i) => (b.v === null || b.v === undefined ? [] : [{ time: times[i] as never, value: Number(b.v) }])));
      }
      const ind = data.indicators, plot = (vals: ReadonlyArray<number | null> | undefined, color: string, pane = 0, width: 1 | 2 = 1, dashed = false) => {
        if (!vals) return; const s = chart.addSeries(LineSeries, { color, lineWidth: width, priceLineVisible: false, lastValueVisible: false, ...(dashed ? { lineStyle: LineStyle.Dashed } : {}) }, pane);
        s.setData(vals.flatMap((v, i) => (v === null ? [] : [{ time: times[i] as never, value: v }]))); return s;
      };
      if (ind) {
        if (on.has("sma20")) plot(ind.sma20, accent); if (on.has("sma50")) plot(ind.sma50, warn); if (on.has("ema20")) plot(ind.ema20, tx);
        if (on.has("bb")) { plot(ind.bbUpper, tx, 0, 1, true); plot(ind.bbMiddle, tx, 0, 1); plot(ind.bbLower, tx, 0, 1, true); }
        if (on.has("vwap")) plot(ind.vwap, accent, 0, 2, true);
        if (lower === "rsi") { const r = plot(ind.rsi14, accent, 1); r?.createPriceLine({ price: 70, color: line, lineStyle: LineStyle.Dashed, lineWidth: 1, axisLabelVisible: true, title: "70" }); r?.createPriceLine({ price: 30, color: line, lineStyle: LineStyle.Dashed, lineWidth: 1, axisLabelVisible: true, title: "30" }); }
        if (lower === "macd") { const h = chart.addSeries(HistogramSeries, { priceLineVisible: false, lastValueVisible: false }, 1); h.setData(ind.macdHist.flatMap((v, i) => (v === null ? [] : [{ time: times[i] as never, value: v, color: v >= 0 ? gain : loss }]))); plot(ind.macd, accent, 1); plot(ind.macdSignal, warn, 1); }
        if (lower === "atr") plot(ind.atr14, tx, 1);
      }
      if (on.has("levels")) for (const l of data.levels ?? []) candles.createPriceLine({ price: l.price, color: l.kind === "SUPPORT" ? gain : loss, lineStyle: LineStyle.Dotted, lineWidth: 1, axisLabelVisible: true, title: `${l.kind === "SUPPORT" ? "S" : "R"} ×${l.touches}` });
      const marks = data.trades.flatMap((t) => [
        { time: secs(t.entryBarAt ?? t.entryAt) as never, position: t.side === "BUY" ? ("belowBar" as const) : ("aboveBar" as const), shape: t.side === "BUY" ? ("arrowUp" as const) : ("arrowDown" as const), color: t.side === "BUY" ? gain : loss, text: `#${t.seq + 1}` },
        { time: secs(t.exitBarAt ?? t.exitAt) as never, position: t.side === "BUY" ? ("aboveBar" as const) : ("belowBar" as const), shape: "circle" as const, color: tx, text: t.exitReason.toLowerCase().replaceAll("_", " ") },
      ]).sort((a, b) => (a.time as number) - (b.time as number));
      createSeriesMarkers(candles, marks);
      // drawings: a trend line is a two-point line series (the library draws it; nothing is extrapolated), a level is a price line on the candles
      for (const d of drawings) {
        if (d.kind === "level") { candles.createPriceLine({ price: d.price, color: accent, lineStyle: LineStyle.Solid, lineWidth: 1, axisLabelVisible: true, title: "level" }); continue; }
        const [p, q] = d.a.time <= d.b.time ? [d.a, d.b] : [d.b, d.a]; if (p.time === q.time) continue;
        chart.addSeries(LineSeries, { color: accent, lineWidth: 2, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false }).setData([{ time: p.time as never, value: p.price }, { time: q.time as never, value: q.price }]);
      }
      // the browser's own click events, not the library's: the library swallows a second click that follows quickly (it waits for a double-click), so a quick trend line would lose its second point.
      // The position is converted with the library's own scales; a click outside the price pane (the axis, the lower pane) is ignored.
      const onPick = (e: MouseEvent): void => {
        if (toolRef.current === "none") return; const r = host.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top, paneH = chart.panes()[0]?.getHeight() ?? 0;
        if (x < 0 || y < 0 || y > paneH || x > chart.timeScale().width()) return;
        const time = chart.timeScale().coordinateToTime(x), price = candles.coordinateToPrice(y); if (time === null || price === null) return;
        pointRef.current({ time: time as number, price });
      };
      host.addEventListener("click", onPick);
      if (lower !== "none") chart.panes()[1]?.setHeight(110);
      chart.timeScale().fitContent();
      cleanup = () => { host.removeEventListener("click", onPick); chart.remove(); };
    });
    return () => { disposed = true; cleanup?.(); };
  }, [data, on, lower, drawings, theme]);
  return <div ref={el} className={`runchart${lower !== "none" ? " tall" : ""}`} role="figure" aria-label={`Candlestick chart of ${data.instrument ?? "the instrument"}: ${data.bars.length} bars and ${data.trades.length} trades marked at entry and exit`} data-testid="run-chart" data-tool={tool} style={tool === "none" ? undefined : { cursor: "crosshair" }} />;
}

export function RunChart({ runId, enabled }: { runId: string; enabled: boolean }) {
  const [tf, setTf] = useState<number | null>(null), [on, setOn] = useState<ReadonlySet<Overlay>>(new Set(["sma20"])), [lower, setLower] = useState<Lower>("none");
  const [drawings, setDrawings] = useState<readonly Drawing[]>([]), [tool, setTool] = useState<Tool>("none"), [pending, setPending] = useState<{ time: number; price: number } | null>(null), [typed, setTyped] = useState(""), seq = useRef(0);
  const add = (x: { kind: "trend"; a: { time: number; price: number }; b: { time: number; price: number } } | { kind: "level"; price: number }): void => { seq.current += 1; setDrawings((cur) => [...cur, { ...x, id: seq.current } as Drawing]); };
  const onPoint = (p: { time: number; price: number }): void => {
    if (tool === "level") { add({ kind: "level", price: p.price }); return; }
    if (pending === null) { setPending(p); return; }
    add({ kind: "trend", a: pending, b: p }); setPending(null);
  };
  const pick = (t: Tool): void => { setTool(tool === t ? "none" : t); setPending(null); };
  const typedOk = typed.trim() !== "" && Number.isFinite(Number(typed)) && Number(typed) > 0;
  const when = (t: number): string => new Date(t * 1000).toISOString().replace("T", " ").slice(0, 16) + " UTC";
  const q = useQuantRunChart(runId, enabled, tf), d = q.data;
  const state = deriveState({ loading: q.isLoading, error: q.error, hasData: !!d, empty: !!d && d.bars.length === 0, privateRoute: true });
  const toggle = (k: Overlay) => setOn((cur) => { const n = new Set(cur); if (n.has(k)) n.delete(k); else n.add(k); return n; });
  return (
    <DataRegion state={state} what="the chart" emptyHint="No candles for this run's instrument and window, so there is nothing to draw." onRetry={() => void q.refetch()}>
      {d && <>
        <div className="chartbar" role="toolbar" aria-label="Chart settings">
          {(d.timeframes?.length ?? 0) > 1 && <div className="seg" role="group" aria-label="Timeframe">{(d.timeframes ?? []).map((s) => <button key={s} type="button" className="segbtn" aria-pressed={d.intervalSeconds === s} onClick={() => setTf(s)}>{TF_LABEL(s)}</button>)}</div>}
          {d.indicators && <div className="seg" role="group" aria-label="Overlays">{OVERLAYS.map(([k, label]) => <button key={k} type="button" className="segbtn" aria-pressed={on.has(k)} onClick={() => toggle(k)}>{label}</button>)}</div>}
          {d.indicators && <label className="xs cluster">Lower pane <select className="input input-sm" value={lower} onChange={(e) => setLower(e.target.value as Lower)}><option value="none">None</option><option value="rsi">RSI 14</option><option value="macd">MACD 12/26/9</option><option value="atr">ATR 14</option></select></label>}
        </div>
        <p className="xs muted m-0 mb-2">{d.instrument} · {d.bars.length} candles{d.partialLast ? " (the last one is still forming)" : ""}{d.truncated ? " (the first 5,000)" : ""} · {d.trades.length} trades · data: <b>{d.provenance ?? "unknown"}</b>{d.provenance === "FIXTURE" || d.provenance === "SIMULATED" ? " (not market data)" : ""}</p>
        <div className="chartbar" role="toolbar" aria-label="Drawing tools">
          <div className="seg" role="group" aria-label="Draw">
            <button type="button" className="segbtn" aria-pressed={tool === "trend"} onClick={() => pick("trend")}>Trend line</button>
            <button type="button" className="segbtn" aria-pressed={tool === "level"} onClick={() => pick("level")}>Horizontal level</button>
          </div>
          <form className="cluster" aria-label="Add a level at a price" onSubmit={(e) => { e.preventDefault(); if (!typedOk) return; add({ kind: "level", price: Number(typed) }); setTyped(""); }}>
            <label className="xs cluster" htmlFor={`lvl-${runId}`}>Level at price</label><input id={`lvl-${runId}`} className="input input-sm" inputMode="decimal" value={typed} maxLength={14} onChange={(e) => setTyped(e.target.value)} />
            <button type="submit" className="btn" disabled={!typedOk}>Add</button>
          </form>
          {drawings.length > 0 && <button type="button" className="btn" onClick={() => { setDrawings([]); setPending(null); }}>Clear drawings</button>}
        </div>
        {tool !== "none" && <p className="xs m-0 mb-2" role="status">{tool === "level" ? "Click the chart where the level should be." : pending ? `First point set at ${px(pending.price)}. Click the second point.` : "Click the chart at the line's first point."}</p>}
        <Chart data={d} on={on} lower={lower} drawings={drawings} tool={tool} onPoint={onPoint} />
        {drawings.length > 0 && <div className="grid mt-1"><p className="xs muted m-0">Your drawings are kept only while this page is open: they are not saved and not sent anywhere.</p>
          <ul className="plain xs" aria-label="Drawings" data-testid="drawings">{drawings.map((x) => <li key={x.id} className="cluster">{x.kind === "level" ? `Level at ${px(x.price)}` : `Trend line from ${px(x.a.price)} (${when(x.a.time)}) to ${px(x.b.price)} (${when(x.b.time)})`}
            <button type="button" className="btn" aria-label={`Remove ${x.kind === "level" ? `level at ${px(x.price)}` : "trend line"}`} onClick={() => setDrawings((cur) => cur.filter((y) => y.id !== x.id))}>Remove</button></li>)}</ul></div>}
        <p className="xs muted m-0 mt-1">Chart: TradingView Lightweight Charts™, © 2025 TradingView, Inc. <a href="https://www.tradingview.com/" target="_blank" rel="noopener noreferrer">tradingview.com</a></p>
      </>}
    </DataRegion>
  );
}
