"use client";
/**
 * TRADER · Dashboard (path /), terminal edition. One view answers the three questions a trader opens it with (6 Dec 2026, owner feedback):
 *  1. What needs me now? "Hi, name" and one sentence (how many signals wait for a yes or no, from the open approval requests), a first-run checklist while something is missing, and the
 *     waiting signals as cards (inbox approve / reject, see shared/WaitingCard.tsx). With nothing waiting the sentence says so and no empty section is drawn.
 *  2. How am I doing today? Four key figures in one strip: waiting, today's realised P&L (the server's daily total for today, IST), open positions with their unrealised P&L, and
 *     available capital. Each opens its page.
 *  3. What's open? The open positions in a compact table with the server's total (only when there are any; otherwise one quiet line), and this month's P&L calendar.
 * Every figure is a server value. A read that failed says so and is never shown as zero or "nothing waits". Test data is labelled.
 */
import Link from "next/link";
import { ArrowRight, CircleCheck, Circle } from "lucide-react";
import type { PublicUser } from "@twins/api-contracts";
import { useInbox } from "@/api/inboxHooks";
import { useSignals } from "@/api/hooks";
import { usePaperPositions, usePortfolio, useSelectedAccount } from "@/api/controlHooks";
import { useTelegramLink } from "@/api/telegramLinkHooks";
import { useDailyPnl } from "@/api/dailyPnlHooks";
import { formatMoney, formatPrice, formatQty, signOf } from "@/lib/format";
import { Badge, Card, Kpi, Kpis, Loading, Region, Section, SideTag, Table, type Tone } from "@/design/ui";
import { ArtSlot, TradingChartArt } from "@/design/art";
import { WaitingCard } from "../shared/WaitingCard";
import { PnlCalendar, istToday } from "../shared/PnlCalendar";
import { Pnl, mayOpenDetail } from "../shared/parts";

const OPEN = new Set(["DELIVERED", "VIEWED", "ACKNOWLEDGED"]);
function greeting(now = new Date()): string { const h = Number(new Intl.DateTimeFormat("en-GB", { hour: "numeric", hourCycle: "h23", timeZone: "Asia/Kolkata" }).format(now)); return h < 12 ? "Good morning" : h < 17 ? "Good afternoon" : "Good evening"; }
const first = (u: PublicUser) => (u.displayName ?? "").trim().split(/\s+/)[0] || "there";
/** "+₹1,200.00" / "−…": a signed server amount for a key figure (the sign is read from the characters, never computed). */
const signed = (v: string): string => `${signOf(v) === "gain" ? "+" : ""}${formatMoney(v)}`;
const toneOf = (v: string | null | undefined): Tone | undefined => { const s = signOf(v ?? null); return !v ? undefined : s === "gain" ? "ok" : s === "loss" ? "bad" : undefined; };

export function TraderToday({ user }: { user: PublicUser; path: string }) {
  const inbox = useInbox(true), sig = useSignals(100), sel = useSelectedAccount(), pf = usePortfolio(sel.accountId), pos = usePaperPositions({ status: "OPEN" }), tg = useTelegramLink();
  const today = istToday(), day = useDailyPnl(today.slice(0, 7), sel.accountId || undefined), td = day.data?.days.find((d) => d.day === today) ?? null;
  const waiting = inbox.data ? inbox.data.items.filter((i) => OPEN.has(i.status)) : null, n = waiting ? waiting.length : null;
  const fixture = (sig.data?.signals ?? []).some((s) => s.dataSource === "FIXTURE"), detail = mayOpenDetail(user.role, "/decisions");
  const facts = pf.data?.facts ?? null, open = pf.data?.open ?? null, noAccount = !!sel.query.data && sel.accounts.length === 0, capitalMissing = !!sel.account && !!pf.data && !facts?.totalCapital;
  const accountMissing = pf.isLoading || sel.query.isLoading ? "Loading" : pf.isError ? "Could not be read" : noAccount ? "No paper account yet" : capitalMissing ? "Capital not set" : "Not available";
  const steps = [
    { done: !noAccount, title: "Open your paper account", text: "Where your simulated trades are kept.", href: "/capital-risk", show: !!sel.query.data },
    { done: !noAccount && !capitalMissing, title: "Set your capital", text: "Every signal is sized from it.", href: "/capital-risk", show: !!sel.query.data },
    { done: !!tg.data?.link, title: "Link Telegram (optional)", text: "Get each signal in Telegram too.", href: "/alerts#telegram", show: !!tg.data?.bot.enabled },
  ].filter((s) => s.show), todo = steps.filter((s) => !s.done);
  const partial = !!open && open.positions > 0 && open.marked < open.positions, count = pos.data ? pos.data.positions.length : null;
  // today's realised P&L: the server's total for today; a day with only test outcomes is said as such, and a day with no closed trade is not a zero
  const todayValue = td && td.trades > 0 && td.netPnl ? signed(td.netPnl) : td && td.fixtureTrades > 0 ? "Test data only" : day.data ? "None closed" : null;
  const unreal = open?.unrealizedPnl ? `Unrealised ${signed(open.unrealizedPnl)}${partial ? ` (${open.marked} of ${open.positions} priced)` : ""}` : open && open.positions > 0 ? "No fresh price yet" : count === 0 ? "Nothing open" : undefined;
  return (
    <div className="page">
      <section className="hero" aria-labelledby="today-title">
        <div className="art-host">
          {/* decoration only; its last point breathes only while something is live (a signal waits or a position is open); left out while the "Contains test data" badge lengthens the last line */}
          {!fixture && <ArtSlot fit="hero"><TradingChartArt live={(n ?? 0) > 0 || (count ?? 0) > 0} /></ArtSlot>}
          <p className="hello">Hi, {first(user)}</p>
          <h1 id="today-title" className="headline">{greeting()}. {n === null ? (inbox.isError ? "Your signals could not be checked just now." : "Checking your signals…")
            : n > 0 ? <>{n} signal{n === 1 ? " is" : "s are"} waiting for your <em className="yes">yes</em> or <em className="no">no</em>.</>
            : noAccount ? "Let's set up your paper account." : "Nothing waits for you. All clear."}</h1>
          <p className="lede-line">Paper is the default: nothing here places a real order unless you switch to live yourself.{fixture && <Badge tone="warn">Contains test data</Badge>}</p>
        </div>
        {n !== null && n > 0 ? <Link className="btn" data-variant="primary" href="/signals">Open signals<ArrowRight aria-hidden /></Link> : <Link className="btn" href="/signals">See signals<ArrowRight aria-hidden /></Link>}
      </section>

      {todo.length > 0 && (
        <Section title="Finish setting up" aside={<span className="faint">{steps.length - todo.length} of {steps.length} done</span>}>
          <div className="steps" data-testid="home-next">{steps.map((s) => (
            <Link key={s.title} href={s.href} className="step" data-done={s.done ? "" : undefined}>{s.done ? <CircleCheck aria-hidden /> : <Circle aria-hidden />}<span><b>{s.title}</b>{s.done ? "Done" : s.text}</span></Link>
          ))}</div>
        </Section>
      )}

      <Kpis label="Today in figures">
        <Kpi label="Waiting for you" value={n === null ? null : String(n)} sub={n ? "Decide before they expire" : n === 0 ? "All clear" : undefined} missing={inbox.isError ? "Could not be read" : "Loading"} tone={n ? "warn" : undefined} href="/signals" testId="kpi-waiting" />
        <Kpi label="Today's realised P&L" value={todayValue} sub={td && td.trades > 0 ? `${td.trades} trade${td.trades === 1 ? "" : "s"} closed today` : "Closed paper trades, India time"} missing={day.isError ? "Could not be read" : "Loading"} tone={td && td.trades > 0 ? toneOf(td.netPnl) : undefined} href="/performance" testId="kpi-today" />
        <Kpi label="Open positions" value={count === null ? null : String(count)} sub={unreal} missing={pos.isError ? "Could not be read" : "Loading"} tone={toneOf(open?.unrealizedPnl)} href="/paper" testId="kpi-open" />
        <Kpi label="Available capital" value={facts?.availableCapital ? formatMoney(facts.availableCapital) : null} sub={facts?.totalCapital ? `of ${formatMoney(facts.totalCapital)}` : undefined} missing={accountMissing} href="/capital-risk" testId="kpi-capital" />
      </Kpis>

      {n !== 0 && !(n === null && inbox.isLoading) && (
        <Section title="Waiting for you" aside={n !== null && n > 3 ? <Link href="/signals">All {n}</Link> : undefined}>
          <Region q={inbox} what="your approval requests" isEmpty={(d) => !d.items.some((i) => OPEN.has(i.status))}>{() => (
            <div className="sig-grid">{(waiting ?? []).slice(0, 3).map((it) => <WaitingCard key={it.id} it={it} detailHref={detail ? `/decisions/${it.decisionId}` : null} />)}</div>
          )}</Region>
        </Section>
      )}

      {count === 0 && <p className="dash-note">Nothing is open right now. An approved signal becomes a position when its paper order fills.</p>}
      <div className="dash-cols" data-single={count === 0 ? "" : undefined}>
        {count !== 0 && (
          <Card title={`Open positions${count !== null ? ` (${count})` : ""}`} aside={<Link href="/paper">All positions</Link>} flush>
            <Region q={pos} what="your open positions">{(d) => (<>
              {partial && open && <p className="card-note">{open.unmarked} without a fresh price: left out of the total.</p>}
              <Table caption="Open paper positions" rows={d.positions} rowKey={(p) => p.id} preview={5} columns={[
                { key: "i", header: "Instrument", render: (p) => <span className="row"><span>{p.instrument}</span><SideTag side={p.side} /></span>, sort: (p) => p.instrument },
                { key: "q", header: "Qty.", num: true, render: (p) => formatQty(p.quantity) },
                { key: "a", header: "Avg.", num: true, render: (p) => formatPrice(p.avgEntryPrice) },
                { key: "p", header: "P&L", num: true, render: (p) => (p.unrealizedPnl ? <Pnl v={p.unrealizedPnl} /> : <span className="faint">No price</span>) },
              ]} totals={open && sel.accounts.length <= 1 ? { i: "Total", p: open.unrealizedPnl ? <Pnl v={open.unrealizedPnl} /> : <span className="faint">No price</span> } : undefined} />
            </>)}</Region>
          </Card>
        )}
        <Card title="This month" aside={<Link href="/performance">Results</Link>}>
          {sel.query.data || sel.query.isError ? <PnlCalendar compact accountId={sel.accountId || undefined} /> : <Loading label="Loading the calendar" />}
        </Card>
      </div>
    </div>
  );
}
