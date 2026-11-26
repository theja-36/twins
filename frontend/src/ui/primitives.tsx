import Link from "next/link";
import type { ButtonHTMLAttributes, InputHTMLAttributes, ReactNode } from "react";
import { WaveCorner } from "./art";
import { Artwork, type ArtName } from "./artLibrary";
import { CountUp } from "./motion";
import { Icon } from "./icons";

type BtnVariant = "default" | "primary" | "ghost" | "danger";
export function Button({ variant = "default", className = "", type = "button", ...p }: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: BtnVariant }) {
  return <button type={type} className={`btn ${variant === "default" ? "" : variant} ${className}`.trim()} {...p} />;
}
export function IconButton({ label, children, className = "", ...p }: ButtonHTMLAttributes<HTMLButtonElement> & { label: string }) {
  return <button type="button" className={`iconbtn ${className}`.trim()} aria-label={label} title={label} {...p}>{children}</button>;
}
/** A labelled input. The label is always real text bound to the control; the error is announced and linked with aria-describedby. */
export function Field({ id, label, hint, error, ...p }: InputHTMLAttributes<HTMLInputElement> & { id: string; label: string; hint?: string; error?: string | null }) {
  const desc = [hint ? `${id}-hint` : null, error ? `${id}-err` : null].filter(Boolean).join(" ") || undefined;
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <input id={id} className="input" aria-invalid={error ? true : undefined} aria-describedby={desc} {...p} />
      {hint && <div id={`${id}-hint`} className="xs muted">{hint}</div>}
      {error && <div id={`${id}-err`} className="xs t-alert" role="alert">{error}</div>}
    </div>
  );
}
export function Panel({ children, flat = false, className = "", ...p }: { children: ReactNode; flat?: boolean; className?: string } & React.HTMLAttributes<HTMLElement>) {
  return <section className={`panel ${flat ? "flat" : ""} ${className}`.trim()} {...p}>{children}</section>;
}
/** Splits plain text after its first full sentence (never at a semicolon or colon, which would leave a clause hanging) when the rest is long enough to be worth folding. */
function firstSentence(t: string): [string, string] | null {
  const m = /^(.{12,}?[.!?])\s+(\S.*)$/s.exec(t.trim());
  return m && m[1] !== undefined && m[2] !== undefined && m[2].split(/\s+/).length >= 6 ? [m[1], m[2]] : null;
}
/**
 * A standing note. Plain-text notes show their label and first sentence; the rest of the explanation is one click away under "More", so a page reads calmly while
 * nothing is removed. Notes with links or badges are shown whole.
 */
export function Banner({ tone = "warn", label, children }: { tone?: "warn" | "info"; label: string; children: ReactNode }) {
  return <div className={`banner ${tone === "info" ? "info" : ""}`} role="note"><b>{label}</b><span><Brief>{children}</Brief></span></div>;
}
/** Plain text cut to its first sentence, with the rest one click away under "More" (inline, so it can sit in a banner, a state or a line of text). Text shorter than `minWords`, and anything that is not plain text, is shown whole. */
export function Brief({ children, minWords = 0 }: { children: ReactNode; minWords?: number }) {
  const split = typeof children === "string" && children.split(/\s+/).length >= minWords ? firstSentence(children) : null;
  return split ? <><span>{split[0]}</span> <details className="more-inline"><summary>More</summary><span>{split[1]}</span></details></> : <>{children}</>;
}
/**
 * A long explanatory note, folded in place behind "More info": how to read a table, what a method does, why a value is absent. Critical warnings, missing evidence,
 * approval requirements and data lines are never wrapped in this. Spacing classes go on the switch, text classes on the note.
 */
export function Explain({ className = "small muted", summary = "More info", children }: { className?: string; summary?: string; children: ReactNode }) {
  const parts = className.split(/\s+/).filter(Boolean), space = parts.filter((c) => /^-?m[trblxy]?-/.test(c)).join(" "), text = parts.filter((c) => !/^-?m[trblxy]?-/.test(c)).join(" ");
  return <details className={`explain ${space}`.trim()}><summary>{summary}</summary><p className={`${text} m-0`.trim()}>{children}</p></details>;
}
/**
 * The page header (v6): an optional row of page tabs or links above, the title alone, one short subtitle line, then one quiet line with the status tags, the identifying facts and
 * "About this page"; the screen's actions on
 * the right and, on a few trading and learning screens, a faint drawing behind them. `eyebrow` (the workspace) is accepted for compatibility but not shown: the breadcrumb names it.
 * The page's longer purpose stays one click away ("About this page"), never a paragraph under the title.
 */
export function PageHead({ title, subtitle, links, status, facts, actions, art, children }: { eyebrow?: string; title: string; subtitle?: ReactNode; links?: ReactNode; status?: ReactNode; facts?: ReactNode; actions?: ReactNode; art?: ArtName | "candles" | "bullbear"; children?: ReactNode }) {
  return (
    <div className="pagehead">
      {links ? <p className="pagelinks">{links}</p> : null}
      {art ? <div className="ph-art" aria-hidden="true"><Artwork name={art === "candles" ? "trading-candles" : art === "bullbear" ? "trading-bull-bear" : art} /></div> : null}
      <div className="ph-id">
        <div className="ph-title"><h1 id="page-title">{title}</h1></div>
        {subtitle ? <p className="ph-sub">{subtitle}</p> : null}
        {status || facts || children ? <div className="ph-meta">{status ? <span className="ph-status">{status}</span> : null}{facts ? <div className="ph-facts">{facts}</div> : null}{children ? <details className="about" data-testid="page-about"><summary>About this page</summary><div className="about-body">{children}</div></details> : null}</div> : null}
      </div>
      {actions ? <div className="ph-actions">{actions}</div> : null}
    </div>
  );
}

/**
 * The one section container every screen uses: a panel labelled by its own heading, with an optional aside on the right of the header (a timestamp, a badge, an action).
 * The index chip beside the heading is drawn by the stylesheet from a counter, so no screen numbers its sections.
 */
export function SectionPanel({ id, title, aside, children, className = "", folded = false }: { id: string; title: string; aside?: ReactNode; children: ReactNode; className?: string; folded?: boolean }) {
  // `folded`: secondary information (what is not available, technical notes) stays on the page, closed until asked for
  if (folded) return <section className={`panel fold ${className}`.trim()} aria-labelledby={id}><details><summary><h2 id={id}>{title}</h2>{aside}</summary><div className="fold-body">{children}</div></details></section>;
  return <section className={`panel ${className}`.trim()} aria-labelledby={id}><div className="phead"><h2 id={id}>{title}</h2>{aside}</div>{children}</section>;
}
/**
 * A key figure: its label (with an optional line icon), the value exactly as supplied (or a plain "not available" text), one line of context and, in key-figure cards, a faint
 * wave in the corner whose tone names the card's subject (never its value). A whole-number count passed as a number rises to its value (CountUp); anything else is shown as given. Never computes anything.
 */
export function Stat({ label, value, sub, hot = false, missing = false, href, icon, tone }: { label: string; value: ReactNode; sub?: ReactNode; hot?: boolean; missing?: boolean; href?: string; icon?: string; tone?: "blue" | "green" | "grey" | "amber" }) {
  const body = <>{tone && <WaveCorner tone={tone} />}<span className="lbl">{icon && <Icon name={icon} />}{label}</span><span className={`val ${missing ? "na" : ""}`.trim()}>{typeof value === "number" ? <CountUp value={value} /> : value}</span>{sub && <span className="sub">{sub}</span>}</>;
  return href ? <Link className={`stat ${hot ? "hot" : ""}`.trim()} href={href}>{body}</Link> : <div className={`stat ${hot ? "hot" : ""}`.trim()} role="group" aria-label={label}>{body}</div>;
}
