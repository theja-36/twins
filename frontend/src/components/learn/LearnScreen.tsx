"use client";
import Link from "next/link";
import { PageHead } from "@/ui/primitives";
import { Section } from "@/components/desk/parts";

/**
 * TRADING EDUCATION (owner directive "TWINS — Phase 2", 26 Nov 2026, priority 3). Structured explanations of the concepts every TWINS screen uses, each linked to the screen where the trader meets
 * it. Static teaching content only: it states no market figure, no performance and no promise, and nothing here is advice. Each lesson says how TWINS itself applies the idea, because that is
 * what the trader sees on their own recommendations. The trader's own results are on Performance and Learning Insights, from their own closed paper trades.
 */
interface Lesson { id: string; title: string; summary: string; points: string[]; inTwins: string; link?: { href: string; label: string } }
const MODULES: ReadonlyArray<{ id: string; title: string; lessons: readonly Lesson[] }> = [
  { id: "basics", title: "1. Reading a recommendation", lessons: [
    { id: "card", title: "The parts of a recommendation", summary: "Every recommendation names what to trade, which way, where to enter, where to stop, where to take profit and when it stops being valid.",
      points: ["Entry: the price or range the plan was sized for.", "Stop-loss: the price at which the idea is wrong and the trade is closed.", "Targets: the levels where part of the position is booked.", "Validity: after this time the recommendation can no longer be approved."],
      inTwins: "Your Approval inbox card shows the size TWINS calculated for your own account and the most you would lose at the stop. If any of these change after you were notified, TWINS refuses the old version and nothing is approved.", link: { href: "/signals", label: "Open Signals" } },
    { id: "rr", title: "Reward and risk", summary: "Reward-to-risk compares the distance to the first target with the distance to the stop.",
      points: ["1.5 means the target is one and a half times as far as the stop.", "A high ratio with a stop placed too tight is not better: the stop must sit where the idea is truly wrong.", "TWINS screens a setup against real price structure, not only against arithmetic."],
      inTwins: "The scanner refuses setups below the platform's minimum reward-to-risk (1.5) measured against the nearest swing; the refusal and its reason are recorded." },
  ] },
  { id: "risk", title: "2. Risk and position size", lessons: [
    { id: "sizing", title: "Why the size is decided for you", summary: "Position size follows from your capital, your risk per trade and the stop distance, not from conviction.",
      points: ["Risk per trade = the money lost if the stop is hit, including charges.", "Size = risk allowed ÷ loss per unit at the stop, rounded down to whole lots.", "A wider stop means a smaller position for the same risk."],
      inTwins: "TWINS sizes every recommendation with your own capital profile and risk policy, including brokerage, STT, exchange, GST, stamp duty and SEBI charges. Your administrator's ceilings can only make it smaller, never larger.", link: { href: "/settings", label: "Your capital and limits" } },
    { id: "limits", title: "Daily loss, drawdown and kill switch", summary: "Limits that stop trading for the day protect you from a run of losses and from mistakes.",
      points: ["Daily loss limit: no new trade once today's losses reach it.", "Drawdown limit: no new trade once equity has fallen this far from its peak.", "Kill switch: an operator can stop everything at once."],
      inTwins: "These checks are deterministic and run again just before every paper order. No agent, AI output or approval can override them." },
    { id: "limit-order", title: "Market and limit entries", summary: "A market entry fills at the next available price; a limit entry fills only at your price or better.",
      points: ["Market: certain to fill when a price is available, the price can be worse than planned (slippage).", "Limit: certain about the price, not about filling.", "A limit order that never fills simply expires."],
      inTwins: "You may choose a limit entry when you request a paper order. TWINS accepts it only between the stop and the planned entry, so your loss at the stop can never exceed what you approved. It expires with the order or the decision, whichever is first." },
  ] },
  { id: "options", title: "3. Options intelligence", lessons: [
    { id: "oi", title: "Open interest and the put-call ratio", summary: "Open interest is the number of contracts still outstanding; the put-call ratio compares put and call open interest.",
      points: ["Large open interest at a strike shows where many positions sit (a 'wall').", "A high put-call ratio means more puts are outstanding than calls; it describes positioning, it does not predict direction.", "Change in open interest shows whether positions are being opened or closed."],
      inTwins: "Research describes the chain's walls, put-call ratio and max-pain strike for the reader. They are information, never a trading signal on their own." },
    { id: "iv", title: "Implied volatility, skew and term structure", summary: "Implied volatility is the volatility the option price implies; skew compares out-of-the-money puts with calls; term structure compares expiries.",
      points: ["Contango: later expiries priced at higher volatility, the usual calm shape.", "Backwardation: the nearest expiry is dearest, often before an event or in stress.", "Skew: positive when puts are dearer than calls."],
      inTwins: "Market Intelligence shows implied volatility by expiry from the market feed's own snapshot, counted from the snapshot's time. When the provider sends no implied volatility, TWINS says so and draws nothing: it computes none of its own until a risk-free rate is set.", link: { href: "/market", label: "Market Intelligence (administrators)" } },
    { id: "greeks", title: "The Greeks and expiry", summary: "Delta, gamma, theta and vega describe how an option's price reacts to the underlying, to time and to volatility.",
      points: ["Theta: what the premium loses each day, faster near expiry.", "Gamma: how quickly delta changes; high near expiry and at the money.", "Index options expire at 15:30 IST on the expiry date."],
      inTwins: "Research flags extreme time decay and gamma near expiry. An option is always filled on its own premium in paper trading, never on the index price." },
  ] },
  { id: "process", title: "4. How TWINS decides and simulates", lessons: [
    { id: "approval", title: "Approval, and what it does not do", summary: "Approving records your decision to paper-trade one recommendation. It does not place an order and does not override any check.",
      points: ["You approve the exact version you were shown.", "The paper order is a separate, explicit request.", "Every check runs again before the order."],
      inTwins: "From the Approval inbox you confirm twice before anything is recorded; a rejection needs a reason. External delivery by Telegram or WhatsApp is not connected yet: requests reach you in TWINS.", link: { href: "/signals", label: "Approval inbox" } },
    { id: "paper", title: "What a paper fill assumes", summary: "A paper fill is a simulation, not a broker fill.",
      points: ["The price is the latest from a registered source, under 60 seconds old.", "Slippage is a fixed adverse amount (5 basis points by default each way).", "Liquidity is assumed at that price; market impact is not modelled; a gap fills at the next observed price, which may be worse than the stop."],
      inTwins: "Every simulated fill is labelled PAPER and SIMULATED with its price source. Nothing is sent to a broker; live trading is disabled.", link: { href: "/paper", label: "Trading" } },
    { id: "regime", title: "Market regime", summary: "A regime label describes the latest bar's trend and volatility; it is not a forecast.",
      points: ["Trend: price against its averages, in units of average true range.", "Volatility rank: today's range against recent history.", "A high-volatility or risk-off regime pauses new scans."],
      inTwins: "The same causal rule labels the live market and every backtest, so results by regime compare like with like." },
  ] },
  { id: "learning", title: "5. Learning from results", lessons: [
    { id: "outcomes", title: "Judging results honestly", summary: "A handful of trades says little. Expectancy, profit factor and drawdown over many trades say more.",
      points: ["Expectancy: the average result per trade, net of charges, in money or in R (multiples of the risk taken).", "Out-of-sample: results on data the strategy was not tuned on.", "Survivorship bias: a universe chosen from today's members ignores those that dropped out and flatters the past."],
      inTwins: "TWINS validates a strategy only on real data, out of sample, after charges, and refuses a multi-instrument test whose universe was not recorded point-in-time. Learning proposes changes; a person always decides.", link: { href: "/performance", label: "Your performance" } },
  ] },
];

export function LearnScreen() {
  return (
    <>
      <PageHead eyebrow="Trade" title="Learn" subtitle="The ideas behind every TWINS screen, and how TWINS applies each one to your own recommendations." facts={<span>Teaching content only · no market figures · not advice</span>} />
      <div className="grid">
        <nav aria-label="Lessons" className="panel learn-index" data-testid="learn-index">
          <ol className="plain m-0">{MODULES.map((m) => <li key={m.id}><a href={`#learn-${m.id}`}>{m.title}</a></li>)}</ol>
        </nav>
        {MODULES.map((m) => (
          <Section key={m.id} id={`learn-${m.id}`} title={m.title}>
            {m.lessons.map((l) => (
              <details key={l.id} id={`lesson-${l.id}`} className="disclosure" data-testid="lesson">
                <summary><b>{l.title}</b><span className="small muted"> · {l.summary}</span></summary>
                <ul className="small">{l.points.map((p, i) => <li key={i}>{p}</li>)}</ul>
                <p className="small m-0"><b>In TWINS:</b> {l.inTwins}{l.link ? <> <Link href={l.link.href}>{l.link.label}</Link></> : null}</p>
              </details>
            ))}
          </Section>
        ))}
      </div>
    </>
  );
}
