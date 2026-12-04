"use client";
/** Intelligence area: small presentation helpers shared by its tabs. Nothing here computes a figure; codes are shown as text badges (never colour alone). */
import type { ReactNode } from "react";
import { quantError } from "@/api/quantHooks";
import { label } from "@/components/desk/parts";
import { Badge, Callout, type Tone } from "@/ds/components";

/** react-query `dataUpdatedAt` (ms, 0 when never loaded) as an ISO time for `Freshness`. */
export const at = (ms: number): string | null => (ms ? new Date(ms).toISOString() : null);

const CODE_TONE: Record<string, Tone> = {
  ELIGIBLE: "ok", PASS: "ok", ACCEPTED: "ok", IN_MASTER: "ok", WIN: "ok", COMPLETED: "ok", PUBLISHED: "ok", ACTIVE: "ok", OK: "ok",
  INFO: "info", WATCH: "warn", ALERT: "bad", FAIL: "warn", LOSS: "warn", SUSPENDED: "warn", REJECTED: "warn", VALIDATION_EXPIRED: "warn", REGIME_EXCLUDED: "warn", NEEDS_REVIEW: "warn", BLOCKED: "warn",
  STALE: "warn", SILENT: "warn", NO_DATA: "off", FAILED: "bad", RUNNING: "info", QUEUED: "info", WITHDRAWN: "off",
  REGIME_UNKNOWN: "off", DUPLICATE: "off", NOT_A_SIGNAL: "off", NOT_APPLICABLE: "off", UNVERIFIABLE: "off", NOT_IN_MASTER: "off", INSUFFICIENT_EVIDENCE: "off", INSUFFICIENT_DATA: "off", DISABLED: "off",
};
/** A coded value as a badge; the code is kept in `data-code`. */
export function Code({ value, title }: { value: string; title?: string }) {
  return <span data-code={value} title={title}><Badge tone={CODE_TONE[value] ?? "off"}>{label(value)}</Badge></span>;
}
export const PROVENANCE_TEXT: Record<string, string> = { REAL: "Real market data", DELAYED: "Real market data, delayed", FIXTURE: "Fixture data: NOT market data", SIMULATED: "Simulated data: NOT market data" };
/** Provenance is always visible: FIXTURE and SIMULATED content is labelled as not market data. */
export function Provenance({ value }: { value: string }) {
  const tone: Tone = value === "REAL" ? "ok" : value === "DELAYED" ? "warn" : "bad";
  return <span data-provenance={value} title={PROVENANCE_TEXT[value]}><Badge tone={tone}>{value === "FIXTURE" || value === "SIMULATED" ? `${value} · NOT MARKET DATA` : value}</Badge></span>;
}
export function Hash({ value }: { value: string }) { return <code className="ds-mono ds-xsmall" title={value}>{value.slice(0, 12)}</code>; }
/** A refused or failed write, in the server's words (same mapping as the classic quant screens). */
export function WriteError({ e }: { e: unknown }) { const x = quantError(e); return <Callout tone="bad"><span role="alert"><strong>{x.title}.</strong> {x.detail}</span></Callout>; }
/** A short status line after a write. */
export function Done({ children, testId }: { children: ReactNode; testId?: string }) { return <p role="status" className="ds-small" data-testid={testId}><strong>{children}</strong></p>; }
export const pct = (v: number | null | undefined, dp = 1): string => (v === null || v === undefined ? "not measurable" : `${(v * 100).toFixed(dp)}%`);
export const fixed = (v: number | null | undefined, dp = 2): string => (v === null || v === undefined ? "not measurable" : v.toFixed(dp));
