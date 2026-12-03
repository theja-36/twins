"use client";
/**
 * Settings (trader-first navigation): the trader's account, paper account, capital, risk policy and data connections, each as one short card with its single next action.
 * Every figure is what the server sent; nothing is computed here. The full screens stay where they were (Capital & Risk, Integration Hub, Account) and are linked.
 */
import Link from "next/link";
import type { PublicUser } from "@twins/api-contracts";
import { useCapitalProfile, useRiskPolicy } from "@/api/capitalHooks";
import { useSelectedAccount } from "@/api/controlHooks";
import { useIntegrationInstances } from "@/api/integrationHooks";
import { formatDecimal, formatMoney } from "@/lib/format";
import { OpenPaperAccount } from "@/components/control/CapitalRiskScreen";
import { AutoExecutionSummary } from "@/components/control/AutoExecutionCard";
import { TelegramLinkSummary } from "@/components/control/TelegramLinkCard";
import { TradingModeSummary } from "@/components/control/TradingModeCard";
import { PageHead } from "@/ui/primitives";
import { Figures, KV2, Note, RSection, StatusPill } from "@/ui/reference";
import { Icon } from "@/ui/icons";

const LIVE = new Set(["CONNECTED", "RECEIVING_DATA", "AUTHENTICATED"]), WARN = new Set(["DELAYED", "DEGRADED", "FAILED", "EXPIRED", "DISCONNECTED"]);

export function SettingsScreen({ user }: { user: PublicUser }) {
  const sel = useSelectedAccount(), cap = useCapitalProfile(sel.accountId), pol = useRiskPolicy(sel.accountId), conns = useIntegrationInstances();
  const eff = cap.data?.effective ?? null, policy = pol.data?.policy ?? null, list = conns.data?.instances ?? [];
  const live = list.filter((i) => LIVE.has(i.summary)).length, warn = list.filter((i) => WARN.has(i.summary));
  const noAccount = !!sel.query.data && sel.accounts.length === 0;
  const capOk = !!eff, riskOk = !!policy, connOk = list.length > 0 && warn.length === 0;
  return (
    <>
      <PageHead eyebrow="Trade" title="Settings" subtitle="Your account, paper capital, risk limits and data connections."><p>Your account, paper capital, risk limits and data connections. Each section shows what is in force now and its one next step.</p></PageHead>
      <div className="grid">
        <Figures label="Setup at a glance" items={[
          { label: "Account", value: <StatusPill tone="ok">Signed in</StatusPill> },
          { label: "Paper capital", value: !sel.account ? <StatusPill tone="neutral">{noAccount ? "No account" : "Loading"}</StatusPill> : <StatusPill tone={capOk ? "ok" : "pending"}>{capOk ? "Set" : "Not set"}</StatusPill> },
          { label: "Risk limits", value: !sel.account ? <StatusPill tone="neutral">{noAccount ? "No account" : "Loading"}</StatusPill> : <StatusPill tone={riskOk ? "ok" : "pending"}>{riskOk ? "Set" : "Not set"}</StatusPill> },
          { label: "Broker", value: conns.isLoading ? <StatusPill tone="neutral">Loading</StatusPill> : <StatusPill tone={list.length === 0 ? "neutral" : connOk ? "ok" : "pending"}>{list.length === 0 ? "Optional" : connOk ? "Connected" : "Needs attention"}</StatusPill> },
        ]} />
        <div className="rgrid">
          <RSection n={1} icon="user" title="Account" testId="set-account" className="page-block" aside={<Link href="/account" className="linkarrow">Manage<Icon name="arrow" /></Link>}>
            <KV2 label="Account" cols={1} items={[["Signed in as", user.email], ["Role", user.role === "TRADER" ? "Trader" : user.role]]} />
            <Note tone="ok">Your sign-in and sessions are managed on the Account screen.</Note>
          </RSection>
          <RSection n={2} icon="wallet" title="Paper capital" testId="set-capital" className="page-block" aside={sel.account ? <Link href="/capital-risk" className="linkarrow">Change<Icon name="arrow" /></Link> : undefined}>
            {noAccount ? <OpenPaperAccount /> : !sel.account ? <p className="small muted m-0">Loading…</p> : eff ? <>
              <KV2 label="Paper capital" cols={1} items={[["Account", <>{sel.account.name} <span className="badge b-neutral">PAPER</span></>], ["Total", <span className="num">{formatMoney(eff.totalCapital, eff.currency)}</span>], ["Available", <span className="num">{formatMoney(eff.availableCapital, eff.currency)}</span>]]} />
              <Note tone="ok">Trades are sized from this capital.</Note>
            </> : <Note tone="pending">No capital set. <Link href="/capital-risk">Set your paper capital</Link> so trades can be sized.</Note>}
          </RSection>
          <RSection n={3} icon="shield" title="Risk limits" testId="set-risk" className="page-block" aside={sel.account ? <Link href="/capital-risk" className="linkarrow">{policy ? "Tighten" : "Set"}<Icon name="arrow" /></Link> : undefined}>
            {!sel.account ? <p className="small muted m-0">{noAccount ? "Open a paper account first." : "Loading…"}</p> : policy ? <>
              <KV2 label="Risk limits" cols={1} items={[["Risk per trade", <span className="num">{formatDecimal(policy.riskPercent)}%</span>], ["Most loss in a day", <span className="num">{formatMoney(policy.maxDailyLoss)}</span>], ["Open positions", <span className="num">at most {policy.maxConcurrentPositions}</span>], ["Reward to risk", <span className="num">at least {formatDecimal(policy.minRewardToRisk)}</span>]]} />
              <Note tone="ok">A later change can only tighten what the platform allows.</Note>
            </> : <Note tone="pending">No risk policy. <Link href="/capital-risk">Set your limits</Link>: without them nothing is sized or approved.</Note>}
          </RSection>
          <RSection n={4} icon="plug" title="Broker connection" testId="set-connections" className="page-block" aside={<Link href="/integrations" className="linkarrow">Manage<Icon name="arrow" /></Link>}>
            {conns.isLoading ? <p className="small muted m-0">Loading…</p> : conns.isError ? <Note tone="bad">Connections could not be loaded.</Note> : list.length === 0 ? <Note tone="neutral">No broker connected. <Link href="/integrations">Connect your broker</Link> (paper trading works without one).</Note> : <>
              <KV2 label="Connections" cols={1} items={[["Connected", <span className="num">{live} of {list.length}</span>], ["Need attention", <span className="num">{warn.length}</span>]]} />
              {warn.length > 0 ? <ul className="plain small m-0">{warn.slice(0, 3).map((i) => <li key={i.id}>{i.providerName}: {i.summary.toLowerCase().replaceAll("_", " ")}</li>)}</ul> : <Note tone="ok">Every connection is working.</Note>}
            </>}
          </RSection>
          <RSection n={5} icon="gauge" title="Automatic paper trading" testId="set-auto-exec" className="page-block" aside={<Link href="/capital-risk#cr-a" className="linkarrow">Change<Icon name="arrow" /></Link>}>
            <AutoExecutionSummary />
          </RSection>
          <RSection n={6} icon="send" title="Telegram signals" testId="set-telegram" className="page-block" aside={<Link href="/capital-risk#cr-t" className="linkarrow">Change<Icon name="arrow" /></Link>}>
            <TelegramLinkSummary />
          </RSection>
          <RSection n={7} icon="gauge" title="Trading mode" testId="set-trading-mode" className="page-block" aside={<Link href="/capital-risk#cr-m" className="linkarrow">Details<Icon name="arrow" /></Link>}>
            <TradingModeSummary />
          </RSection>
        </div>
      </div>
    </>
  );
}
