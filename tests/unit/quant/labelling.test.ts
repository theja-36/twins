/**
 * TG-10 (Phase 9 step 32): the human-labelled accuracy of the message-typing rules. Synthetic ids and labels; every expected figure is worked out by hand in the comments
 * (the Wilson intervals were checked with an independent calculation: 2 of 4 -> [0.150039, 0.849961], 1 of 4 -> [0.045587, 0.699358], 2 of 3 -> [0.20766, 0.938508]).
 */
import { describe, expect, it } from "vitest";
import { LABELS, LABEL_POLICY, drawLabelSample, evaluateLabels, type LabelledItem } from "../../../packages/quant/src/index";

const msgs = [...Array.from({ length: 6 }, (_, i) => ({ id: `n${i}`, predicted: "NEW_SIGNAL" as const })), ...Array.from({ length: 3 }, (_, i) => ({ id: `c${i}`, predicted: "COMMENTARY" as const })), { id: "x0", predicted: "CANCEL" as const }];

describe("label-sample-v1: a reproducible, stratified draw", () => {
  it("proportional allocation by largest remainder: 10 messages, 5 drawn -> 3 NEW_SIGNAL, 2 COMMENTARY, 0 CANCEL", () => {
    // exact quotas 6x5/10 = 3, 3x5/10 = 1.5, 1x5/10 = 0.5: bases 3, 1, 0 leave 1; the tie at .5 goes to the larger stratum (COMMENTARY)
    const s = drawLabelSample(msgs, 5, "tg10-a");
    expect(s.strata).toEqual({ CANCEL: { population: 1, drawn: 0 }, COMMENTARY: { population: 3, drawn: 2 }, NEW_SIGNAL: { population: 6, drawn: 3 } });
    expect(s.ids).toHaveLength(5); expect(s.ids.filter((x) => x.startsWith("n"))).toHaveLength(3); expect(s.ids.filter((x) => x.startsWith("c"))).toHaveLength(2);
  });
  it("the same seed draws the same sample in the same order; another seed draws by its own order; asking for more than exist draws them all", () => {
    expect(drawLabelSample(msgs, 5, "tg10-a")).toEqual(drawLabelSample([...msgs].reverse(), 5, "tg10-a")); // the input order does not matter
    const a = drawLabelSample(msgs, 10, "tg10-a").ids, b = drawLabelSample(msgs, 10, "tg10-b").ids;
    expect([...a].sort()).toEqual([...b].sort()); expect(a).not.toEqual(b); // the same ten, labelled in each seed's own order
    expect(drawLabelSample(msgs, 50, "s").ids).toHaveLength(10); expect(drawLabelSample([], 50, "s")).toEqual({ ids: [], strata: {} });
  });
  it("a person labels one of the seven real types or UNSURE; UNCLASSIFIED is the rules' own abstention", () => {
    expect(LABELS).toEqual(["NEW_SIGNAL", "REVISION", "CANCEL", "EXIT_UPDATE", "TARGET_UPDATE", "PERFORMANCE_CLAIM", "COMMENTARY", "UNSURE"]);
  });
});

describe("label-evaluation-v1: the rules against a person", () => {
  const items: LabelledItem[] = [
    { messageId: "m1", predicted: "NEW_SIGNAL", labels: [{ labeller: "A", label: "NEW_SIGNAL" }] },                                          // right
    { messageId: "m2", predicted: "COMMENTARY", labels: [{ labeller: "A", label: "NEW_SIGNAL" }] },                                          // wrong
    { messageId: "m3", predicted: "UNCLASSIFIED", labels: [{ labeller: "A", label: "CANCEL" }] },                                           // the rules abstained
    { messageId: "m4", predicted: "CANCEL", labels: [{ labeller: "A", label: "CANCEL" }, { labeller: "B", label: "CANCEL" }] },              // right, both agree
    { messageId: "m5", predicted: "EXIT_UPDATE", labels: [{ labeller: "A", label: "EXIT_UPDATE" }, { labeller: "B", label: "TARGET_UPDATE" }] }, // a tie: left out
    { messageId: "m6", predicted: "COMMENTARY", labels: [{ labeller: "A", label: "UNSURE" }] },                                             // left out
    { messageId: "m7", predicted: "COMMENTARY", labels: [] },                                                                                // not labelled yet
  ];
  it("agreement 2 of 4, typed accuracy 2 of 3, abstention 1 of 4, per type and the confusion table", () => {
    const e = evaluateLabels(items, 7);
    expect(e).toMatchObject({ version: "label-evaluation-v1", sampleSize: 7, labelled: 6, referenced: 4, unsure: 1, disagreed: 1, enoughToRead: false, minLabelled: LABEL_POLICY.minLabelled });
    expect(e.agreement.correct).toBe(2); expect(e.agreement.n).toBe(4); expect(e.agreement.rate).toBe(0.5); expect(e.agreement.ci95![0]).toBeCloseTo(0.150039, 5); expect(e.agreement.ci95![1]).toBeCloseTo(0.849961, 5);
    expect(e.typedAccuracy).toMatchObject({ correct: 2, n: 3, rate: 0.666667 }); expect(e.typedAccuracy.ci95![0]).toBeCloseTo(0.20766, 4); // m1, m2, m4 were typed; m1 and m4 right
    expect(e.abstention).toMatchObject({ unclassified: 1, n: 4, rate: 0.25 }); expect(e.abstention.ci95![1]).toBeCloseTo(0.699358, 5);
    const t = Object.fromEntries(e.perType.map((p) => [p.type, p]));
    expect(t["NEW_SIGNAL"]).toEqual({ type: "NEW_SIGNAL", support: 2, predicted: 1, truePositives: 1, precision: 1, recall: 0.5 }); // the person said NEW twice (m1, m2); the rules said it once, rightly
    expect(t["CANCEL"]).toEqual({ type: "CANCEL", support: 2, predicted: 1, truePositives: 1, precision: 1, recall: 0.5 }); // m3 was abstained on, m4 right
    expect(t["COMMENTARY"]).toEqual({ type: "COMMENTARY", support: 0, predicted: 1, truePositives: 0, precision: 0, recall: null }); // m2 was wrongly called commentary
    expect(t["UNCLASSIFIED"]).toMatchObject({ support: 0, predicted: 1, precision: 0, recall: null });
    expect(e.confusion["NEW_SIGNAL"]).toMatchObject({ NEW_SIGNAL: 1, COMMENTARY: 1 }); expect(e.confusion["CANCEL"]).toMatchObject({ CANCEL: 1, UNCLASSIFIED: 1 });
    expect(Object.keys(e.confusion)).not.toContain("UNCLASSIFIED"); // a person never labels the rules' abstention
  });
  it("Cohen's kappa of the two labellers on m4 and m5: po 0.5, pe 0.25, kappa (0.5 - 0.25)/0.75 = 0.333333", () => {
    // A: CANCEL, EXIT_UPDATE; B: CANCEL, TARGET_UPDATE -> pe = (1/2)(1/2) for CANCEL + (1/2)(0) + (0)(1/2) = 0.25
    expect(evaluateLabels(items, 7).interLabeller).toEqual({ labellers: 2, both: 2, agreed: 1, rawAgreement: 0.5, kappa: 0.333333 });
    expect(evaluateLabels(items.slice(0, 3), 3).interLabeller).toEqual({ labellers: 1, both: 0, agreed: 0, rawAgreement: null, kappa: null }); // one labeller: no agreement to measure
  });
  it("nothing labelled: no rate, no interval, nothing to read; enough to read from the minimum", () => {
    expect(evaluateLabels([{ messageId: "m", predicted: "NEW_SIGNAL", labels: [] }], 1)).toMatchObject({ labelled: 0, referenced: 0, agreement: { rate: null, ci95: null }, enoughToRead: false });
    const hundred: LabelledItem[] = Array.from({ length: 100 }, (_, i) => ({ messageId: `h${i}`, predicted: "NEW_SIGNAL", labels: [{ labeller: "A", label: i < 90 ? "NEW_SIGNAL" : "COMMENTARY" }] }));
    expect(evaluateLabels(hundred, 100)).toMatchObject({ referenced: 100, enoughToRead: true, agreement: { correct: 90, rate: 0.9 } });
    // step 35: a PILOT is never read as evidence, whatever its size; the figures themselves are unchanged
    expect(evaluateLabels(hundred, 100, 100, { preliminary: true })).toMatchObject({ referenced: 100, enoughToRead: false, preliminary: true, agreement: { correct: 90, rate: 0.9 } });
    expect(evaluateLabels(hundred, 100).preliminary).toBe(false);
  });
});
