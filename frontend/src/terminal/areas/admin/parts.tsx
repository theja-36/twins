"use client";
/**
 * ADMIN · Command Centre shared pieces: the operations state badge (UNKNOWN is never "healthy"), display-only formatters (no Math.*: toFixed and string cuts only), and a panel that
 * shows its own freshness and a refresh button. Every value is shown as the relay sent it; nothing is summed or derived beyond formatting.
 */
import { RefreshCw } from "lucide-react";
import type { ReactNode } from "react";
import { formatIst } from "@/lib/format";
import { Badge, Freshness, IconButton, Panel, type Tone } from "@/ds/components";

export type OpsStateT = "HEALTHY" | "DEGRADED" | "FAILED" | "STALE" | "UNKNOWN" | "UNAVAILABLE" | "DISABLED";
export const TONE: Record<string, Tone> = { HEALTHY: "ok", DEGRADED: "warn", FAILED: "bad", STALE: "warn", UNKNOWN: "off", UNAVAILABLE: "off", DISABLED: "off" };
const LABEL: Record<string, string> = { HEALTHY: "Healthy", DEGRADED: "Degraded", FAILED: "Failed", STALE: "Stale", UNKNOWN: "No evidence yet", UNAVAILABLE: "Unavailable", DISABLED: "Disabled" };
/** The state as a text badge (colour is never the only signal); `data-ops-state` carries the raw state for tests. */
export const stateBadge = (s: string) => <span data-ops-state={s}><Badge tone={TONE[s] ?? "off"}>{LABEL[s] ?? s}</Badge></span>;

export const when = (v: string | null | undefined): ReactNode => (v ? formatIst(v) : <span className="ds-muted">none</span>);
export const ms = (v: number | null | undefined): string => (v === null || v === undefined ? "—" : `${v.toFixed(v < 10 ? 1 : 0)} ms`);
export const usd = (v: number | null | undefined): string => (v === null || v === undefined ? "—" : `$${v.toFixed(v < 1 ? 4 : 2)}`);
export const age = (s: number | null | undefined): string => (s === null || s === undefined ? "—" : s < 120 ? `${s}s` : s < 7200 ? `${(s / 60).toFixed(0)} min` : `${(s / 3600).toFixed(0)} h`);
export const mib = (b: number | null | undefined): string | null => (b === null || b === undefined ? null : `${(b / 1048576).toFixed(0)} MiB`);
/** One decimal, cut (not rounded) from three, so free space never reads better than it is. */
export const gib = (bytes: number): string => { const t = (bytes / 1024 ** 3).toFixed(3); return t.slice(0, t.indexOf(".") + 2); };
export const words = (s: string): string => s.replace(/_/g, " ");

const HOST_NOTE: Record<string, string> = { OK: "", WARN: " · low", CRITICAL: " · critically low", UNKNOWN: "" };
export function hostDiskText(h: { level: string; freeBytes: number | null; totalBytes: number | null; freePercent: number | null }): string {
  if (h.level === "UNKNOWN" || h.freeBytes === null || h.totalBytes === null || h.freePercent === null) return "Free space could not be read";
  return `${gib(h.freeBytes)} GiB free of ${gib(h.totalBytes)} GiB (${h.freePercent}%)${HOST_NOTE[h.level] ?? ""}`;
}

/** A panel with the section's health, the data age and a refresh button (the relay never polls). */
export function OpsPanel({ title, health, asOf, staleAfterSec = 300, onRefresh, flush, children, testId }: { title: string; health?: string; asOf?: string | null; staleAfterSec?: number; onRefresh?: () => void; flush?: boolean; children: ReactNode; testId?: string }) {
  return (
    <div data-testid={testId}>
      <Panel title={title} flush={flush} meta={<span className="ds-status">{health && stateBadge(health)}{asOf !== undefined && <Freshness at={asOf} staleAfterSec={staleAfterSec} />}</span>}
        actions={onRefresh ? <IconButton label={`Refresh ${title}`} onClick={onRefresh}><RefreshCw size={14} aria-hidden /></IconButton> : undefined}>
        {children}
      </Panel>
    </div>
  );
}
export const Note = ({ children }: { children: ReactNode }) => <p className="ds-muted ds-small cc-note">{children}</p>;
export const Empty = ({ title, children }: { title: string; children?: ReactNode }) => <div className="ds-state"><span className="ds-state-title">{title}</span>{children && <span>{children}</span>}</div>;
