"use client";
/** R5 Quant Lab: small shared pieces. Provenance is always visible: FIXTURE and SIMULATED data are labelled as NOT market data wherever they appear. */
import { quantError } from "@/api/quantHooks";
import { Banner } from "@/ui/primitives";
import { label } from "@/components/desk/parts";

export const PROVENANCE_TEXT: Record<string, string> = { REAL: "Real market data", DELAYED: "Real market data, delayed", FIXTURE: "Fixture data: NOT market data", SIMULATED: "Simulated data: NOT market data" };
export function ProvenanceBadge({ value }: { value: string }) { return <span className={`badge ${value === "REAL" ? "b-ok" : value === "DELAYED" ? "b-warn" : "b-fix"}`} title={PROVENANCE_TEXT[value]} data-provenance={value}>{value === "FIXTURE" || value === "SIMULATED" ? `${value} · NOT MARKET DATA` : value}</span>; }
const STATE_CLS: Record<string, string> = { APPROVED_FOR_PAPER: "b-ok", VALIDATED: "b-ok", REJECTED: "b-warn", SUSPENDED: "b-warn", RETIRED: "b-na" };
export function StateBadge({ value }: { value: string }) { return <span className={`badge ${STATE_CLS[value] ?? "b-neutral"}`} data-state={value}>{label(value)}</span>; }
export function ErrorNote({ e }: { e: unknown }) { const x = quantError(e); return <Banner tone="info" label="REFUSED"><span role="alert"><b>{x.title}.</b> {x.detail}</span></Banner>; }
export const TIMEFRAME: Record<number, string> = { 60: "1 minute", 180: "3 minutes", 300: "5 minutes", 600: "10 minutes", 900: "15 minutes", 1800: "30 minutes", 3600: "1 hour", 86400: "1 day" };
export const timeframe = (s: number): string => TIMEFRAME[s] ?? `${s} seconds`;
