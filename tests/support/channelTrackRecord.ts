import { randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import type { Db } from "../../packages/database/src/index";
import {
  createPlaybook, evaluateOutOfSample, inspectInput, memoryProvider, proposeVersion, rebuildPatternLibrary, rebuildPatternMetrics, rebuildScorecard, registerSources, resolveSource, runEvaluation, runImport, transitionVersion,
  type LearningOutcome, type PlaybookContent,
} from "../../packages/historical/src/index";
import { tempDir, writeJsonl } from "./historicalFixtures";
import { dailyBars, datasetOf, optionSeries, type Ohlc } from "./outcomeFixtures";

/**
 * A channel's MEASURED track record, built through the real historical pipeline (SYNTHETIC history and premium bars, no real channel): its archived option calls are imported under the channel's
 * live identifier, labelled by the real outcome evaluator on option PREMIUM bars, scored (the scorecard and trust tier), and the pattern library is rebuilt; then the channel's playbook is proposed,
 * evaluated out of sample on those labelled outcomes and activated by the platform owner. Every step is the production function; nothing is written to a result table directly.
 * Point in time: the history ends, is evaluated and is scored before `knowledgeAsOf`, which must be before the live signal it is used for.
 */
export interface TrackRecordSpec {
  db: Db; channelLabel: string; telegramSourceId: string; ownerId: string;
  /** The live signal's levels and timing the history repeats: underlying, strike, entry / stop / targets (premium), the UTC time of day and days to expiry of each archived call. */
  underlying: string; strike: number; entry: number; stop: number; targets: readonly [number, number]; utcTime: string; daysToExpiry: number;
  wins: number; losses: number; firstMessage: Date; evaluationAsOf: Date; knowledgeAsOf: Date; now: Date;
}
const DAY = 86_400_000;
const MON = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];
const mixed = (wins: number, losses: number): Array<"w" | "l"> => { const out: Array<"w" | "l"> = []; let w = 0, l = 0; while (w < wins || l < losses) { if (w < wins && (l >= losses || w / wins <= l / losses)) { out.push("w"); w++; } else { out.push("l"); l++; } } return out; };

export async function seedChannelTrackRecord(s: TrackRecordSpec) {
  const kinds = mixed(s.wins, s.losses), [t1, t2] = s.targets;
  const calls = kinds.map((k, i) => {
    const day = new Date(s.firstMessage.getTime() + 7 * i * DAY), at = new Date(`${day.toISOString().slice(0, 10)}T${s.utcTime}Z`), exp = new Date(day.getTime() + s.daysToExpiry * DAY);
    const expiry = exp.toISOString().slice(0, 10), expiryText = `${String(exp.getUTCDate()).padStart(2, "0")} ${MON[exp.getUTCMonth()]} ${exp.getUTCFullYear()}`;
    // premium bars from the day after the call: the entry trades on day 1, then day 2 runs through both targets (a win) or through the stop (a loss)
    const at2: Ohlc = k === "w" ? [s.entry + 1, t2 + 2, s.entry, t2 + 1] : [s.entry - 1, s.entry - 1, s.stop - 1, s.stop - 0.5];
    const bars = dailyBars({ start: new Date(`${day.toISOString().slice(0, 10)}T00:00:00Z`), days: s.daysToExpiry - 1, base: s.entry, at: { 1: [s.entry, s.entry + 1, s.entry - 1, s.entry + 0.5], 2: at2 } });
    return { k, at, expiry, text: `BUY ${s.underlying} ${s.strike} CE ${expiryText} ABOVE ${s.entry} SL ${s.stop} TGT ${t1} ${t2} premium`, series: optionSeries(s.underlying, s.strike, "CE", expiry, bars) };
  });
  const file = writeJsonl(tempDir(), "export.jsonl", calls.map((c, i) => ({ channel: s.channelLabel, message_id: i + 1, timestamp: c.at.toISOString(), text: c.text, market: "NSE" })));
  const imp = await runImport(s.db, await inspectInput(file), { label: `e2e-track-${randomUUID().slice(0, 8)}`, defaultMarket: "NSE", createdBy: "service:itest", confirmedSource: file, now: s.now });
  const ev = await runEvaluation(s.db, { scope: { kind: "BATCH", batchId: imp.batchId }, provider: memoryProvider([datasetOf(calls.map((c) => c.series), { dataset_id: `e2e-track-${randomUUID().slice(0, 8)}` })]), createdBy: "service:itest", asOf: s.evaluationAsOf });
  await registerSources(s.db, "service:itest");
  const source = await resolveSource(s.db, s.channelLabel); if (!source) throw new Error("the channel was not registered as a historical source");
  await rebuildScorecard(s.db, source, { asOf: s.knowledgeAsOf, createdBy: "service:itest" });
  await rebuildPatternLibrary(s.db, "service:itest");
  await rebuildPatternMetrics(s.db, { asOf: s.knowledgeAsOf, createdBy: "service:itest" });

  // the channel's playbook: proposed, evaluated OUT OF SAMPLE on the labelled outcomes after the window its profile describes, activated by the platform owner
  const rows = (await s.db.execute(sql`select s.original_message_id, s.message_timestamp, l.final_outcome from historical_outcome_labels l join historical_source_records s on s.id = l.source_record_id where l.run_id = ${ev.runId}::uuid`)) as unknown as { rows: Array<{ original_message_id: string; message_timestamp: string | Date; final_outcome: string }> };
  const risk = s.entry - s.stop, rOf = (o: string): number | null => (o === "WIN_T2" ? (t2 - s.entry) / risk : o === "WIN_T1" ? (t1 - s.entry) / risk : o === "LOSS_SL" ? -1 : null);
  const outcomes: LearningOutcome[] = rows.rows.map((r) => { const rm = rOf(r.final_outcome); return { id: r.original_message_id, at: new Date(r.message_timestamp), outcome: rm === null ? "UNRESOLVED" : rm > 0 ? "WIN" : "LOSS", rMultiple: rm, dims: { underlying: s.underlying } }; });
  const profileWindowEnd = new Date(s.firstMessage.getTime() - DAY); // the profile describes the channel's style before this history; every labelled call after it is out of sample
  const evaluation = evaluateOutOfSample(outcomes, profileWindowEnd, s.knowledgeAsOf);
  const playbookId = await createPlaybook(s.db, { sourceKind: "TELEGRAM_CHANNEL", telegramSourceId: s.telegramSourceId, name: `e2e playbook ${randomUUID().slice(0, 8)}` });
  const content: PlaybookContent = { description: "Observed style of this channel (synthetic e2e history): index option buys with a premium stop and two targets. Descriptive only.", entryContext: "Morning session.", entryRules: { entryStyle: "above" }, exitRules: { targetCount: 2 }, stopLossBehaviour: { presentShare: 1 }, targetBehaviour: { count: 2 }, riskRules: {}, preferredInstruments: [s.underlying], preferredRegimes: [], historicalPerformance: null, sampleSize: calls.length, confidence: "MEDIUM", limitations: ["SYNTHETIC_E2E_HISTORY"], profileVersion: "e2e" };
  const v = await proposeVersion(s.db, playbookId, content, { kind: "SYSTEM", id: "e2e" });
  await transitionVersion(s.db, v.versionId, "EVALUATING", { kind: "SYSTEM", id: "e2e" }, "out-of-sample evaluation");
  await transitionVersion(s.db, v.versionId, "ACTIVE", { kind: "OWNER", id: s.ownerId }, "e2e: activated on its out-of-sample evaluation", evaluation);
  const byOutcome = rows.rows.reduce<Record<string, number>>((m, r) => { m[r.final_outcome] = (m[r.final_outcome] ?? 0) + 1; return m; }, {});
  return { calls: calls.length, batchId: imp.batchId, evaluationRunId: ev.runId, byOutcome, sourceId: source.id, playbookId, playbookVersion: v.version, evaluation: { resolved: evaluation.resolved, avgR: evaluation.metrics.avgR, winRate: evaluation.metrics.winRate, drift: evaluation.metrics.drift } };
}
