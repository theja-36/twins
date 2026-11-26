"use client";
import Link from "next/link";
import { useEffect, useId, useRef, type ReactNode } from "react";
import { Logo } from "./art";
import { Icon } from "./icons";

/**
 * v10 "REFERENCE" LAYER (owner directive "TWINS Phase 4", 26 Nov 2026). The owner's Signals reference screen is the design specification for every screen rebuilt in Phase 4: a title row,
 * a filter row (status tabs with counts, search, filter, sort), record cards with a status pill, a numbered review panel ([01] … [06]) of dense key-value blocks and tables, tinted note
 * strips, and a three-button decision row. Presentation only: every value shown is one the server sent; nothing here computes a financial or risk quantity (project rule).
 * Deliberate departures from the picture, each for a standing owner rule: no decorative illustration (the slot holds a real-data visual), no dark-mode switch (light theme only).
 */

export type Tone = "neutral" | "pending" | "ok" | "bad" | "info";
const TONE_ICON: Record<Tone, string> = { neutral: "hash", pending: "clock", ok: "okcircle", bad: "xcircle", info: "info" };

/** The status pill of a record ("Pending Approval"): words and an icon, never colour alone. */
export function StatusPill({ tone, icon, children, testId, title }: { tone: Tone; icon?: string | null; children: ReactNode; testId?: string; title?: string }) {
  return <span className={`spill ${tone}`} data-testid={testId} title={title}>{icon === null ? null : <Icon name={icon ?? TONE_ICON[tone]} />}{children}</span>;
}

/** A small fact chip with an icon (the "NSE", "Options", "Expiry: 28 Nov" row). */
export function Chip({ icon, children, tone = "neutral" }: { icon?: string; children: ReactNode; tone?: "neutral" | "info" }) {
  return <span className={`rchip ${tone}`}>{icon ? <Icon name={icon} /> : null}{children}</span>;
}

type TabItem<T extends string> = { id: T; label: string; count?: number | null; tone?: Tone; icon?: string };
/**
 * STATUS TABS with counts (the reference's "All Signals 12 · Pending 3 · Approved 5 · Rejected 2 · Archived"). Toggle buttons (aria-pressed) in a named group; the count is part of the
 * button's name ("Pending, 3"). A count the server did not give is left out, never shown as 0.
 */
export function FilterTabs<T extends string>({ label, items, value, onChange }: { label: string; items: ReadonlyArray<TabItem<T>>; value: T; onChange: (v: T) => void }) {
  return (
    <div className="rtabs" role="group" aria-label={label}>
      {items.map((t) => (
        <button key={t.id} type="button" className={`rtab ${t.tone ?? "neutral"}`} aria-pressed={t.id === value} onClick={() => onChange(t.id)}>
          {t.icon ? <Icon name={t.icon} /> : null}<span>{t.label}</span>{typeof t.count === "number" ? <span className="rtab-n"><span className="sr"> </span>{t.count}</span> : null}
        </button>
      ))}
    </div>
  );
}
/** The same tabs when each view is its own URL (a link with aria-current). */
export function FilterLinks({ label, items }: { label: string; items: ReadonlyArray<{ href: string; label: string; count?: number | null; tone?: Tone; icon?: string; current: boolean }> }) {
  return (
    <nav className="rtabs" aria-label={label}>
      {items.map((t) => <Link key={t.href} href={t.href} scroll={false} className={`rtab ${t.tone ?? "neutral"}`} aria-current={t.current ? "page" : undefined}>{t.icon ? <Icon name={t.icon} /> : null}<span>{t.label}</span>{typeof t.count === "number" ? <span className="rtab-n"><span className="sr"> </span>{t.count}</span> : null}</Link>)}
    </nav>
  );
}

/**
 * SEARCH within the screen ("Search signals…"). Narrows what is already loaded unless the screen says otherwise. "/" focuses it from anywhere on the page (⌘K stays the global screen
 * search in the top bar, so the two never compete).
 */
export function SearchBox({ id, label, value, onChange, placeholder, maxLength = 60 }: { id: string; label: string; value: string; onChange: (v: string) => void; placeholder?: string; maxLength?: number }) {
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null, typing = !!t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT" || t.isContentEditable);
      if (e.key === "/" && !typing && !e.metaKey && !e.ctrlKey && !e.altKey) { e.preventDefault(); ref.current?.focus(); }
    };
    window.addEventListener("keydown", on); return () => window.removeEventListener("keydown", on);
  }, []);
  return (
    <div className="rsearch">
      <label htmlFor={id} className="sr">{label}</label>
      <Icon name="search" />
      <input ref={ref} id={id} type="search" className="rsearch-i" value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder ?? label} autoComplete="off" maxLength={maxLength} />
      <kbd aria-hidden="true">/</kbd>
    </div>
  );
}

/** A compact sort or view select at the end of the filter row ("Newest"). */
export function SortSelect<T extends string>({ id, label, value, options, onChange }: { id: string; label: string; value: T; options: ReadonlyArray<readonly [T, string]>; onChange: (v: T) => void }) {
  return <div className="rsort"><label htmlFor={id} className="sr">{label}</label><select id={id} className="rsort-s" value={value} onChange={(e) => onChange(e.target.value as T)}>{options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></div>;
}

/** The filter row: tabs on the left, search / filter / sort on the right; wraps on narrow screens. */
export function RefToolbar({ tabs, children, label = "Filters" }: { tabs?: ReactNode; children?: ReactNode; label?: string }) {
  return <div className="rtool" role="region" aria-label={label}>{tabs ? <div className="rtool-l">{tabs}</div> : null}{children ? <div className="rtool-r">{children}</div> : null}</div>;
}

/**
 * A NUMBERED SECTION of a review panel or a screen ("[02] Entry, Target & Stop Loss"): a line icon, the index and the title, then dense content. The index is aria-hidden, so the section's
 * accessible name is its title alone (tests and screen readers find "Entry, Target & Stop Loss", not "[02] …").
 */
export function RSection({ n, icon, title, id, aside, children, as = "h2", className = "", testId, folded = false }: { n: number; icon: string; title: string; id?: string; aside?: ReactNode; children: ReactNode; as?: "h2" | "h3"; className?: string; testId?: string; folded?: boolean }) {
  const auto = useId(), hid = id ?? `rs${auto.replace(/:/g, "")}`, H = as, idx = n < 10 ? `0${n}` : String(n);
  // folded: secondary material (what is not available, technical notes) stays on the page, closed until asked for
  if (folded) return (
    <section className={`rsec fold ${className}`.trim()} aria-labelledby={hid} data-testid={testId}>
      <details><summary className="rsec-h"><span className="rsec-i" aria-hidden="true"><Icon name={icon} /></span><H id={hid} className="rsec-t"><span className="rsec-n" aria-hidden="true">[{idx}] </span>{title}</H>{aside ? <span className="rsec-a">{aside}</span> : null}</summary>
        <div className="rsec-b">{children}</div></details>
    </section>
  );
  return (
    <section className={`rsec ${className}`.trim()} aria-labelledby={hid} data-testid={testId}>
      <header className="rsec-h"><span className="rsec-i" aria-hidden="true"><Icon name={icon} /></span><H id={hid} className="rsec-t"><span className="rsec-n" aria-hidden="true">[{idx}] </span>{title}</H>{aside ? <div className="rsec-a">{aside}</div> : null}</header>
      <div className="rsec-b">{children}</div>
    </section>
  );
}

/** KEY : VALUE pairs in one or two columns (the reference's "Exchange : NSE"). A missing value is passed in words by the caller. */
export function KV2({ label, items, cols = 2 }: { label?: string; items: ReadonlyArray<readonly [string, ReactNode]>; cols?: 1 | 2 | 3 }) {
  return <dl className={`kv2 c${cols}`} aria-label={label}>{items.map(([k, v]) => <div key={k} className="kv2-r"><dt>{k}</dt><dd>{v}</dd></div>)}</dl>;
}

/** A tinted note strip under a section ("All checks passed — eligible for approval"). */
export function Note({ tone, children, testId, icon }: { tone: Tone; children: ReactNode; testId?: string; icon?: string }) {
  return <p className={`rnote ${tone}`} data-testid={testId}><Icon name={icon ?? TONE_ICON[tone]} /><span>{children}</span></p>;
}

/**
 * THE REVIEW PANEL (right half of the reference): brand + kind in the header ("TWINS | Signal Review"), the record's status pill, its title, numbered sections and the decision row.
 * It is a labelled region; on wide screens it stays in view beside the list and scrolls on its own.
 */
export function ReviewPanel({ kind, label, status, title, titleTag, meta, onBack, backLabel = "Back to the list", children, footer, id, testId }: {
  kind: string; label: string; status?: ReactNode; title: ReactNode; titleTag?: ReactNode; meta?: ReactNode; onBack?: () => void; backLabel?: string; children: ReactNode; footer?: ReactNode; id?: string; testId?: string;
}) {
  return (
    <section className="rpanel" aria-label={label} id={id} data-testid={testId} tabIndex={-1}>
      <header className="rpanel-h">
        {onBack ? <button type="button" className="rback" onClick={onBack} aria-label={backLabel}><Icon name="back" /></button> : null}
        <span className="rbrand" aria-hidden="true"><Logo size={18} /><b>TWINS</b><i>|</i></span><span className="rkind">{kind}</span>
        {status ? <span className="rpanel-s">{status}</span> : null}
      </header>
      <div className="rpanel-t"><p className="rtitle m-0">{title}{titleTag ? <span className="rtag">{titleTag}</span> : null}</p>{meta ? <div className="rmeta">{meta}</div> : null}</div>
      <div className="rpanel-b">{children}</div>
      {footer ? <footer className="rpanel-f">{footer}</footer> : null}
    </section>
  );
}

/**
 * A RECORD CARD (left half of the reference): brand + kind + status, the title with its tag, fact chips, a visual (real data only), a figures row and the actions. Selectable cards in a
 * list are separate: see RowList.
 */
export function RecordCard({ kind, status, title, tag, tagTone = "ok", chips, visual, figures, actions, testId, label }: {
  kind: string; label: string; status?: ReactNode; title: ReactNode; tag?: ReactNode; tagTone?: "ok" | "bad" | "info" | "neutral"; chips?: ReactNode; visual?: ReactNode; figures?: ReactNode; actions?: ReactNode; testId?: string;
}) {
  return (
    <article className="rcard" aria-label={label} data-testid={testId}>
      <header className="rcard-h"><span className="rbrand" aria-hidden="true"><Logo size={20} /><b>TWINS</b><i>|</i></span><span className="rkind">{kind}</span>{status ? <span className="rpanel-s">{status}</span> : null}</header>
      <p className="rcard-t m-0">{title}{tag ? <span className={`rtag ${tagTone}`}>{tag}</span> : null}</p>
      {chips ? <div className="rchips">{chips}</div> : null}
      {visual ? <div className="rvisual">{visual}</div> : null}
      {figures ? <div className="rfigs">{figures}</div> : null}
      {actions ? <div className="racts">{actions}</div> : null}
    </article>
  );
}

/** The figures row of a record card: label over value, divided by thin rules ("Direction · Strike · Confidence · Risk : Reward"). */
export function Figures({ label, items }: { label: string; items: ReadonlyArray<{ label: string; value: ReactNode; tone?: "default" | "pos" | "neg" | "warn" | "muted"; testId?: string; bar?: string | null }> }) {
  return (
    <div className="rfig-row" role="group" aria-label={label}>
      {items.map((f) => <div key={f.label} className={`rfig ${f.tone ?? "default"}`} role="group" aria-label={f.label} data-testid={f.testId}><span className="rfig-l">{f.label}</span><span className="rfig-v">{f.value}</span>{f.bar ? <span className="rbar" aria-hidden="true"><span style={{ width: f.bar }} /></span> : null}</div>)}
    </div>
  );
}

/** PAGER ("‹ 3 / 12 ›" and dots): moves through a list one record at a time. The dots are decorative; the count is read out. */
export function Pager({ label, index, total, onPrev, onNext }: { label: string; index: number; total: number; onPrev: () => void; onNext: () => void }) {
  const dots = total > 1 ? Array.from({ length: total < 7 ? total : 7 }, (_, i) => i) : [];
  const at = total <= 7 ? index : index < 3 ? index : index > total - 4 ? 6 - (total - 1 - index) : 3;
  return (
    <nav className="rpager" aria-label={label}>
      <button type="button" className="rround" onClick={onPrev} disabled={index <= 0} aria-label="Previous"><Icon name="prev" /></button>
      <span className="rpager-n" aria-live="polite"><b>{total ? index + 1 : 0}</b> / {total}</span>
      <button type="button" className="rround" onClick={onNext} disabled={index >= total - 1} aria-label="Next"><Icon name="next" /></button>
      {dots.length ? <span className="rdots" aria-hidden="true">{dots.map((d) => <i key={d} className={d === at ? "on" : undefined} />)}</span> : null}
    </nav>
  );
}

/**
 * MASTER–DETAIL: the list on the left and the review panel on the right (sticky, own scroll) on wide screens; one column below 1100 px with the list first. `detailId` lets a screen
 * bring the panel into view after a selection on a narrow screen (revealDetail).
 */
export function MasterDetail({ list, detail, listLabel, detailId, wide = false, even = false }: { list: ReactNode; detail: ReactNode; listLabel: string; detailId: string; wide?: boolean; even?: boolean }) {
  return (
    <div className={`mdl ${wide ? "wide" : ""} ${even ? "even" : ""}`.replace(/\s+/g, " ").trim()}>
      <div className="mdl-l" role="region" aria-label={listLabel}>{list}</div>
      <div className="mdl-r" id={detailId}>{detail}</div>
    </div>
  );
}
/** After choosing a record on a narrow screen, scroll its panel into view (on wide screens it is already beside the list). */
export function revealDetail(detailId: string): void {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function" || !window.matchMedia("(max-width: 1100px)").matches) return;
  const el = document.getElementById(detailId); el?.scrollIntoView({ block: "start", behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
}

/**
 * SELECTABLE ROWS (the list half of a master–detail screen): each row is a button that selects its record (aria-pressed), with a title, one meta line and an end slot (status, figure).
 * A row can also carry a plain link (open the full page) outside the button.
 */
export function RowList<T>({ label, rows, rowKey, selected, onSelect, title, meta, end, link, empty, testId }: {
  label: string; rows: readonly T[]; rowKey: (r: T) => string; selected: string | null; onSelect: (key: string) => void; title: (r: T) => ReactNode; meta?: (r: T) => ReactNode; end?: (r: T) => ReactNode; link?: (r: T) => ReactNode; empty?: ReactNode; testId?: string;
}) {
  if (rows.length === 0) return <div className="rempty" role="status">{empty ?? "Nothing to show."}</div>;
  return (
    <ul className="rlist" aria-label={label} data-testid={testId}>
      {rows.map((r) => { const k = rowKey(r), on = k === selected; return (
        <li key={k} className={on ? "on" : undefined}>
          <button type="button" className="rrow" aria-pressed={on} onClick={() => onSelect(k)}>
            <span className="rrow-m"><span className="rrow-t">{title(r)}</span>{meta ? <span className="rrow-s">{meta(r)}</span> : null}</span>
            {end ? <span className="rrow-e">{end(r)}</span> : null}
          </button>
          {link ? <span className="rrow-k">{link(r)}</span> : null}
        </li>); })}
    </ul>
  );
}

/** A comparison table (the reference's "Original Telegram | TWINS Calculated"): one highlighted column. */
export function CompareTable({ caption, columns, rows, highlight }: { caption: string; columns: readonly string[]; rows: ReadonlyArray<readonly [string, ...ReactNode[]]>; highlight?: number }) {
  return (
    <div className="rcmp-w"><table className="rcmp"><caption className="sr">{caption}</caption>
      <thead><tr>{columns.map((c, i) => <th key={c} scope="col" className={i === highlight ? "hl" : undefined}>{c}</th>)}</tr></thead>
      <tbody>{rows.map(([k, ...vals]) => <tr key={k}><th scope="row">{k}</th>{vals.map((v, i) => <td key={i} className={i + 1 === highlight ? "hl" : undefined}>{v}</td>)}</tr>)}</tbody>
    </table></div>
  );
}

/** The decision row ("Reject · More Info · Approve"): left to right, the cautious action first and the primary last. */
export function ActionRow({ children, label = "Actions" }: { children: ReactNode; label?: string }) {
  return <div className="ractrow" role="group" aria-label={label}>{children}</div>;
}

/**
 * REFERENCE SPLIT: the main content on the left and a side REVIEW PANEL on the right ("TWINS | <kind>" header, sticky, own scroll), one column below 1100 px with the main content first.
 * Used where a screen's side column holds the forms, gates or policy that govern its list (Quant tools, administrator governance screens).
 */
export function RefSplit({ children, side, sideLabel, sideKind, sideStatus, wide = false, sideId }: { children: ReactNode; side: ReactNode; sideLabel: string; sideKind?: string; sideStatus?: ReactNode; wide?: boolean; sideId?: string }) {
  return (
    <div className={`mdl ${wide ? "wide" : ""}`.trim()}>
      <div className="mdl-l">{children}</div>
      <div className="mdl-r" id={sideId}>
        <aside className="rpanel rside" aria-label={sideLabel}>
          <header className="rpanel-h"><span className="rbrand" aria-hidden="true"><Logo size={18} /><b>TWINS</b><i>|</i></span><span className="rkind">{sideKind ?? sideLabel}</span>{sideStatus ? <span className="rpanel-s">{sideStatus}</span> : null}</header>
          <div className="rpanel-b">{side}</div>
        </aside>
      </div>
    </div>
  );
}
