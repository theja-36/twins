"use client";
/**
 * Helpers shared by the trader's Decisions and Opportunities areas (terminal). Presentation only: link gates use the registry's own checks, and the validity countdown only
 * describes the server's `validUntil` (the server decides expiry when the trader acts; nothing here blocks or allows an action by the clock).
 */
import { useEffect, useState } from "react";
import type { PublicUser } from "@twins/api-contracts";
import { canView, canViewDetail, findScreen } from "@/nav/registry";
import { formatIst } from "@/lib/format";
import { Badge, type Tone } from "@/ds/components";

type Role = PublicUser["role"];
/** A list screen the role may open (canView: never an admin-only or ADMIN-audience list for a trader). A hash or query is ignored for the check. */
export function mayOpen(role: Role, href: string): boolean { const s = findScreen(href.replace(/[?#].*$/, "")); return !!s && canView(role, s); }
/** A detail page under `base` (/decisions/[id], /research/[id], /opportunities/[id]): those pages are gated server-side with canViewDetail on their list screen, so the same check is used here. */
export function mayOpenDetail(role: Role, base: string): boolean { const s = findScreen(base); return !!s && canViewDetail(role, s); }

/** Workflow state in words and tone (the engine's outcome is a separate field and never an approval). */
export const STATE_TONE: Record<string, Tone> = { PENDING: "warn", APPROVED: "ok", REJECTED: "bad", EXPIRED: "off", SUPERSEDED: "off", CANCELLED: "off" };
export const HUMAN: Record<string, string> = { PENDING: "Waiting for you", APPROVED: "Approved by you", REJECTED: "Rejected by you", EXPIRED: "Expired undecided", SUPERSEDED: "Superseded", CANCELLED: "Cancelled" };
export const words = (v: string): string => v.replaceAll("_", " ");
export function StateBadge({ state }: { state: string }) { return <Badge tone={STATE_TONE[state] ?? "off"}>{words(state)}</Badge>; }
export function VerdictBadge({ outcome }: { outcome: string }) { return <span title="The engine's eligibility verdict, not an approval"><Badge>{words(outcome)}</Badge></span>; }

/** Whole minutes left until `until` by this device's clock; null when the timestamp cannot be read. Integer arithmetic only (no money, no risk: a display of time). */
export function minutesLeft(until: string, now: number): number | null {
  const t = Date.parse(until);
  if (Number.isNaN(t)) return null;
  return ((t - now) / 60_000) | 0;
}
export function leftText(min: number): string {
  if (min < 1) return "less than a minute left";
  if (min < 60) return `${min} min left`;
  const h = (min / 60) | 0, m = min - h * 60;
  if (h < 48) return `${h} h ${m} min left`;
  return `${(h / 24) | 0} d left`;
}
/** Live validity: the server's time, then how long is left by this device's clock, or "Validity passed" once it has gone by. The server still decides. */
export function Validity({ until, now: fixed }: { until: string; now?: number }) {
  const [now, setNow] = useState(() => fixed ?? Date.now());
  useEffect(() => { if (fixed !== undefined) return; const i = setInterval(() => setNow(Date.now()), 15_000); return () => clearInterval(i); }, [fixed]);
  const t = Date.parse(until), passed = !Number.isNaN(t) && t <= now, min = minutesLeft(until, now);
  return (
    <span className="ds-status" data-testid="validity">
      <span className="ds-num ds-small">{formatIst(until)}</span>
      {passed ? <Badge tone="bad">Validity passed</Badge> : min !== null ? <Badge tone={min < 15 ? "warn" : "off"}>{leftText(min)}</Badge> : null}
    </span>
  );
}
export const isPast = (until: string, now = Date.now()): boolean => { const t = Date.parse(until); return !Number.isNaN(t) && t <= now; };
