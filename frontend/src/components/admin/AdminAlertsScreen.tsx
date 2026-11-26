"use client";
import { useMemo } from "react";
import { useAdminNotifications } from "@/api/adminHooks";
import { deriveState } from "@/state/dataState";
import { AvailabilityBadge } from "@/ui/badges";
import { Button, PageHead } from "@/ui/primitives";
import { Note, RSection } from "@/ui/reference";
import { DataRegion } from "@/ui/state";
import { LoadedAt } from "@/components/desk/parts";
import { AlertList, type AlertItem } from "@/components/alerts/AlertList";

/** Where a platform event is about, when an administrator has a screen for it (an administrator holds no private trader screen, so approvals, paper trades and breakers have no destination). */
const HREF: Record<string, [string, string]> = { safety_control: ["/admin/system", "Platform overview"], intake: ["/admin/observability", "Workers & Queues"] };

const hrefFor = (kind: string): { href?: string; hrefLabel?: string } => { const h = HREF[kind]; return h ? { href: h[0], hrefLabel: h[1] } : {}; };

/** Alerts & Notifications (administrators): the platform's own audited events as returned by `/admin/notifications`, newest first, each with its severity, time and, where one exists, the screen it concerns. */
export function AdminAlertsScreen({ userId }: { userId: string }) {
  const q = useAdminNotifications(100);
  const items = useMemo<AlertItem[]>(() => (q.data?.notifications ?? []).map((n) => ({ id: n.id, at: n.at, severity: n.severity, kind: n.kind.replace(/_/g, " "), title: n.title, detail: n.detail, ...hrefFor(n.kind) })), [q.data]);
  const partial = (q.data?.unavailableSources.length ?? 0) > 0;
  const state = deriveState({ loading: q.isLoading, error: q.error, hasData: !!q.data, empty: q.data !== undefined && items.length === 0 && !partial, privateRoute: false, partial });
  return (
    <>
      <PageHead eyebrow="Admin" title="Alerts & Notifications" subtitle="Recent platform events from the audited tables." status={<span className="badge b-neutral" title="Administration console: no private trader data">Admin console</span>}><p>Recent events the platform recorded in its own audited tables. Read-only.</p></PageHead>
      <div className="grid">
        <Note tone="info">{q.data?.note ?? "System events from audited tables; not the Telegram alert history."} Read state is kept in this browser only.</Note>
        <DataRegion state={state} what="platform events" deniedNote="Only an administrator may view platform events." emptyHint="The platform has recorded no notable event yet." partialNote={partial ? `These sources could not be read: ${q.data?.unavailableSources.join(", ")}. Events from the others are shown.` : undefined} onRetry={() => void q.refetch()}>
          <AlertList items={items} scope={`admin:${userId}`} />
        </DataRegion>
        <div className="rgrid">
          <RSection n={1} icon="source" title="Sources" id="aa-s" className="page-block" aside={<span className="inline-row"><LoadedAt updatedAt={q.dataUpdatedAt} /><Button onClick={() => void q.refetch()}>Refresh</Button></span>}>
            {q.data ? (q.data.unavailableSources.length === 0 ? <Note tone="ok">Every audited source was read.</Note> : <Note tone="bad">Not read: {q.data.unavailableSources.join(", ")}</Note>) : <p className="small muted m-0">Loading…</p>}
          </RSection>
          <RSection n={2} icon="lock" title="Not available" id="aa-n" className="page-block">
            <ul className="plain rows-gap">
              {[["Delivered Telegram alert history", "Delivered alerts are not stored in the database, so they cannot be listed here."], ["Server-side read state", "The backend keeps no acknowledgement; read state is per browser."], ["Live push", "The list refreshes when you press Refresh; nothing is pushed."]].map(([t, d]) => (
                <li key={t} className="cluster base"><AvailabilityBadge kind="UNAVAILABLE" /> <b>{t}</b> <span className="small muted">{d}</span></li>
              ))}
            </ul>
          </RSection>
        </div>
      </div>
    </>
  );
}
