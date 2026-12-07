"use client";
/**
 * TRADER · Signals (paths /signals, /approvals, /decisions). One place for the trader's "yes or no" (formerly Signals, Decisions and the Inbox):
 *  - /signals (and /approvals): the waiting signals as cards (inbox approve / reject), then every signal sent to this trader as a card with status filters and a search. A card opens
 *    its decision page (/decisions/[id]); a signal not decided yet opens a sheet with the levels as sent. The approval requests' delivery state stays one click away.
 *  - /decisions: the decision history (every decision and how it ended), newest first, each opening its page.
 * Every figure is the server's; nothing is sized or recalculated here. Paper only.
 */
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { RefreshCw } from "lucide-react";
import type { PublicUser } from "@twins/api-contracts";
import { useOwnTraderPolicy, useSignals } from "@/api/hooks";
import { useInbox, useInboxMark } from "@/api/inboxHooks";
import { useDecisionHistory } from "@/api/strategyHooks";
import type { TraderSignalT } from "@/api/traderTypes";
import type { InboxItemT } from "@/api/inboxTypes";
import { formatIst } from "@/lib/format";
import { Badge, Button, Card, Chips, Empty, KeyValue, PageHeader, Region, SearchBox, SegPanel, Sheet, SideTag, Table, type Tone } from "@/design/ui";
import { DecisionArt, SignalArt } from "@/design/art";
import { useHeaderArt } from "@/design/pageArt";
import { WaitingCard, timeLeft } from "../shared/WaitingCard";
import { SOURCE, SectionNav, StateBadge, WORKFLOW, mayOpen, mayOpenDetail, words } from "../shared/parts";

const OPEN = new Set(["DELIVERED", "VIEWED", "ACKNOWLEDGED"]);
type View = "all" | "waiting" | "evaluating" | "approved" | "rejected" | "ended";
const ENDED = new Set(["EXPIRED", "SUPERSEDED", "CANCELLED"]);
const inView = (v: View, s: TraderSignalT): boolean => { const w = s.decision?.workflowState; return v === "all" ? true : v === "evaluating" ? !w : v === "waiting" ? w === "PENDING" : v === "approved" ? w === "APPROVED" : v === "rejected" ? w === "REJECTED" : !!w && ENDED.has(w); };
const label = (s: TraderSignalT): string => `${s.underlying}${s.strike !== null ? ` ${s.strike}${s.optionType ? ` ${s.optionType}` : ""}` : ""}${s.expiry ? ` · ${s.expiry}` : ""}`;
const entry = (s: TraderSignalT): string => (s.entryLow !== null && s.entryHigh !== null && s.entryLow !== s.entryHigh ? `${s.entryLow} – ${s.entryHigh}` : String(s.entryLow ?? s.entryHigh ?? "Not given"));
const validOf = (s: TraderSignalT): string => s.decision?.validUntil ?? s.expiresAt;

export function SignalsScreen({ user, path }: { user: PublicUser; path: string }) {
  const history = path === "/decisions";
  return (
    <div className="page">
      <PageHeader title={history ? "Decision history" : "Signals"} sub={history ? "Every decision on your signals and how it ended. Open one for its full page." : "Every signal your administrator sent you, sized for your own paper account. Open one for its full page."} />
      <SectionNav label="Signals sections" role={user.role} current={history ? "/decisions" : "/signals"} items={[{ path: "/signals", label: "Signals" }, { path: "/decisions", label: "Decision history" }]} />
      <SegPanel id={history ? "/decisions" : "/signals"}>{history ? <History user={user} /> : <SignalList user={user} />}</SegPanel>
    </div>
  );
}

function SignalList({ user }: { user: PublicUser }) {
  const router = useRouter(), q = useSignals(100), inbox = useInbox(true), pol = useOwnTraderPolicy();
  const list = useMemo(() => q.data?.signals ?? [], [q.data]), [view, setView] = useState<View>("all"), [text, setText] = useState(""), [open, setOpen] = useState<string | null>(null);
  const waiting = inbox.data ? inbox.data.items.filter((i) => OPEN.has(i.status)) : [], detail = mayOpenDetail(user.role, "/decisions");
  const needle = text.trim().toLowerCase(), shown = list.filter((s) => inView(view, s) && (!needle || `${label(s)} ${s.setup ?? ""} ${SOURCE[s.source] ?? s.source}`.toLowerCase().includes(needle)));
  const count = (v: View): number | null => (q.data ? list.filter((s) => inView(v, s)).length : null), fixture = list.some((s) => s.dataSource === "FIXTURE"), sel = list.find((s) => s.candidateId === open) ?? null;
  const p = pol.data?.policy ?? null, receiving = !p ? "everything your administrator sends" : !p.signalsEnabled ? "nothing: your administrator has paused your signals" : [p.sources ? p.sources.map((x) => (x === "TELEGRAM" ? "Telegram" : "scanner")).join(" and ") : "every source", p.underlyings ? p.underlyings.join(", ") : "every instrument"].join(" · ");
  useHeaderArt({ live: waiting.length > 0 }); // the header's waves pulse only while a signal really waits for a yes or no
  const openCard = (s: TraderSignalT) => { if (s.decision && detail) router.push(`/decisions/${s.decision.id}`); else setOpen(s.candidateId); };
  return (
    <>
      <p className="faint small" data-testid="sig-policy">You receive {pol.data ? receiving : pol.isLoading ? "…" : "what your administrator sends (your settings could not be read)"}. Your own risk policy can only make a signal smaller.{fixture && <> <Badge tone="warn">Contains test data</Badge></>}</p>
      {waiting.length > 0 && (
        <section className="section" aria-label="Waiting for your decision">
          <div className="section-head"><h2>Waiting for your yes or no</h2><div className="aside"><Badge tone="warn">{waiting.length}</Badge></div></div>
          <div className="sig-grid">{waiting.map((it) => <WaitingCard key={it.id} it={it} detailHref={detail ? `/decisions/${it.decisionId}` : null} />)}</div>
        </section>
      )}
      <section className="section" aria-label="All your signals">
        <div className="section-head"><h2>Your signals</h2><div className="aside"><Button size="sm" variant="ghost" onClick={() => { void q.refetch(); void inbox.refetch(); }}><RefreshCw aria-hidden />Refresh</Button></div></div>
        <div className="toolbar">
          {/* a filter with nothing in it is left out (the one in use always stays), so the row only offers views that show something */}
          <Chips label="Show signals" value={view} onChange={(v) => { setView(v); setOpen(null); }} items={([{ id: "all", label: "All" }, { id: "waiting", label: "Waiting" }, { id: "evaluating", label: "Being evaluated" }, { id: "approved", label: "Approved" }, { id: "rejected", label: "Rejected" }, { id: "ended", label: "Expired or replaced" }] as Array<{ id: View; label: string }>).map((c) => ({ ...c, count: count(c.id) })).filter((c) => c.id === "all" || c.id === view || c.count !== 0)} />
          <SearchBox label="Search signals" value={text} onChange={(e) => setText(e.target.value)} />
        </div>
        <Region q={q} what="your signals" isEmpty={(d) => d.signals.length === 0} empty={<Card><Empty title="No signals yet" icon={<SignalArt />} action={mayOpen(user.role, "/settings") ? <Link className="btn" data-size="sm" href="/settings">Check my settings</Link> : undefined}>They appear here when your administrator sends one.</Empty></Card>}>{() => (
          shown.length === 0 ? <p className="faint" role="status">No signal in this view. Choose another filter or clear the search.</p> :
          <ul className="sig-grid" aria-label="Signals sent to you">{shown.map((s) => { const w = s.decision?.workflowState; return (
            <li key={s.candidateId}>
              <button type="button" className="sig" data-side={s.side} data-done={w && w !== "PENDING" && w !== "APPROVED" ? "" : undefined} onClick={() => openCard(s)}>
                <span className="sig-head"><span className="sig-name"><b>{label(s)}</b><SideTag side={s.side}>{s.side}{s.optionType ? ` ${s.optionType}` : ""}</SideTag></span><span data-testid="signal-status">{w === "APPROVED" ? <Badge tone="ok">Approved · order next</Badge> : <StateBadge state={w} />}</span></span>
                <span className="sig-levels">
                  <span><span className="dt">Entry</span><span className="dd">{entry(s)}</span></span>
                  <span><span className="dt">Stop-loss</span>{s.stopLoss !== null ? <span className="dd down">{s.stopLoss}</span> : <span className="dd faint">Not given</span>}</span>
                  <span><span className="dt">Targets</span>{s.targets.length ? <span className="dd up">{s.targets.join(" · ")}</span> : <span className="dd faint">Not given</span>}</span>
                  <span><span className="dt">Valid</span><span className="dd">{Date.parse(validOf(s)) > Date.now() ? timeLeft(validOf(s)) : "Validity passed"}</span></span>
                </span>
                <span className="sig-foot"><span className="faint xsmall">{SOURCE[s.source] ?? s.source} · sent {formatIst(s.distributedAt)}{s.dataSource === "FIXTURE" ? " · test data" : ""}</span></span>
              </button>
            </li>); })}</ul>
        )}</Region>
      </section>
      <Requests items={inbox.data?.items ?? null} error={!!inbox.error} />
      <Sheet open={!!sel} title={sel ? label(sel) : ""} onClose={() => setOpen(null)} foot={sel && mayOpenDetail(user.role, "/research") ? <Link className="btn" href={`/research/${sel.candidateId}`}>Research</Link> : undefined}>
        {sel && <>
          <p className="row"><SideTag side={sel.side} /><StateBadge state={sel.decision?.workflowState} />{sel.dataSource === "FIXTURE" && <Badge tone="warn">Test data</Badge>}</p>
          <KeyValue rows={[["Entry", entry(sel)], ["Stop-loss", sel.stopLoss === null ? "Not given" : String(sel.stopLoss)], ["Targets", sel.targets.length ? sel.targets.join(" · ") : "Not given"], ["Valid until", formatIst(validOf(sel))], ["Exchange", sel.exchange], ["Setup", sel.setup ? words(sel.setup) : "Not provided"], ["Source", SOURCE[sel.source] ?? sel.source], ["Sent", formatIst(sel.distributedAt)]]} />
          <p className="faint small">Not sized yet: TWINS sizes this signal with your own capital and limits, then it waits here for your decision. Levels are exactly as sent.</p>
        </>}
      </Sheet>
    </>
  );
}

const DELIVERY: Record<string, { text: string; tone: Tone }> = { DELIVERED: { text: "delivered", tone: "ok" }, SENT: { text: "sent", tone: "ok" }, FAILED: { text: "failed", tone: "bad" }, SKIPPED_NOT_CONFIGURED: { text: "not connected", tone: "off" }, DEAD_LETTERED: { text: "gave up", tone: "bad" } };
const CHANNEL: Record<string, string> = { IN_APP: "In TWINS", TELEGRAM_BOT: "Telegram", WHATSAPP_BUSINESS: "WhatsApp", EMAIL: "E-mail" };
const OUTCOME: Record<string, string> = { APPROVED: "You approved it", REJECTED: "You rejected it", EXPIRED: "It expired before you acted", VERSION_CHANGED: "The recommendation changed after it was sent", ALREADY_ACTIONED: "It was already decided" };
/** Every approval request and how it reached the trader (in TWINS, Telegram), folded: it is reference, and the waiting ones are decided on their cards above. */
function Requests({ items, error }: { items: InboxItemT[] | null; error: boolean }) {
  const mark = useInboxMark();
  return (
    <Card title="Approval requests and delivery" fold id="approval-inbox" flush>
      {error ? <p className="error-text card-pad" role="alert">The approval requests could not be read.</p> : !items ? <p className="faint card-pad">Loading…</p> : items.length === 0 ? <Empty title="No approval request has been sent to you yet." /> :
        <ul className="list" aria-label="Approval requests">{items.map((it) => { const live = OPEN.has(it.status); return (
          <li key={it.id} data-testid="inbox-item"><div className="li-main"><div className="li-title">{it.card.title}</div>
            <div className="li-sub">Received {formatIst(it.createdAt)} · {live ? `valid until ${formatIst(it.expiresAt)}` : OUTCOME[it.outcome ?? ""] ?? words(it.status)} · {it.deliveries.map((d) => `${CHANNEL[d.channel] ?? d.channel}: ${(d.channel === "TELEGRAM_BOT" && d.outcome === "SKIPPED_NOT_CONFIGURED" ? "not sent by the dispatcher" : DELIVERY[d.outcome]?.text) ?? d.outcome}`).join(" · ")}</div></div>
            <div className="li-aside">{live && it.status !== "ACKNOWLEDGED" && <Button size="sm" variant="ghost" onClick={() => mark.mutate({ id: it.id, to: "acknowledged" })} disabled={mark.isPending}>Acknowledge</Button>}<Badge tone={live ? "warn" : it.status === "ACTIONED" ? "ok" : "off"}>{live ? "Open" : it.status === "ACTIONED" ? "Done" : words(it.status)}</Badge></div></li>); })}</ul>}
    </Card>
  );
}

function History({ user }: { user: PublicUser }) {
  const router = useRouter(), [state, setState] = useState<"" | "PENDING" | "APPROVED" | "REJECTED" | "EXPIRED">(""), q = useDecisionHistory({ ...(state ? { state } : {}) }), detail = mayOpenDetail(user.role, "/decisions");
  return (
    <>
      <Chips label="Show decisions" value={state} onChange={setState} items={[{ id: "", label: "All" }, { id: "PENDING", label: "Waiting" }, { id: "APPROVED", label: "Approved" }, { id: "REJECTED", label: "Rejected" }, { id: "EXPIRED", label: "Expired" }]} />
      <Card flush>
        <Region q={q} what="your decisions" isEmpty={(d) => d.decisions.length === 0} empty={<Empty title="No decision yet" icon={<DecisionArt />}>Decisions appear here as your signals are evaluated.</Empty>}>{(d) => (
          <Table caption="Your decisions" rows={d.decisions} rowKey={(x) => x.id} onOpen={detail ? (x) => router.push(`/decisions/${x.id}`) : undefined} columns={[
            { key: "h", header: "Decision", render: (x) => <span className="strong">{x.explanation.headline}</span> },
            { key: "o", header: "Verdict", render: (x) => words(x.outcome) },
            { key: "s", header: "Status", render: (x) => <StateBadge state={x.workflowState} />, sort: (x) => WORKFLOW[x.workflowState]?.text ?? x.workflowState },
            { key: "t", header: "Created", render: (x) => <span className="num">{formatIst(x.createdAt)}</span>, sort: (x) => x.createdAt },
          ]} />
        )}</Region>
      </Card>
    </>
  );
}
