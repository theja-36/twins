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
import { PageHead } from "@/ui/primitives";
import { Icon } from "@/ui/icons";

const LIVE = new Set(["CONNECTED", "RECEIVING_DATA", "AUTHENTICATED"]), WARN = new Set(["DELAYED", "DEGRADED", "FAILED", "EXPIRED", "DISCONNECTED"]);

function Card({ title, desc, icon, testId, action, children }: { title: string; desc: string; icon: string; testId: string; action?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section className="panel setcard" aria-labelledby={`${testId}-h`} data-testid={testId}>
      <div className="setcard-head"><span className="setcard-ic" aria-hidden="true"><Icon name={icon} /></span><div className="min-w-0"><h2 id={`${testId}-h`} className="m-0">{title}</h2><p className="xs muted m-0">{desc}</p></div>{action && <span className="setcard-act">{action}</span>}</div>
      <div className="setcard-body">{children}</div>
    </section>
  );
}

export function SettingsScreen({ user }: { user: PublicUser }) {
  const sel = useSelectedAccount(), cap = useCapitalProfile(sel.accountId), pol = useRiskPolicy(sel.accountId), conns = useIntegrationInstances();
  const eff = cap.data?.effective ?? null, policy = pol.data?.policy ?? null, list = conns.data?.instances ?? [];
  const live = list.filter((i) => LIVE.has(i.summary)).length, warn = list.filter((i) => WARN.has(i.summary));
  const noAccount = !!sel.query.data && sel.accounts.length === 0;
  return (
    <>
      <PageHead eyebrow="Trade" title="Settings" subtitle="Your account, paper capital, risk limits and data connections."><p>Your account, paper capital, risk limits and data connections. Each card shows what is in force now and its one next step.</p></PageHead>
      <div className="grid g2 settings-grid">
        <Card title="Account" icon="user" desc="Your sign-in and session" testId="set-account" action={<Link href="/account" className="linkarrow">Manage<Icon name="arrow" /></Link>}>
          <dl className="kv stack small"><dt>Signed in as</dt><dd>{user.email}</dd><dt>Role</dt><dd>{user.role === "TRADER" ? "Trader" : user.role}</dd></dl>
        </Card>
        <Card title="Paper capital" icon="wallet" desc="What trades are sized from" testId="set-capital" action={sel.account ? <Link href="/capital-risk" className="linkarrow">Change<Icon name="arrow" /></Link> : undefined}>
          {noAccount ? <OpenPaperAccount /> : !sel.account ? <p className="small muted m-0">Loading…</p> : eff ? (
            <dl className="kv stack small"><dt>Account</dt><dd>{sel.account.name} <span className="badge b-neutral">PAPER</span></dd><dt>Total</dt><dd className="num">{formatMoney(eff.totalCapital, eff.currency)}</dd><dt>Available</dt><dd className="num">{formatMoney(eff.availableCapital, eff.currency)}</dd></dl>
          ) : <p className="small m-0">No capital set. <Link href="/capital-risk">Set your paper capital</Link> so trades can be sized.</p>}
        </Card>
        <Card title="Risk limits" icon="shield" desc="The most you allow per trade and per day" testId="set-risk" action={sel.account ? <Link href="/capital-risk" className="linkarrow">{policy ? "Tighten" : "Set"}<Icon name="arrow" /></Link> : undefined}>
          {!sel.account ? <p className="small muted m-0">{noAccount ? "Open a paper account first." : "Loading…"}</p> : policy ? (
            <dl className="kv stack small"><dt>Risk per trade</dt><dd className="num">{formatDecimal(policy.riskPercent)}%</dd><dt>Most loss in a day</dt><dd className="num">{formatMoney(policy.maxDailyLoss)}</dd><dt>Open positions</dt><dd className="num">at most {policy.maxConcurrentPositions}</dd><dt>Reward to risk</dt><dd className="num">at least {formatDecimal(policy.minRewardToRisk)}</dd></dl>
          ) : <p className="small m-0">No risk policy. <Link href="/capital-risk">Set your limits</Link>: without them nothing is sized or approved.</p>}
        </Card>
        <Card title="Broker connection" icon="plug" desc="Optional: paper trading works without one" testId="set-connections" action={<Link href="/integrations" className="linkarrow">Manage<Icon name="arrow" /></Link>}>
          {conns.isLoading ? <p className="small muted m-0">Loading…</p> : conns.isError ? <p className="small m-0">Connections could not be loaded.</p> : list.length === 0 ? <p className="small m-0">No broker connected. <Link href="/integrations">Connect your broker</Link> (paper trading works without one).</p> : (
            <>
              <p className="small m-0"><b className="num">{live}</b> of <b className="num">{list.length}</b> connected{warn.length ? <>; <b>{warn.length}</b> need attention</> : null}.</p>
              {warn.length > 0 && <ul className="plain small mt-1">{warn.slice(0, 3).map((i) => <li key={i.id}>{i.providerName}: {i.summary.toLowerCase().replaceAll("_", " ")}</li>)}</ul>}
            </>
          )}
        </Card>
      </div>
    </>
  );
}
