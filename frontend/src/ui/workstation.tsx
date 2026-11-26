/**
 * Workstation compositions (design system v4). Screens are composed from these instead of a stack of identical panels:
 *   KeyFigures  — one ruled strip of key figures (the Stat component inside), instead of a wall of cards;
 *   Split       — the main analysis on the left and a context rail on the right (stacks on narrow screens);
 *   StepTrack   — where a record stands in the TWINS lifecycle (research → verdict → human approval → paper order → position → outcome);
 *   Meter       — a used amount against its limit, both exactly as the backend sent them;
 *   Facts       — label-over-value facts in a responsive grid, for wide areas (the ruled `kv` ledger stays for narrow rails);
 *   CheckGroup  — counted lists of evidence (supporting, contradictory, missing, restrictions) as one scannable block.
 * Nothing here computes a figure that is shown: a meter's drawing is scaled by the stylesheet from two backend values, and its text is the values as supplied.
 */
import type { CSSProperties, ReactNode } from "react";

export function KeyFigures({ label, children, className = "" }: { label: string; children: ReactNode; className?: string }) {
  return <div className={`kpis ${className}`.trim()} role="group" aria-label={label}>{children}</div>;
}

/** Main content and a context rail. `side` is rendered after the main column in the document (and on phones); `sideFirst` moves it above on phones when it holds the primary action. */
export function Split({ children, side, sideLabel, sideFirst = false, wideSide = false }: { children: ReactNode; side: ReactNode; sideLabel: string; sideFirst?: boolean; wideSide?: boolean }) {
  return (
    <div className={`split ${wideSide ? "wide-side" : ""} ${sideFirst ? "side-first" : ""}`.replace(/\s+/g, " ").trim()}>
      <div className="split-main">{children}</div>
      <aside className="split-side" aria-label={sideLabel}>{side}</aside>
    </div>
  );
}

export type StepState = "done" | "current" | "todo" | "stopped" | "na";
const STEP_WORD: Record<StepState, string> = { done: "done", current: "current step", todo: "not reached", stopped: "stopped here", na: "not available" };
/** A record's place in a fixed sequence. The states are mapped from the backend's own workflow state by the caller; this draws them, with the state in words for assistive technology. */
export function StepTrack({ label, steps }: { label: string; steps: ReadonlyArray<{ name: string; state: StepState; note?: ReactNode }> }) {
  return (
    <ol className="steps" aria-label={label}>
      {steps.map((s) => (
        <li key={s.name} className={`st-${s.state}`} aria-current={s.state === "current" ? "step" : undefined}>
          <span className="st-dot" aria-hidden="true" />
          <span className="st-name">{s.name}<span className="sr"> — {STEP_WORD[s.state]}</span></span>
          {s.note !== undefined && <span className="st-note">{s.note}</span>}
        </li>
      ))}
    </ol>
  );
}

const num = (v: string | number | null | undefined): number | null => { if (v === null || v === undefined) return null; const n = typeof v === "number" ? v : Number(v); return Number.isFinite(n) ? n : null; };
/**
 * A used amount against its limit. Both texts are shown exactly as supplied; the bar is drawn only when both are numbers and the limit is above zero. An amount above its limit
 * is drawn full, marked "over limit" in words and in the alert colour: an exceeded limit is never hidden.
 */
export function Meter({ label, used, limit, usedText, limitText, note }: { label: string; used: string | number | null; limit: string | number | null; usedText: ReactNode; limitText: ReactNode; note?: ReactNode }) {
  const u = num(used), l = num(limit), drawable = u !== null && l !== null && l > 0, over = drawable && (u as number) > (l as number);
  return (
    <div className={`lmeter ${over ? "over" : ""}`.trim()} role="group" aria-label={label}>
      <div className="m-row"><span className="m-lbl">{label}</span><span className="m-val">{usedText} <span className="m-of">of</span> {limitText}{over && <b className="m-over"> · over limit</b>}</span></div>
      {drawable ? <div className="m-bar" aria-hidden="true"><i style={{ "--u": u, "--l": l } as unknown as CSSProperties} /></div> : <div className="m-bar na" aria-hidden="true" />}
      {note && <div className="m-note">{note}</div>}
    </div>
  );
}

/** Facts for wide areas: each label sits above its value, and the pairs flow into as many columns as fit. */
export function Facts({ items, label, className = "" }: { items: ReadonlyArray<readonly [ReactNode, ReactNode]>; label?: string; className?: string }) {
  return <dl className={`facts ${className}`.trim()} aria-label={label}>{items.map(([k, v], i) => <div key={i}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>;
}

/** Evidence groups side by side, each with its count in its heading. A group with nothing recorded says so; the "missing" group is never folded away. */
export function CheckGroup({ groups }: { groups: ReadonlyArray<{ title: string; tone: "for" | "against" | "missing" | "limit"; items: readonly string[]; none: string }> }) {
  return (
    <div className="checks">
      {groups.map((g) => (
        <section key={g.title} className={`chk chk-${g.tone}`} aria-label={`${g.title}: ${g.items.length}`}>
          <h3 className="small"><span className="chk-ic" aria-hidden="true" />{g.title}<span className="chk-n">{g.items.length}</span></h3>
          {g.items.length ? <ul className="small bullets">{g.items.map((t, i) => <li key={i}>{t}</li>)}</ul> : <p className="small muted m-0">{g.none}</p>}
        </section>
      ))}
    </div>
  );
}

export interface TimelineItem { key: string; time: ReactNode; title: ReactNode; meta?: ReactNode; tone?: "neutral" | "accent" | "warn" | "alert" }
/** A chronological list grouped by day: each group has its day as a heading, each entry its time, a title and its facts. Order is the caller's (as the backend sent it). */
export function Timeline({ label, groups }: { label: string; groups: ReadonlyArray<{ day: string; items: readonly TimelineItem[] }> }) {
  return (
    <div className="tline" role="group" aria-label={label}>
      {groups.map((g) => (
        <section key={g.day} className="tl-group" aria-label={g.day}>
          <h3 className="tl-day">{g.day}</h3>
          <ol className="tl-list">{g.items.map((it) => <li key={it.key} className={`tl-${it.tone ?? "neutral"}`}><span className="tl-time">{it.time}</span><div className="tl-body"><div className="tl-title">{it.title}</div>{it.meta && <div className="tl-meta">{it.meta}</div>}</div></li>)}</ol>
        </section>
      ))}
    </div>
  );
}
/** Groups rows by the day part of their formatted time ("06 Jan, 10:00 IST" → "06 Jan"), keeping the order given. */
export function byDay<T>(rows: readonly T[], formatted: (r: T) => string): Array<{ day: string; rows: T[] }> {
  const out: Array<{ day: string; rows: T[] }> = [];
  for (const r of rows) { const f = formatted(r), day = f.includes(", ") ? f.slice(0, f.indexOf(", ")) : f; const last = out[out.length - 1]; if (last && last.day === day) last.rows.push(r); else out.push({ day, rows: [r] }); }
  return out;
}
export const timeOf = (formatted: string): string => (formatted.includes(", ") ? formatted.slice(formatted.indexOf(", ") + 2) : formatted);
