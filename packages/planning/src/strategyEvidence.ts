import { activeChannelPlaybookForCandidate, type Db } from "@twins/database";
import type { StrategyEvidence } from "@twins/confidence";
import type { StrategyProvider } from "./evaluate";

/**
 * E2E-01 (5 Dec 2026): the STRATEGY component of the confidence strength (STRATEGY_PERFORMANCE, weight 8) had no source: the worker passed `strategy: null`, so it was always MISSING.
 * The one real, stored source is the channel's playbook: a TELEGRAM candidate's channel can have an ACTIVE, owner-activated playbook version whose out-of-sample evaluation recorded
 * the resolved outcomes and their average R (`playbook_versions.performance`, sample size >= 30 by the database guard of 0043). This provider reports exactly that, as recorded.
 * Nothing is guessed:
 *   - an INDEPENDENT or ADMIN_IDEA candidate has no channel playbook (its strategy evidence is the R5 validation gate, a separate check): null;
 *   - a channel with no ACTIVE playbook, or a version activated after `now` (point in time): null;
 *   - a channel with more than one ACTIVE playbook: null (which one applies is not known; none is picked);
 *   - a performance record without a numeric `avgR` / `resolved`: `averageR: null`, which the scorer reports as unusable (never as positive).
 * The scorer's own rule (MIN_STRATEGY_SAMPLE, the clamp to [-1, 1], the weight) is unchanged. The evaluation's outcomes are recorded historical / paper outcomes, never fixture prices: `HISTORICAL`.
 */
const finite = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
export function channelPlaybookStrategyProvider(db: Db): StrategyProvider {
  return {
    name: "channel-playbook-v1",
    async strategyFor(q) {
      if (!q.candidate || q.candidate.source !== "TELEGRAM") return null;
      const p = await activeChannelPlaybookForCandidate(db, q.candidate.id, q.now);
      if (!p || p.activePlaybooks !== 1) return null;
      const perf = (p.performance ?? {}) as Record<string, unknown>;
      const resolved = finite(perf["resolved"]) ?? p.sampleSize;
      return { playbookId: p.playbookId, version: p.version, resolvedOutcomes: resolved, averageR: finite(perf["avgR"]), winRate: finite(perf["winRate"]), dataSource: "HISTORICAL" } satisfies StrategyEvidence;
    },
  };
}
