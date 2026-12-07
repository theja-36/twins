"use client";
/**
 * ADMIN · the report-page kit (T2 rebuild, 5 Dec 2026). Every administrator page is a back-office report in one shape, top to bottom:
 *   ConsolePage  — a plain title, one purpose line in plain words, the page's status and actions on the right;
 *   AreaTabs     — the area's sub-navigation as a tab strip of addresses (each section is its own page; only the sections the role may open are offered);
 *   Summary/Fig  — the key figures as one summary band: a big number over a small label, divided by hairlines. A missing figure reads "—" with its reason, never a placeholder;
 *   FilterBar    — the filters above a report table (segment chips, search) with the row count on the right;
 *   Report       — a titled report table block.
 * Styling lives in src/design/console.css (scoped under .cs). Built on the shared primitives from src/design/ui.tsx; display only, no data is read here.
 */
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { useId, type ReactNode } from "react";
import type { Role } from "@twins/api-contracts";
import { cx, type Tone } from "@/design/ui";
import { HeaderArt } from "@/design/pageArt";
import { mayOpen } from "../shared/parts";

/** The page root: every admin report page and detail page sits in it. */
export const ConsoleRoot = ({ children, path }: { children: ReactNode; path?: string }) => <div className="page cs" data-path={path}>{children}</div>;
export const BackLink = ({ href, label }: { href: string; label: string }) => <Link className="cs-back" href={href}><ArrowLeft aria-hidden />{label}</Link>;

/**
 * The title block of a report: an optional small line above, the title, the purpose line, then status (meta) and actions on the right. `art` is the header's illustration
 * (decoration only, laid over the free right-hand part of the text column; it takes no space). Left out, the page's own illustration is looked up by its address
 * (design/pageArt.tsx); null shows none.
 */
export function ReportHead({ title, purpose, eyebrow, meta, actions, art }: { title: ReactNode; purpose?: ReactNode; eyebrow?: ReactNode; meta?: ReactNode; actions?: ReactNode; art?: ReactNode }) {
  return (
    <header className="cs-head">
      <div className="cs-head-main art-host">
        {eyebrow && <div className="cs-eyebrow">{eyebrow}</div>}
        <h1 className="cs-title">{title}</h1>
        {purpose && <p className="cs-purpose">{purpose}</p>}
        {art === undefined ? <HeaderArt /> : art}
      </div>
      {(meta || actions) && <div className="cs-head-side">{meta}{actions}</div>}
    </header>
  );
}

/** One report page: back link (optional), the title block, the area's tab strip, then the content. */
export function ConsolePage({ title, purpose, eyebrow, meta, actions, back, tabs, path, children }: { title: ReactNode; purpose?: ReactNode; eyebrow?: ReactNode; meta?: ReactNode; actions?: ReactNode; back?: { href: string; label: string }; tabs?: ReactNode; path?: string; children: ReactNode }) {
  return (
    <ConsoleRoot path={path}>
      {back && <BackLink href={back.href} label={back.label} />}
      <div className="cs-top" data-tabs={tabs ? "" : undefined}>
        <ReportHead title={title} purpose={purpose} eyebrow={eyebrow} meta={meta} actions={actions} />
        {tabs}
      </div>
      {children}
    </ConsoleRoot>
  );
}

export interface AreaTab { href: string; label: string; count?: number | null; testId?: string; tone?: Tone }
/** The area's sub-navigation: a strip of links, the current one marked. With `role`, only the sections that role may open are shown (by the address's path). */
export function AreaTabs({ label, role, current, items }: { label: string; role?: Role; current: string; items: AreaTab[] }) {
  const shown = role ? items.filter((i) => mayOpen(role, i.href.split(/[?#]/)[0] ?? i.href)) : items;
  if (shown.length < 2) return null;
  return (
    <nav className="cs-tabs" aria-label={label}>
      <ul>{shown.map((i) => (
        <li key={i.href}>
          <Link href={i.href} aria-current={current === i.href ? "page" : undefined} data-testid={i.testId}>
            {i.tone && <span className="dot" data-tone={i.tone} aria-hidden />}{i.label}{i.count !== undefined && i.count !== null && <span className="cs-n">{i.count}</span>}
          </Link>
        </li>
      ))}</ul>
    </nav>
  );
}

/** The summary band at the top of a report: key figures side by side. */
export const Summary = ({ label, children }: { label: string; children: ReactNode }) => <div className="cs-sum" role="list" aria-label={label}>{children}</div>;
/** One key figure: a big number over its small label. `href` opens the page that explains it. A missing value reads "—" and says why. `icon` is accepted for compatibility and not drawn. */
export function Fig({ label, value, sub, missing = "Could not be read", tone, href, testId, source }: { label: string; value: string | null | undefined; sub?: ReactNode; missing?: string; icon?: ReactNode; tone?: Tone; href?: string; testId?: string; source?: string }) {
  const none = value === null || value === undefined || value === "";
  const body = <><span className="cs-fig-label">{label}</span><span className="cs-fig-value" data-missing={none ? "" : undefined}>{none ? "—" : value}</span>{(none ? missing : sub) && <span className="cs-fig-sub">{none ? missing : sub}</span>}</>;
  return <div role="listitem" className="cs-sum-item" title={source ? `Source: ${source}` : undefined}>{href ? <Link className="cs-fig" href={href} data-tone={tone} data-testid={testId}>{body}</Link> : <div className="cs-fig" data-tone={tone} data-testid={testId}>{body}</div>}</div>;
}

/** Filters above a report table, with the row count (or any note) on the right. */
export function FilterBar({ label = "Filters", children, meta }: { label?: string; children: ReactNode; meta?: ReactNode }) {
  return <div className="cs-filter" role="group" aria-label={label}><div className="cs-filter-main">{children}</div>{meta && <div className="cs-filter-meta">{meta}</div>}</div>;
}
/** "12 rows" for a report's filter bar. */
export const Rows = ({ n, of }: { n: number | null; of?: string }) => <span className="cs-rows">{n === null ? "Rows not read" : `${n} ${n === 1 ? "row" : "rows"}${of ? ` ${of}` : ""}`}</span>;

/** A titled report block (a table, a list): title and note on the left, figures or controls on the right, then the content edge to edge. */
export function Report({ title, note, aside, children, testId, id, className }: { title: ReactNode; note?: ReactNode; aside?: ReactNode; children: ReactNode; testId?: string; id?: string; className?: string }) {
  const hid = useId();
  return (
    <section className={cx("cs-report", className)} aria-labelledby={hid} data-testid={testId} id={id}>
      <div className="cs-report-head"><div><h2 id={hid}>{title}</h2>{note && <p>{note}</p>}</div>{aside && <div className="cs-report-aside">{aside}</div>}</div>
      <div className="cs-report-body">{children}</div>
    </section>
  );
}

/** A one-line status strip under the title (the page's verdict in plain words), coloured by its tone at the edge only. */
export const StatusLine = ({ tone, children, aside }: { tone?: Tone; children: ReactNode; aside?: ReactNode }) => (
  <div className="cs-status" data-tone={tone}><div className="cs-status-text">{children}</div>{aside && <div className="cs-status-aside">{aside}</div>}</div>
);
