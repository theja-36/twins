"use client";
/**
 * R5 (continued): the Quant workspace's section switcher and the small pieces its screens share. Every screen is its own address, so a screen can be linked, reloaded and gated on its own.
 * Nothing here computes a result: figures are shown exactly as the backend returns them.
 */
import Link from "next/link";
import { Note } from "@/ui/reference";
import { Icon } from "@/ui/icons";
import { useState, type ReactNode } from "react";
import { label } from "@/components/desk/parts";

export const QUANT_SECTIONS = [
  { href: "/quant", title: "Lab" }, { href: "/quant/signals", title: "Telegram intelligence" }, { href: "/quant/knowledge", title: "Historical learning" }, { href: "/quant/data", title: "Data centre" }, { href: "/quant/validation", title: "Strategy validation" },
  { href: "/quant/opportunities", title: "Opportunity validation" }, { href: "/quant/learning", title: "Learning" }, { href: "/quant/alerts", title: "Degradation alerts" }, { href: "/quant/options", title: "Options coverage" },
] as const;
export const QUANT_ICON: Record<string, string> = { "/quant": "flask", "/quant/signals": "send", "/quant/knowledge": "history", "/quant/data": "source", "/quant/validation": "shield", "/quant/opportunities": "target", "/quant/learning": "trend", "/quant/alerts": "alert", "/quant/options": "candles" };
export function QuantNav({ current }: { current: (typeof QUANT_SECTIONS)[number]["href"] }) {
  // Phase 4: the reference status-tab row (links, one per tool; the current one is filled)
  return <nav aria-label="Quant sections" className="rtabs quant-tabs">{QUANT_SECTIONS.map((s) => <Link key={s.href} href={s.href} className="rtab" aria-current={s.href === current ? "page" : undefined}><Icon name={QUANT_ICON[s.href] ?? "flask"} />{s.title}</Link>)}</nav>;
}
/** The standing reminder on every screen that shows results: what a figure is, and what it is not. */
export function ResearchOnly({ children }: { children?: ReactNode }) { return <Note tone="pending" icon="info">Research only. {children ?? "Figures describe the past on the data supplied. They are not predictions and not advice. Anything built on fixture or simulated data is labelled and can never validate a strategy."}</Note>; }
/** Reads a chosen file as text and hands it on; an unreadable file or invalid JSON is reported here and nothing is sent. */
export function useFileText(): { error: string | null; read: (file: File | undefined, o: { json: boolean; maxBytes: number }) => Promise<{ text: string; json: unknown } | null>; clear: () => void } {
  const [error, setError] = useState<string | null>(null);
  return { error, clear: () => setError(null), read: async (file, o) => {
    setError(null); if (!file) return null;
    if (file.size > o.maxBytes) { setError(`That file is larger than this import accepts (${(o.maxBytes / 1_000_000).toFixed(0)} MB).`); return null; }
    let text: string; try { text = await file.text(); } catch { setError("That file could not be read."); return null; }
    if (!o.json) return { text, json: null };
    try { return { text, json: JSON.parse(text) as unknown }; } catch { setError("That file is not valid JSON."); return null; }
  } };
}
export const pct = (v: number | null | undefined, dp = 1): string => (v === null || v === undefined ? "not measurable" : `${(v * 100).toFixed(dp)}%`);
export const fixed = (v: number | null | undefined, dp = 2): string => (v === null || v === undefined ? "not measurable" : v.toFixed(dp));
const TONE: Record<string, string> = { ELIGIBLE: "b-ok", PASS: "b-ok", ACCEPTED: "b-ok", IN_MASTER: "b-ok", WIN: "b-ok", INFO: "b-neutral", WATCH: "b-warn", ALERT: "b-alert", FAIL: "b-warn", LOSS: "b-warn", SUSPENDED: "b-warn", REJECTED: "b-warn", VALIDATION_EXPIRED: "b-warn", REGIME_EXCLUDED: "b-warn", REGIME_UNKNOWN: "b-na", NEEDS_REVIEW: "b-warn", DUPLICATE: "b-na", NOT_A_SIGNAL: "b-na", NOT_APPLICABLE: "b-na", UNVERIFIABLE: "b-na", NOT_IN_MASTER: "b-na", INSUFFICIENT_EVIDENCE: "b-na", INSUFFICIENT_DATA: "b-na", BLOCKED: "b-warn", DISABLED: "b-na" };
/** A coded value as a badge. The code itself is kept in `data-code`, so a test or a screen reader's user is never left with colour alone. */
export function Code({ value, title }: { value: string; title?: string }) { return <span className={`badge ${TONE[value] ?? "b-neutral"}`} data-code={value} title={title}>{label(value)}</span>; }
export function Hash({ value }: { value: string }) { return <code className="xs" title={value}>{value.slice(0, 12)}</code>; }
