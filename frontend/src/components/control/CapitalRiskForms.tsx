"use client";
/**
 * D5: the trader changes their OWN capital profile and risk policy here. Each save is a new version, recorded with who saved it, effective from that moment (never back-dated).
 * The SERVER decides: a first policy must stay within the platform's limits (shown below, from the operator's settings); a later one may only TIGHTEN a limit, never loosen it.
 * These forms check the shape of what is typed so a mistake is caught early, and report the server's answer in plain words. They compute no limit and choose no value.
 */
import { useState, type FormEvent, type ReactNode } from "react";
import { useSaveCapital, useSaveRiskPolicy } from "@/api/capitalHooks";
import type { CapitalProfileT, PolicySetBodyT, RiskCeilingsT, RiskPolicyT } from "@/api/capitalTypes";
import { ApiError } from "@/state/dataState";
import { Button } from "@/ui/primitives";

const DEC = /^(0|[1-9][0-9]{0,12})(\.[0-9]{1,4})?$/, INT = /^[1-9][0-9]{0,5}$/, SYM = /^[A-Z][A-Z0-9&_-]{0,29}$/;
const Field = ({ id, label, hint, children }: { id: string; label: string; hint?: ReactNode; children: ReactNode }) => <div className="field"><label htmlFor={id}>{label}</label>{children}{hint && <div className="xs muted">{hint}</div>}</div>;

/** The field names the server uses, in the words the screen uses. */
export const FIELD: Record<string, string> = {
  totalCapital: "Total capital", availableCapital: "Available capital", maxPositionNotionalPct: "Largest position (% of capital)", riskPercent: "Risk per trade (% of capital)", maxRiskPerTrade: "Most risk per trade (amount)",
  maxDailyLoss: "Most loss in a day (amount)", maxConcurrentPositions: "Most open positions", maxLots: "Most lots per trade", minRewardToRisk: "Least reward for each unit of risk", allowedUnderlyings: "Allowed underlyings",
  maxDrawdownPct: "Most drawdown (%)", maxPortfolioExposurePct: "Most portfolio exposure (%)", maxCorrelatedRiskPct: "Most risk in related positions (%)", accountId: "Account",
};
/** The server's refusal reasons ("field:CODE:limit") as sentences. A reason this screen does not know is shown as it came, never hidden. */
export function refusalSentence(reason: string): string {
  const [field = "", code = "", ...rest] = reason.split(":"), limit = rest.join(":"), name = FIELD[field] ?? field;
  if (code === "ABOVE_PLATFORM_CEILING") return `${name}: above the platform's limit of ${limit}.`;
  if (code === "LOOSENS_LIMIT") return `${name}: this would loosen your current limit (${limit}). You can only tighten a limit here; loosening is done by an operator.`;
  if (code === "INVALID") return `${name}: not a valid value${limit ? ` (at most ${limit})` : ""}.`;
  return reason;
}
function Refusal({ e }: { e: ApiError | null }) {
  if (!e) return null;
  const text = e.code === "CONFLICT" ? "Your policy was changed elsewhere since this page loaded. Reload the page and try again." : e.status === 404 ? "This account is not available to you." : null;
  return (
    <div role="alert" className="small" data-testid="setting-refused">
      <b>Not saved.</b> {text ?? (e.reasons.length ? "" : "The server refused the change.")}
      {!text && e.reasons.length > 0 && <ul className="plain">{e.reasons.map((r) => <li key={r}>{refusalSentence(r)}</li>)}</ul>}
    </div>
  );
}

type CapForm = { totalCapital: string; availableCapital: string; maxPositionNotionalPct: string };
export function capitalProblem(f: CapForm): string | null {
  if (!DEC.test(f.totalCapital) || Number(f.totalCapital) <= 0) return "Enter your total capital as a number above zero, without commas.";
  if (!DEC.test(f.availableCapital)) return "Enter your available capital as a number, without commas.";
  if (Number(f.availableCapital) > Number(f.totalCapital)) return "Available capital cannot be more than total capital.";
  if (f.maxPositionNotionalPct !== "" && (!DEC.test(f.maxPositionNotionalPct) || Number(f.maxPositionNotionalPct) <= 0 || Number(f.maxPositionNotionalPct) > 100)) return "The largest position must be a percentage above 0 and at most 100, or left empty.";
  return null;
}
export function CapitalForm({ accountId, current, onSaved }: { accountId: string; current: CapitalProfileT | null; /** The screen keeps the confirmation: this form is re-created when the new version arrives. */ onSaved?: (version: number) => void }) {
  const save = useSaveCapital(), [f, setF] = useState<CapForm>({ totalCapital: current?.totalCapital ?? "", availableCapital: current?.availableCapital ?? "", maxPositionNotionalPct: current?.maxPositionNotionalPct ?? "" });
  const [problem, setProblem] = useState<string | null>(null), [done, setDone] = useState<number | null>(null);
  const set = (k: keyof CapForm) => (e: { target: { value: string } }) => { setProblem(null); setDone(null); setF((p) => ({ ...p, [k]: e.target.value.trim() })); };
  const submit = (e: FormEvent) => { e.preventDefault(); const p = capitalProblem(f); setProblem(p); setDone(null); if (p) return;
    save.mutate({ accountId, totalCapital: f.totalCapital, availableCapital: f.availableCapital, maxPositionNotionalPct: f.maxPositionNotionalPct === "" ? null : f.maxPositionNotionalPct }, { onSuccess: (r) => { setDone(r.version); onSaved?.(r.version); } }); };
  return (
    <form className="grid" onSubmit={submit} noValidate data-testid="capital-form">
      <p className="small">The paper capital the platform sizes your trades from. Saving makes a new version that applies from now; earlier versions stay in the history.</p>
      <Field id="cf-t" label={FIELD["totalCapital"] as string}><input id="cf-t" className="input" inputMode="decimal" value={f.totalCapital} onChange={set("totalCapital")} maxLength={20} autoComplete="off" /></Field>
      <Field id="cf-a" label={FIELD["availableCapital"] as string} hint="Not more than total capital."><input id="cf-a" className="input" inputMode="decimal" value={f.availableCapital} onChange={set("availableCapital")} maxLength={20} autoComplete="off" /></Field>
      <Field id="cf-m" label={`${FIELD["maxPositionNotionalPct"]} (optional)`} hint="Empty means no such limit."><input id="cf-m" className="input" inputMode="decimal" value={f.maxPositionNotionalPct} onChange={set("maxPositionNotionalPct")} maxLength={8} autoComplete="off" /></Field>
      <div><Button type="submit" variant="primary" disabled={save.isPending}>Save capital</Button></div>
      {problem && <p className="small" role="alert">{problem}</p>}
      {done !== null && <p role="status" className="small"><b>Saved as version {done}.</b> It applies from now.</p>}
      <Refusal e={save.isError ? save.error : null} />
    </form>
  );
}

type PolForm = Record<"riskPercent" | "maxRiskPerTrade" | "maxDailyLoss" | "maxConcurrentPositions" | "maxLots" | "minRewardToRisk" | "allowedUnderlyings" | "maxDrawdownPct" | "maxPortfolioExposurePct" | "maxCorrelatedRiskPct", string>;
const fromPolicy = (p: RiskPolicyT | null): PolForm => ({
  riskPercent: p?.riskPercent ?? "", maxRiskPerTrade: p?.maxRiskPerTrade ?? "", maxDailyLoss: p?.maxDailyLoss ?? "", maxConcurrentPositions: p ? String(p.maxConcurrentPositions) : "", maxLots: p ? String(p.maxLots) : "",
  minRewardToRisk: p?.minRewardToRisk ?? "", allowedUnderlyings: p?.allowedUnderlyings.join(", ") ?? "", maxDrawdownPct: p?.maxDrawdownPct ?? "", maxPortfolioExposurePct: p?.maxPortfolioExposurePct ?? "", maxCorrelatedRiskPct: p?.maxCorrelatedRiskPct ?? "",
});
const listOf = (s: string): string[] => s.split(",").map((x) => x.trim().toUpperCase()).filter(Boolean);
/** Shape checks only (the server applies the platform limits and the tighten-only rule). */
export function policyProblem(f: PolForm): string | null {
  for (const k of ["riskPercent", "maxDailyLoss", "minRewardToRisk"] as const) if (!DEC.test(f[k]) || Number(f[k]) <= 0) return `${FIELD[k]}: enter a number above zero, without commas.`;
  for (const k of ["maxConcurrentPositions", "maxLots"] as const) if (!INT.test(f[k])) return `${FIELD[k]}: enter a whole number of 1 or more.`;
  for (const k of ["maxRiskPerTrade", "maxDrawdownPct", "maxPortfolioExposurePct", "maxCorrelatedRiskPct"] as const) if (f[k] !== "" && (!DEC.test(f[k]) || Number(f[k]) <= 0)) return `${FIELD[k]}: enter a number above zero, or leave it empty.`;
  for (const k of ["maxDrawdownPct", "maxPortfolioExposurePct", "maxCorrelatedRiskPct"] as const) if (f[k] !== "" && Number(f[k]) > 100) return `${FIELD[k]}: a percentage cannot be above 100.`;
  const u = listOf(f.allowedUnderlyings); if (u.some((x) => !SYM.test(x)) || new Set(u).size !== u.length || u.length > 50) return "Allowed underlyings: symbols in capitals separated by commas, each once, for example NIFTY, BANKNIFTY.";
  return null;
}
export function policyBody(accountId: string, f: PolForm): PolicySetBodyT {
  const opt = (v: string): string | null => (v === "" ? null : v);
  return { accountId, riskPercent: f.riskPercent, maxRiskPerTrade: opt(f.maxRiskPerTrade), maxDailyLoss: f.maxDailyLoss, maxConcurrentPositions: Number(f.maxConcurrentPositions), maxLots: Number(f.maxLots), minRewardToRisk: f.minRewardToRisk,
    allowedUnderlyings: listOf(f.allowedUnderlyings), maxDrawdownPct: opt(f.maxDrawdownPct), maxPortfolioExposurePct: opt(f.maxPortfolioExposurePct), maxCorrelatedRiskPct: opt(f.maxCorrelatedRiskPct) };
}
export function RiskPolicyForm({ accountId, current, ceilings, onSaved }: { accountId: string; current: RiskPolicyT | null; ceilings: RiskCeilingsT; onSaved?: (version: number) => void }) {
  const save = useSaveRiskPolicy(), [f, setF] = useState<PolForm>(fromPolicy(current)), [problem, setProblem] = useState<string | null>(null), [done, setDone] = useState<number | null>(null);
  const set = (k: keyof PolForm) => (e: { target: { value: string } }) => { setProblem(null); setDone(null); setF((p) => ({ ...p, [k]: e.target.value })); };
  const submit = (e: FormEvent) => { e.preventDefault(); const p = policyProblem(f); setProblem(p); setDone(null); if (p) return; save.mutate(policyBody(accountId, f), { onSuccess: (r) => { setDone(r.version); onSaved?.(r.version); } }); };
  const input = (k: keyof PolForm, mode: "decimal" | "numeric" | "text", label: string, hint?: ReactNode) => (
    <Field id={`rp-${k}`} label={label} hint={hint}><input id={`rp-${k}`} className="input" inputMode={mode === "text" ? undefined : mode} value={f[k]} onChange={set(k)} maxLength={k === "allowedUnderlyings" ? 400 : 20} autoComplete="off" /></Field>
  );
  return (
    <form className="grid" onSubmit={submit} noValidate data-testid="policy-form">
      <p className="small">{current ? "You can tighten any limit below. A change that would loosen a limit is refused: loosening is done by an operator." : "Your first risk policy. Every limit must stay within the platform's limits below. After this, you can only tighten."}</p>
      <ul className="plain small" data-testid="policy-ceilings" aria-label="The platform's limits">
        <li>Risk per trade: at most <b className="num">{ceilings.maxRiskPct}%</b> of capital.</li>
        <li>Most risk per trade (amount): {ceilings.maxRiskAmount === null ? "no platform amount limit is set" : <>at most <b className="num">{ceilings.maxRiskAmount}</b></>}.</li>
        <li>Most portfolio exposure: at most <b className="num">{ceilings.maxExposurePct}%</b>. Most risk in related positions: at most <b className="num">{ceilings.maxGroupRiskPct}%</b>.</li>
      </ul>
      {input("riskPercent", "decimal", FIELD["riskPercent"] as string)}
      {input("maxRiskPerTrade", "decimal", `${FIELD["maxRiskPerTrade"]} (optional)`, "Empty means no amount limit of your own.")}
      {input("maxDailyLoss", "decimal", FIELD["maxDailyLoss"] as string)}
      {input("maxConcurrentPositions", "numeric", FIELD["maxConcurrentPositions"] as string)}
      {input("maxLots", "numeric", FIELD["maxLots"] as string)}
      {input("minRewardToRisk", "decimal", FIELD["minRewardToRisk"] as string, "For example 1.5: the first target must be at least 1.5 times as far as the stop.")}
      {input("allowedUnderlyings", "text", `${FIELD["allowedUnderlyings"]} (optional)`, "Separated by commas. Empty means any underlying.")}
      {input("maxDrawdownPct", "decimal", `${FIELD["maxDrawdownPct"]} (optional)`)}
      {input("maxPortfolioExposurePct", "decimal", `${FIELD["maxPortfolioExposurePct"]} (optional)`, "Empty means the platform's limit applies.")}
      {input("maxCorrelatedRiskPct", "decimal", `${FIELD["maxCorrelatedRiskPct"]} (optional)`, "Empty means the platform's limit applies.")}
      <div><Button type="submit" variant="primary" disabled={save.isPending}>Save risk policy</Button></div>
      {problem && <p className="small" role="alert">{problem}</p>}
      {done !== null && <p role="status" className="small"><b>Saved as version {done}.</b> It applies from now to new decisions.</p>}
      <Refusal e={save.isError ? save.error : null} />
    </form>
  );
}
