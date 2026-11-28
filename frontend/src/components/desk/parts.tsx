"use client";
/**
 * Shared presentation pieces for the Stage 09.3A trader screens. Everything here DISPLAYS what the backend returned: no score, ratio, size, eligibility or money is calculated,
 * and a value the backend did not supply is shown as "not provided", never defaulted.
 */
import Link from "next/link";
import type { ReactNode } from "react";
import type { CandidateView } from "@twins/api-contracts";
import { formatDecimal, formatIst } from "@/lib/format";
import { ProvenanceBadge } from "@/ui/badges";
import { SectionPanel } from "@/ui/primitives";

export const SOURCE_LABEL: Record<string, string> = { TELEGRAM: "Telegram-originated", INDEPENDENT: "Independently discovered", ADMIN_IDEA: "Administrator's idea" };
/** The three origins (Phase 7 step 9) are distinguished by TEXT, never by colour alone. */
export function SourceBadge({ source }: { source: string }) {
  return <span className={`badge ${source === "TELEGRAM" ? "b-ord" : source === "ADMIN_IDEA" ? "b-pos" : "b-dec"}`} title={source === "TELEGRAM" ? "Parsed from a Telegram channel message" : source === "ADMIN_IDEA" ? "An administrator's own idea, put through the same rules and research" : "Found by the independent opportunity engine"}>{SOURCE_LABEL[source] ?? `UNKNOWN (${source})`}</span>;
}
export const label = (v: string): string => v.replaceAll("_", " ");
/** A candidate's LIFECYCLE state (a different domain from decision states, so a neutral badge). */
export function CandidateStateBadge({ state }: { state: string }) { return <span className="badge b-neutral">{label(state)}</span>; }
/** Where the scan's inputs came from. FIXTURE is a caution-amber provenance tag; LIVE is never shown as live (see ProvenanceBadge). */
export function DataSourceBadge({ dataSource }: { dataSource: string }) { return dataSource === "HISTORICAL" ? <span className="badge b-neutral" title="Built on historical data">HISTORICAL</span> : <ProvenanceBadge kind={dataSource} />; }
/** When this panel's data was loaded: the time only, the full date and zone on hover. */
export function LoadedAt({ updatedAt }: { updatedAt: number }) { if (updatedAt <= 0) return null; const full = formatIst(new Date(updatedAt).toISOString()); return <span className="xs muted" title={`Loaded ${full}`}>Updated {full.replace(/^.*, /, "").replace(" IST", "")}</span>; }
export const num = (v: number | null | undefined): string => (v === null || v === undefined ? "not provided" : formatDecimal(v));

export function instrumentLabel(c: Pick<CandidateView, "underlying" | "strike" | "optionType" | "expiry">): string {
  const opt = c.strike !== null || c.optionType ? ` ${c.strike !== null ? formatDecimal(c.strike) : ""}${c.optionType ? ` ${c.optionType}` : ""}`.trimEnd() : "";
  return `${c.underlying}${opt}${c.expiry ? ` · exp ${c.expiry}` : ""}`;
}
/** The entry as recorded: its kind plus the band, exactly as supplied. */
export function entryText(c: Pick<CandidateView, "entryKind" | "entryLow" | "entryHigh">): string {
  const { entryLow: lo, entryHigh: hi } = c;
  if (lo === null && hi === null) return c.entryKind;
  if (lo !== null && hi !== null && lo !== hi) return `${c.entryKind} ${formatDecimal(lo)}–${formatDecimal(hi)}`;
  return `${c.entryKind} ${formatDecimal(lo ?? hi)}`;
}
export const targetsText = (t: readonly number[]): string => (t.length ? t.map((x) => formatDecimal(x)).join(" · ") : "not provided");
export function CandidateLink({ c }: { c: Pick<CandidateView, "id" | "underlying" | "strike" | "optionType" | "expiry"> }) { return <Link href={`/opportunities/${c.id}`}><b>{instrumentLabel(c)}</b></Link>; }

/** One recorded evidence item: its kind and its fields as plain text. Inner shapes are not contract-guaranteed, so nothing is interpreted. */
function EvidenceItem({ item }: { item: unknown }) {
  if (typeof item !== "object" || item === null || Array.isArray(item)) return <li><code>{String(JSON.stringify(item)).slice(0, 300)}</code></li>;
  const o = item as Record<string, unknown>, kind = typeof o["kind"] === "string" ? o["kind"] : "evidence", rest = Object.entries(o).filter(([k]) => k !== "kind").slice(0, 30);
  return (
    <li className="mb-3">
      <b>{label(kind)}</b>
      {rest.length === 0 ? <p className="small muted m-0 mt-1">No fields recorded.</p> : (
        <dl className="kv mt-1.5">
          {rest.map(([k, v]) => (<div key={k} className="contents"><dt>{label(k)}</dt><dd>{typeof v === "string" || typeof v === "number" || typeof v === "boolean" ? <span className="num">{String(v)}</span> : v === null ? <span className="muted">not provided</span> : <code>{JSON.stringify(v).slice(0, 300)}</code>}</dd></div>))}
        </dl>
      )}
    </li>
  );
}
export const kindOf = (e: unknown): string => (typeof e === "object" && e !== null && typeof (e as { kind?: unknown }).kind === "string" ? (e as { kind: string }).kind : "");
export function EvidenceList({ items }: { items: readonly unknown[] }) { return <ul className="plain">{items.slice(0, 50).map((e, i) => <EvidenceItem key={i} item={e} />)}</ul>; }
/** The section container of every screen (one implementation: ui/primitives SectionPanel). */
export function Section({ id, title, aside, children, folded }: { id: string; title: string; aside?: ReactNode; children: ReactNode; folded?: boolean }) { return <SectionPanel id={id} title={title} aside={aside} folded={folded}>{children}</SectionPanel>; }
