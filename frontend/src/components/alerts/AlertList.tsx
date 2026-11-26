"use client";
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { formatIst } from "@/lib/format";
import { readSeen, writeSeen } from "@/lib/seenMarker";
import { Button } from "@/ui/primitives";
import { FilterTabs, KV2, MasterDetail, Note, RefToolbar, ReviewPanel, RSection, SearchBox, StatusPill, revealDetail, type Tone } from "@/ui/reference";

export type AlertSeverity = "critical" | "warning" | "info";
export interface AlertItem { id: string; at: string; severity: AlertSeverity; kind: string; title: string; detail: string | null; href?: string; hrefLabel?: string }
const LABEL: Record<AlertSeverity, string> = { critical: "Critical", warning: "Warning", info: "Info" };
const TONE: Record<AlertSeverity, Tone> = { critical: "bad", warning: "pending", info: "info" };
const ms = (iso: string): number => Date.parse(iso);

/**
 * A notification list (Phase 4, reference layout): severity tabs with counts, a search, the unread count and "Mark all as read" above; the alerts as rows on the left and the selected
 * alert in a numbered review panel on the right. Unread means "newer than the newest item you last acknowledged". With `server` the acknowledgement is the marker the backend keeps for the
 * signed-in user (it follows them across browsers); without it, it is kept in THIS browser only. Items are exactly what the caller passes: nothing is added, summarised or invented here.
 */
export interface ServerMarker { /** The marker in force, in epoch milliseconds, or null when nothing was acknowledged yet. */ seenThrough: number | null; /** Moves the marker; `saving` and `failed` describe the last attempt. */ markRead: (epochMs: number) => void; saving: boolean; failed: boolean }
export function AlertList({ items, scope, server }: { items: readonly AlertItem[]; scope: string; server?: ServerMarker }) {
  const [local, setLocal] = useState<number | null>(null), [filter, setFilter] = useState<"all" | AlertSeverity>("all"), [localReady, setReady] = useState(false), [text, setText] = useState(""), [pick, setPick] = useState<string | null>(null);
  useEffect(() => { if (!server) setLocal(readSeen(scope)); setReady(true); }, [scope, server]);
  const seen = server ? server.seenThrough : local, ready = server ? true : localReady;
  const sorted = useMemo(() => [...items].sort((a, b) => ms(b.at) - ms(a.at)), [items]);
  const unread = (a: AlertItem): boolean => ready && (seen === null || ms(a.at) > seen);
  const needle = text.trim().toLowerCase();
  const shown = sorted.filter((a) => (filter === "all" || a.severity === filter) && (!needle || `${a.title} ${a.detail ?? ""} ${a.kind}`.toLowerCase().includes(needle))), unreadCount = sorted.filter(unread).length;
  const counts = (f: "all" | AlertSeverity): number => (f === "all" ? sorted.length : sorted.filter((a) => a.severity === f).length);
  const cur = shown.find((a) => a.id === pick) ?? shown[0] ?? null, detailId = `alert-review-${scope.replace(/[^a-z0-9]/gi, "")}`;
  return (
    <div className="alerts">
      <RefToolbar label="Alert filters" tabs={<FilterTabs label="Filter by severity" value={filter} onChange={(v) => { setFilter(v); setPick(null); }} items={[
        { id: "all", label: "All", count: counts("all") }, { id: "critical", label: "Critical", count: counts("critical"), tone: "bad", icon: "xcircle" },
        { id: "warning", label: "Warning", count: counts("warning"), tone: "pending", icon: "alert" }, { id: "info", label: "Info", count: counts("info"), tone: "info", icon: "info" },
      ]} />}>
        <SearchBox id={`${detailId}-q`} label="Search alerts" placeholder="Search alerts…" value={text} onChange={(v) => { setText(v); setPick(null); }} />
        <span className="small muted" role="status">{unreadCount === 0 ? "All read" : `${unreadCount} unread`}</span>
        {server?.failed && <span className="small" role="alert">Could not save. Try again.</span>}
        <Button disabled={unreadCount === 0 || server?.saving === true} onClick={() => { const top = sorted[0]; if (!top) return; const newest = ms(top.at); if (server) server.markRead(newest); else { writeSeen(scope, newest); setLocal(newest); } }}>Mark all as read</Button>
      </RefToolbar>
      {shown.length === 0 ? <p className="rempty" role="status">No {filter === "all" ? "" : `${LABEL[filter].toLowerCase()} `}alerts{needle ? " match the search" : ""}.</p> : (
        <MasterDetail listLabel="Alerts" detailId={detailId} list={
          <ul className="rlist alert-rows" aria-label="Alerts">
            {shown.map((a) => { const on = cur?.id === a.id; return (
              <li key={a.id} className={`alert-row ${a.severity} ${unread(a) ? "unread" : ""} ${on ? "on" : ""}`.replace(/\s+/g, " ").trim()}>
                <button type="button" className="rrow" aria-pressed={on} onClick={() => { setPick(a.id); revealDetail(detailId); }}>
                  <span className="rrow-m"><span className="rrow-t">{a.title}</span><span className="rrow-s"><span className="src">{a.kind}</span> · {formatIst(a.at)}</span></span>
                  <span className="rrow-e"><StatusPill tone={TONE[a.severity]}>{LABEL[a.severity]}</StatusPill>{unread(a) && <span className="unread-dot" title="Unread"><span className="sr">Unread</span></span>}</span>
                </button>
              </li>); })}
          </ul>
        } detail={cur ? (
          <ReviewPanel kind="Alert Review" label={`Alert: ${cur.title}`} status={<StatusPill tone={TONE[cur.severity]}>{LABEL[cur.severity]}</StatusPill>} title={<span className="rpanel-alert-t">{cur.kind}</span>}
            meta={<span>{formatIst(cur.at)} · {unread(cur) ? "unread" : "read"}</span>}
            footer={cur.href ? <div className="ractrow"><Link className="btn rinfo" href={cur.href}>{cur.hrefLabel ?? "Open"}</Link></div> : undefined}>
            <RSection n={1} icon="info" title="Alert overview" as="h3"><KV2 label="Alert overview" items={[["Severity", LABEL[cur.severity]], ["Kind", cur.kind], ["Time", formatIst(cur.at)], ["Read", unread(cur) ? "not yet" : "yes"]]} /></RSection>
            <RSection n={2} icon="doc" title="What happened" as="h3"><p className="small m-0 alert-detail">{cur.detail ?? "No further detail was recorded with this alert."}</p></RSection>
            <RSection n={3} icon="arrow" title="Where to act" as="h3">{cur.href ? <Note tone="info">Open the screen this alert is about to read it in full; the alert itself changes nothing.</Note> : <Note tone="neutral">Nothing to act on: this alert is for information.</Note>}</RSection>
          </ReviewPanel>
        ) : null} />
      )}
    </div>
  );
}
