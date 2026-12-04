"use client";
/** Local helpers for the AI Agents area. Display formatting only: every figure comes from the server and is never summed or derived here. */
import type { ReactNode } from "react";
import { aiError } from "@/api/aiHooks";
import type { AiModelT } from "@/api/aiTypes";
import { Badge, Callout, type Tone } from "@/ds/components";

/** USD as text; a missing value is never shown as zero. */
export const usd = (n: number | null | undefined, dp = 2): string => (n === null || n === undefined ? "Not available" : `$${n.toFixed(dp)}`);
export const money = (n: number | null | undefined) => usd(n, 2);
export const cents = (n: number | null | undefined) => usd(n, 4);
/** Sentence case for a server code ("PROVIDER_OUTAGE" -> "Provider outage"). */
export const say = (v: string): string => { const t = v.replaceAll("_", " ").toLowerCase(); return t.charAt(0).toUpperCase() + t.slice(1); };
export const monthName = (ym: string) => new Date(`${ym.slice(0, 7)}-01T00:00:00Z`).toLocaleDateString("en-IN", { month: "long", year: "numeric", timeZone: "UTC" });
export const price = (m: AiModelT): string => (m.inputPricePerMTok === null || m.outputPricePerMTok === null ? "No verified price" : `${usd(m.inputPricePerMTok, 4)} in / ${usd(m.outputPricePerMTok, 4)} out per 1M tokens (${m.priceSource === "PROVIDER_API" ? "from the provider" : "verified by an administrator"})`);
export const orRef = (m: string | null | undefined) => (m ? { provider: "openrouter", model: m } : null);

const GW: Record<string, [string, Tone]> = { READY: ["Connected", "ok"], NOT_CONNECTED: ["Not connected", "off"], NO_CREDENTIAL: ["No key", "warn"], NOT_TESTED: ["Test needed", "warn"], AUTH_FAILED: ["Key refused", "bad"], DISABLED: ["Switched off", "warn"], AMBIGUOUS: ["Two connections", "bad"] };
const BUDGET: Record<string, [string, Tone]> = { OK: ["Within budget", "ok"], WARNING: ["Warning", "warn"], CRITICAL: ["Critical", "bad"], EXHAUSTED: ["Budget used up", "bad"], PAUSED: ["Paused", "bad"] };
export const HEALTH_TONE: Record<string, Tone> = { HEALTHY: "ok", DEGRADED: "warn", FAILING: "bad", UNAVAILABLE: "bad", UNKNOWN: "off" };
export function GatewayBadge({ state }: { state: string }) { const [t, tone] = GW[state] ?? [say(state), "off" as Tone]; return <span data-testid="gateway-state"><Badge tone={tone}>{t}</Badge></span>; }
export function BudgetBadge({ state }: { state: string }) { const [t, tone] = BUDGET[state] ?? [say(state), "off" as Tone]; return <span data-testid="budget-state"><Badge tone={tone}>{t}</Badge></span>; }
export function OnOff({ on, onText = "On", offText = "Off" }: { on: boolean; onText?: string; offText?: string }) { return <Badge tone={on ? "ok" : "off"}>{on ? onText : offText}</Badge>; }

/** The server's refusal, in the classic wording (aiError). */
export function AiErr({ e }: { e: unknown }) { const x = aiError(e); return <div role="alert"><Callout tone="bad"><div><strong>{x.title}</strong> <span>{x.detail}</span></div></Callout></div>; }
export function Done({ id, children }: { id: string; children: ReactNode }) { return <p role="status" className="ds-small" data-testid={id}><strong>{children}</strong></p>; }
/** A toggle button group (aria-pressed), the classic chips. */
export function Chips<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: Array<[T, string]>; onChange: (v: T) => void }) {
  return <div className="ds-toolbar" role="group" aria-label={label}>{options.map(([v, l]) => <button key={v} type="button" className={`ds-btn ds-btn-sm${value === v ? " ds-btn-primary" : ""}`} aria-pressed={value === v} onClick={() => onChange(v)}>{l}</button>)}</div>;
}
export function Check({ id, label, checked, disabled, onChange }: { id: string; label: string; checked: boolean; disabled?: boolean; onChange: (v: boolean) => void }) {
  return <label className="ds-small ds-status" htmlFor={id}><input id={id} type="checkbox" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />{label}</label>;
}
