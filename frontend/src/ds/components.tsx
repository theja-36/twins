"use client";
/**
 * TWINS "Terminal" component library (final rebuild, Dec 2026). Presentation only: data always comes from the existing typed hooks (src/api/*) through the BFF,
 * so the security boundary, schemas and permission checks are unchanged. Rules this library enforces by construction:
 *  - a metric renders a value only with a source; a missing value says "Not available" and why, it is never invented or zero-filled;
 *  - every async region has loading, empty, error and permission states;
 *  - money and quantities arrive as text from the backend and are displayed, never computed on.
 */
import { AlertTriangle, ArrowDown, ArrowUp, ChevronsUpDown, Clock, Inbox, Lock, Search, ShieldAlert, X } from "lucide-react";
import { useEffect, useId, useMemo, useRef, useState, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes } from "react";

export type Tone = "ok" | "bad" | "warn" | "info" | "off";
const cx = (...c: Array<string | false | null | undefined>) => c.filter(Boolean).join(" ");

/* ── page frame ─────────────────────────────────────────────────────────────── */
export function PageHeader({ title, subtitle, actions, meta }: { title: string; subtitle?: ReactNode; actions?: ReactNode; meta?: ReactNode }) {
  return (
    <header className="ds-page-head">
      <div className="ds-page-head-text">
        <h1 className="ds-page-title">{title}</h1>
        {subtitle && <p className="ds-page-sub">{subtitle}</p>}
      </div>
      {meta}
      {actions && <div className="ds-page-actions">{actions}</div>}
    </header>
  );
}

/* ── buttons ────────────────────────────────────────────────────────────────── */
export function Button({ variant = "default", size, className, type = "button", ...p }: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: "default" | "primary" | "danger" | "ghost"; size?: "sm" }) {
  return <button type={type} className={cx("ds-btn", variant !== "default" && `ds-btn-${variant}`, size === "sm" && "ds-btn-sm", className)} {...p} />;
}
export function IconButton({ label, children, className, ...p }: ButtonHTMLAttributes<HTMLButtonElement> & { label: string }) {
  return <button type="button" aria-label={label} title={label} className={cx("ds-btn ds-btn-ghost ds-btn-icon", className)} {...p}>{children}</button>;
}

/* ── status ─────────────────────────────────────────────────────────────────── */
export function Badge({ tone = "off", children }: { tone?: Tone; children: ReactNode }) { return <span className="ds-badge" data-tone={tone}>{children}</span>; }
export function Dot({ tone = "off", label }: { tone?: Tone; label?: string }) { return <span className="ds-dot" data-tone={tone} role={label ? "img" : undefined} aria-label={label} aria-hidden={label ? undefined : true} />; }
export function Status({ tone, children }: { tone: Tone; children: ReactNode }) { return <span className="ds-status"><Dot tone={tone} />{children}</span>; }
/** The trading mode, always visible. PAPER is the only mode that can be active; LIVE is shown locked until every platform gate is approved. */
export function ModePill({ mode }: { mode: "PAPER" | "LIVE_LOCKED" }) {
  return mode === "PAPER"
    ? <span className="ds-mode" data-mode="PAPER" title="Paper trading: simulated orders only, no broker orders are ever placed">Paper trading</span>
    : <span className="ds-mode" title="Live trading is locked until every activation gate is approved"><Lock size={12} aria-hidden />Live locked</span>;
}

/* ── panels and layout ──────────────────────────────────────────────────────── */
export function Panel({ title, meta, actions, children, flush, id, className }: { title?: ReactNode; meta?: ReactNode; actions?: ReactNode; children: ReactNode; flush?: boolean; id?: string; className?: string }) {
  // A plain-text title names the region directly (aria-label): no generated id, so the label cannot drift between the server and the client render.
  const hid = useId(), text = typeof title === "string" ? title : null;
  return (
    <section className={cx("ds-panel", className)} id={id} aria-label={text ?? undefined} aria-labelledby={title && !text ? hid : undefined}>
      {(title || actions || meta) && (
        <div className="ds-panel-head">
          {title && <h2 className="ds-panel-title" id={text ? undefined : hid}>{title}</h2>}
          {meta && <span className="ds-panel-meta">{meta}</span>}
          {actions}
        </div>
      )}
      <div className="ds-panel-body" data-flush={flush ? "" : undefined}>{children}</div>
    </section>
  );
}
export function Grid({ cols = 2, main, children }: { cols?: 2 | 3; main?: boolean; children: ReactNode }) { return <div className={cx("ds-grid", main ? "ds-grid-main" : `ds-grid-${cols}`)}>{children}</div>; }

/* ── metrics ────────────────────────────────────────────────────────────────── */
export interface MetricProps { label: string; value: string | null | undefined; sub?: ReactNode; tone?: "up" | "down"; source: string; missingReason?: string }
/** One figure from one authoritative source. `source` is required (shown on hover); a null value renders "Not available" with its reason, never a placeholder number. */
export function Metric({ label, value, sub, tone, source, missingReason }: MetricProps) {
  const missing = value === null || value === undefined || value === "";
  return (
    <div className="ds-metric" title={`Source: ${source}`}>
      <div className="ds-metric-label">{label}</div>
      <div className={cx("ds-metric-value", !missing && tone && `ds-${tone}`)} data-missing={missing ? "" : undefined}>{missing ? "Not available" : value}</div>
      {(missing ? missingReason : sub) && <div className="ds-metric-sub">{missing ? missingReason : sub}</div>}
    </div>
  );
}
export function Metrics({ children, label }: { children: ReactNode; label: string }) { return <div className="ds-metrics" role="group" aria-label={label}>{children}</div>; }

/* ── key-value ──────────────────────────────────────────────────────────────── */
export function KeyValue({ rows }: { rows: Array<[ReactNode, ReactNode]> }) {
  return <dl className="ds-kv">{rows.map(([k, v], i) => <div key={i} className="ds-kv-row"><dt>{k}</dt><dd>{v ?? <span className="ds-faint">Not available</span>}</dd></div>)}</dl>;
}

/* ── tabs (WAI-ARIA tabs pattern) ───────────────────────────────────────────── */
export function Tabs<T extends string>({ tabs, value, onChange, label }: { tabs: Array<{ id: T; label: string; count?: number | null }>; value: T; onChange: (t: T) => void; label: string }) {
  const refs = useRef<Array<HTMLButtonElement | null>>([]);
  const move = (i: number) => { const n = (i + tabs.length) % tabs.length; refs.current[n]?.focus(); const t = tabs[n]; if (t) onChange(t.id); };
  return (
    <div className="ds-tabs" role="tablist" aria-label={label}>
      {tabs.map((t, i) => (
        <button key={t.id} ref={(el) => { refs.current[i] = el; }} role="tab" type="button" id={`tab-${t.id}`} aria-selected={t.id === value} tabIndex={t.id === value ? 0 : -1} className="ds-tab"
          onClick={() => onChange(t.id)} onKeyDown={(e) => { if (e.key === "ArrowRight") move(i + 1); if (e.key === "ArrowLeft") move(i - 1); if (e.key === "Home") { e.preventDefault(); move(0); } if (e.key === "End") { e.preventDefault(); move(tabs.length - 1); } }}>
          {t.label}{typeof t.count === "number" && <span className="ds-tab-count">{t.count}</span>}
        </button>
      ))}
    </div>
  );
}
export function TabPanel({ id, children }: { id: string; children: ReactNode }) { return <div role="tabpanel" id={`tabpanel-${id}`} aria-labelledby={`tab-${id}`}>{children}</div>; }

/* ── data table ─────────────────────────────────────────────────────────────── */
export interface Column<R> { key: string; header: string; render: (r: R) => ReactNode; num?: boolean; sort?: (r: R) => string | number | null; width?: string }
/** Sortable, keyboard-reachable table. Rows open a detail drawer through `onOpen`. Stacks into records on phones (data-label). */
export function DataTable<R>({ caption, rows, columns, rowKey, onOpen, selected, empty }: { caption: string; rows: R[]; columns: Array<Column<R>>; rowKey: (r: R) => string; onOpen?: (r: R) => void; selected?: string | null; empty?: ReactNode }) {
  const [sort, setSort] = useState<{ key: string; dir: 1 | -1 } | null>(null);
  const sorted = useMemo(() => {
    if (!sort) return rows;
    const col = columns.find((c) => c.key === sort.key); if (!col?.sort) return rows;
    return [...rows].sort((a, b) => { const by = col.sort; if (!by) return 0; const x = by(a), y = by(b); if (x === y) return 0; if (x === null) return 1; if (y === null) return -1; return (x < y ? -1 : 1) * sort.dir; });
  }, [rows, columns, sort]);
  if (rows.length === 0) return <>{empty ?? <EmptyState title="Nothing to show" />}</>;
  return (
    <div className="ds-table-wrap">
      <table className="ds-table" data-stack="">
        <caption className="ds-sr">{caption}</caption>
        <thead><tr>{columns.map((c) => (
          <th key={c.key} scope="col" data-num={c.num ? "" : undefined} data-w={c.width ?? undefined} aria-sort={sort?.key === c.key ? (sort.dir === 1 ? "ascending" : "descending") : undefined}>
            {c.sort ? <button type="button" onClick={() => setSort((s) => (s?.key === c.key ? { key: c.key, dir: s.dir === 1 ? -1 : 1 } : { key: c.key, dir: 1 }))}>{c.header}{sort?.key === c.key ? (sort.dir === 1 ? <ArrowUp size={12} aria-hidden /> : <ArrowDown size={12} aria-hidden />) : <ChevronsUpDown size={12} aria-hidden />}</button> : c.header}
          </th>))}</tr></thead>
        <tbody>{sorted.map((r) => { const k = rowKey(r); return (
          <tr key={k} data-clickable={onOpen ? "" : undefined} aria-selected={selected === k ? true : undefined} tabIndex={onOpen ? 0 : undefined}
            onClick={onOpen ? () => onOpen(r) : undefined} onKeyDown={onOpen ? (e) => { if (e.key === "Enter") onOpen(r); } : undefined}>
            {columns.map((c) => <td key={c.key} data-num={c.num ? "" : undefined} data-label={c.header}>{c.render(r)}</td>)}
          </tr>); })}</tbody>
      </table>
    </div>
  );
}

/* ── fields ─────────────────────────────────────────────────────────────────── */
export function TextField({ id, label, hint, error, ...p }: InputHTMLAttributes<HTMLInputElement> & { id: string; label: string; hint?: ReactNode; error?: string | null }) {
  return (
    <div className="ds-field">
      <label className="ds-label" htmlFor={id}>{label}</label>
      <input id={id} className="ds-input" aria-invalid={error ? true : undefined} aria-describedby={error ? `${id}-err` : hint ? `${id}-hint` : undefined} {...p} />
      {error ? <span className="ds-error-text" id={`${id}-err`} role="alert">{error}</span> : hint ? <span className="ds-hint" id={`${id}-hint`}>{hint}</span> : null}
    </div>
  );
}
export function SelectField({ id, label, options, ...p }: SelectHTMLAttributes<HTMLSelectElement> & { id: string; label: string; options: Array<{ value: string; label: string }> }) {
  return (
    <div className="ds-field">
      <label className="ds-label" htmlFor={id}>{label}</label>
      <select id={id} className="ds-select" {...p}>{options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select>
    </div>
  );
}
export function SearchInput({ label, ...p }: InputHTMLAttributes<HTMLInputElement> & { label: string }) {
  return <div className="ds-search"><Search aria-hidden /><input type="search" aria-label={label} placeholder={label} className="ds-input" {...p} /></div>;
}
export function Toolbar({ children }: { children: ReactNode }) { return <div className="ds-toolbar">{children}</div>; }

/* ── states ─────────────────────────────────────────────────────────────────── */
export function Loading({ rows = 4, label = "Loading" }: { rows?: number; label?: string }) {
  return <div className="ds-state" role="status" aria-live="polite"><span className="ds-sr">{label}</span>{Array.from({ length: rows }, (_, i) => <span key={i} className="ds-skeleton" data-i={i} />)}</div>;
}
export function EmptyState({ title, children, action, center }: { title: string; children?: ReactNode; action?: ReactNode; center?: boolean }) {
  return <div className="ds-state" data-center={center ? "" : undefined}><span className="ds-state-icon"><Inbox aria-hidden /></span><span className="ds-state-title">{title}</span>{children && <span>{children}</span>}{action}</div>;
}
export function ErrorState({ title = "This could not be loaded", detail, onRetry }: { title?: string; detail?: ReactNode; onRetry?: () => void }) {
  return <div className="ds-state" data-tone="bad" role="alert"><span className="ds-state-icon"><AlertTriangle aria-hidden /></span><span className="ds-state-title">{title}</span>{detail && <span>{detail}</span>}{onRetry && <Button size="sm" onClick={onRetry}>Try again</Button>}</div>;
}
export function PermissionState({ what }: { what: string }) {
  return <div className="ds-state" data-tone="warn"><span className="ds-state-icon"><ShieldAlert aria-hidden /></span><span className="ds-state-title">Not available to your role</span><span>{what} is limited to another role. Nothing was loaded.</span></div>;
}
/** A capability that exists but cannot work right now: names the missing dependency and the action that unblocks it. Never a fabricated result. */
export function Unavailable({ title, reason, action }: { title: string; reason: ReactNode; action?: ReactNode }) {
  return <div className="ds-callout" data-tone="warn" role="note"><AlertTriangle aria-hidden /><div><strong>{title}</strong><div className="ds-muted">{reason}</div>{action && <div className="ds-mt-2">{action}</div>}</div></div>;
}
export function Callout({ tone = "info", children }: { tone?: "info" | "warn" | "bad"; children: ReactNode }) { return <div className="ds-callout" data-tone={tone} role="note">{children}</div>; }

/** Data age next to every live figure. `staleAfterSec` / `badAfterSec` come from the screen's own freshness rule. */
export function Freshness({ at, staleAfterSec = 900, badAfterSec = 86_400, now }: { at: string | null | undefined; staleAfterSec?: number; badAfterSec?: number; now?: number }) {
  const [t, setT] = useState(() => now ?? Date.now());
  useEffect(() => { if (now !== undefined) return; const i = setInterval(() => setT(Date.now()), 30_000); return () => clearInterval(i); }, [now]);
  if (!at) return <span className="ds-stale" data-tone="warn"><Clock size={12} aria-hidden />No data yet</span>;
  const d = (t - Date.parse(at)) / 1000, age = d > 0 ? Number(d.toFixed(0)) : 0, tone = age > badAfterSec ? "bad" : age > staleAfterSec ? "warn" : undefined;
  return <span className="ds-stale" data-tone={tone} title={new Date(at).toISOString()}><Clock size={12} aria-hidden />{ago(age)}</span>;
}
export function ago(sec: number): string {
  if (sec < 60) return "just now";
  // Display-only clock text (the lint rule forbids Math.* in the frontend); whole units, truncated.
  const whole = (n: number) => String(n).split(".")[0];
  if (sec < 3600) return `${whole(sec / 60)} min ago`;
  if (sec < 86_400) return `${whole(sec / 3600)} h ago`;
  return `${whole(sec / 86_400)} d ago`;
}

/** Wraps a query result in the right state: loading, error (with retry), empty, or content. */
export function Async<T>({ q, empty, isEmpty, children }: { q: { isLoading: boolean; error: unknown; data: T | undefined; refetch?: () => unknown }; empty?: ReactNode; isEmpty?: (d: T) => boolean; children: (d: T) => ReactNode }) {
  if (q.isLoading) return <Loading />;
  if (q.error) {
    const st = (q.error as { status?: number }).status;
    // A failed REFRESH keeps the last good data on screen, clearly marked stale (never silently replaced, never shown as fresh).
    if (q.data !== undefined && st !== 403) return <><Callout tone="warn"><strong>Showing the last loaded data.</strong> The latest refresh failed: {(q.error as { message?: string }).message ?? "the service did not answer"}.{q.refetch && <> <button type="button" className="ds-btn ds-btn-sm" onClick={() => void q.refetch?.()}>Try again</button></>}</Callout>{children(q.data)}</>;
    if (st === 403) return <PermissionState what="This information" />;
    return <ErrorState detail={(q.error as { message?: string }).message ?? "The service did not answer."} onRetry={q.refetch ? (() => { const r = q.refetch; return () => void r?.(); })() : undefined} />;
  }
  if (q.data === undefined) return <Loading />;
  if (isEmpty?.(q.data)) return <>{empty ?? <EmptyState title="Nothing to show" />}</>;
  return <>{children(q.data)}</>;
}

/* ── drawer and dialog ──────────────────────────────────────────────────────── */
function useEscape(open: boolean, onClose: () => void) { useEffect(() => { if (!open) return; const h = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); }; window.addEventListener("keydown", h); return () => window.removeEventListener("keydown", h); }, [open, onClose]); }
/** Keeps Tab / Shift+Tab inside an open modal and gives focus back to the element that opened it when it closes (WCAG 2.4.3). */
function useFocusTrap(open: boolean, ref: { current: HTMLElement | null }) {
  useEffect(() => {
    if (!open) return;
    const before = document.activeElement as HTMLElement | null;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Tab" || !ref.current) return;
      const f = Array.from(ref.current.querySelectorAll<HTMLElement>('a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])')).filter((el) => !el.hasAttribute("hidden"));
      if (f.length === 0) { e.preventDefault(); ref.current.focus(); return; }
      const first = f[0], last = f[f.length - 1], here = document.activeElement;
      if (e.shiftKey && (here === first || here === ref.current)) { e.preventDefault(); last?.focus(); }
      else if (!e.shiftKey && here === last) { e.preventDefault(); first?.focus(); }
    };
    document.addEventListener("keydown", onKey);
    return () => { document.removeEventListener("keydown", onKey); if (before && document.contains(before)) before.focus(); };
  }, [open, ref]);
}
export function Drawer({ open, title, onClose, children, footer }: { open: boolean; title: ReactNode; onClose: () => void; children: ReactNode; footer?: ReactNode }) {
  useEscape(open, onClose);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => { if (open) ref.current?.focus(); }, [open]);
  useFocusTrap(open, ref);
  if (!open) return null;
  return (
    <>
      <div className="ds-scrim" onClick={onClose} aria-hidden />
      <div className="ds-drawer" role="dialog" aria-modal="true" aria-label={typeof title === "string" ? title : "Details"} tabIndex={-1} ref={ref}>
        <div className="ds-drawer-head"><div className="ds-drawer-title">{title}</div><IconButton label="Close" onClick={onClose}><X size={16} /></IconButton></div>
        <div className="ds-drawer-body">{children}</div>
        {footer && <div className="ds-drawer-foot">{footer}</div>}
      </div>
    </>
  );
}
/** Confirmation only for consequential actions (never for routine ones). The confirm button names the action. */
export function ConfirmDialog({ open, title, body, confirmLabel, tone = "primary", busy, onConfirm, onClose }: { open: boolean; title: string; body: ReactNode; confirmLabel: string; tone?: "primary" | "danger"; busy?: boolean; onConfirm: () => void; onClose: () => void }) {
  useEscape(open, onClose);
  const ref = useRef<HTMLDivElement>(null);
  useFocusTrap(open, ref);
  if (!open) return null;
  return (
    <>
      <div className="ds-scrim" onClick={onClose} aria-hidden />
      <div className="ds-dialog" ref={ref} tabIndex={-1} role="alertdialog" aria-modal="true" aria-labelledby="ds-dialog-title">
        <div className="ds-dialog-body">
          <h2 className="ds-dialog-title" id="ds-dialog-title">{title}</h2>
          <div className="ds-muted">{body}</div>
          <div className="ds-toolbar ds-toolbar-end">
            <Button onClick={onClose} disabled={busy}>Cancel</Button>
            <Button variant={tone} onClick={onConfirm} disabled={busy} autoFocus>{busy ? "Working…" : confirmLabel}</Button>
          </div>
        </div>
      </div>
    </>
  );
}
