"use client";
import Link from "next/link";
import { useState } from "react";
import { useCapitalProfile, useOpenPaperAccount, useRiskControls, useRiskPolicy } from "@/api/capitalHooks";
import { usePortfolio, useSelectedAccount } from "@/api/controlHooks";
import type { CapitalProfileT, RiskControlT } from "@/api/capitalTypes";
import { deriveState } from "@/state/dataState";
import { formatDecimal, formatIst, formatMoney } from "@/lib/format";
import { AvailabilityBadge, PnlValue, ProvenanceBadge } from "@/ui/badges";
import { Banner, Button, PageHead } from "@/ui/primitives";
import { DataTable } from "@/ui/table";
import { DataRegion, PlannedPanel } from "@/ui/state";
import { LoadedAt, Section } from "@/components/desk/parts";
import { Facts, Meter } from "@/ui/workstation";
import { MetricStrip, WorkArea } from "@/ui/trading";
import { CapitalForm, RiskPolicyForm } from "./CapitalRiskForms";
import { StressSection } from "./StressSection";
import { AutoExecutionCard } from "./AutoExecutionCard";
import { TelegramLinkCard } from "./TelegramLinkCard";
import { TradingModeCard } from "./TradingModeCard";

const NOT_SET = <span className="muted">not set</span>;
const money = (v: string | null, cur = "INR") => (v === null ? NOT_SET : <span className="num">{formatMoney(v, cur)}</span>);
const pct = (v: string | null) => (v === null ? NOT_SET : <span className="num">{formatDecimal(v)}%</span>);
const KIND_LABEL: Record<RiskControlT["kind"], string> = { KILL_SWITCH: "Kill switch", DAILY_LOSS_HALT: "Daily loss halt", DRAWDOWN_HALT: "Drawdown halt", RESTRICTION: "Restriction" };
/** Halts and the kill switch stop new risk; a restriction narrows it. Text, not colour alone. */
const isHalt = (c: RiskControlT) => c.kind !== "RESTRICTION";
const scopeText = (c: RiskControlT): string => (c.userId === null ? "Platform-wide" : "Your account") + (c.scopeKey ? ` · ${c.scope.toLowerCase()} ${c.scopeKey}` : ` · ${c.scope.toLowerCase()}`);

/**
 * Capital & Risk (PAPER): the capital profile and risk policy in force for the selected account, the exposure the backend reports, and every active control (halts, kill switch, restrictions).
 * Every figure is exactly what the backend sent: money and limits stay decimal strings, an unset limit says "not set" (never zero), and nothing is computed, estimated or defaulted here. The trader can save their OWN capital and a policy (D5): the
 * server keeps the platform's limits and lets a later policy only tighten; this screen sends what was typed and reports the answer. Live drawdown, circuit-breaker state and the risk-event history have no read route, and are listed as unavailable rather than invented.
 */
export function CapitalRiskScreen() {
  const [saved, setSaved] = useState<string | null>(null);
  const sel = useSelectedAccount(), cap = useCapitalProfile(sel.accountId), pol = useRiskPolicy(sel.accountId), ctl = useRiskControls(), pf = usePortfolio(sel.accountId);
  const accountsState = deriveState({ loading: sel.query.isLoading, error: sel.query.error, hasData: !!sel.query.data, empty: sel.accounts.length === 0, privateRoute: true });
  const st = (q: { isLoading: boolean; error: unknown; data: unknown }) => deriveState({ loading: q.isLoading, error: q.error, hasData: !!q.data, empty: false, privateRoute: true });
  const versions = cap.data?.versions ?? [], eff = cap.data?.effective ?? null, policy = pol.data?.policy ?? null, controls = ctl.data?.controls ?? [], halts = controls.filter(isHalt), facts = pf.data?.facts ?? null;
  const versionCols = [
    { key: "v", header: "Version", render: (r: CapitalProfileT) => <span className="num">v{r.version}</span> },
    { key: "t", header: "Total capital", align: "right" as const, render: (r: CapitalProfileT) => <span className="num">{formatMoney(r.totalCapital, r.currency)}</span> },
    { key: "a", header: "Available", align: "right" as const, render: (r: CapitalProfileT) => <span className="num">{formatMoney(r.availableCapital, r.currency)}</span> },
    { key: "m", header: "Max position notional", align: "right" as const, hideOnMobile: true, render: (r: CapitalProfileT) => pct(r.maxPositionNotionalPct) },
    { key: "e", header: "Effective from", render: (r: CapitalProfileT) => formatIst(r.effectiveFrom) },
  ];
  const controlCols = [
    { key: "k", header: "Control", render: (c: RiskControlT) => <b>{KIND_LABEL[c.kind]}</b> },
    { key: "s", header: "Applies to", render: (c: RiskControlT) => scopeText(c) },
    { key: "r", header: "Reason", hideOnMobile: true, render: (c: RiskControlT) => c.reason },
    { key: "w", header: "Set", render: (c: RiskControlT) => formatIst(c.setAt) },
    { key: "x", header: "Expires", render: (c: RiskControlT) => (c.expiresAt ? formatIst(c.expiresAt) : "until an owner clears it") },
  ];
  const controlsSection = (
  <Section id="cr-k" title="Active controls and halts" aside={<LoadedAt updatedAt={ctl.dataUpdatedAt} />}>
    <DataRegion state={st(ctl)} what="risk controls" deniedNote="Risk controls are private to a trader." emptyHint="No control is in force." onRetry={() => void ctl.refetch()}>
      {controls.length === 0 ? <p className="small muted m-0">No halt, kill switch or restriction is in force for you or the platform.</p> : <DataTable caption="Active risk controls" columns={controlCols} rows={controls} rowKey={(c) => c.id} wide />}
    </DataRegion>
  </Section>
  );
  const capitalSide = sel.account && (
    <Section id="cr-c" title={`Capital in force: ${sel.account.name}`} aside={<LoadedAt updatedAt={cap.dataUpdatedAt} />}>
      <DataRegion state={st(cap)} what="the capital profile" deniedNote="This account is not available to you." onRetry={() => void cap.refetch()}>
        {eff ? (
          <dl className="kv">
            <dt>Total capital</dt><dd>{money(eff.totalCapital, eff.currency)}</dd>
            <dt>Available capital</dt><dd>{money(eff.availableCapital, eff.currency)}</dd>
            <dt>Max position notional</dt><dd>{pct(eff.maxPositionNotionalPct)}</dd>
            <dt>Profile version</dt><dd className="num">v{eff.version}</dd>
            <dt>Effective from</dt><dd>{formatIst(eff.effectiveFrom)}</dd>
          </dl>
        ) : <PlannedPanel title="No capital profile in force" kind="UNAVAILABLE">{versions.length > 0 ? "A capital profile exists but none is effective right now (it takes effect in the future). Nothing is estimated." : "No capital profile has been recorded for this account. Set it under “Change your capital and limits”; until then the backend sizes nothing."}</PlannedPanel>}
        {versions.length > 0 && <details className="explain mt-3"><summary>Profile history ({versions.length})</summary><DataTable caption="Capital profile versions (latest first as sent)" columns={versionCols} rows={versions} rowKey={(r) => r.id} /></details>}
      </DataRegion>
    </Section>
  );
  return (
    <>
      <PageHead eyebrow="Trade" title="Capital & Risk" subtitle="Your paper capital, risk policy and the controls in force." status={<ProvenanceBadge kind="PAPER" />}
        facts={sel.account ? <><span>Account <b>{sel.account.name}</b></span>{policy && <span>Policy v{policy.version}</span>}{eff && <span>Capital profile v{eff.version}</span>}</> : undefined}>
        <p>The capital and risk limits in force for the selected account, the exposure reported, and every active halt or restriction. You can set your own capital, and set or tighten your risk limits; halts and controls are not changed here.</p>
      </PageHead>
      <div className="grid">
        {sel.query.data && sel.accounts.length === 0 && <OpenPaperAccount />}
        <Section id="cr-m" title="Trading mode"><TradingModeCard /></Section>
        <DataRegion state={accountsState} what="accounts" deniedNote="Capital and risk are private to a trading account." emptyHint="You have no trading account yet. Open a paper account above to set your capital and limits." onRetry={() => void sel.query.refetch()}>
          {sel.account && (
            <div className="grid">
              {halts.length > 0 && <Banner label="HALT IN FORCE">{halts.map((h) => KIND_LABEL[h.kind]).join(", ")}: new risk is blocked by the backend while this stands. Only the operator clears it.</Banner>}
              <MetricStrip label="Risk at a glance" items={[
                { label: "Trading status", value: halts.length > 0 ? <span className="badge b-bad">HALTED</span> : ctl.data ? <span className="badge b-ok">NO HALT</span> : <span className="muted small">loading</span>, sub: halts.length > 0 ? "new risk is blocked" : ctl.data ? "no halt or kill switch in force" : undefined, testId: "risk-status" },
                { label: "Paper capital", value: eff ? money(eff.totalCapital, eff.currency) : NOT_SET, sub: eff ? `profile v${eff.version}` : "no profile" },
                { label: "Available capital", value: eff ? money(eff.availableCapital, eff.currency) : NOT_SET },
                { label: "Risk per trade", value: policy ? pct(policy.riskPercent) : NOT_SET, sub: policy ? <>max {money(policy.maxRiskPerTrade)}</> : "no policy" },
                { label: "Daily loss limit", value: policy ? money(policy.maxDailyLoss) : NOT_SET },
                { label: "Open positions", value: facts ? <span className="num">{facts.openPositions}{policy ? ` of ${policy.maxConcurrentPositions}` : ""}</span> : <span className="muted small">not reported</span>, sub: policy ? "limit from your policy" : undefined },
              ]} />
              <p className="xs muted m-0">PAPER: live trading is disabled. Capital here is simulated paper capital, not a broker balance.</p>
              <WorkArea railLabel="Capital in force and what is not available" rail={<>
                {capitalSide}
                <Section id="cr-n" title="Not available" folded>
                  <ul className="plain rows-gap">
                    {[["Current drawdown", "The backend exposes the drawdown limit but no live drawdown reading to the browser."], ["Circuit-breaker state", "Circuit breakers are enforced by the backend; their state has no read route yet."], ["Risk-event history", "Risk events are recorded in the audit trail; there is no browser read route for them yet."], ["Changing capital or limits", "There is no write route. The operator changes capital and policy; this screen never edits them."]].map(([t, d]) => (
                      <li key={t}><AvailabilityBadge kind="UNAVAILABLE" /> <b>{t}</b><div className="small muted">{d}</div></li>
                    ))}
                  </ul>
                </Section>
              </>} main={<>
                <Section id="cr-e" title="Exposure and utilisation" aside={<LoadedAt updatedAt={pf.dataUpdatedAt} />}>
                  <DataRegion state={st(pf)} what="exposure facts" deniedNote="This account is not available to you." onRetry={() => void pf.refetch()}>
                    {facts ? (
                      <>
                        <div className="meters">
                          <Meter label="Capital allocated" used={facts.allocatedNotional} limit={eff?.totalCapital ?? null} usedText={<span className="num">{formatMoney(facts.allocatedNotional)}</span>} limitText={eff ? <span className="num">{formatMoney(eff.totalCapital, eff.currency)}</span> : <span className="muted">no capital in force</span>} />
                          <Meter label="Concurrent positions" used={facts.openPositions} limit={policy?.maxConcurrentPositions ?? null} usedText={<span className="num">{facts.openPositions}</span>} limitText={policy ? <span className="num">{policy.maxConcurrentPositions}</span> : <span className="muted">no policy</span>} />
                          <Meter label="Drawdown" used={null} limit={null} usedText={<AvailabilityBadge kind="UNAVAILABLE" />} limitText={policy ? <>a {pct(policy.maxDrawdownPct)} limit</> : <span className="muted">no policy</span>} note="No live drawdown reading reaches the browser." />
                        </div>
                        <dl className="kv-compact mt-4" aria-label="Exposure reported by the backend">
                          <dt>Open paper positions</dt><dd className="num">{facts.openPositions}</dd>
                          <dt>Allocated notional (at entry price)</dt><dd className="num">{formatMoney(facts.allocatedNotional)}</dd>
                          <dt>Unallocated capital</dt><dd>{facts.unallocatedCapital === null ? <span className="muted">not set</span> : <span className="num">{formatMoney(facts.unallocatedCapital)}</span>}</dd>
                          <dt>Realised result</dt><dd><PnlValue value={facts.realizedPnl} /></dd>
                        </dl>
                      </>
                    ) : <PlannedPanel title="Exposure" kind="UNAVAILABLE">The backend returned no facts for this account. None are inferred.</PlannedPanel>}
                    <p className="xs muted m-0 mt-3">Positions are on <Link href="/portfolio">Portfolio</Link> and <Link href="/paper">Paper Trading</Link>.</p>
                  </DataRegion>
                </Section>
                <StressSection accountId={sel.account.id} />
                <Section id="cr-p" title="Risk policy in force" aside={<LoadedAt updatedAt={pol.dataUpdatedAt} />}>
                  <DataRegion state={st(pol)} what="the risk policy" deniedNote="This account is not available to you." onRetry={() => void pol.refetch()}>
                    {policy ? (
                      <Facts label="Risk limits" items={[
                        ["Risk per trade", <>{pct(policy.riskPercent)} of capital</>], ["Max risk per trade (amount)", money(policy.maxRiskPerTrade)], ["Max daily loss", money(policy.maxDailyLoss)],
                        ["Max concurrent positions", <span className="num">{policy.maxConcurrentPositions}</span>], ["Max lots", <span className="num">{policy.maxLots}</span>], ["Minimum reward to risk", <span className="num">{formatDecimal(policy.minRewardToRisk)}</span>],
                        ["Max drawdown", pct(policy.maxDrawdownPct)], ["Max portfolio exposure", pct(policy.maxPortfolioExposurePct)], ["Max correlated risk", pct(policy.maxCorrelatedRiskPct)],
                        ["Allowed underlyings", policy.allowedUnderlyings.length === 0 ? <span className="muted">no restriction</span> : policy.allowedUnderlyings.join(", ")],
                        ["Policy version", <span className="num">v{policy.version} · effective {formatIst(policy.effectiveFrom)}</span>],
                      ]} />
                    ) : <PlannedPanel title="No risk policy in force" kind="UNAVAILABLE">No risk policy is effective for this account right now. The backend does not size or approve without one; nothing is assumed here. Set one under “Change your capital and limits”.</PlannedPanel>}
                  </DataRegion>
                </Section>
                {controlsSection}
                <Section id="cr-w" title="Change your capital and limits">
                  <p className="small muted m-0 mb-2">Each save is recorded with your name and applies from that moment. Earlier versions stay in the history.</p>
                  {saved && <p role="status" className="small m-0 mb-2" data-testid="setting-saved"><b>{saved}</b> It applies from now.</p>}
                  <details className="more" data-testid="capital-change"><summary>Capital</summary><CapitalForm key={`c-${eff?.version ?? 0}`} accountId={sel.account.id} current={eff} onSaved={(v) => setSaved(`Capital saved as version ${v}.`)} /></details>
                  {pol.data ? <details className="more" data-testid="policy-change"><summary>Risk policy</summary><RiskPolicyForm key={`p-${policy?.version ?? 0}`} accountId={sel.account.id} current={policy} ceilings={pol.data.ceilings} onSaved={(v) => setSaved(`Risk policy saved as version ${v}.`)} /></details>
                    : <p className="small muted m-0">The risk policy form appears once the current policy has loaded.</p>}
                </Section>
                <Section id="cr-a" title="Automatic paper trading"><AutoExecutionCard /></Section>
                <Section id="cr-t" title="Telegram signals"><TelegramLinkCard /></Section>
              </>} />
            </div>
          )}
        </DataRegion>
        {!sel.account && controlsSection}
      </div>
    </>
  );
}

/** A trader with no account opens their own PAPER account here (one per trader). Paper only: simulated capital, no broker. */
export function OpenPaperAccount() {
  const open = useOpenPaperAccount();
  return (
    <Banner tone="info" label="NO ACCOUNT">
      <span data-testid="open-paper-account">You have no trading account yet. A paper account holds your simulated capital, limits, paper orders and positions; nothing reaches a broker.{" "}
        <Button variant="primary" disabled={open.isPending} onClick={() => open.mutate({})}>Open a paper account</Button>
        {open.isError && <span role="alert" className="small block mt-1">The account could not be opened. Try again.</span>}
      </span>
    </Banner>
  );
}

