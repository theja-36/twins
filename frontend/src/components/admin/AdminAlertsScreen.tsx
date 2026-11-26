"use client";
import { formatIst } from "@/lib/format";
import Link from "next/link";
import { useMemo } from "react";
import { useAdminNotifications } from "@/api/adminHooks";
import { deriveState } from "@/state/dataState";
import { AvailabilityBadge } from "@/ui/badges";
import { Banner, Button, PageHead, Stat } from "@/ui/primitives";
import { DataRegion } from "@/ui/state";
import { KeyFigures, Split } from "@/ui/workstation";
import { LoadedAt, Section } from "@/components/desk/parts";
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
        <Banner tone="info" label="SYSTEM EVENTS">{q.data?.note ?? "System events from audited tables; not the Telegram alert history."} Read state is kept in this browser only.</Banner>
        <KeyFigures label="Platform events by severity">
          <Stat icon="alert" tone="amber" hot={items.some((i) => i.severity === "critical")} label="Critical" value={q.data ? <span className="num">{items.filter((i) => i.severity === "critical").length}</span> : <span className="muted">—</span>} sub="safety controls and breakers" />
          <Stat icon="alert" tone="amber" label="Warnings" value={q.data ? <span className="num">{items.filter((i) => i.severity === "warning").length}</span> : <span className="muted">—</span>} />
          <Stat icon="bell" tone="blue" label="Information" value={q.data ? <span className="num">{items.filter((i) => i.severity === "info").length}</span> : <span className="muted">—</span>} />
        </KeyFigures>
        <Split sideLabel="Critical events and sources" side={<>
          <Section id="aa-c" title="Critical now">
            {items.filter((i) => i.severity === "critical").length === 0 ? <p className="small muted m-0" role="status">No critical event in the loaded rows.</p> : (
              <ul className="plain rows-gap small">{items.filter((i) => i.severity === "critical").map((i) => <li key={i.id}><b>{i.kind}</b><div className="xs muted">{formatIst(i.at)}{i.href && <> · <Link href={i.href}>{i.hrefLabel ?? "Open"}</Link></>}</div></li>)}</ul>
            )}
          </Section>
          <Section id="aa-s" title="Sources">
            {q.data ? (q.data.unavailableSources.length === 0 ? <p className="small m-0">Every audited source was read.</p> : <p className="small m-0"><b className="t-alert">Not read:</b> {q.data.unavailableSources.join(", ")}</p>) : <p className="small muted m-0">Loading…</p>}
          </Section>
          <Section id="aa-n" title="Not available" folded>
          <ul className="plain rows-gap">
            {[["Delivered Telegram alert history", "Delivered alerts are not stored in the database, so they cannot be listed here."], ["Server-side read state", "The backend keeps no acknowledgement; read state is per browser."], ["Live push", "The list refreshes when you press Refresh; nothing is pushed."]].map(([t, d]) => (
              <li key={t} className="cluster base"><AvailabilityBadge kind="UNAVAILABLE" /> <b>{t}</b> <span className="small muted">{d}</span></li>
            ))}
          </ul>
        </Section>
        </>}>
        <Section id="aa-h" title="Events" aside={<span className="inline-row"><LoadedAt updatedAt={q.dataUpdatedAt} /><Button onClick={() => void q.refetch()}>Refresh</Button></span>}>
          <DataRegion state={state} what="platform events" deniedNote="Only an administrator may view platform events." emptyHint="The platform has recorded no notable event yet." partialNote={partial ? `These sources could not be read: ${q.data?.unavailableSources.join(", ")}. Events from the others are shown.` : undefined} onRetry={() => void q.refetch()}>
            <AlertList items={items} scope={`admin:${userId}`} />
          </DataRegion>
        </Section>
        </Split>
      </div>
    </>
  );
}
