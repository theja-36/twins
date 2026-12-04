"use client";
/**
 * Account & Risk · Settings (replaces classic SettingsScreen for a trader). One short card per setting with what is in force and its single next step: account, paper account and capital,
 * risk limits, broker connection (read-only), automatic paper trading, Telegram, trading mode. Settings keeps NO forms (as the classic screen): changes happen on Capital & risk, the
 * only write here is "Open a paper account" when there is none (the same request as Capital & risk).
 */
import Link from "next/link";
import type { PublicUser } from "@twins/api-contracts";
import { useCapitalProfile, useRiskPolicy } from "@/api/capitalHooks";
import { useSelectedAccount } from "@/api/controlHooks";
import { useIntegrationInstances } from "@/api/integrationHooks";
import { canView, findScreen } from "@/nav/registry";
import { formatDecimal, formatMoney } from "@/lib/format";
import { Badge, Grid, KeyValue, Loading, Panel, type Tone } from "@/ds/components";
import { AutoExecutionSummary, TelegramLinkSummary, TradingModeSummary } from "./ControlCards";
import { OpenPaperAccount } from "./CapitalRiskTab";

const LIVE = new Set(["CONNECTED", "RECEIVING_DATA", "AUTHENTICATED"]), WARN = new Set(["DELAYED", "DEGRADED", "FAILED", "EXPIRED", "DISCONNECTED"]);
const Pill = ({ tone, children }: { tone: Tone; children: string }) => <Badge tone={tone}>{children}</Badge>;

export function SettingsTab({ user }: { user: PublicUser }) {
  const sel = useSelectedAccount(), cap = useCapitalProfile(sel.accountId), pol = useRiskPolicy(sel.accountId), conns = useIntegrationInstances();
  const eff = cap.data?.effective ?? null, policy = pol.data?.policy ?? null, list = conns.data?.instances ?? [];
  const live = list.filter((i) => LIVE.has(i.summary)).length, warn = list.filter((i) => WARN.has(i.summary));
  const noAccount = !!sel.query.data && sel.accounts.length === 0, capOk = !!eff, riskOk = !!policy, connOk = list.length > 0 && warn.length === 0;
  const hub = (() => { const s = findScreen("/integrations"); return !!s && canView(user.role, s); })();
  const manage = (href: string, text: string) => <Link className="ds-btn ds-btn-sm ds-btn-ghost" href={href}>{text}</Link>;
  return (
    <div className="ds-grid">
      <Panel title="Setup at a glance">
        <div className="ds-toolbar" role="group" aria-label="Setup at a glance">
          <span className="ds-small">Account <Pill tone="ok">Signed in</Pill></span>
          <span className="ds-small">Paper capital {!sel.account ? <Pill tone="off">{noAccount ? "No account" : "Loading"}</Pill> : <Pill tone={capOk ? "ok" : "warn"}>{capOk ? "Set" : "Not set"}</Pill>}</span>
          <span className="ds-small">Risk limits {!sel.account ? <Pill tone="off">{noAccount ? "No account" : "Loading"}</Pill> : <Pill tone={riskOk ? "ok" : "warn"}>{riskOk ? "Set" : "Not set"}</Pill>}</span>
          <span className="ds-small">Broker {conns.isLoading ? <Pill tone="off">Loading</Pill> : <Pill tone={list.length === 0 ? "off" : connOk ? "ok" : "warn"}>{list.length === 0 ? "Optional" : connOk ? "Connected" : "Needs attention"}</Pill>}</span>
        </div>
      </Panel>
      <Grid cols={2}>
        <Panel title="Account" actions={manage("/account", "Manage")}>
          <div data-testid="set-account"><KeyValue rows={[["Signed in as", user.email], ["Role", user.role === "TRADER" ? "Trader" : user.role]]} />
            <p className="ds-small ds-muted ds-mt-2">Your sign-in and sessions are managed on the Account tab.</p></div>
        </Panel>
        <Panel title="Paper capital" actions={sel.account ? manage("/capital-risk", "Change") : undefined}>
          <div data-testid="set-capital">
            {noAccount ? <OpenPaperAccount /> : !sel.account ? <Loading rows={2} /> : eff ? <>
              <KeyValue rows={[["Account", <span key="a">{sel.account.name} <Badge tone="info">PAPER</Badge></span>], ["Total", <span key="t" className="ds-num">{formatMoney(eff.totalCapital, eff.currency)}</span>], ["Available", <span key="v" className="ds-num">{formatMoney(eff.availableCapital, eff.currency)}</span>]]} />
              <p className="ds-small ds-muted ds-mt-2">Trades are sized from this capital.</p>
            </> : <p className="ds-small">No capital set. <Link href="/capital-risk">Set your paper capital</Link> so trades can be sized.</p>}
          </div>
        </Panel>
        <Panel title="Risk limits" actions={sel.account ? manage("/capital-risk", policy ? "Tighten" : "Set") : undefined}>
          <div data-testid="set-risk">
            {!sel.account ? (noAccount ? <p className="ds-small ds-muted">Open a paper account first.</p> : <Loading rows={2} />) : policy ? <>
              <KeyValue rows={[["Risk per trade", <span key="r" className="ds-num">{formatDecimal(policy.riskPercent)}%</span>], ["Most loss in a day", <span key="l" className="ds-num">{formatMoney(policy.maxDailyLoss)}</span>], ["Open positions", <span key="o" className="ds-num">at most {policy.maxConcurrentPositions}</span>], ["Reward to risk", <span key="w" className="ds-num">at least {formatDecimal(policy.minRewardToRisk)}</span>]]} />
              <p className="ds-small ds-muted ds-mt-2">A later change can only tighten what the platform allows.</p>
            </> : <p className="ds-small">No risk policy. <Link href="/capital-risk">Set your limits</Link>: without them nothing is sized or approved.</p>}
          </div>
        </Panel>
        <Panel title="Broker connection" meta="Read-only" actions={hub ? manage("/integrations", "Manage") : undefined}>
          <div data-testid="set-connections">
            {conns.isLoading ? <Loading rows={2} /> : conns.isError ? <p className="ds-error-text" role="alert">Connections could not be loaded.</p> : list.length === 0
              ? <p className="ds-small">No broker connected. {hub ? <Link href="/integrations">Connect your broker</Link> : "Connect your broker in Integrations"} (paper trading works without one; a broker is never sent an order).</p>
              : <>
                <KeyValue rows={[["Connected", <span key="c" className="ds-num">{live} of {list.length}</span>], ["Need attention", <span key="n" className="ds-num">{warn.length}</span>]]} />
                {warn.length > 0 ? <ul className="ds-small ds-mt-2">{warn.slice(0, 3).map((i) => <li key={i.id}>{i.providerName}: {i.summary.toLowerCase().replaceAll("_", " ")}</li>)}</ul> : <p className="ds-small ds-muted ds-mt-2">Every connection is working.</p>}
              </>}
          </div>
        </Panel>
        <Panel title="Automatic paper trading" actions={manage("/capital-risk#cr-a", "Change")}><div data-testid="set-auto-exec"><AutoExecutionSummary /></div></Panel>
        <Panel title="Telegram signals" actions={manage("/capital-risk#cr-t", "Change")}><div data-testid="set-telegram"><TelegramLinkSummary /></div></Panel>
        <Panel title="Trading mode" actions={manage("/capital-risk#cr-m", "Details")}><div data-testid="set-trading-mode"><TradingModeSummary /></div></Panel>
      </Grid>
    </div>
  );
}
