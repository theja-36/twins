"use client";
/**
 * D5: the trader changes their OWN paper capital and risk policy. Each save is a new version, recorded with who saved it, effective from that moment. The SERVER decides: a first policy must stay
 * within the platform's limits, a later one may only tighten. FINANCIAL SAFETY: the shape checks, the request bodies and the refusal sentences are the classic ones, imported from
 * src/components/control/CapitalRiskForms.tsx (capitalProblem, policyProblem, policyBody, refusalSentence, FIELD), so this form cannot drift from the classic validation.
 */
import { useState, type FormEvent } from "react";
import { useSaveCapital, useSaveRiskPolicy } from "@/api/capitalHooks";
import type { CapitalProfileT, RiskCeilingsT, RiskPolicyT } from "@/api/capitalTypes";
import type { ApiError } from "@/state/dataState";
import { FIELD, capitalProblem, policyBody, policyProblem, refusalSentence } from "@/components/control/CapitalRiskForms";
import { Button, TextField } from "@/ds/components";

function Refusal({ e }: { e: ApiError | null }) {
  if (!e) return null;
  const text = e.code === "CONFLICT" ? "Your policy was changed elsewhere since this page loaded. Reload the page and try again." : e.status === 404 ? "This account is not available to you." : null;
  return (
    <div role="alert" className="ds-callout" data-tone="bad" data-testid="setting-refused">
      <div><strong>Not saved.</strong> {text ?? (e.reasons.length ? "" : "The server refused the change.")}
        {!text && e.reasons.length > 0 && <ul className="ds-small">{e.reasons.map((r) => <li key={r}>{refusalSentence(r)}</li>)}</ul>}</div>
    </div>
  );
}

type CapForm = { totalCapital: string; availableCapital: string; maxPositionNotionalPct: string };
export function CapitalForm({ accountId, current, onSaved }: { accountId: string; current: CapitalProfileT | null; onSaved?: (version: number) => void }) {
  const save = useSaveCapital(), [f, setF] = useState<CapForm>({ totalCapital: current?.totalCapital ?? "", availableCapital: current?.availableCapital ?? "", maxPositionNotionalPct: current?.maxPositionNotionalPct ?? "" });
  const [problem, setProblem] = useState<string | null>(null), [done, setDone] = useState<number | null>(null);
  const set = (k: keyof CapForm) => (e: { target: { value: string } }) => { setProblem(null); setDone(null); setF((p) => ({ ...p, [k]: e.target.value.trim() })); };
  const submit = (e: FormEvent) => { e.preventDefault(); const p = capitalProblem(f); setProblem(p); setDone(null); if (p) return;
    save.mutate({ accountId, totalCapital: f.totalCapital, availableCapital: f.availableCapital, maxPositionNotionalPct: f.maxPositionNotionalPct === "" ? null : f.maxPositionNotionalPct }, { onSuccess: (r) => { setDone(r.version); onSaved?.(r.version); } }); };
  return (
    <form className="ds-grid" onSubmit={submit} noValidate data-testid="capital-form" aria-label="Change your paper capital">
      <p className="ds-small">The paper capital the platform sizes your trades from. Saving makes a new version that applies from now; earlier versions stay in the history.</p>
      <TextField id="cf-t" label={FIELD["totalCapital"] as string} inputMode="decimal" value={f.totalCapital} onChange={set("totalCapital")} maxLength={20} autoComplete="off" />
      <TextField id="cf-a" label={FIELD["availableCapital"] as string} hint="Not more than total capital." inputMode="decimal" value={f.availableCapital} onChange={set("availableCapital")} maxLength={20} autoComplete="off" />
      <TextField id="cf-m" label={`${FIELD["maxPositionNotionalPct"]} (optional)`} hint="Empty means no such limit." inputMode="decimal" value={f.maxPositionNotionalPct} onChange={set("maxPositionNotionalPct")} maxLength={8} autoComplete="off" />
      <div><Button type="submit" variant="primary" disabled={save.isPending}>{save.isPending ? "Saving…" : "Save capital"}</Button></div>
      {problem && <p className="ds-error-text" role="alert">{problem}</p>}
      {done !== null && <p role="status" className="ds-small"><strong>Saved as version {done}.</strong> It applies from now.</p>}
      <Refusal e={save.isError ? save.error : null} />
    </form>
  );
}

type PolKey = "riskPercent" | "maxRiskPerTrade" | "maxDailyLoss" | "maxConcurrentPositions" | "maxLots" | "minRewardToRisk" | "allowedUnderlyings" | "maxDrawdownPct" | "maxPortfolioExposurePct" | "maxCorrelatedRiskPct";
type PolForm = Record<PolKey, string>;
const fromPolicy = (p: RiskPolicyT | null): PolForm => ({
  riskPercent: p?.riskPercent ?? "", maxRiskPerTrade: p?.maxRiskPerTrade ?? "", maxDailyLoss: p?.maxDailyLoss ?? "", maxConcurrentPositions: p ? String(p.maxConcurrentPositions) : "", maxLots: p ? String(p.maxLots) : "",
  minRewardToRisk: p?.minRewardToRisk ?? "", allowedUnderlyings: p?.allowedUnderlyings.join(", ") ?? "", maxDrawdownPct: p?.maxDrawdownPct ?? "", maxPortfolioExposurePct: p?.maxPortfolioExposurePct ?? "", maxCorrelatedRiskPct: p?.maxCorrelatedRiskPct ?? "",
});
const FIELDS: Array<{ k: PolKey; mode: "decimal" | "numeric" | "text"; optional?: boolean; hint?: string }> = [
  { k: "riskPercent", mode: "decimal" }, { k: "maxRiskPerTrade", mode: "decimal", optional: true, hint: "Empty means no amount limit of your own." }, { k: "maxDailyLoss", mode: "decimal" },
  { k: "maxConcurrentPositions", mode: "numeric" }, { k: "maxLots", mode: "numeric" }, { k: "minRewardToRisk", mode: "decimal", hint: "For example 1.5: the first target must be at least 1.5 times as far as the stop." },
  { k: "allowedUnderlyings", mode: "text", optional: true, hint: "Separated by commas. Empty means any underlying." }, { k: "maxDrawdownPct", mode: "decimal", optional: true },
  { k: "maxPortfolioExposurePct", mode: "decimal", optional: true, hint: "Empty means the platform's limit applies." }, { k: "maxCorrelatedRiskPct", mode: "decimal", optional: true, hint: "Empty means the platform's limit applies." },
];
export function RiskPolicyForm({ accountId, current, ceilings, onSaved }: { accountId: string; current: RiskPolicyT | null; ceilings: RiskCeilingsT; onSaved?: (version: number) => void }) {
  const save = useSaveRiskPolicy(), [f, setF] = useState<PolForm>(fromPolicy(current)), [problem, setProblem] = useState<string | null>(null), [done, setDone] = useState<number | null>(null);
  const set = (k: PolKey) => (e: { target: { value: string } }) => { setProblem(null); setDone(null); setF((p) => ({ ...p, [k]: e.target.value })); };
  const submit = (e: FormEvent) => { e.preventDefault(); const p = policyProblem(f); setProblem(p); setDone(null); if (p) return; save.mutate(policyBody(accountId, f), { onSuccess: (r) => { setDone(r.version); onSaved?.(r.version); } }); };
  return (
    <form className="ds-grid" onSubmit={submit} noValidate data-testid="policy-form" aria-label="Change your risk policy">
      <p className="ds-small">{current ? "You can tighten any limit below. A change that would loosen a limit is refused: loosening is done by an operator." : "Your first risk policy. Every limit must stay within the platform's limits below. After this, you can only tighten."}</p>
      <ul className="ds-small" data-testid="policy-ceilings" aria-label="The platform's limits">
        <li>Risk per trade: at most <strong className="ds-num">{ceilings.maxRiskPct}%</strong> of capital.</li>
        <li>Most risk per trade (amount): {ceilings.maxRiskAmount === null ? "no platform amount limit is set" : <>at most <strong className="ds-num">{ceilings.maxRiskAmount}</strong></>}.</li>
        <li>Most portfolio exposure: at most <strong className="ds-num">{ceilings.maxExposurePct}%</strong>. Most risk in related positions: at most <strong className="ds-num">{ceilings.maxGroupRiskPct}%</strong>.</li>
      </ul>
      {FIELDS.map(({ k, mode, optional, hint }) => (
        <TextField key={k} id={`rp-${k}`} label={optional ? `${FIELD[k]} (optional)` : (FIELD[k] as string)} hint={hint} inputMode={mode === "text" ? undefined : mode} value={f[k]} onChange={set(k)} maxLength={k === "allowedUnderlyings" ? 400 : 20} autoComplete="off" />
      ))}
      <div><Button type="submit" variant="primary" disabled={save.isPending}>{save.isPending ? "Saving…" : "Save risk policy"}</Button></div>
      {problem && <p className="ds-error-text" role="alert">{problem}</p>}
      {done !== null && <p role="status" className="ds-small"><strong>Saved as version {done}.</strong> It applies from now to new decisions.</p>}
      <Refusal e={save.isError ? save.error : null} />
    </form>
  );
}
