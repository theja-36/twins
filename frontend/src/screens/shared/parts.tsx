"use client";
/** Small shared pieces for the screens: plain words for server codes, P&L colouring, section navigation by address, and the idempotency key for one attempt. Display only. */
import { useRouter } from "next/navigation";
import type { ReactNode } from "react";
import type { Role } from "@twins/api-contracts";
import { formatMoney, signOf } from "@/lib/format";
import { canView, canViewDetail, findScreen } from "@/nav/registry";
import { Badge, Seg, type Tone } from "@/design/ui";

/** "RISK_REVIEWED" → "Risk reviewed". */
export const words = (s: string | null | undefined): string => (s ? s.charAt(0) + s.slice(1).toLowerCase().replace(/_/g, " ") : "—");
export const pnlTone = (v: string | null | undefined): "up" | "down" | undefined => { const s = signOf(v ?? null); return s === "gain" ? "up" : s === "loss" ? "down" : undefined; };
export const Pnl = ({ v, plus = true }: { v: string | null | undefined; plus?: boolean }) => v === null || v === undefined ? <span className="faint" title="No fresh price">—</span>
  : <span className={`num ${pnlTone(v) ?? ""}`}>{plus && pnlTone(v) === "up" ? "+" : ""}{formatMoney(v)}</span>;
/** The decision workflow in plain words, with a tone. */
export const WORKFLOW: Record<string, { text: string; tone: Tone }> = {
  PENDING: { text: "Waiting", tone: "warn" }, APPROVED: { text: "Approved", tone: "ok" }, AUTO_APPROVED: { text: "Auto-approved", tone: "ok" }, EXECUTED: { text: "Traded", tone: "ok" },
  REJECTED: { text: "Rejected", tone: "bad" }, EXPIRED: { text: "Expired", tone: "off" }, CANCELLED: { text: "Cancelled", tone: "off" }, SUPERSEDED: { text: "Replaced", tone: "off" },
};
export const StateBadge = ({ state }: { state: string | null | undefined }) => { const w = state ? WORKFLOW[state] : undefined; return <Badge tone={w?.tone ?? "info"}>{w?.text ?? (state ? words(state) : "Being evaluated")}</Badge>; };
export const SOURCE: Record<string, string> = { TELEGRAM: "Telegram", INDEPENDENT: "Scanner", ADMIN_IDEA: "Administrator's idea" };
/** May this role open this path (a list by canView, a detail by its list's detail rule)? Links to pages the role cannot open are never shown. */
export const mayOpen = (role: Role, path: string): boolean => { const s = findScreen(path); return !!s && canView(role, s); };
export const mayOpenDetail = (role: Role, list: string): boolean => { const s = findScreen(list); return !!s && canViewDetail(role, s); };

/** Sections of one destination are separate pages (each with its own address): switching navigates. Only the sections the role may open are offered. */
export function SectionNav({ label, role, current, items }: { label: string; role: Role; current: string; items: Array<{ path: string; label: string; count?: number | null }> }) {
  const router = useRouter(), allowed = items.filter((i) => mayOpen(role, i.path));
  if (allowed.length < 2) return null;
  return <Seg label={label} value={current} onChange={(p) => router.push(p)} items={allowed.map((i) => ({ id: i.path, label: i.label, count: i.count }))} />;
}
export const Muted = ({ children }: { children: ReactNode }) => <span className="faint">{children}</span>;
/** A fresh key for one attempt (reused on that attempt's retries). */
export function attemptKey(): string {
  const c = typeof crypto !== "undefined" ? crypto : undefined;
  if (c && typeof c.randomUUID === "function") return `ui-${c.randomUUID()}`;
  const b = new Uint8Array(16); if (c) c.getRandomValues(b);
  return `ui-${Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("")}`;
}
