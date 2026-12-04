"use client";
/**
 * Account & Risk · Alerts (replaces classic AlertsScreen + AlertList for a trader). What needs attention, DERIVED in the browser from the trader's own records the backend already returns:
 * decisions awaiting approval, active halts and restrictions, rejected/cancelled/expired and filled paper orders, closed paper positions. Severity filter with counts, search, unread state and
 * "Mark all as read" (the marker is kept on the server; if it cannot be loaded, in this browser only, and the screen says so). Read-only: an alert never changes anything.
 *
 * Classic defect fixed: the classic screen said "there is no notification inbox in the backend for a user". There IS one: the approval inbox (/inbox, migration 0086), read here with
 * useInbox. What the backend does not keep is a store of these DERIVED alerts; only the read marker is stored.
 *
 * FE-21: the list now also carries (a) each OPEN approval request in the inbox whose decision is not already listed from the approval queue, and (b) each open request whose Telegram
 * delivery by the trader bot failed or gave up with no successful send (its TELEGRAM_BOT attempts, recorded by apps/api/src/traderBot.ts). Both link to the approval inbox panel
 * (/signals#approval-inbox, where it really is). Still derived in the browser: there is no server-side alert feed.
 */
import Link from "next/link";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import type { PublicUser } from "@twins/api-contracts";
import { useApprovals } from "@/api/hooks";
import { useRiskControls } from "@/api/capitalHooks";
import { usePaperOrders, usePaperPositions } from "@/api/controlHooks";
import { useAlertReadMarker, useMarkAlertsRead } from "@/api/alertHooks";
import { useInbox } from "@/api/inboxHooks";
import type { InboxItemT } from "@/api/inboxTypes";
import { canView, findScreen } from "@/nav/registry";
import { formatIst } from "@/lib/format";
import { readSeen, writeSeen } from "@/lib/seenMarker";
import { Badge, Button, Callout, EmptyState, ErrorState, Grid, KeyValue, Loading, Panel, SearchInput, Toolbar, type Tone } from "@/ds/components";

type Severity = "critical" | "warning" | "info";
interface AlertItem { id: string; at: string; severity: Severity; kind: string; title: string; detail: string | null; href?: string; hrefLabel?: string }
const SEV_LABEL: Record<Severity, string> = { critical: "Critical", warning: "Warning", info: "Info" };
const SEV_TONE: Record<Severity, Tone> = { critical: "bad", warning: "warn", info: "info" };
const words = (s: string): string => s.toLowerCase().replace(/_/g, " ");
const CONTROL_TITLE: Record<string, string> = { KILL_SWITCH: "Kill switch is in force", DAILY_LOSS_HALT: "Daily loss halt is in force", DRAWDOWN_HALT: "Drawdown halt is in force", RESTRICTION: "A restriction is in force" };
const ms = (iso: string): number => Date.parse(iso);
const INBOX_HREF = "/signals#approval-inbox";
/** The bot's last Telegram attempt for a request, if it never succeeded and the last one failed or gave up. */
function telegramFailure(i: InboxItemT): InboxItemT["deliveries"][number] | null {
  const tg = i.deliveries.filter((d) => d.channel === "TELEGRAM_BOT" && d.outcome !== "SKIPPED_NOT_CONFIGURED");
  if (tg.length === 0 || tg.some((d) => d.outcome === "SENT" || d.outcome === "DELIVERED")) return null;
  const last = tg.reduce((a, b) => (b.attempt > a.attempt ? b : a));
  return last.outcome === "FAILED" || last.outcome === "DEAD_LETTERED" ? last : null;
}

export function AlertsTab({ userId, user }: { userId: string; user: PublicUser }) {
  const marker = useAlertReadMarker(), mark = useMarkAlertsRead(), inbox = useInbox(true);
  const appr = useApprovals(), ctl = useRiskControls(), ord = usePaperOrders({}), pos = usePaperPositions({});
  const canInbox = (() => { const s = findScreen("/signals"); return !!s && canView(user.role, s); })(), inboxHref = canInbox ? INBOX_HREF : undefined;
  const items = useMemo<AlertItem[]>(() => {
    const out: AlertItem[] = [], queued = new Set((appr.data?.pending ?? []).map((d) => d.id));
    for (const d of appr.data?.pending ?? []) out.push({ id: `dec:${d.id}`, at: d.createdAt, severity: d.expired ? "warning" : "info", kind: "decision", title: d.expired ? "A decision expired before it was approved" : "A decision is awaiting your approval", detail: `Valid until ${formatIst(d.validUntil)}.`, href: `/decisions/${d.id}`, hrefLabel: "Read the decision" });
    for (const c of ctl.data?.controls ?? []) out.push({ id: `ctl:${c.id}`, at: c.setAt, severity: c.kind === "RESTRICTION" ? "warning" : "critical", kind: "control", title: CONTROL_TITLE[c.kind] ?? "A control is in force", detail: c.reason, href: "/capital-risk", hrefLabel: "Capital & Risk" });
    for (const o of ord.data?.orders ?? []) {
      if (o.status === "REJECTED" || o.status === "CANCELLED" || o.status === "EXPIRED") out.push({ id: `ord:${o.id}`, at: o.createdAt, severity: "warning", kind: "order", title: `Paper order ${words(o.status)}: ${o.side} ${o.instrument}`, detail: o.stateReason, href: "/paper", hrefLabel: "Paper Trading" });
      else if (o.status === "FILLED") out.push({ id: `ord:${o.id}`, at: o.createdAt, severity: "info", kind: "order", title: `Paper order filled: ${o.side} ${o.instrument}`, detail: null, href: "/paper", hrefLabel: "Paper Trading" });
    }
    for (const p of pos.data?.positions ?? []) if (p.status === "CLOSED" && p.closedAt) out.push({ id: `pos:${p.id}`, at: p.closedAt, severity: "info", kind: "position", title: `Paper position closed: ${p.side} ${p.instrument}`, detail: p.exitReason ? `Exit: ${words(p.exitReason)}.` : null, href: "/paper", hrefLabel: "Paper Trading" });
    for (const i of inbox.data?.items ?? []) {
      if (!queued.has(i.decisionId)) out.push({ id: `inb:${i.id}`, at: i.createdAt, severity: "info", kind: "approval request", title: "An approval request is waiting in your inbox", detail: `${i.title}. Valid until ${formatIst(i.expiresAt)}.`, href: inboxHref, hrefLabel: "Approval inbox" });
      const f = telegramFailure(i);
      if (f) out.push({ id: `tg:${i.id}`, at: f.at, severity: "warning", kind: "telegram", title: f.outcome === "DEAD_LETTERED" ? "Telegram gave up delivering an approval request" : "Telegram could not deliver an approval request",
        detail: `${i.title}: attempt ${f.attempt}${f.errorCode ? ` (${words(f.errorCode)})` : ""}. The request is still in your approval inbox in TWINS.`, href: inboxHref, hrefLabel: "Approval inbox" });
    }
    return out;
  }, [appr.data, ctl.data, ord.data, pos.data, inbox.data, inboxHref]);
  const sources = [["Decisions", appr], ["Controls", ctl], ["Orders", ord], ["Positions", pos], ["Approval inbox", inbox]] as const;
  const failed = sources.filter(([, q]) => q.error && !q.data).map(([n]) => n), loading = sources.some(([, q]) => q.isLoading && !q.data);
  const serverOk = !!marker.data;
  const retry = () => { void appr.refetch(); void ctl.refetch(); void ord.refetch(); void pos.refetch(); void inbox.refetch(); };

  // read state: the server marker when it loaded, else this browser's own marker
  const [local, setLocal] = useState<number | null>(null);
  useEffect(() => { if (!serverOk) setLocal(readSeen(userId)); }, [serverOk, userId]);
  const st = marker.data?.seenThrough ?? null, seen = serverOk ? (st === null ? null : ms(st)) : local;
  const [filter, setFilter] = useState<"all" | Severity>("all"), [text, setText] = useState(""), [pick, setPick] = useState<string | null>(null);
  const sorted = useMemo(() => [...items].sort((a, b) => ms(b.at) - ms(a.at)), [items]);
  const unread = (a: AlertItem): boolean => seen === null || ms(a.at) > seen;
  const needle = text.trim().toLowerCase();
  const shown = sorted.filter((a) => (filter === "all" || a.severity === filter) && (!needle || `${a.title} ${a.detail ?? ""} ${a.kind}`.toLowerCase().includes(needle)));
  const unreadCount = sorted.filter(unread).length, count = (f: "all" | Severity) => (f === "all" ? sorted.length : sorted.filter((a) => a.severity === f).length);
  const cur = shown.find((a) => a.id === pick) ?? shown[0] ?? null;
  const markAll = () => { const top = sorted[0]; if (!top) return; const newest = ms(top.at); if (serverOk) mark.mutate({ seenThrough: new Date(newest).toISOString() }); else { writeSeen(userId, newest); setLocal(newest); } };

  return (
    <div className="ds-grid">
      <Callout tone="info">
        <div data-testid="alerts-about">
          <strong>Your approval inbox.</strong> Approval requests are delivered to your approval inbox on the server{inbox.data ? <> (<span className="ds-num" data-testid="inbox-open">{inbox.data.items.length}</span> open)</> : inbox.isError ? " (it could not be read just now)" : ""}.{" "}
          {inboxHref && <Link href={inboxHref}>Open the approval inbox</Link>}
          <div className="ds-mt-2 ds-small">The alerts below are built in your browser from your own records that the backend returned, each linking to its source; they are not stored on the server. {serverOk ? "What you have read is saved to your account." : "What you have read is kept in this browser only: the saved marker could not be loaded."}</div>
        </div>
      </Callout>
      {loading && !items.length ? <Loading label="Loading alerts" /> : failed.length === sources.length ? <ErrorState title="The alerts could not be loaded" detail="None of their sources answered." onRetry={retry} /> : (
        <>
          {failed.length > 0 && <Callout tone="warn"><span role="status">{failed.join(", ")} could not be read, so alerts from them are missing. <Button size="sm" onClick={retry}>Try again</Button></span></Callout>}
          <Toolbar>
            <div className="ds-toolbar" role="group" aria-label="Filter by severity">
              {(["all", "critical", "warning", "info"] as const).map((f) => <Button key={f} size="sm" variant={filter === f ? "primary" : "default"} aria-pressed={filter === f} onClick={() => { setFilter(f); setPick(null); }}>{f === "all" ? "All" : SEV_LABEL[f]} <span className="ds-tab-count">{count(f)}</span></Button>)}
            </div>
            <SearchInput label="Search alerts" value={text} onChange={(e) => { setText(e.target.value); setPick(null); }} />
            <span className="ds-small ds-muted" role="status">{unreadCount === 0 ? "All read" : `${unreadCount} unread`}</span>
            {mark.isError && <span className="ds-error-text" role="alert">Could not save. Try again.</span>}
            <Button disabled={unreadCount === 0 || mark.isPending} onClick={markAll}>Mark all as read</Button>
          </Toolbar>
          {sorted.length === 0 ? <EmptyState title="Nothing needs your attention right now" /> : shown.length === 0 ? <p className="ds-small ds-muted" role="status">No {filter === "all" ? "" : `${SEV_LABEL[filter].toLowerCase()} `}alerts{needle ? " match the search" : ""}.</p> : (
            <Grid main>
              <Panel title="Alerts" meta={`${shown.length} shown`} flush>
                <ul className="ds-list" aria-label="Alerts">
                  {shown.map((a) => (
                    <li key={a.id} data-severity={a.severity} data-unread={unread(a) ? "" : undefined}>
                      <div className="ds-list-main">
                        <button type="button" className="ds-btn ds-btn-ghost ds-btn-sm" aria-pressed={cur?.id === a.id} onClick={() => setPick(a.id)}>{a.title}</button>
                        <div className="ds-list-sub">{a.kind} · {formatIst(a.at)}</div>
                      </div>
                      <span className="ds-list-aside"><Badge tone={SEV_TONE[a.severity]}>{SEV_LABEL[a.severity]}</Badge> {unread(a) && <Badge tone="info">Unread</Badge>}</span>
                    </li>
                  ))}
                </ul>
              </Panel>
              {cur && (
                <Panel title={cur.title} meta={<Badge tone={SEV_TONE[cur.severity]}>{SEV_LABEL[cur.severity]}</Badge>}>
                  <div className="ds-grid">
                    <KeyValue rows={[["Severity", SEV_LABEL[cur.severity]], ["Kind", cur.kind], ["Time", formatIst(cur.at)], ["Read", unread(cur) ? "not yet" : "yes"]]} />
                    <p className="ds-small">{cur.detail ?? "No further detail was recorded with this alert."}</p>
                    {cur.href ? <div><Link className="ds-btn ds-btn-sm" href={cur.href}>{cur.hrefLabel ?? "Open"}</Link> <span className="ds-xsmall ds-muted">Opens the screen this alert is about; the alert itself changes nothing.</span></div> : <p className="ds-small ds-muted">Nothing to act on: this alert is for information.</p>}
                  </div>
                </Panel>
              )}
            </Grid>
          )}
        </>
      )}
      <Grid cols={2}>
        <Panel title="Built from">
          <KeyValue rows={sources.map(([n, q]) => [n, q.error && !q.data ? <span key={n} className="ds-error-text">could not be read</span> : q.data ? "read" : "loading"] as [string, ReactNode])} />
        </Panel>
        <Panel title="Not available">
          <ul className="ds-small">
            <li><Badge>Unavailable</Badge> <strong>Push or e-mail delivery of these alerts.</strong> Approval requests can also reach you in Telegram once you link it on Capital &amp; risk (a failed Telegram delivery is listed above); these derived alerts are not sent anywhere.</li>
            <li className="ds-mt-2"><Badge>Unavailable</Badge> <strong>A server-side store of these alerts.</strong> Only the time you last marked them read is kept; approval requests themselves are in the approval inbox.</li>
            <li className="ds-mt-2"><Badge>Unavailable</Badge> <strong>Data and system alerts.</strong> Platform events are visible to administrators only.</li>
          </ul>
        </Panel>
      </Grid>
    </div>
  );
}
