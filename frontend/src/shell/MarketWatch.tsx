"use client";
/**
 * The trader's market watch: the persistent left panel of the terminal (a drawer on narrow screens). One list, in the order a trader works (6 Dec 2026, owner feedback):
 *  1. Waiting for you: the open approval requests (GET /inbox), each row the instrument and side, the levels as sent (entry from the signal, stop and targets from the card), the size,
 *     the money at risk and the time left. Hovering a row (or focusing it) shows Approve and Reject: the SAME inbox writes with the same confirmations as the cards
 *     (shared/WaitingCard.tsx: InboxDecision); only the actions the server allows on that card are offered.
 *  2. Open positions: the open paper positions (GET /execution/positions?status=OPEN) with the SERVER's unrealised P&L (never recomputed). A position without a fresh price shows its
 *     entry instead, and the group says why ONCE in a quiet line (never a row of dashes).
 * Each group is read on its own: loading, refused, unavailable and failed reads are said as such, never shown as an empty list. With nothing in either group, one helpful empty state.
 * Test (FIXTURE) data is labelled.
 */
import Link from "next/link";
import { useMemo, useState, type ReactNode } from "react";
import { BriefcaseBusiness } from "lucide-react";
import type { Role } from "@twins/api-contracts";
import { useSignals } from "@/api/hooks";
import { useInbox } from "@/api/inboxHooks";
import { usePaperPositions } from "@/api/controlHooks";
import type { InboxItemT } from "@/api/inboxTypes";
import type { TraderSignalT } from "@/api/traderTypes";
import type { PaperPositionT } from "@/api/controlTypes";
import { formatMoney, formatPrice, formatQty } from "@/lib/format";
import { pathAccess } from "@/nav/registry";
import { Badge, Button, Empty, Loading, SearchBox, SideTag } from "@/design/ui";
import { InboxDecision, nameOf, sideOf, timeLeft } from "@/screens/shared/WaitingCard";
import { Pnl } from "@/screens/shared/parts";

const OPEN = new Set(["DELIVERED", "VIEWED", "ACKNOWLEDGED"]);
const entryOf = (s: TraderSignalT | undefined): string | null => {
  if (!s) return null;
  if (s.entryLow !== null && s.entryHigh !== null && s.entryLow !== s.entryHigh) return `${s.entryLow}–${s.entryHigh}`;
  const v = s.entryLow ?? s.entryHigh; return v === null ? null : String(v);
};
interface QueryLike { isLoading: boolean; isError: boolean; error: unknown; refetch: () => unknown }
/** A failed or refused read of one group, said in one line with a retry (never shown as "nothing"). */
function GroupState({ q, what }: { q: QueryLike; what: string }): ReactNode {
  if (q.isLoading) return <Loading label={`Loading ${what}`} />;
  const status = (q.error as { status?: number } | null)?.status;
  if (status === 403 || status === 404) return <p className="watch-note" role="status">{what[0]?.toUpperCase()}{what.slice(1)} are not available to your role.</p>;
  return <p className="watch-note" data-tone="bad" role="alert">{what[0]?.toUpperCase()}{what.slice(1)} could not be read. <Button size="sm" variant="ghost" onClick={() => void q.refetch()}>Try again</Button></p>;
}

export function MarketWatch({ role }: { role: Role }) {
  const inbox = useInbox(true), sig = useSignals(100), pos = usePaperPositions({ status: "OPEN" }), [text, setText] = useState("");
  const waiting = useMemo(() => (inbox.data ? inbox.data.items.filter((i) => OPEN.has(i.status)) : null), [inbox.data]);
  const byCandidate = useMemo(() => new Map((sig.data?.signals ?? []).map((s) => [s.candidateId, s] as const)), [sig.data]);
  const detail = pathAccess(role, "/decisions/x") === true;
  const needle = text.trim().toLowerCase(), has = (s: string) => !needle || s.toLowerCase().includes(needle);
  const w = (waiting ?? []).filter((i) => has(i.card.title)), p = (pos.data?.positions ?? []).filter((x) => has(`${x.instrument} ${x.side}`));
  const unpriced = p.filter((x) => !x.mark).length;
  const allQuiet = waiting !== null && waiting.length === 0 && !!pos.data && pos.data.positions.length === 0;
  return (
    <div className="watch-in">
      <div className="watch-head">
        <SearchBox label="Search the watch, e.g. nifty" value={text} onChange={(e) => setText(e.target.value)} />
      </div>
      <div className="watch-body">
        {allQuiet ? (
          <Empty title="All quiet" icon={<BriefcaseBusiness />} action={<Link className="btn" data-size="sm" href="/signals">See your signals</Link>}>Nothing waits for you and nothing is open. New signals appear here the moment they pass your risk checks.</Empty>
        ) : (<>
          <section className="watch-group" aria-labelledby="wg-wait">
            <div className="watch-gh"><h2 id="wg-wait">Waiting for you</h2>{waiting && <span className="count">{waiting.length}</span>}<Link className="watch-gh-link" href="/signals">Signals</Link></div>
            {!inbox.data ? <GroupState q={inbox} what="your approval requests" />
              : waiting && waiting.length === 0 ? <p className="watch-note">Nothing waits for your yes or no.</p>
              : w.length === 0 ? <p className="watch-note" role="status">Nothing matches the search.</p>
              : <ul className="watch-list" aria-label="Waiting for your decision">{w.map((it) => <WaitingRow key={it.id} it={it} entry={entryOf(byCandidate.get(it.card.candidateId))} href={detail ? `/decisions/${it.decisionId}` : "/signals"} />)}</ul>}
          </section>
          <section className="watch-group" aria-labelledby="wg-pos">
            <div className="watch-gh"><h2 id="wg-pos">Open positions</h2>{pos.data && <span className="count">{pos.data.positions.length}</span>}<Link className="watch-gh-link" href="/paper">Positions</Link></div>
            {!pos.data ? <GroupState q={pos} what="your open positions" />
              : pos.data.positions.length === 0 ? <p className="watch-note">No open position. An approved signal becomes one when its paper order fills.</p>
              : p.length === 0 ? <p className="watch-note" role="status">Nothing matches the search.</p>
              : <>
                <ul className="watch-list" aria-label="Open positions">{p.map((x) => <PositionRow key={x.id} p={x} decision={detail ? `/decisions/${x.decisionId}` : null} />)}</ul>
                {unpriced > 0 && <p className="watch-note">{unpriced === p.length ? "No fresh price yet" : `${unpriced} of ${p.length} have no fresh price yet`}: their entry price is shown and their P&amp;L is left out until a price arrives.</p>}
              </>}
          </section>
        </>)}
      </div>
    </div>
  );
}

function WaitingRow({ it, entry, href }: { it: InboxItemT; entry: string | null; href: string }) {
  const c = it.card, side = sideOf(c.title), size = c.permittedSize;
  const levels = [entry ? `Entry ${entry}` : null, c.stopLoss !== null ? `SL ${c.stopLoss}` : null, c.targets.length ? `T ${c.targets.join(" · ")}` : null].filter(Boolean).join("  ·  ");
  return (
    <li className="w-row" data-side={side ?? undefined}>
      <Link className="w-main" href={href}>
        <span className="w-name"><span className="ellipsis">{nameOf(c.title)}</span>{side && <SideTag side={side} />}</span>
        {levels && <span className="w-sub">{levels}</span>}
      </Link>
      <span className="w-fig"><span className="w-val warn">{timeLeft(it.expiresAt)}</span><span className="w-sub">{size ? `${size.lots} lot${size.lots === 1 ? "" : "s"} · risk ${formatMoney(size.maxLossAtStop)}` : "Not sized"}</span></span>
      <span className="w-acts"><InboxDecision it={it} compact /></span>
    </li>
  );
}

function PositionRow({ p, decision }: { p: PaperPositionT; decision: string | null }) {
  return (
    <li className="w-row" data-side={p.side}>
      <Link className="w-main" href="/paper">
        <span className="w-name"><span className="ellipsis">{p.instrument}</span><SideTag side={p.side} />{p.mark?.source === "FIXTURE" && <Badge tone="warn">Test</Badge>}</span>
        <span className="w-sub">{formatQty(p.quantity)} @ {formatPrice(p.avgEntryPrice)}</span>
      </Link>
      {p.mark
        ? <span className="w-fig"><span className="w-val"><Pnl v={p.unrealizedPnl} /></span><span className="w-sub">LTP {formatPrice(p.mark.price)}</span></span>
        : <span className="w-fig"><span className="w-val faint">{formatPrice(p.avgEntryPrice)}</span><span className="w-sub">entry</span></span>}
      {decision && <span className="w-acts"><Link className="btn w-act" data-size="sm" href={decision} aria-label={`Decision for ${p.instrument}`}>Decision</Link></span>}
    </li>
  );
}
