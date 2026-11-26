"use client";
/**
 * Result bars (design system v5): one bar per recorded result, green above zero and soft red below, drawn by Lightweight Charts (TradingView, Apache-2.0). The attribution notice and
 * the link to tradingview.com are printed under the chart; the library's own logo is off because it injects an inline <style> element the CSP refuses (docs/frontend/THIRD_PARTY_NOTICES.md). The browser only plots the values exactly as the backend returned them: nothing is summed, grouped or rescaled here
 * (the library scales its own axis). The bars fade in over 800ms; under reduced motion they appear at once. The caller always keeps the same values in a table or list as text.
 */
import { useEffect, useRef } from "react";
import { useTheme } from "@/lib/useTheme";
import { formatPrice } from "@/lib/format";

export interface ResultPoint { at: string; value: string; label: string }
const DAY = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Kolkata", day: "2-digit", month: "short" });
const WHEN = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Kolkata", day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit", hour12: false });
const css = (name: string, fallback: string): string => { if (typeof window === "undefined") return fallback; const v = getComputedStyle(document.documentElement).getPropertyValue(name).trim(); return v || fallback; };

export function ResultBars({ points, label, height = 260 }: { points: readonly ResultPoint[]; label: string; height?: number }) {
  const host = useRef<HTMLDivElement>(null), theme = useTheme();
  useEffect(() => {
    const el = host.current; if (!el || points.length === 0) return;
    if (typeof window.matchMedia !== "function") return; // no canvas host (a DOM without layout, such as the unit-test environment): nothing is drawn; the figure keeps its label and notice
    let disposed = false, cleanup: (() => void) | null = null;
    void import("lightweight-charts").then(({ createChart, HistogramSeries, ColorType, LineStyle }) => {
      if (disposed) return;
      const gain = css("--gain-fill", "#22c55e"), loss = css("--loss-fill", "#f87171"), tx = css("--tx3", "#5e6b7f"), grid = css("--grid", "#eef1f4"), bg = css("--s1", "#ffffff"), line = css("--line", "#e5e7eb");
      const chart = createChart(el, { autoSize: true, layout: { background: { type: ColorType.Solid, color: bg }, textColor: tx, fontFamily: getComputedStyle(document.body).fontFamily, fontSize: 11, attributionLogo: false },
        grid: { vertLines: { visible: false }, horzLines: { color: grid } }, rightPriceScale: { borderVisible: false, scaleMargins: { top: 0.12, bottom: 0.08 } },
        timeScale: { borderColor: line, timeVisible: false, fixLeftEdge: true, barSpacing: 34, minBarSpacing: 8, tickMarkFormatter: (t: number) => DAY.format(new Date(t * 1000)) },
        localization: { priceFormatter: (v: number) => formatPrice(String(v)), timeFormatter: (t: number) => WHEN.format(new Date(t * 1000)) },
        crosshair: { horzLine: { style: LineStyle.Dotted }, vertLine: { style: LineStyle.Dotted } }, handleScroll: false, handleScale: false });
      const s = chart.addSeries(HistogramSeries, { priceLineVisible: false, lastValueVisible: false, priceFormat: { type: "price", precision: 2, minMove: 0.01 } });
      // chart time is UTC seconds; two results closed in the same second are drawn one second apart so both bars show (the plot position only; the values are untouched)
      let prev = -Infinity;
      const data = [...points].sort((a, b) => Date.parse(a.at) - Date.parse(b.at)).map((p) => { let t = Date.parse(p.at) / 1000; if (t <= prev) t = prev + 1; prev = t; return { time: t as never, value: Number(p.value), color: p.value.startsWith("-") ? loss : gain }; });
      s.setData(data); if (data.length > 14) chart.timeScale().fitContent();
      cleanup = () => chart.remove();
    });
    return () => { disposed = true; cleanup?.(); };
  }, [points, theme]);
  return (
    <figure className="m-0" aria-label={label}>
      {/* no role on the host: the library puts its attribution link inside it, and an image role may not contain a link (axe nested-interactive) */}
      <div ref={host} className="resultbars" data-height={height} />
      <figcaption className="xs muted mt-1">Chart: TradingView Lightweight Charts™, © 2025 TradingView, Inc. <a href="https://www.tradingview.com/" target="_blank" rel="noopener noreferrer">tradingview.com</a></figcaption>
    </figure>
  );
}
