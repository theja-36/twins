"use client";
import { useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react";

/**
 * TRADING LAYOUT COMPONENTS (Phase 3, 26 Nov 2026: the screen-level redesign). Presentation only: every figure shown is one the server returned; nothing here computes a financial or risk
 * quantity (project rule: the frontend performs no financial calculation). The levels ladder positions markers for DISPLAY (a percentage along a bar); it derives no distance, ratio or P&L.
 */

/** One-line identity of a trade: side, instrument, contract and status, the first thing a trader reads. */
export function TradeIdentity({ side, instrument, exchange, contract, status, meta }: { side: "BUY" | "SELL"; instrument: string; exchange?: string | null; contract?: string | null; status?: ReactNode; meta?: ReactNode }) {
  return (
    <div className="tr-id" data-testid="trade-identity">
      <span className={`tr-side ${side === "BUY" ? "buy" : "sell"}`}>{side === "BUY" ? "Buy" : "Sell"}</span>
      <div className="tr-id-main">
        <p className="tr-inst m-0"><b>{instrument}</b>{contract ? <span className="tr-contract"> {contract}</span> : null}{exchange ? <span className="tr-exch">{exchange}</span> : null}</p>
        {meta ? <p className="tr-meta m-0">{meta}</p> : null}
      </div>
      {status ? <div className="tr-status">{status}</div> : null}
    </div>
  );
}

type Level = { kind: "stop" | "entry" | "target"; price: number; label: string };
/**
 * PRICE LEVELS: the stop, the entry (or entry range) and the targets on one scale, in price order, with their exact prices. For a BUY the stop sits left and targets right; for a SELL the
 * reverse, so "towards profit" always reads left to right. Missing levels are said, not drawn.
 */
export function TradeLevels({ side, entryLow, entryHigh, stopLoss, targets, caption = "Price levels" }: { side: "BUY" | "SELL"; entryLow: number | null; entryHigh: number | null; stopLoss: number | null; targets: readonly number[]; caption?: string }) {
  const entries = [entryLow, entryHigh].filter((x): x is number => x !== null), eLo = entries[0] ?? null, eHi = entries[1] ?? eLo;
  const levels: Level[] = [
    ...(stopLoss !== null ? [{ kind: "stop" as const, price: stopLoss, label: "Stop" }] : []),
    ...(eLo !== null && eHi !== null && eLo !== eHi ? [{ kind: "entry" as const, price: eLo, label: "Entry from" }, { kind: "entry" as const, price: eHi, label: "Entry to" }] : eLo !== null ? [{ kind: "entry" as const, price: eLo, label: "Entry" }] : []),
    ...targets.map((t, i) => ({ kind: "target" as const, price: t, label: `Target ${i + 1}` })),
  ];
  if (levels.length < 2) return <p className="small muted m-0" data-testid="levels-missing">{caption}: not enough levels were recorded to draw them ({stopLoss === null ? "no stop" : "stop recorded"}, {entries.length ? "entry recorded" : "no entry"}, {targets.length} target(s)).</p>;
  let lo = levels[0]?.price ?? 0, hi = lo; for (const l of levels) { if (l.price < lo) lo = l.price; if (l.price > hi) hi = l.price; }
  const span = hi - lo || 1, pos = (p: number): number => { const f = ((p - lo) / span) * 92 + 4; return side === "BUY" ? f : 100 - f; }; // display geometry only
  const ordered = [...levels].sort((a, b) => pos(a.price) - pos(b.price));
  return (
    <figure className="tr-levels m-0" data-testid="trade-levels">
      <figcaption className="sr">{caption}: {ordered.map((l) => `${l.label} ${l.price}`).join(", ")}</figcaption>
      <div className="tr-track" aria-hidden="true">
        {eLo !== null && eHi !== null && eLo !== eHi ? <span className="tr-band" style={{ left: `${pos(side === "BUY" ? eLo : eHi)}%`, width: `${pos(side === "BUY" ? eHi : eLo) - pos(side === "BUY" ? eLo : eHi)}%` }} /> : null}
        {ordered.map((l, i) => <span key={i} className={`tr-mark ${l.kind}`} style={{ left: `${pos(l.price)}%` }} />)}
      </div>
      <ol className="tr-legend plain" aria-hidden="true">
        {ordered.map((l, i) => <li key={i} className={l.kind}><span className="tr-dot" /> <span className="tr-l">{l.label}</span> <b className="num">{l.price}</b></li>)}
      </ol>
      <p className="xs muted m-0">{side === "BUY" ? "A buy: loss below the stop, profit towards the targets." : "A sell: loss above the stop, profit towards the targets."} Levels as recorded; nothing is projected.</p>
    </figure>
  );
}

/** A compact row of key figures (label over value), lighter than cards: the screen's numbers at a glance. Each figure is a named group, as the key-figure tiles were. */
export function MetricStrip({ label, items }: { label: string; items: ReadonlyArray<{ label: string; value: ReactNode; sub?: ReactNode; tone?: "default" | "pos" | "neg" | "warn" | "muted"; testId?: string }> }) {
  return (
    <div className="mstrip-w" role="group" aria-label={label}>
      <div className="mstrip">
        {items.map((m) => <div key={m.label} role="group" aria-label={m.label} className={`mcell ${m.tone ?? "default"}`} data-testid={m.testId}><span className="ml">{m.label}</span><span className="mv">{m.value}</span>{m.sub ? <span className="msub">{m.sub}</span> : null}</div>)}
      </div>
    </div>
  );
}

/** ACCESSIBLE TABS (WAI-ARIA tabs pattern): arrow keys move between tabs, Home/End jump, only the active panel is rendered. Each tab can carry a count. */
export function TabPanels({ label, tabs, initial }: { label: string; tabs: ReadonlyArray<{ id: string; title: string; count?: number | null; content: ReactNode }>; initial?: string }) {
  const [active, setActive] = useState(initial && tabs.some((t) => t.id === initial) ? initial : tabs[0]?.id ?? ""), base = useId(), refs = useRef<Array<HTMLButtonElement | null>>([]);
  const idx = tabs.findIndex((t) => t.id === active);
  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const n = tabs.length; let to = -1;
    if (e.key === "ArrowRight") to = (idx + 1) % n; else if (e.key === "ArrowLeft") to = (idx - 1 + n) % n; else if (e.key === "Home") to = 0; else if (e.key === "End") to = n - 1;
    const next = to >= 0 ? tabs[to] : undefined;
    if (next) { e.preventDefault(); setActive(next.id); refs.current[to]?.focus(); }
  };
  const cur = tabs[idx];
  return (
    <div className="tpanels">
      <div role="tablist" aria-label={label} className="ttabs" onKeyDown={onKey}>
        {tabs.map((t, i) => <button key={t.id} ref={(el) => { refs.current[i] = el; }} type="button" role="tab" id={`${base}-t-${t.id}`} aria-selected={t.id === active} aria-controls={`${base}-p-${t.id}`} tabIndex={t.id === active ? 0 : -1} onClick={() => setActive(t.id)}>{t.title}{typeof t.count === "number" ? <span className="tcount">{t.count}</span> : null}</button>)}
      </div>
      {cur ? <div role="tabpanel" id={`${base}-p-${cur.id}`} aria-labelledby={`${base}-t-${cur.id}`} className="tpanel" tabIndex={0}>{cur.content}</div> : null}
    </div>
  );
}

/** A two-column work area: the main content and a sticky action rail (the rail comes first on phones, so the action is never below the fold). On wide screens a rail taller than the window scrolls on its own, so it is focusable (keyboard users can scroll it). */
export function WorkArea({ main, rail, railLabel }: { main: ReactNode; rail: ReactNode; railLabel: string }) {
  return (
    <div className="warea">
      <aside className="wrail" aria-label={railLabel} tabIndex={0}>{rail}</aside>
      <div className="wmain">{main}</div>
    </div>
  );
}

/** A plain panel with a header row (title, optional count and actions), used for the redesigned sections. */
export function Card({ title, count, actions, children, id, className = "", testId }: { title: ReactNode; count?: ReactNode; actions?: ReactNode; children: ReactNode; id?: string; className?: string; testId?: string }) {
  const hid = useId();
  return (
    <section className={`card ${className}`.trim()} aria-labelledby={hid} id={id} data-testid={testId}>
      <header className="card-h"><h2 id={hid}>{title}{count !== undefined && count !== null ? <span className="card-count">{count}</span> : null}</h2>{actions ? <div className="card-a">{actions}</div> : null}</header>
      <div className="card-b">{children}</div>
    </section>
  );
}
