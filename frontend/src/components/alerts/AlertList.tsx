"use client";
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { formatIst } from "@/lib/format";
import { readSeen, writeSeen } from "@/lib/seenMarker";
import { Button } from "@/ui/primitives";

export type AlertSeverity = "critical" | "warning" | "info";
export interface AlertItem { id: string; at: string; severity: AlertSeverity; kind: string; title: string; detail: string | null; href?: string; hrefLabel?: string }
const LABEL: Record<AlertSeverity, string> = { critical: "Critical", warning: "Warning", info: "Info" };
const BADGE: Record<AlertSeverity, string> = { critical: "b-alert", warning: "b-warn", info: "b-neutral" };
const FILTERS: ReadonlyArray<["all" | AlertSeverity, string]> = [["all", "All"], ["critical", "Critical"], ["warning", "Warning"], ["info", "Info"]];
const ms = (iso: string): number => Date.parse(iso);

/**
 * A notification list: severity, time, kind, an optional link to the screen the item is about, and an unread marker. Unread means "newer than the newest item you last acknowledged". With `server` the acknowledgement is
 * the marker the backend keeps for the signed-in user (it follows them across browsers); without it, it is kept in THIS browser only. "Mark all as read" stores that one timestamp. Items are exactly what the caller
 * passes: nothing is added, summarised or invented here.
 */
export interface ServerMarker { /** The marker in force, in epoch milliseconds, or null when nothing was acknowledged yet. */ seenThrough: number | null; /** Moves the marker; `saving` and `failed` describe the last attempt. */ markRead: (epochMs: number) => void; saving: boolean; failed: boolean }
export function AlertList({ items, scope, server }: { items: readonly AlertItem[]; scope: string; server?: ServerMarker }) {
  const [local, setLocal] = useState<number | null>(null), [filter, setFilter] = useState<"all" | AlertSeverity>("all"), [localReady, setReady] = useState(false);
  useEffect(() => { if (!server) setLocal(readSeen(scope)); setReady(true); }, [scope, server]);
  const seen = server ? server.seenThrough : local, ready = server ? true : localReady;
  const sorted = useMemo(() => [...items].sort((a, b) => ms(b.at) - ms(a.at)), [items]);
  const unread = (a: AlertItem): boolean => ready && (seen === null || ms(a.at) > seen);
  const shown = sorted.filter((a) => filter === "all" || a.severity === filter), unreadCount = sorted.filter(unread).length;
  const counts = (f: "all" | AlertSeverity): number => (f === "all" ? sorted.length : sorted.filter((a) => a.severity === f).length);
  return (
    <div className="alerts">
      <div className="alerts-bar">
        <div className="chips" role="group" aria-label="Filter by severity">
          {FILTERS.map(([k, label]) => <button key={k} type="button" className="btn" aria-pressed={filter === k} onClick={() => setFilter(k)}>{label} <span className="num">{counts(k)}</span></button>)}
        </div>
        <span className="sp" />
        <span className="small muted" role="status">{unreadCount === 0 ? "All read" : `${unreadCount} unread`}</span>
        {server?.failed && <span className="small" role="alert">Could not save. Try again.</span>}
        <Button disabled={unreadCount === 0 || server?.saving === true} onClick={() => { const top = sorted[0]; if (!top) return; const newest = ms(top.at); if (server) server.markRead(newest); else { writeSeen(scope, newest); setLocal(newest); } }}>Mark all as read</Button>
      </div>
      {shown.length === 0 ? <p className="muted" role="status">No {filter === "all" ? "" : `${LABEL[filter].toLowerCase()} `}alerts.</p> : (
        <ul className="alert-rows">
          {shown.map((a) => (
            <li key={a.id} className={`alert-row ${a.severity} ${unread(a) ? "unread" : ""}`}>
              <span className={`badge ${BADGE[a.severity]}`}>{LABEL[a.severity]}</span>
              <div className="body"><b>{a.title}</b>{a.detail && <div className="small muted">{a.detail}</div>}<div className="xs muted"><span className="src">{a.kind}</span> {formatIst(a.at)}{a.href && <> · <Link href={a.href}>{a.hrefLabel ?? "Open"}</Link></>}</div></div>
              {unread(a) && <span className="unread-dot" title="Unread"><span className="sr">Unread</span></span>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
