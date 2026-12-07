/**
 * CHRONOLOGICAL data splits. Time-series observations are NEVER shuffled: a segment is a contiguous range of bar indices and every TEST range lies strictly after the data used to choose
 * parameters for it. Segments of the same role never overlap. The engine additionally (a) closes any trade still open at a segment's last bar there (so a training trade cannot run into test data:
 * the purge) and (b) opens no trade in the first `embargoBars` of a segment.
 */
import { QuantError, type SplitSpec } from "./types";

export type SegmentRole = "TRAIN" | "VALIDATION" | "TEST";
export interface Segment { label: string; role: SegmentRole; fold: number; from: number; to: number }
export function buildSegments(n: number, split: SplitSpec): Segment[] {
  if (n < 2) throw new QuantError("NOT_ENOUGH_BARS");
  if (split.kind === "NONE") return [{ label: "ALL", role: "TRAIN", fold: 0, from: 0, to: n - 1 }];
  if (split.kind === "HOLDOUT") {
    const { trainPct: a, validationPct: b, testPct: c } = split;
    if (![a, b, c].every((x) => Number.isFinite(x) && x >= 0) || a <= 0 || c <= 0 || Math.abs(a + b + c - 100) > 1e-9) throw new QuantError("BAD_SPLIT");
    const t1 = Math.floor((n * a) / 100), t2 = Math.floor((n * (a + b)) / 100);
    if (t1 < 1 || t2 >= n || (b > 0 && t2 <= t1)) throw new QuantError("NOT_ENOUGH_BARS");
    return [{ label: "TRAIN", role: "TRAIN" as const, fold: 0, from: 0, to: t1 - 1 }, ...(b > 0 ? [{ label: "VALIDATION", role: "VALIDATION" as const, fold: 0, from: t1, to: t2 - 1 }] : []), { label: "TEST", role: "TEST" as const, fold: 0, from: t2, to: n - 1 }];
  }
  const { trainBars, testBars, folds, mode } = split;
  if (![trainBars, testBars, folds].every((x) => Number.isInteger(x) && x >= 1) || folds > 60) throw new QuantError("BAD_SPLIT");
  const out: Segment[] = [];
  for (let f = 0; f < folds; f++) {
    const testFrom = trainBars + f * testBars, testTo = testFrom + testBars - 1;
    if (testTo > n - 1) break;
    out.push({ label: `FOLD_${f + 1}_TRAIN`, role: "TRAIN", fold: f + 1, from: mode === "ANCHORED" ? 0 : testFrom - trainBars, to: testFrom - 1 }, { label: `FOLD_${f + 1}_TEST`, role: "TEST", fold: f + 1, from: testFrom, to: testTo });
  }
  if (out.length === 0) throw new QuantError("NOT_ENOUGH_BARS");
  return out;
}
