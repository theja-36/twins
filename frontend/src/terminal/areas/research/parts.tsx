"use client";
/**
 * Research area: small shared pieces (terminal versions of src/components/quant/parts.tsx and QuantNav.tsx helpers). Presentation only: every value is shown as the backend returned it.
 * A coded value is always a badge WITH its text, so colour is never the only signal; provenance is always visible (FIXTURE and SIMULATED are labelled as not market data).
 */
import type { ReactNode } from "react";
import { quantError } from "@/api/quantHooks";
import { label } from "@/components/desk/parts";
import { Badge, Callout, type Tone } from "@/ds/components";

/** React Query's `dataUpdatedAt` (ms) as an ISO time for `Freshness`; 0 means never loaded. */
export const at = (ms: number | undefined): string | null => (ms ? new Date(ms).toISOString() : null);
export const pct = (v: number | null | undefined, dp = 1): string => (v === null || v === undefined ? "not measurable" : `${(v * 100).toFixed(dp)}%`);
export const fixed = (v: number | null | undefined, dp = 2): string => (v === null || v === undefined ? "not measurable" : v.toFixed(dp));
export const sentence = (code: string): string => label(code).toLowerCase().replace(/^./, (c) => c.toUpperCase());

export const PROVENANCE_TEXT: Record<string, string> = { REAL: "Real market data", DELAYED: "Real market data, delayed", FIXTURE: "Fixture data: NOT market data", SIMULATED: "Simulated data: NOT market data" };
export function ProvenanceBadge({ value }: { value: string }) {
  const tone: Tone = value === "REAL" ? "ok" : value === "DELAYED" ? "warn" : "bad";
  return <span title={PROVENANCE_TEXT[value]} data-provenance={value}><Badge tone={tone}>{value === "FIXTURE" || value === "SIMULATED" ? `${value} · NOT MARKET DATA` : value}</Badge></span>;
}
const STATE_TONE: Record<string, Tone> = { APPROVED_FOR_PAPER: "ok", VALIDATED: "ok", REJECTED: "warn", SUSPENDED: "warn", RETIRED: "off" };
export function StateBadge({ value }: { value: string }) { return <span data-state={value}><Badge tone={STATE_TONE[value] ?? "info"}>{label(value)}</Badge></span>; }
const CODE_TONE: Record<string, Tone> = { ELIGIBLE: "ok", PASS: "ok", ACCEPTED: "ok", IN_MASTER: "ok", WIN: "ok", INFO: "info", WATCH: "warn", ALERT: "bad", FAIL: "warn", LOSS: "warn", SUSPENDED: "warn", REJECTED: "warn", VALIDATION_EXPIRED: "warn", REGIME_EXCLUDED: "warn", REGIME_UNKNOWN: "off", NEEDS_REVIEW: "warn", DUPLICATE: "off", NOT_A_SIGNAL: "off", NOT_APPLICABLE: "off", UNVERIFIABLE: "off", NOT_IN_MASTER: "off", INSUFFICIENT_EVIDENCE: "off", INSUFFICIENT_DATA: "off", BLOCKED: "warn", DISABLED: "off", DISMISSED: "off" };
/** A coded value as a badge; the code itself is kept in `data-code`. */
export function Code({ value, title }: { value: string; title?: string }) { return <span data-code={value} title={title}><Badge tone={CODE_TONE[value] ?? "info"}>{label(value)}</Badge></span>; }
export function Hash({ value }: { value: string }) { return <code className="ds-mono ds-xsmall" title={value}>{value.slice(0, 12)}</code>; }
/** A refused write: the server's reason in words (the same mapping the classic screens use). */
export function ErrorNote({ e }: { e: unknown }) { const x = quantError(e); return <Callout tone="bad"><span role="alert"><strong>{x.title}.</strong> {x.detail}</span></Callout>; }
/** The standing reminder on every tab that shows results: what a figure is, and what it is not. */
export function ResearchOnly({ children }: { children?: ReactNode }) {
  return <Callout tone="warn"><strong>Research only.</strong> {children ?? "Figures describe the past on the data supplied. They are not predictions and not advice. Anything built on fixture or simulated data is labelled and can never validate a strategy."}</Callout>;
}
export const TIMEFRAME: Record<number, string> = { 60: "1 minute", 180: "3 minutes", 300: "5 minutes", 600: "10 minutes", 900: "15 minutes", 1800: "30 minutes", 3600: "1 hour", 86400: "1 day" };
export const timeframe = (s: number): string => TIMEFRAME[s] ?? `${s} seconds`;
/** A success line after a write (kept visible: the person must see what their action did). */
export function Done({ children, testId }: { children: ReactNode; testId?: string }) { return <p role="status" className="ds-small" data-testid={testId}><strong>{children}</strong></p>; }
export function SubHead({ children }: { children: ReactNode }) { return <h3 className="rs-subhead">{children}</h3>; }
