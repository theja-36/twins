"use client";
/** ADMIN · Opportunities: small presentation helpers local to this area. They display what the backend returned; nothing is calculated. */
import type { ReactNode } from "react";
import { feedDeniedNote } from "@/lib/marketFeed";
import { SOURCE_LABEL, label } from "@/components/desk/parts";
import { Async, Badge, Unavailable, type Tone } from "@/ds/components";

export const iso = (ms: number): string | null => (ms > 0 ? new Date(ms).toISOString() : null);

/** The three origins are distinguished by text, never by colour alone. */
export function SourceTag({ source }: { source: string }) {
  return <Badge tone={source === "ADMIN_IDEA" ? "info" : "off"}>{SOURCE_LABEL[source] ?? `Unknown (${source})`}</Badge>;
}
/** Where the scan's inputs came from. FIXTURE is test data; LIVE is never claimed as verified. */
export function DataTag({ dataSource }: { dataSource: string }) {
  if (dataSource === "FIXTURE") return <Badge tone="warn">Test data (fixture)</Badge>;
  if (dataSource === "LIVE") return <Badge tone="off">Live · not verified</Badge>;
  if (dataSource === "HISTORICAL") return <Badge tone="off">Historical</Badge>;
  if (dataSource === "UNAVAILABLE") return <Badge tone="off">Not available</Badge>;
  return <Badge tone="off">{label(dataSource)}</Badge>;
}
export function SideTag({ side }: { side: string }) { return <Badge tone={side === "BUY" ? "ok" : "bad"}>{side === "BUY" ? "Buy" : "Sell"}</Badge>; }
const STATE_TONE: Record<string, Tone> = { READY_FOR_DECISION: "ok", IN_RESEARCH: "info", NEW: "info" };
/** A candidate's LIFECYCLE state (not a decision state). */
export function StateTag({ state }: { state: string }) { return <Badge tone={STATE_TONE[state] ?? "off"}>{label(state).toLowerCase()}</Badge>; }

/** `Async`, plus the market-feed licence refusal explained in words (the classic screens' feedDeniedNote) instead of a generic permission message. */
export function FeedAsync<T>({ q, empty, isEmpty, children }: { q: { isLoading: boolean; error: unknown; data: T | undefined; refetch?: () => unknown }; empty?: ReactNode; isEmpty?: (d: T) => boolean; children: (d: T) => ReactNode }) {
  const denied = feedDeniedNote(q.error);
  if (denied) return <Unavailable title="Not available to this account" reason={denied} />;
  return <Async q={q} empty={empty} isEmpty={isEmpty}>{children}</Async>;
}
