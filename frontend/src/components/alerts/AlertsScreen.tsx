"use client";
import Link from "next/link";
import { useMemo } from "react";
import { useApprovals } from "@/api/hooks";
import { useRiskControls } from "@/api/capitalHooks";
import { usePaperOrders, usePaperPositions } from "@/api/controlHooks";
import { deriveState } from "@/state/dataState";
import { formatIst } from "@/lib/format";
import { Banner, PageHead , Stat } from "@/ui/primitives";
import { HomeTabs } from "@/components/desk/HomeTabs";
import { AvailabilityBadge } from "@/ui/badges";
import { DataRegion } from "@/ui/state";
import { KeyFigures, Split } from "@/ui/workstation";
import { LoadedAt, Section } from "@/components/desk/parts";
import { useAlertReadMarker, useMarkAlertsRead } from "@/api/alertHooks";
import { AlertList, type AlertItem, type ServerMarker } from "./AlertList";

const label = (s: string): string => s.toLowerCase().replace(/_/g, " ");
const CONTROL_TITLE: Record<string, string> = { KILL_SWITCH: "Kill switch is in force", DAILY_LOSS_HALT: "Daily loss halt is in force", DRAWDOWN_HALT: "Drawdown halt is in force", RESTRICTION: "A restriction is in force" };

/**
 * Alerts (trader): what needs attention, DERIVED IN THE BROWSER from the trader's own records that the backend already returns: decisions awaiting approval, active halts and restrictions, rejected or cancelled paper
 * orders, filled orders and closed paper positions. It is not a backend notification inbox (none exists for a user), so it says so and keeps read state in this browser only. Every item carries the record's own time
 * and links to the screen where it can be read in full; nothing is created, estimated or summarised beyond that.
 */
export function AlertsScreen({ userId }: { userId: string }) {
  // The read marker is kept on the server (one timestamp, no alert content). If it cannot be loaded the list falls back to this browser's own marker and the screen says so.
  const marker = useAlertReadMarker(), mark = useMarkAlertsRead();
  const server: ServerMarker | null = marker.data ? { seenThrough: marker.data.seenThrough === null ? null : Date.parse(marker.data.seenThrough), markRead: (ms) => mark.mutate({ seenThrough: new Date(ms).toISOString() }), saving: mark.isPending, failed: mark.isError } : null;
  const appr = useApprovals(), ctl = useRiskControls(), ord = usePaperOrders({}), pos = usePaperPositions({});
  const items = useMemo<AlertItem[]>(() => {
    const out: AlertItem[] = [];
    for (const d of appr.data?.pending ?? []) out.push({ id: `dec:${d.id}`, at: d.createdAt, severity: d.expired ? "warning" : "info", kind: "decision", title: d.expired ? "A decision expired before it was approved" : "A decision is awaiting your approval", detail: `Valid until ${formatIst(d.validUntil)}.`, href: `/decisions/${d.id}`, hrefLabel: "Read the decision" });
    for (const c of ctl.data?.controls ?? []) out.push({ id: `ctl:${c.id}`, at: c.setAt, severity: c.kind === "RESTRICTION" ? "warning" : "critical", kind: "control", title: CONTROL_TITLE[c.kind] ?? "A control is in force", detail: c.reason, href: "/capital-risk", hrefLabel: "Capital & Risk" });
    for (const o of ord.data?.orders ?? []) {
      if (o.status === "REJECTED" || o.status === "CANCELLED" || o.status === "EXPIRED") out.push({ id: `ord:${o.id}`, at: o.createdAt, severity: "warning", kind: "order", title: `Paper order ${label(o.status)}: ${o.side} ${o.instrument}`, detail: o.stateReason, href: "/paper", hrefLabel: "Paper Trading" });
      else if (o.status === "FILLED") out.push({ id: `ord:${o.id}`, at: o.createdAt, severity: "info", kind: "order", title: `Paper order filled: ${o.side} ${o.instrument}`, detail: null, href: "/paper", hrefLabel: "Paper Trading" });
    }
    for (const p of pos.data?.positions ?? []) if (p.status === "CLOSED" && p.closedAt) out.push({ id: `pos:${p.id}`, at: p.closedAt, severity: "info", kind: "position", title: `Paper position closed: ${p.side} ${p.instrument}`, detail: p.exitReason ? `Exit: ${label(p.exitReason)}.` : null, href: "/paper", hrefLabel: "Paper Trading" });
    return out;
  }, [appr.data, ctl.data, ord.data, pos.data]);
  const sources = [["Decisions", appr], ["Controls", ctl], ["Orders", ord], ["Positions", pos]] as const;
  const failed = sources.filter(([, q]) => q.error && !q.data).map(([n]) => n);
  const loading = sources.some(([, q]) => q.isLoading && !q.data);
  const state = deriveState({ loading, error: failed.length === sources.length ? new Error("all sources failed") : null, hasData: sources.some(([, q]) => !!q.data), empty: items.length === 0 && failed.length === 0, privateRoute: true, partial: failed.length > 0 && failed.length < sources.length });
  return (
    <>
      <HomeTabs current="alerts" />
      <PageHead eyebrow="Home" title="Alerts" subtitle="What needs your attention across your decisions, controls, orders and positions." status={<span className="badge b-neutral" title="Built in your browser from your own records">Derived</span>}><p>What needs your attention across your decisions, controls, orders and positions. Read-only: an alert never changes anything.</p></PageHead>
      <div className="grid">
        <Banner tone="info" label="DERIVED">There is no notification inbox in the backend for a user. These alerts are built in your browser from your own records that the backend returned, each linking to its source. {server ? "What you have read is saved to your account." : "What you have read is kept in this browser only: the saved marker could not be loaded."}</Banner>
        <KeyFigures label="Alerts by severity">
          <Stat icon="alert" tone="amber" hot={items.some((i) => i.severity === "critical")} label="Critical" value={<span className="num">{items.filter((i) => i.severity === "critical").length}</span>} sub="controls and halts" />
          <Stat icon="alert" tone="amber" label="Warnings" value={<span className="num">{items.filter((i) => i.severity === "warning").length}</span>} sub="expired, refused, restricted" />
          <Stat icon="bell" tone="blue" label="Information" value={<span className="num">{items.filter((i) => i.severity === "info").length}</span>} sub="decisions, fills, closes" />
        </KeyFigures>
        <Split sideLabel="Critical alerts and sources" side={<>
          <Section id="al-c" title="Critical now">
            {items.filter((i) => i.severity === "critical").length === 0 ? <p className="small muted m-0" role="status">No critical alert: no halt or kill switch is in force.</p> : (
              <ul className="plain rows-gap small">{items.filter((i) => i.severity === "critical").map((i) => <li key={i.id}><b>{i.title.replace(/ is in force$/, "")}</b><div className="xs muted">in force since {formatIst(i.at)}{i.href && <> · <Link href={i.href}>{i.hrefLabel ?? "Open"}</Link></>}</div></li>)}</ul>
            )}
          </Section>
          <Section id="al-s" title="Built from">
            <dl className="kv small">{sources.map(([n, q]) => <div key={n} className="contents"><dt>{n}</dt><dd>{q.error && !q.data ? <span className="t-alert">could not be read</span> : q.data ? "read" : "loading"}</dd></div>)}</dl>
          </Section>
          <Section id="al-n" title="Not available" folded>
          <ul className="plain rows-gap">
            {[["Push or email delivery", "The platform sends no notifications outside the application."], ["A server-side inbox", "Alerts are not stored for you in the backend; only the time you last marked them read is."], ["Data and system alerts", "Platform events are visible to administrators only."]].map(([t, d]) => (
              <li key={t} className="cluster base"><AvailabilityBadge kind="UNAVAILABLE" /> <b>{t}</b> <span className="small muted">{d}</span></li>
            ))}
          </ul>
        </Section>
        </>}>
        <Section id="al-h" title="Alerts" aside={<LoadedAt updatedAt={appr.dataUpdatedAt} />}>
          <DataRegion state={state} what="alerts" emptyHint="Nothing needs your attention right now." partialNote={failed.length ? `${failed.join(", ")} could not be read, so alerts from them are missing.` : undefined} deniedNote="Alerts are private to a trader." onRetry={() => { void appr.refetch(); void ctl.refetch(); void ord.refetch(); void pos.refetch(); }}>
            <AlertList items={items} scope={userId} {...(server ? { server } : {})} />
          </DataRegion>
        </Section>
        </Split>
      </div>
    </>
  );
}
