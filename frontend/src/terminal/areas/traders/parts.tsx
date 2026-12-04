"use client";
/**
 * Shared pieces of the Traders area: the one-time Access Code display, copy buttons, the permissions-and-limits form and the activity list. Same rules and wording as the classic
 * Trader Management screen. A new Access Code lives ONLY in the memory of the component that shows it: never in storage, the address, a log or the query cache; "Done" forgets it.
 */
import { useState, type FormEvent, type ReactNode } from "react";
import { useGroupPolicy, useSetTraderPolicy } from "@/api/hooks";
import type { TraderActivityT, TraderGroupT } from "@/api/traderTypes";
import { ApiError } from "@/state/dataState";
import { formatIst } from "@/lib/format";
import { Badge, Button } from "@/ds/components";
import { ACTOR, activityText, byDay, nameOf, policyBodyOf, policyFormOf, reasonText, timeOf, type PolicyForm, type Trader } from "./model";

/** The server's refusal in words: its reasons when it gave any, otherwise its message. */
export const errText = (e: unknown, known: Record<string, string> = {}): string | null => {
  if (!e) return null;
  if (e instanceof ApiError) { for (const [k, v] of Object.entries(known)) if (e.reasons.includes(k)) return v; return e.reasons.length ? e.reasons.map(reasonText).join("; ") : e.message; }
  return (e as { message?: string }).message ?? "The request failed.";
};

export function CopyId({ label, value, testId }: { label: string; value: string; testId?: string }) {
  const [copied, setCopied] = useState(false);
  return <span className="tr-row-center"><code className="tr-id" data-testid={testId}>{value}</code><Button size="sm" aria-label={`Copy ${label}`} onClick={() => { void navigator.clipboard?.writeText(value).then(() => setCopied(true)); }}>{copied ? "Copied" : "Copy"}</Button></span>;
}

/** D52: a new Access Code, shown ONCE to the administrator who issued it. "Done" forgets it for good. */
export function OneTimeCode({ code, who, expiresAt, onDone }: { code: string; who: string; expiresAt?: string | null; onDone: () => void }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="tr-onetime" role="group" aria-label={`New Access Code for ${who}, shown once`} data-testid="one-time-code">
      <div className="tr-row-center"><strong>Access Code for {who}</strong><Badge tone="warn">shown once</Badge></div>
      <div className="tr-row-center"><code className="tr-code" data-testid="one-time-code-value">{code}</code>
        <Button variant="primary" aria-label={`Copy the Access Code for ${who}`} onClick={() => { void navigator.clipboard?.writeText(code).then(() => setCopied(true)); }}>{copied ? "Copied" : "Copy"}</Button></div>
      <p className="ds-small">Give it to {who} yourself, privately. TWINS keeps only its hash: once you press Done, nobody can see this code again. {expiresAt ? `It works until ${formatIst(expiresAt)}.` : "It works until you replace or revoke it."}</p>
      <div><Button onClick={onDone}>Done, I have given it to them</Button></div>
    </div>
  );
}

export function Msg({ ok, children, testId }: { ok: boolean; children: ReactNode; testId?: string }) {
  return <p role={ok ? "status" : "alert"} className={ok ? "ds-small" : "ds-small ds-error-text"} data-testid={testId}>{children}</p>;
}

export function PolicyFields({ f, setF, idp }: { f: PolicyForm; setF: (f: PolicyForm) => void; idp: string }) {
  const box = (k: "signals" | "tg" | "ind" | "paper", text: string) => <label className="tr-check"><input type="checkbox" checked={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.checked })} /> {text}</label>;
  const num = (id: string, k: "cap" | "risk" | "loss" | "lots", label: string, mode: "decimal" | "numeric") => <div className="ds-field"><label className="ds-label" htmlFor={id}>{label}</label><input id={id} className="ds-input" inputMode={mode} value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })} /></div>;
  return (
    <>
      <fieldset className="tr-fieldset"><legend>Permissions</legend><div className="tr-fieldset-wide">{box("signals", "Receives signals")}{box("paper", "Paper trading allowed")}{box("tg", "Telegram signals")}{box("ind", "Independent signals")}</div>
        <div className="ds-field"><label className="ds-label" htmlFor={`${idp}-u`}>Instruments (empty: all)</label><input id={`${idp}-u`} className="ds-input" value={f.under} onChange={(e) => setF({ ...f, under: e.target.value })} placeholder="NIFTY, BANKNIFTY" /></div></fieldset>
      <fieldset className="tr-fieldset"><legend>Personal limits (ceilings on the trader&apos;s own figures)</legend>
        {num(`${idp}-c`, "cap", "Capital ceiling (₹)", "decimal")}{num(`${idp}-r`, "risk", "Most risk per trade (%)", "decimal")}{num(`${idp}-l`, "loss", "Most loss in a day (₹)", "decimal")}{num(`${idp}-n`, "lots", "Most lots per trade", "numeric")}</fieldset>
      <div className="ds-field"><label className="ds-label" htmlFor={`${idp}-w`}>Why (kept with the policy)</label><input id={`${idp}-w`} className="ds-input" value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} /></div>
      <p className="ds-small ds-muted">A ceiling caps the trader&apos;s own capital and risk settings: while theirs are above it, nothing is sent to them until they lower them. Empty means no ceiling. Sizing always uses the trader&apos;s own figures.</p>
    </>
  );
}

export type Target = { kind: "trader"; t: Trader } | { kind: "group"; g: TraderGroupT };
/** One editor for a trader's or a group's permissions and limits (same hooks and body as the classic editor). */
export function PolicyEditor({ target, onDone }: { target: Target; onDone: () => void }) {
  const t = target.kind === "trader" ? target.t : null, p = t?.policy ?? null, one = useSetTraderPolicy(target.kind === "trader" ? target.t.id : ""), all = useGroupPolicy(target.kind === "group" ? target.g.id : ""), m = target.kind === "trader" ? one : all;
  const who = target.kind === "trader" ? nameOf(target.t) : `everyone in ${target.g.name}`;
  const [f, setF] = useState<PolicyForm>(policyFormOf(p)), [problem, setProblem] = useState<string | null>(null);
  const submit = (e: FormEvent) => { e.preventDefault(); setProblem(null); const b = policyBodyOf(f); if (typeof b === "string") { setProblem(b); return; } m.mutate(b); };
  return (
    <form className="tr-card" onSubmit={submit} aria-label={`Permissions and limits for ${who}`} data-testid="policy-editor" noValidate>
      <h3 className="tr-section-title">Permissions and limits for {who}{p ? <span className="ds-muted"> · now version {p.version}</span> : null}</h3>
      <PolicyFields f={f} setF={setF} idp={target.kind === "trader" ? "tp" : "gp"} />
      <div className="tr-row-center"><Button type="submit" variant="primary" disabled={m.isPending}>Save</Button><Button onClick={onDone}>Close</Button></div>
      {problem && <Msg ok={false}>{problem}</Msg>}
      {m.isSuccess && <Msg ok testId="policy-saved">{"version" in m.data ? `Saved as version ${m.data.version}.` : `Saved for ${m.data.applied.length} trader${m.data.applied.length === 1 ? "" : "s"}.`} It applies from the next evaluation cycle.</Msg>}
      {m.error && <Msg ok={false}><strong>Not saved.</strong> {errText(m.error)}</Msg>}
    </form>
  );
}

/** Audit events grouped by IST day; who acted is a kind (you, the trader, another administrator, the system), never a person's id. */
export function ActivityList({ events, label, withName = false }: { events: readonly TraderActivityT[]; label: string; withName?: boolean }) {
  return (
    <div role="group" aria-label={label}>
      {byDay(events, (e) => e.at).map((g) => (
        <div key={g.day}>
          <div className="tr-day">{g.day}</div>
          <ul className="ds-list" aria-label={`${label}, ${g.day}`}>{g.rows.map((e, i) => { const x = activityText(e); return (
            <li key={`${e.at}-${e.type}-${i}`}><Badge tone={x.tone}>{timeOf(e.at)}</Badge><div className="ds-list-main"><div className="ds-list-title">{withName && e.name ? <><strong>{e.name}</strong> · {x.title}</> : x.title}</div><div className="ds-list-sub">{ACTOR[e.actor]}</div></div></li>
          ); })}</ul>
        </div>
      ))}
    </div>
  );
}
