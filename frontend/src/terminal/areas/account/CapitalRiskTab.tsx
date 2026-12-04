"use client";
/**
 * Account & Risk · Capital & risk (replaces classic CapitalRiskScreen). The capital profile and risk policy in force for the selected account, the exposure the backend reports, every
 * active control (halts, kill switch, restrictions), the stress test, and the trader's own writes: open a paper account, save capital, save or tighten the risk policy (D5), the trading
 * mode (Paper only; Live locked), automatic paper trading and the Telegram link. Every figure is exactly what the backend sent; an unset limit says "not set" (never zero).
 *
 * Classic defect fixed: the classic "Not available" list said "Changing capital or limits: there is no write route". That is false: POST /capital/profile and POST /risk/policy exist
 * (useSaveCapital / useSaveRiskPolicy) and are used below. What a trader cannot change here is a halt, the kill switch or a restriction (operator only), and loosening a limit.
 */
import Link from "next/link";
import { useState } from "react";
import { useCapitalProfile, useOpenPaperAccount, useRiskControls, useRiskPolicy } from "@/api/capitalHooks";
import { usePortfolio, useSelectedAccount } from "@/api/controlHooks";
import type { CapitalProfileT, RiskControlT } from "@/api/capitalTypes";
import { formatDecimal, formatIst, formatMoney } from "@/lib/format";
import { Badge, Button, Callout, DataTable, EmptyState, Freshness, Grid, KeyValue, Metric, Metrics, Panel } from "@/ds/components";
import { AutoExecutionCard, TelegramLinkCard, TradingModeCard } from "./ControlCards";
import { CapitalForm, RiskPolicyForm } from "./RiskForms";
import { StressPanel } from "./Stress";
import { Region } from "./parts";

const NOT_SET = <span className="ds-muted">not set</span>;
const money = (v: string | null, cur = "INR") => (v === null ? NOT_SET : <span className="ds-num">{formatMoney(v, cur)}</span>);
const pct = (v: string | null) => (v === null ? NOT_SET : <span className="ds-num">{formatDecimal(v)}%</span>);
const at = (ms: number) => (ms ? new Date(ms).toISOString() : null);
const KIND_LABEL: Record<RiskControlT["kind"], string> = { KILL_SWITCH: "Kill switch", DAILY_LOSS_HALT: "Daily loss halt", DRAWDOWN_HALT: "Drawdown halt", RESTRICTION: "Restriction" };
const isHalt = (c: RiskControlT) => c.kind !== "RESTRICTION";
const scopeText = (c: RiskControlT): string => (c.userId === null ? "Platform-wide" : "Your account") + (c.scopeKey ? ` · ${c.scope.toLowerCase()} ${c.scopeKey}` : ` · ${c.scope.toLowerCase()}`);

/** A trader with no account opens their own PAPER account (one per trader; a repeat returns it). The body is the classic one: {}. */
export function OpenPaperAccount() {
  const open = useOpenPaperAccount();
  return (
    <Callout tone="info">
      <div data-testid="open-paper-account"><strong>No trading account yet.</strong> A paper account holds your simulated capital, limits, paper orders and positions; nothing reaches a broker.
        <div className="ds-mt-2"><Button variant="primary" disabled={open.isPending} onClick={() => open.mutate({})}>Open a paper account</Button></div>
        {open.isError && <p role="alert" className="ds-error-text ds-mt-2">The account could not be opened. Try again.</p>}
      </div>
    </Callout>
  );
}

function ControlsPanel() {
  const ctl = useRiskControls();
  return (
    <Panel title="Active controls and halts" id="cr-k" meta={<Freshness at={at(ctl.dataUpdatedAt)} staleAfterSec={120} />} flush>
      <Region q={ctl} what="risk controls" deniedNote="Risk controls are private to a trader." isEmpty={(d) => d.controls.length === 0} empty={<EmptyState title="No control in force">No halt, kill switch or restriction is in force for you or the platform.</EmptyState>}>{(d) => (
        <DataTable<RiskControlT> caption="Active risk controls" rows={d.controls} rowKey={(c) => c.id} columns={[
          { key: "k", header: "Control", render: (c) => <strong>{KIND_LABEL[c.kind]}</strong> }, { key: "s", header: "Applies to", render: (c) => scopeText(c) },
          { key: "r", header: "Reason", render: (c) => c.reason }, { key: "w", header: "Set", render: (c) => formatIst(c.setAt) },
          { key: "x", header: "Expires", render: (c) => (c.expiresAt ? formatIst(c.expiresAt) : "until an owner clears it") },
        ]} />)}</Region>
      <p className="ds-panel-body ds-xsmall ds-muted">Halts and restrictions are set and cleared by the operator only; nothing here changes them.</p>
    </Panel>
  );
}

export function CapitalRiskTab() {
  const [saved, setSaved] = useState<string | null>(null);
  const sel = useSelectedAccount(), cap = useCapitalProfile(sel.accountId), pol = useRiskPolicy(sel.accountId), ctl = useRiskControls(), pf = usePortfolio(sel.accountId);
  const versions = cap.data?.versions ?? [], eff = cap.data?.effective ?? null, policy = pol.data?.policy ?? null, halts = (ctl.data?.controls ?? []).filter(isHalt), facts = pf.data?.facts ?? null;
  const noAccount = !!sel.query.data && sel.accounts.length === 0;
  return (
    <div className="ds-grid">
      {noAccount && <OpenPaperAccount />}
      <Panel title="Trading mode" id="cr-m" meta={<Badge tone="info">Paper only</Badge>}><TradingModeCard /></Panel>
      <Region q={sel.query} what="accounts" deniedNote="Capital and risk are private to a trading account." isEmpty={() => sel.accounts.length === 0}
        empty={<EmptyState title="No trading account yet">Open a paper account above to set your capital and limits.</EmptyState>}>{() => sel.account && (
        <div className="ds-grid">
          {halts.length > 0 && <Callout tone="bad"><span role="alert"><strong>Halt in force: {halts.map((h) => KIND_LABEL[h.kind]).join(", ")}.</strong> New risk is blocked by the backend while this stands. Only the operator clears it.</span></Callout>}
          <Metrics label="Risk at a glance">
            <Metric label="Trading status" source="Risk controls (server)" value={ctl.data ? (halts.length > 0 ? "HALTED" : "NO HALT") : null} sub={ctl.data ? (halts.length > 0 ? "new risk is blocked" : "no halt or kill switch in force") : undefined} missingReason={ctl.isLoading ? "Loading" : "Controls not loaded"} />
            <Metric label="Paper capital" source="Capital profile (server)" value={eff ? formatMoney(eff.totalCapital, eff.currency) : null} sub={eff ? `profile v${eff.version}` : undefined} missingReason="not set: no profile" />
            <Metric label="Available capital" source="Capital profile (server)" value={eff ? formatMoney(eff.availableCapital, eff.currency) : null} missingReason="not set" />
            <Metric label="Risk per trade" source="Risk policy (server)" value={policy ? `${formatDecimal(policy.riskPercent)}%` : null} sub={policy ? (policy.maxRiskPerTrade === null ? "no amount limit" : `max ${formatMoney(policy.maxRiskPerTrade)}`) : undefined} missingReason="not set: no policy" />
            <Metric label="Daily loss limit" source="Risk policy (server)" value={policy ? formatMoney(policy.maxDailyLoss) : null} missingReason="not set: no policy" />
            <Metric label="Open positions" source="Portfolio facts (server)" value={facts ? `${facts.openPositions}${policy ? ` of ${policy.maxConcurrentPositions}` : ""}` : null} sub={policy ? "limit from your policy" : undefined} missingReason="not reported" />
          </Metrics>
          <p className="ds-xsmall ds-muted">PAPER: live trading is disabled. Capital here is simulated paper capital, not a broker balance.</p>
          <Grid main>
            <div className="ds-grid">
              <Panel title="Exposure and utilisation" id="cr-e" meta={<Freshness at={at(pf.dataUpdatedAt)} staleAfterSec={300} />}>
                <Region q={pf} what="exposure facts" deniedNote="This account is not available to you.">{(d) => d.facts ? (
                  <KeyValue rows={[
                    ["Capital allocated", <span key="a"><span className="ds-num">{formatMoney(d.facts.allocatedNotional)}</span> of {eff ? <span className="ds-num">{formatMoney(eff.totalCapital, eff.currency)}</span> : <span className="ds-muted">no capital in force</span>}</span>],
                    ["Concurrent positions", <span key="c"><span className="ds-num">{d.facts.openPositions}</span> of {policy ? <span className="ds-num">{policy.maxConcurrentPositions}</span> : <span className="ds-muted">no policy</span>}</span>],
                    ["Drawdown", <span key="d"><Badge>Unavailable</Badge> {policy ? <>a {pct(policy.maxDrawdownPct)} limit</> : <span className="ds-muted">no policy</span>} <span className="ds-xsmall ds-muted">No live drawdown reading reaches the browser.</span></span>],
                    ["Unallocated capital", d.facts.unallocatedCapital === null ? NOT_SET : <span key="u" className="ds-num">{formatMoney(d.facts.unallocatedCapital)}</span>],
                    ["Realised result", <span key="r" className="ds-num">{formatMoney(d.facts.realizedPnl)}</span>],
                  ]} />
                ) : <EmptyState title="No exposure facts">The backend returned no facts for this account. None are inferred.</EmptyState>}</Region>
                <p className="ds-xsmall ds-muted ds-mt-2">Positions are on <Link href="/portfolio">Portfolio</Link> and <Link href="/paper">Orders &amp; fills</Link>.</p>
              </Panel>
              <StressPanel accountId={sel.account.id} />
              <Panel title="Risk policy in force" id="cr-p" meta={<Freshness at={at(pol.dataUpdatedAt)} staleAfterSec={300} />}>
                <Region q={pol} what="risk policy" deniedNote="This account is not available to you.">{() => policy ? (
                  <KeyValue rows={[
                    ["Risk per trade", <span key="a">{pct(policy.riskPercent)} of capital</span>], ["Max risk per trade (amount)", money(policy.maxRiskPerTrade)], ["Max daily loss", money(policy.maxDailyLoss)],
                    ["Max concurrent positions", <span key="b" className="ds-num">{policy.maxConcurrentPositions}</span>], ["Max lots", <span key="c" className="ds-num">{policy.maxLots}</span>], ["Minimum reward to risk", <span key="d" className="ds-num">{formatDecimal(policy.minRewardToRisk)}</span>],
                    ["Max drawdown", pct(policy.maxDrawdownPct)], ["Max portfolio exposure", pct(policy.maxPortfolioExposurePct)], ["Max correlated risk", pct(policy.maxCorrelatedRiskPct)],
                    ["Allowed underlyings", policy.allowedUnderlyings.length === 0 ? <span key="e" className="ds-muted">no restriction</span> : policy.allowedUnderlyings.join(", ")],
                    ["Policy version", <span key="f" className="ds-num">v{policy.version} · effective {formatIst(policy.effectiveFrom)}</span>],
                  ]} />
                ) : <EmptyState title="No risk policy in force">No risk policy is effective for this account right now. The backend does not size or approve without one; nothing is assumed here. Set one under &ldquo;Change your capital and limits&rdquo;.</EmptyState>}</Region>
              </Panel>
              <ControlsPanel />
              <Panel title="Change your capital and limits" id="cr-w">
                <div className="ds-grid">
                  <p className="ds-small ds-muted">Each save is recorded with your name and applies from that moment. Earlier versions stay in the history. A later policy can only tighten a limit; loosening is done by an operator.</p>
                  {saved && <p role="status" className="ds-small" data-testid="setting-saved"><strong>{saved}</strong> It applies from now.</p>}
                  <details data-testid="capital-change"><summary className="ds-strong">Capital</summary><CapitalForm key={`c-${eff?.version ?? 0}`} accountId={sel.account.id} current={eff} onSaved={(v) => setSaved(`Capital saved as version ${v}.`)} /></details>
                  {pol.data ? <details data-testid="policy-change"><summary className="ds-strong">Risk policy</summary><RiskPolicyForm key={`p-${policy?.version ?? 0}`} accountId={sel.account.id} current={policy} ceilings={pol.data.ceilings} onSaved={(v) => setSaved(`Risk policy saved as version ${v}.`)} /></details>
                    : <p className="ds-small ds-muted">The risk policy form appears once the current policy has loaded.</p>}
                </div>
              </Panel>
              <Panel title="Automatic paper trading" id="cr-a" meta={<Badge tone="info">Paper only</Badge>}><AutoExecutionCard /></Panel>
              <Panel title="Telegram signals" id="cr-t"><TelegramLinkCard /></Panel>
            </div>
            <div className="ds-grid">
              <Panel title={`Capital in force: ${sel.account.name}`} id="cr-c" meta={<Freshness at={at(cap.dataUpdatedAt)} staleAfterSec={300} />}>
                <Region q={cap} what="capital profile" deniedNote="This account is not available to you.">{() => (
                  <div className="ds-grid">
                    {eff ? <KeyValue rows={[["Total capital", money(eff.totalCapital, eff.currency)], ["Available capital", money(eff.availableCapital, eff.currency)], ["Max position notional", pct(eff.maxPositionNotionalPct)], ["Profile version", <span key="v" className="ds-num">v{eff.version}</span>], ["Effective from", formatIst(eff.effectiveFrom)]]} />
                      : <EmptyState title="No capital profile in force">{versions.length > 0 ? "A capital profile exists but none is effective right now (it takes effect in the future). Nothing is estimated." : "No capital profile has been recorded for this account. Set it under “Change your capital and limits”; until then the backend sizes nothing."}</EmptyState>}
                    {versions.length > 0 && <details><summary className="ds-small">Profile history ({versions.length})</summary>
                      <DataTable<CapitalProfileT> caption="Capital profile versions (latest first as sent)" rows={versions} rowKey={(r) => r.id} columns={[
                        { key: "v", header: "Version", render: (r) => <span className="ds-num">v{r.version}</span> },
                        { key: "t", header: "Total capital", num: true, render: (r) => <span className="ds-num">{formatMoney(r.totalCapital, r.currency)}</span> },
                        { key: "a", header: "Available", num: true, render: (r) => <span className="ds-num">{formatMoney(r.availableCapital, r.currency)}</span> },
                        { key: "m", header: "Max position notional", num: true, render: (r) => pct(r.maxPositionNotionalPct) },
                        { key: "e", header: "Effective from", render: (r) => formatIst(r.effectiveFrom) },
                      ]} /></details>}
                  </div>
                )}</Region>
              </Panel>
              <Panel title="What you can and cannot change here">
                <ul className="ds-small">
                  <li><Badge tone="ok">Yes</Badge> <strong>Your capital and risk limits.</strong> Saved here as a new version (POST capital profile / risk policy); a later policy can only tighten.</li>
                  <li className="ds-mt-2"><Badge>No</Badge> <strong>Halts, kill switch and restrictions.</strong> Set and cleared by the operator only.</li>
                  <li className="ds-mt-2"><Badge>Unavailable</Badge> <strong>Current drawdown.</strong> The backend exposes the drawdown limit but no live drawdown reading to the browser.</li>
                  <li className="ds-mt-2"><Badge>Unavailable</Badge> <strong>Circuit-breaker state.</strong> Circuit breakers are enforced by the backend; their state has no read route yet.</li>
                  <li className="ds-mt-2"><Badge>Unavailable</Badge> <strong>Risk-event history.</strong> Risk events are recorded in the audit trail; there is no browser read route for them yet.</li>
                </ul>
              </Panel>
            </div>
          </Grid>
        </div>
      )}</Region>
      {!sel.account && <ControlsPanel />}
    </div>
  );
}
