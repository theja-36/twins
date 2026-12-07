import { loadSnapshotConfig, writeSnapshot, type SnapshotConfig } from "@twins/agents";
import {
  currentQuantKnowledgePublication, getQuantKnowledgeModel, getQuantSignalSet, insertQuantKnowledgeModel, insertQuantKnowledgePublication, listQuantKnowledgeModels, listQuantSignalOutcomes, listQuantSignalSetRuns,
  loadQuantOriginalSignals, type Db,
} from "@twins/database";
import { buildKnowledge, SIGNAL_KNOWLEDGE_VERSION, toSnapshotFiles, type KnowledgeModel, type KnowledgeSample } from "./signalKnowledge";
import { QUANT_LIMITS } from "./service";
import { QuantError } from "./types";

/**
 * HISTORICAL SIGNAL INTELLIGENCE service (decision D32). Builds a learned model (`signal-knowledge-v1`) from the caller's OWN replayed signal histories and lets the caller PUBLISH it to the research
 * agents. Owner-scoped like every quant call (row-level security binds each read and write to the session's user); the routes allow it only to an administrator (D25: intelligence is the admin's).
 *
 *   BUILD     for each named signal history: its latest COMPLETED replay run, every ORIGINAL signal and that run's stored outcomes (measured against bars with realistic fills and costs). A signal the
 *             replay did not score is left out (it was never measured); an UNVERIFIABLE outcome stays unverifiable. Nothing is read from a channel's own claims.
 *   PUBLISH   only a model built entirely from REAL histories; writes the two snapshot files the historical-pattern and historical-outcome agents read (strictly validated by the agents' own parsers,
 *             atomic, the previous file kept once) and THEN records the decision with the files' hashes. A failed write records nothing.
 *   WITHDRAW  rewrites both files so every pattern reads INSUFFICIENT_EVIDENCE with no outcomes: an agent then reports "not enough evidence", never a pass. Records the decision.
 * Building never publishes. Publishing never creates a strategy, changes a risk rule, sizes, approves or orders.
 */
export const KNOWLEDGE_LIMITS = { maxSets: 10, maxFingerprintsStored: 5000 } as const;
type Tx = Pick<Db, "transaction">;
const NAME = /^[\p{L}\p{N} ._()&:/-]{1,80}$/u;

export async function knowledgeOverview(db: Tx, u: string): Promise<{ models: unknown[]; publications: unknown[]; published: unknown | null; version: string; limits: typeof KNOWLEDGE_LIMITS }> {
  const { models, publications } = await listQuantKnowledgeModels(db, u), cur = publications[0];
  return { models, publications, published: cur && cur.action === "PUBLISHED" ? cur : null, version: SIGNAL_KNOWLEDGE_VERSION, limits: KNOWLEDGE_LIMITS };
}

export async function buildKnowledgeModel(db: Tx, u: string, o: { name: unknown; setIds: unknown }): Promise<{ status: "CREATED" | "EXISTS"; model: unknown }> {
  if (typeof o.name !== "string" || !NAME.test(o.name.trim())) throw new QuantError("VALIDATION", "name");
  if (!Array.isArray(o.setIds) || o.setIds.length === 0 || o.setIds.length > KNOWLEDGE_LIMITS.maxSets || o.setIds.some((s) => typeof s !== "string" || !/^[0-9a-f-]{36}$/i.test(s))) throw new QuantError("VALIDATION", "setIds");
  const ids = [...new Set(o.setIds as string[])], samples: KnowledgeSample[] = [], sources: Array<Record<string, unknown>> = [], provs = new Set<string>();
  for (const id of ids) {
    const set = await getQuantSignalSet(db, u, id); if (!set) throw new QuantError("NOT_FOUND", "signal set");
    const run = (await listQuantSignalSetRuns(db, u, id)).find((r) => r.status === "COMPLETED");
    if (!run) throw new QuantError("NO_COMPLETED_REPLAY", set.name.slice(0, 60));
    const signals = await loadQuantOriginalSignals(db, u, id, QUANT_LIMITS.maxReplaySignals), outcomes = await listQuantSignalOutcomes(db, u, run.runId, { limit: QUANT_LIMITS.maxReplaySignals });
    const byId = new Map(outcomes.map((x) => [x.signalId, x]));
    let used = 0;
    for (const s of signals) {
      const out = byId.get(s.id); if (!out) continue;
      used++;
      samples.push({ signalId: s.id, channel: set.sourceLabel, at: s.messageAt, outcome: out.outcome, reason: out.reason, netPnl: out.netPnl === null ? null : Number(out.netPnl), record: s.record as unknown as KnowledgeSample["record"], evidence: out.evidence as KnowledgeSample["evidence"] });
    }
    provs.add(set.provenance);
    sources.push({ setId: id, setName: set.name, channel: set.sourceLabel, provenance: set.provenance, runId: run.runId, runCompletedAt: run.completedAt, strategyName: run.strategyName, strategyVersion: run.strategyVersion, signals: signals.length, scored: used });
  }
  if (samples.length === 0) throw new QuantError("KNOWLEDGE_EMPTY", "no scored signals");
  const m = await buildKnowledge(samples), provenance = provs.size === 1 ? [...provs][0] as string : "MIXED";
  const stored: KnowledgeModel = { ...m, fingerprints: m.fingerprints.slice(0, KNOWLEDGE_LIMITS.maxFingerprintsStored) };
  const count = (st: string): number => m.patterns.filter((p) => p.status === st).length;
  const summary = { coverage: m.coverage, split: m.split, asOf: m.asOf, patterns: { total: m.patterns.length, sufficient: count("SUFFICIENT"), insufficient: count("INSUFFICIENT_EVIDENCE"), lowQuality: count("LOW_QUALITY_EVIDENCE") }, fingerprints: { total: m.fingerprints.length, stored: stored.fingerprints.length } };
  return insertQuantKnowledgeModel(db, u, { name: o.name.trim(), algorithmVersion: m.version, datasetSha256: m.datasetSha256, provenance, sources, summary, model: stored as unknown as Record<string, unknown> });
}

const reasonOf = (v: unknown): string => { if (typeof v !== "string" || v.trim().length < 5 || v.trim().length > 400) throw new QuantError("VALIDATION", "reason"); return v.trim(); };
const write = (cfg: SnapshotConfig, files: { patterns: Record<string, unknown>; outcomes: Record<string, unknown> }, now: Date): Record<string, unknown> => {
  // A refusal of the snapshot writer (unsafe directory, parser rejection, disk) becomes a CONFLICT with its code; nothing is recorded. The patterns file is written first: a failure of the second
  // write leaves the agents with a patterns file whose outcomes are the previous ones, so the decision is NOT recorded and the administrator sees the failure and repeats the action.
  let p: ReturnType<typeof writeSnapshot>, o: ReturnType<typeof writeSnapshot>;
  try { p = writeSnapshot(cfg, "historical-patterns", files.patterns, { confirmOverwrite: "historical-patterns", now }); o = writeSnapshot(cfg, "historical-outcomes", files.outcomes, { confirmOverwrite: "historical-outcomes", now }); }
  catch (e) { throw new QuantError("SNAPSHOT_WRITE_FAILED", typeof (e as { code?: unknown }).code === "string" ? ((e as { code: string }).code) : "write"); }
  return { patterns: { file: p.file, sha256: p.sha256, bytes: p.bytes }, outcomes: { file: o.file, sha256: o.sha256, bytes: o.bytes } };
};
export interface PublishOptions { snapshot?: SnapshotConfig; now?: Date; actor: string }

export async function publishKnowledgeModel(db: Tx, u: string, id: string, o: { reason: unknown }, opt: PublishOptions): Promise<unknown> {
  const reason = reasonOf(o.reason), m = await getQuantKnowledgeModel(db, u, id); if (!m) throw new QuantError("NOT_FOUND", "model");
  // Directive: never treat fixture or simulated evidence as real. Only a model built entirely from REAL histories reaches the agents.
  if (m.provenance !== "REAL") throw new QuantError("NOT_REAL_DATA", "only a model built from REAL signal histories can be published");
  const now = opt.now ?? new Date(), files = toSnapshotFiles(m.model as unknown as KnowledgeModel, `knowledge-${id.slice(0, 8)}`, now);
  if (Object.keys(files.patterns["patterns"] as object).length === 0) throw new QuantError("KNOWLEDGE_EMPTY", "no pattern has training trades");
  const written = write(opt.snapshot ?? loadSnapshotConfig(), files, now);
  return { publication: await insertQuantKnowledgePublication(db, u, { modelId: id, action: "PUBLISHED", reason, actor: opt.actor, files: written }) };
}

export async function withdrawKnowledgeModel(db: Tx, u: string, id: string, o: { reason: unknown }, opt: PublishOptions): Promise<unknown> {
  const reason = reasonOf(o.reason), m = await getQuantKnowledgeModel(db, u, id); if (!m) throw new QuantError("NOT_FOUND", "model");
  const cur = await currentQuantKnowledgePublication(db, u);
  if (!cur || cur.action !== "PUBLISHED" || cur.modelId !== id) throw new QuantError("NOT_PUBLISHED", "this model is not the published one");
  const now = opt.now ?? new Date(), asOf = now.toISOString(), real = toSnapshotFiles(m.model as unknown as KnowledgeModel, `withdrawn-${id.slice(0, 8)}`, now), pats: Record<string, unknown> = {}, outs: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(real.patterns["patterns"] as Record<string, Record<string, unknown>>)) {
    pats[k] = { ...v, status: "INSUFFICIENT_EVIDENCE", sample_size: 0, regime_mix: null, volatility_mix: null };
    outs[k] = { evaluable: 0, entered: 0, wins: 0, losses: 0, no_entry: 0, expired_after_entry: 0, unverifiable: 0, net_expectancy_r: null, net_expectancy_lower_bound_r: null, average_winner_r: null, average_loser_r: null, as_of: asOf };
  }
  const written = write(opt.snapshot ?? loadSnapshotConfig(), { patterns: { ...real.patterns, patterns: pats }, outcomes: { ...real.outcomes, outcomes: outs } }, now);
  return { publication: await insertQuantKnowledgePublication(db, u, { modelId: id, action: "WITHDRAWN", reason, actor: opt.actor, files: written }) };
}

export async function knowledgeModel(db: Tx, u: string, id: string): Promise<unknown | null> { return getQuantKnowledgeModel(db, u, id); }
