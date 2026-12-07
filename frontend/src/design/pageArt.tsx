"use client";
/**
 * Which illustration belongs to which page (7 Dec 2026). One table, keyed by the page's address, so no screen carries decoration code: <PageHeader> (design/ui.tsx) and the
 * administrator's <ReportHead> (screens/admin/console.tsx) show the current address's illustration in the free right-hand part of the header, only where there is room
 * (ArtSlot in art.tsx, placement in motion.css). Pages that are not in the table (detail pages, sign-in, settings) get none.
 *
 * A header illustration is blue, neutral and still until the page tells it something REAL. A screen that already has a state calls useHeaderArt with it, and nothing else:
 *   useHeaderArt({ tone })   ok = connected / allowed / working, bad = failed / expired / halted, off = nothing connected
 *   useHeaderArt({ trend })  up = a profit, down = a loss, flat = no result
 *   useHeaderArt({ live })   something is happening now (a signal waits): the one gentle loop may run
 * The state lives in a tiny store beside the table (decoration only: no data is read here, nothing is kept after the screen leaves, the server render is always neutral).
 */
import { usePathname } from "next/navigation";
import { useEffect, useSyncExternalStore } from "react";
import { ArtSlot, BrokerConnectionArt, DataFlowArt, DecisionArt, PortfolioArt, ProfitLossArt, RiskShieldArt, SignalArt, TradingChartArt, type ArtTone, type ArtTrend } from "./art";

export type PageArtName = "chart" | "signal" | "portfolio" | "results" | "decision" | "shield" | "broker" | "data";
export interface HeaderArtState { tone?: ArtTone; trend?: ArtTrend; live?: boolean }

export const PAGE_ART: Readonly<Record<string, PageArtName>> = {
  // trader
  "/signals": "signal", "/approvals": "signal", "/decisions": "decision",
  "/paper": "portfolio", "/live": "portfolio", "/portfolio": "portfolio",
  "/performance": "results", "/what-if": "results", "/insights": "results",
  "/capital-risk": "shield", "/brokers": "broker", "/integrations": "data",
  // administrator
  "/admin/operations": "chart", "/admin/observability": "data", "/opportunities": "signal", "/admin/traders": "portfolio",
  "/providers": "data", "/admin/data-sources": "data", "/quant/data": "data", "/admin/news-approvals": "decision", "/integrations/kite/sign-in": "broker",
  "/market": "chart", "/channels": "signal", "/admin/signal-history": "results", "/research": "decision", "/strategies": "decision", "/admin/audit": "decision",
};

/** The illustration for an address (its query and fragment are ignored), or null when the page has none. */
export function artForPath(path: string | null | undefined): PageArtName | null {
  if (!path) return null;
  const key = path.split(/[?#]/)[0] ?? "";
  return PAGE_ART[key.length > 1 ? key.replace(/\/+$/, "") : key] ?? null;
}

/** One named illustration. Without a state it is neutral: blue, no tone, no loop. */
export function PageArt({ name, state = NEUTRAL }: { name: PageArtName; state?: HeaderArtState }) {
  switch (name) {
    case "chart": return <TradingChartArt live={state.live} />;
    case "signal": return <SignalArt live={state.live} />;
    case "portfolio": return <PortfolioArt tone={state.tone} />;
    case "results": return <ProfitLossArt trend={state.trend} />;
    case "decision": return <DecisionArt tone={state.tone} />;
    case "shield": return <RiskShieldArt tone={state.tone} />;
    case "broker": return <BrokerConnectionArt tone={state.tone} />;
    case "data": return <DataFlowArt tone={state.tone} />;
  }
}

// ── the header illustration's state: set by the screen that has it, read by the header ──
const NEUTRAL: HeaderArtState = Object.freeze({});
let current: HeaderArtState = NEUTRAL;
const listeners = new Set<() => void>();
const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };
const publish = (next: HeaderArtState) => { current = next; for (const l of listeners) l(); };
/** Test and store access: the state the header illustration shows right now. */
export const headerArtState = (): HeaderArtState => current;

/** Tells the current page's header illustration a real state. It returns to neutral when the screen leaves or the state is no longer known (undefined). */
export function useHeaderArt({ tone, trend, live }: HeaderArtState): void {
  useEffect(() => {
    if (tone === undefined && trend === undefined && !live) return;
    const mine: HeaderArtState = { tone, trend, live: live || undefined };
    publish(mine);
    return () => { if (current === mine) publish(NEUTRAL); };
  }, [tone, trend, live]);
}

/** The current page's header illustration in its slot, or nothing. It is laid over the header's text column and takes no space (the host needs the class `art-host`). */
export function HeaderArt() {
  const name = artForPath(usePathname()), state = useSyncExternalStore(subscribe, headerArtState, () => NEUTRAL);
  return name ? <ArtSlot><PageArt name={name} state={state} /></ArtSlot> : null;
}
