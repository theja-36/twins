"use client";
/**
 * TWINS interface primitives (rebuild from scratch, 5 Dec 2026; terminal edition the same day: docs/final-audit/REBUILD_PLAN.md). Small, accessible, class-based (the CSP forbids
 * inline styles). The exported names and props are stable: the admin screens build on them; new props are optional.
 * Data honesty is built in: <Region> renders the eight data states from src/state/dataState.ts, so a failed read is never shown as zero or "nothing", a 403/404-on-private reads
 * "Not available to your role", and a figure without a value says why (<Stat missing>).
 */
import { AlertTriangle, ArrowDown, ArrowUp, Check, ChevronDown, ChevronsUpDown, Clock, Copy, Info, Lock, Search as SearchIcon, ShieldAlert, X, Inbox } from "lucide-react";
import { Children, isValidElement, useCallback, useEffect, useId, useMemo, useRef, useState, type ButtonHTMLAttributes, type InputHTMLAttributes, type KeyboardEvent, type ReactNode, type SelectHTMLAttributes, type TextareaHTMLAttributes } from "react";
import Link from "next/link";
import { deriveState } from "@/state/dataState";
import { LoadingArt } from "./art";
import { HeaderArt } from "./pageArt";

export const cx = (...xs: Array<string | false | null | undefined>): string => xs.filter(Boolean).join(" ");
export type Tone = "ok" | "bad" | "warn" | "info" | "off";

/* ── buttons ──────────────────────────────────────────────────────────────── */
type BtnVariant = "default" | "primary" | "ghost" | "danger" | "approve";
export function Button({ variant = "default", size, block, className, type = "button", ...p }: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: BtnVariant; size?: "sm" | "lg"; block?: boolean }) {
  return <button type={type} className={cx("btn", className)} data-variant={variant === "default" ? undefined : variant} data-size={size} data-block={block ? "" : undefined} {...p} />;
}
export function IconButton({ label, children, className, ...p }: ButtonHTMLAttributes<HTMLButtonElement> & { label: string }) {
  return <button type="button" className={cx("icon-btn", className)} aria-label={label} title={label} {...p}>{children}</button>;
}

/* ── badges ───────────────────────────────────────────────────────────────── */
export const Badge = ({ tone = "off", children, title }: { tone?: Tone; children: ReactNode; title?: string }) => <span className="badge" data-tone={tone} title={title}>{children}</span>;
export const Dot = ({ tone = "off" }: { tone?: Tone }) => <span className="dot" data-tone={tone} aria-hidden />;
export const SideTag = ({ side, children }: { side: "BUY" | "SELL"; children?: ReactNode }) => <span className="side-tag" data-side={side}>{children ?? side}</span>;

/* ── page structure ───────────────────────────────────────────────────────── */
/**
 * `art` is the header's illustration (decoration only, laid over the free right-hand part of the text column; it takes no space and shows only where there is room).
 * Left out, the page's own illustration is looked up by its address (design/pageArt.tsx); pass an <ArtSlot> to show one that follows a real state, or null for none.
 */
export function PageHeader({ title, sub, eyebrow, actions, meta, art }: { title: ReactNode; sub?: ReactNode; eyebrow?: ReactNode; actions?: ReactNode; meta?: ReactNode; art?: ReactNode }) {
  return (
    <header className="page-head">
      <div className="art-host">
        {eyebrow && <div className="eyebrow">{eyebrow}</div>}
        <h1 className="page-title">{title}</h1>
        {sub && <p className="page-sub">{sub}</p>}
        {art === undefined ? <HeaderArt /> : art}
      </div>
      {meta}
      {actions && <div className="page-actions">{actions}</div>}
    </header>
  );
}
export function Section({ title, aside, children, label }: { title?: ReactNode; aside?: ReactNode; children: ReactNode; label?: string }) {
  const id = useId();
  return (
    <section className="section" aria-labelledby={title ? id : undefined} aria-label={title ? undefined : label}>
      {(title || aside) && <div className="section-head">{title && <h2 id={id}>{title}</h2>}{aside && <div className="aside">{aside}</div>}</div>}
      {children}
    </section>
  );
}
/** A card. `fold` makes the title row open and close it (reference material stays one click away). A plain-text title names the region. */
export function Card({ title, aside, children, flush, foot, fold, id, className, testId }: { title?: ReactNode; aside?: ReactNode; children: ReactNode; flush?: boolean; foot?: ReactNode; fold?: boolean | "open"; id?: string; className?: string; testId?: string }) {
  const hid = useId(), text = typeof title === "string" ? title : undefined;
  const head = (title || aside) ? <>{title && <h2 id={hid}>{title}</h2>}{aside && <div className="aside">{aside}</div>}</> : null;
  if (fold) return (
    <details className={cx("card", className)} id={id} open={fold === "open"} data-testid={testId}>
      <summary className="card-head" aria-label={aside ? undefined : text}>{head}<ChevronDown size={16} className="chev" aria-hidden /></summary>
      <div className="card-body" data-flush={flush ? "" : undefined}>{children}</div>
      {foot && <div className="card-foot">{foot}</div>}
    </details>
  );
  return (
    <section className={cx("card", className)} id={id} aria-label={text} aria-labelledby={title && !text ? hid : undefined} data-testid={testId}>
      {head && <div className="card-head">{head}</div>}
      <div className="card-body" data-flush={flush ? "" : undefined}>{children}</div>
      {foot && <div className="card-foot">{foot}</div>}
    </section>
  );
}

/* ── figures ──────────────────────────────────────────────────────────────── */
/** One figure from one server source. A missing value says why; it is never a placeholder number. */
export function Stat({ label, value, sub, tone, missing, source }: { label: string; value: string | null | undefined; sub?: ReactNode; tone?: "up" | "down"; missing?: string; source?: string }) {
  const none = value === null || value === undefined || value === "";
  return (
    <div className="stat" title={source ? `Source: ${source}` : undefined}>
      <div className="stat-label">{label}</div>
      <div className={cx("stat-value", !none && tone)} data-missing={none ? "" : undefined} title={none ? undefined : value}>{none ? "Not available" : value}</div>
      {(none ? missing : sub) && <div className="stat-sub">{none ? missing : sub}</div>}
    </div>
  );
}
export const Stats = ({ label, children }: { label: string; children: ReactNode }) => <div className="stats" role="group" aria-label={label}>{children}</div>;
/** A row of key figures at the top of a page. Each tile may open its page (href). A missing value reads "—" with its reason, never a placeholder number. Tone colours the edge only. */
export const Kpis = ({ label, children }: { label: string; children: ReactNode }) => <div className="kpis" role="list" aria-label={label}>{children}</div>;
export function Kpi({ label, value, sub, missing = "Could not be read", icon, tone, href, testId }: { label: string; value: string | null | undefined; sub?: ReactNode; missing?: string; icon?: ReactNode; tone?: Tone; href?: string; testId?: string }) {
  const none = value === null || value === undefined || value === "";
  const body = <><span className="kpi-label">{icon}{label}</span><span className="kpi-value">{none ? "—" : value}</span>{(none ? missing : sub) && <span className="kpi-sub">{none ? missing : sub}</span>}</>;
  return <div role="listitem">{href ? <Link className="kpi" href={href} data-tone={tone} data-testid={testId}>{body}</Link> : <div className="kpi" data-static="" data-tone={tone} data-testid={testId}>{body}</div>}</div>;
}
/** Label / value pairs. `numeric` lays them out as a statement (values right-aligned with tabular figures, a hairline between rows), as on a funds page. */
export function KeyValue({ rows, numeric, label }: { rows: Array<[ReactNode, ReactNode]>; numeric?: boolean; label?: string }) {
  return <dl className="kv" data-num={numeric ? "" : undefined} aria-label={label}>{rows.map(([k, v], i) => <div key={i} className="kv-row"><dt>{k}</dt><dd>{v ?? <span className="faint">Not available</span>}</dd></div>)}</dl>;
}
/**
 * A summary block: one large figure with its label, and a few side figures, as at the top of a trading dashboard. A missing figure says why (never a placeholder number);
 * `tone` colours a profit or loss only. Every value is a server value formatted for display.
 */
export function Summary({ title, icon, value, valueLabel, tone, missing = "Not available", side, foot, aside, testId }: { title: string; icon?: ReactNode; value: string | null | undefined; valueLabel: string; tone?: "up" | "down"; missing?: string; side?: Array<[string, ReactNode]>; foot?: ReactNode; aside?: ReactNode; testId?: string }) {
  const id = useId(), none = value === null || value === undefined || value === "";
  return (
    <section className="sum" aria-labelledby={id} data-testid={testId}>
      <h2 className="sum-title" id={id}>{icon}{title}{aside && <span className="aside">{aside}</span>}</h2>
      <div className="sum-body">
        <div className="sum-main"><div className={cx("sum-big", !none && tone)} data-missing={none ? "" : undefined}>{none ? missing : value}</div><div className="sum-label">{valueLabel}</div></div>
        {side && side.length > 0 && <dl className="sum-side">{side.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v ?? <span className="faint">Not available</span>}</dd></div>)}</dl>}
      </div>
      {foot && <div className="sum-foot">{foot}</div>}
    </section>
  );
}
export const SummaryRow = ({ label, children }: { label: string; children: ReactNode }) => <div className="sum-row" role="group" aria-label={label}>{children}</div>;

/* ── tables ───────────────────────────────────────────────────────────────── */
export interface Column<R> { key: string; header: string; render: (r: R) => ReactNode; num?: boolean; sort?: (r: R) => string | number | null }
/**
 * A sortable table that stacks into records on a phone. Long lists show `preview` rows (default 10) and a "Show all"; work queues pass `preview={null}`.
 * `actions` adds a last cell of row actions that appear on hover or keyboard focus (always shown on touch screens). `totals` adds a footer row, keyed by column: the values must be
 * the SERVER's totals (the browser never adds money up); `totalsLabel` names the row.
 */
export function Table<R>({ caption, rows, columns, rowKey, onOpen, selected, preview = 10, empty, actions, totals, totalsLabel = "Total" }: { caption: string; rows: R[]; columns: Array<Column<R>>; rowKey: (r: R) => string; onOpen?: (r: R) => void; selected?: string | null; preview?: number | null; empty?: ReactNode; actions?: (r: R) => ReactNode; totals?: Partial<Record<string, ReactNode>>; totalsLabel?: string }) {
  const [sort, setSort] = useState<{ key: string; dir: 1 | -1 } | null>(null), [all, setAll] = useState(false);
  const sorted = useMemo(() => {
    const col = sort ? columns.find((c) => c.key === sort.key) : undefined; if (!sort || !col?.sort) return rows;
    const by = col.sort; return [...rows].sort((a, b) => { const x = by(a), y = by(b); if (x === y) return 0; if (x === null) return 1; if (y === null) return -1; return (x < y ? -1 : 1) * sort.dir; });
  }, [rows, columns, sort]);
  if (rows.length === 0) return <>{empty ?? <Empty title="Nothing to show" />}</>;
  const cut = !all && typeof preview === "number" && rows.length > preview + 2, shown = cut ? sorted.slice(0, preview ?? 0) : sorted;
  return (
    <div className="table-wrap" role="region" tabIndex={0} aria-label={caption}>
      <table className="table" data-stack="">
        <caption className="sr-only">{caption}</caption>
        <thead><tr>{columns.map((c) => (
          <th key={c.key} scope="col" data-num={c.num ? "" : undefined} aria-sort={sort?.key === c.key ? (sort.dir === 1 ? "ascending" : "descending") : undefined}>
            {c.sort ? <button type="button" onClick={() => setSort((s) => (s?.key === c.key ? { key: c.key, dir: s.dir === 1 ? -1 : 1 } : { key: c.key, dir: 1 }))}>{c.header}{sort?.key === c.key ? (sort.dir === 1 ? <ArrowUp size={12} aria-hidden /> : <ArrowDown size={12} aria-hidden />) : <ChevronsUpDown size={12} aria-hidden />}</button> : c.header}
          </th>))}{actions && <th scope="col"><span className="sr-only">Actions</span></th>}</tr></thead>
        <tbody>{shown.map((r) => { const k = rowKey(r); return (
          <tr key={k} data-clickable={onOpen ? "" : undefined} aria-selected={selected === k ? true : undefined} tabIndex={onOpen ? 0 : undefined} onClick={onOpen ? () => onOpen(r) : undefined} onKeyDown={onOpen ? (e) => { if (e.key === "Enter") onOpen(r); } : undefined}>
            {columns.map((c) => <td key={c.key} data-num={c.num ? "" : undefined} data-label={c.header}>{c.render(r)}</td>)}
            {actions && <td className="row-acts" onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}><span className="row-acts-in">{actions(r)}</span></td>}
          </tr>); })}</tbody>
        {totals && <tfoot><tr>{columns.map((c, i) => { const v = i === 0 && totals[c.key] === undefined ? totalsLabel : totals[c.key]; return <td key={c.key} data-num={c.num ? "" : undefined} data-label={i === 0 ? "" : c.header} data-empty={v === undefined ? "" : undefined}>{v ?? ""}</td>; })}{actions && <td data-empty="" />}</tr></tfoot>}
      </table>
      {(cut || all) && <div className="table-more"><Button size="sm" aria-expanded={all} onClick={() => setAll((a) => !a)}>{all ? "Show fewer" : `Show all ${rows.length}`}</Button></div>}
    </div>
  );
}

/* ── sections of one page (WAI-ARIA tabs: arrows, Home, End) ─────────────── */
/** `idPrefix` keeps the tab ids unique when two tab sets share a page (the market watch uses "w-"). */
export function Seg<T extends string>({ label, value, onChange, items, idPrefix = "" }: { label: string; value: T; onChange: (v: T) => void; items: Array<{ id: T; label: string; count?: number | null }>; idPrefix?: string }) {
  const refs = useRef<Array<HTMLButtonElement | null>>([]);
  const key = (e: KeyboardEvent, i: number) => {
    const n = items.length, to = e.key === "ArrowRight" ? (i + 1) % n : e.key === "ArrowLeft" ? (i - 1 + n) % n : e.key === "Home" ? 0 : e.key === "End" ? n - 1 : -1;
    if (to < 0) return; e.preventDefault(); const it = items[to]; if (!it) return; onChange(it.id); refs.current[to]?.focus();
  };
  return (
    <div className="seg" role="tablist" aria-label={label}>
      {items.map((it, i) => (
        <button key={it.id} ref={(el) => { refs.current[i] = el; }} type="button" role="tab" id={`tab-${idPrefix}${it.id}`} aria-selected={value === it.id} aria-controls={`panel-${idPrefix}${it.id}`} tabIndex={value === it.id ? 0 : -1} onClick={() => onChange(it.id)} onKeyDown={(e) => key(e, i)}>
          {it.label}{it.count !== undefined && it.count !== null && <span className="count">{it.count}</span>}
        </button>
      ))}
    </div>
  );
}
export const SegPanel = ({ id, children }: { id: string; children: ReactNode }) => <div role="tabpanel" id={`panel-${id}`} aria-labelledby={`tab-${id}`} className="page">{children}</div>;
/** Filter chips (toggle buttons) above a list. */
export function Chips<T extends string>({ label, value, onChange, items }: { label: string; value: T; onChange: (v: T) => void; items: Array<{ id: T; label: string; count?: number | null }> }) {
  return <div className="chips" role="group" aria-label={label}>{items.map((it) => <button key={it.id} type="button" className="chip" aria-pressed={value === it.id} onClick={() => onChange(it.id)}>{it.label}{it.count !== undefined && it.count !== null && <span className="count">{it.count}</span>}</button>)}</div>;
}

/* ── fields ───────────────────────────────────────────────────────────────── */
export function Field({ id, label, hint, error, children }: { id: string; label: string; hint?: ReactNode; error?: string | null; children: ReactNode }) {
  return <div className="field"><label htmlFor={id}>{label}</label>{children}{hint && <div className="hint" id={`${id}-hint`}>{hint}</div>}{error && <div className="error-text" id={`${id}-err`} role="alert">{error}</div>}</div>;
}
const describedBy = (id: string, hint?: unknown, error?: unknown) => [hint ? `${id}-hint` : null, error ? `${id}-err` : null].filter(Boolean).join(" ") || undefined;
export function TextField({ id, label, hint, error, mono, ...p }: InputHTMLAttributes<HTMLInputElement> & { id: string; label: string; hint?: ReactNode; error?: string | null; mono?: boolean }) {
  return <Field id={id} label={label} hint={hint} error={error}><input id={id} className={cx("input", mono && "mono")} aria-invalid={error ? true : undefined} aria-describedby={describedBy(id, hint, error)} {...p} /></Field>;
}
export function SelectField({ id, label, hint, options, ...p }: SelectHTMLAttributes<HTMLSelectElement> & { id: string; label: string; hint?: ReactNode; options: Array<{ value: string; label: string }> }) {
  return <Field id={id} label={label} hint={hint}><select id={id} className="select" aria-describedby={describedBy(id, hint)} {...p}>{options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select></Field>;
}
export function TextArea({ id, label, hint, error, ...p }: TextareaHTMLAttributes<HTMLTextAreaElement> & { id: string; label: string; hint?: ReactNode; error?: string | null }) {
  return <Field id={id} label={label} hint={hint} error={error}><textarea id={id} className="textarea" aria-invalid={error ? true : undefined} aria-describedby={describedBy(id, hint, error)} {...p} /></Field>;
}
/** A secret (password, Access Code) with a show/hide switch named separately from the field, so the field keeps its single label. */
export function SecretField({ id, label, hint, error, toggleLabel, mono, ...p }: InputHTMLAttributes<HTMLInputElement> & { id: string; label: string; hint?: ReactNode; error?: string | null; toggleLabel: string; mono?: boolean }) {
  const [shown, setShown] = useState(false);
  return <Field id={id} label={label} hint={hint} error={error}><div className="secret"><input id={id} type={shown ? "text" : "password"} className={cx("input", mono && "mono")} spellCheck={false} autoCapitalize="off" aria-invalid={error ? true : undefined} aria-describedby={describedBy(id, hint, error)} {...p} /><button type="button" aria-pressed={shown} aria-controls={id} aria-label={toggleLabel} onClick={() => setShown((s) => !s)}>{shown ? "Hide" : "Show"}</button></div></Field>;
}
export function SearchBox({ label, ...p }: InputHTMLAttributes<HTMLInputElement> & { label: string }) {
  const id = useId();
  return <div className="search"><label htmlFor={id} className="sr-only">{label}</label><SearchIcon aria-hidden /><input id={id} type="search" className="input" placeholder={label} {...p} /></div>;
}
export function Switch({ checked, onChange, label, disabled }: { checked: boolean; onChange: (v: boolean) => void; label: string; disabled?: boolean }) {
  return <button type="button" role="switch" className="switch" aria-checked={checked} aria-label={label} disabled={disabled} onClick={() => onChange(!checked)} />;
}

/* ── notices and states ───────────────────────────────────────────────────── */
export function Notice({ tone = "info", title, children }: { tone?: Tone; title?: ReactNode; children: ReactNode }) {
  const I = tone === "bad" ? ShieldAlert : tone === "warn" ? AlertTriangle : tone === "ok" ? Check : Info;
  return <div className="notice" data-tone={tone === "info" || tone === "off" ? undefined : tone} role="note"><I aria-hidden /><div>{title && <strong>{title} </strong>}{children}</div></div>;
}
export function Empty({ title, children, action, icon }: { title: string; children?: ReactNode; action?: ReactNode; icon?: ReactNode }) {
  return <div className="state" role="status"><span className="state-icon" aria-hidden>{icon ?? <Inbox />}</span><h3>{title}</h3>{children && <p>{children}</p>}{action}</div>;
}
/** A loading placeholder. The short trend line in its free corner is decoration (it draws once; the label is what is announced). */
export const Loading = ({ label = "Loading" }: { label?: string }) => <div className="skeleton" role="status" aria-label={label}><i /><i /><i /><i /><LoadingArt /></div>;
export function Freshness({ at, staleAfterSec = 900, badAfterSec = 86_400 }: { at: string | number | null | undefined; staleAfterSec?: number; badAfterSec?: number }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const i = setInterval(() => setNow(Date.now()), 30_000); return () => clearInterval(i); }, []);
  if (!at) return <span className="fresh" data-tone="warn"><Clock aria-hidden />No data yet</span>;
  const t = typeof at === "number" ? at : Date.parse(at), age = (now - t) / 1000, tone = age > badAfterSec ? "bad" : age > staleAfterSec ? "warn" : undefined;
  const whole = (n: number) => String(n).split(".")[0], text = age < 60 ? "just now" : age < 3600 ? `${whole(age / 60)} min ago` : age < 86_400 ? `${whole(age / 3600)} h ago` : `${whole(age / 86_400)} d ago`;
  return <span className="fresh" data-tone={tone} title={new Date(t).toISOString()}><Clock aria-hidden />Updated {text}</span>;
}

interface QueryLike<T> { data: T | undefined; error: unknown; isLoading: boolean; refetch?: () => unknown }
/** One place turns a query into what the person sees: loading, denied, unavailable, error (with Try again), empty, or the content. */
export function Region<T>({ q, isEmpty, empty, what = "this", privateRoute = true, children }: { q: QueryLike<T>; isEmpty?: (d: T) => boolean; empty?: ReactNode; what?: string; privateRoute?: boolean; children: (d: T) => ReactNode }) {
  const st = deriveState({ loading: q.isLoading, error: q.error, hasData: q.data !== undefined, empty: q.data !== undefined && !!isEmpty?.(q.data), privateRoute });
  if (st === "LOADING") return <Loading label={`Loading ${what}`} />;
  if (st === "DENIED") return <div className="state" role="status"><span className="state-icon" aria-hidden><Lock /></span><h3>Not available to your role</h3><p>Your account does not have access to {what}.</p></div>;
  if (st === "UNAVAILABLE") return <div className="state" data-tone="warn" role="status"><span className="state-icon" aria-hidden><AlertTriangle /></span><h3>Temporarily unavailable</h3><p>{what[0]?.toUpperCase()}{what.slice(1)} could not be reached. Nothing was changed.</p>{q.refetch && <Button size="sm" onClick={() => void q.refetch?.()}>Try again</Button>}</div>;
  if (st === "ERROR") return <div className="state" data-tone="bad"><span className="state-icon" aria-hidden><AlertTriangle /></span><h3>Could not load {what}</h3><p role="alert">{(q.error as { message?: string })?.message ?? "The service did not answer."}</p>{q.refetch && <Button size="sm" onClick={() => void q.refetch?.()}>Try again</Button>}</div>;
  if (st === "EMPTY" || q.data === undefined) return <>{empty ?? <Empty title="Nothing here yet" />}</>;
  return <>{children(q.data)}</>;
}

/* ── dialog and sheet ─────────────────────────────────────────────────────── */
function useTrap(open: boolean, onClose: () => void) {
  const ref = useRef<HTMLDivElement>(null), back = useRef<Element | null>(null);
  useEffect(() => {
    if (!open) return; back.current = document.activeElement; const el = ref.current;
    const first = el?.querySelector<HTMLElement>("[autofocus], button, [href], input, select, textarea"); first?.focus();
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key === "Escape") { e.preventDefault(); onClose(); return; }
      if (e.key !== "Tab" || !el) return; const f = [...el.querySelectorAll<HTMLElement>("button:not(:disabled), [href], input:not(:disabled), select, textarea, [tabindex]:not([tabindex='-1'])")]; if (!f.length) return;
      const a = f[0], z = f[f.length - 1]; if (!a || !z) return; if (e.shiftKey && document.activeElement === a) { e.preventDefault(); z.focus(); } else if (!e.shiftKey && document.activeElement === z) { e.preventDefault(); a.focus(); }
    };
    document.addEventListener("keydown", onKey); return () => { document.removeEventListener("keydown", onKey); (back.current as HTMLElement | null)?.focus?.(); };
  }, [open, onClose]);
  return ref;
}
export function Dialog({ open, title, onClose, children, actions }: { open: boolean; title: string; onClose: () => void; children: ReactNode; actions?: ReactNode }) {
  const ref = useTrap(open, onClose), id = useId();
  if (!open) return null;
  return <><div className="scrim" onClick={onClose} aria-hidden /><div ref={ref} className="dialog" role="dialog" aria-modal="true" aria-labelledby={id}><h2 id={id}>{title}</h2>{children}{actions && <div className="actions">{actions}</div>}</div></>;
}
export function Sheet({ open, title, onClose, children, foot }: { open: boolean; title: string; onClose: () => void; children: ReactNode; foot?: ReactNode }) {
  const ref = useTrap(open, onClose), id = useId();
  if (!open) return null;
  return <><div className="scrim" onClick={onClose} aria-hidden /><div ref={ref} className="sheet" role="dialog" aria-modal="true" aria-labelledby={id}><div className="sheet-head"><h2 id={id}>{title}</h2><IconButton label="Close" onClick={onClose}><X /></IconButton></div><div className="sheet-body">{children}</div>{foot && <div className="sheet-foot">{foot}</div>}</div></>;
}
/** A side drawer (the phone menu): a labelled modal panel from the left or right edge that traps focus and closes with Escape or a click outside. */
export function Drawer({ open, label, onClose, side = "left", children }: { open: boolean; label: string; onClose: () => void; side?: "left" | "right"; children: ReactNode }) {
  const ref = useTrap(open, onClose);
  if (!open) return null;
  return <><div className="scrim" onClick={onClose} aria-hidden /><div ref={ref} className="drawer" data-side={side} role="dialog" aria-modal="true" aria-label={label}>{children}</div></>;
}
/** Copies a value (an ID or code) and says so; nothing is stored. */
export function CopyButton({ value, label }: { value: string; label: string }) {
  const [done, setDone] = useState(false);
  const copy = useCallback(() => { void navigator.clipboard?.writeText(value).then(() => { setDone(true); setTimeout(() => setDone(false), 1500); }); }, [value]);
  return <Button size="sm" onClick={copy} aria-label={`Copy ${label}`}>{done ? <Check aria-hidden /> : <Copy aria-hidden />}{done ? "Copied" : "Copy"}</Button>;
}
/** True when any child renders (used to drop an empty wrapper). */
export const hasChildren = (c: ReactNode): boolean => Children.toArray(c).some((x) => isValidElement(x) || (typeof x === "string" && x.trim() !== ""));
