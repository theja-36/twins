/**
 * PHASE 9 STEP 27 (CL-01): live message types (`telegram-message-type-v1`) against LABELLED FIXTURES, at least three per class. A confusion table is produced and every label
 * must be met. These are engineering fixtures written with the rules, not a human-labelled accuracy sample (that is TG-10 / D-039, the owner's choice of labeller and sample).
 * Uncertain messages are UNCLASSIFIED with their reason, never defaulted to NEW_SIGNAL.
 */
import { describe, expect, it } from "vitest";
import { MESSAGE_TYPES, MESSAGE_TYPE_VERSION, confusionTable, liveMessageType, type LiveMessage, type MessageType } from "../../../packages/quant/src/index";

const SIGNAL = "BUY NIFTY 24500 CE ABOVE 118 SL 96 TGT 140 165";
const m = (text: string, o: Partial<LiveMessage> = {}): LiveMessage => ({ text, isEdit: false, replyTo: null, parse: null, ...o });
const reply = (text: string, o: Partial<LiveMessage> = {}): LiveMessage => m(text, { replyTo: 100, ...o });
const LABELLED: Array<{ label: MessageType; message: LiveMessage }> = [
  { label: "NEW_SIGNAL", message: m(SIGNAL, { parse: "claim" }) }, { label: "NEW_SIGNAL", message: m("SELL BANKNIFTY 52000 PE BELOW 300 SL 340 TGT 250", { parse: "claim" }) },
  { label: "NEW_SIGNAL", message: reply("Fresh call: BUY FINNIFTY 23500 CE ABOVE 90 SL 70 TGT 120", { parse: "claim" }) }, // a reply carrying a new call, no follow-up wording
  { label: "REVISION", message: m(SIGNAL, { isEdit: true, parse: "claim" }) }, { label: "REVISION", message: m("BUY NIFTY 24500 CE ABOVE 120 SL 96", { isEdit: true }) },
  { label: "REVISION", message: reply("Trail SL to 110") }, { label: "REVISION", message: reply("Revised entry 120") }, { label: "REVISION", message: reply("SL to cost") },
  { label: "CANCEL", message: reply("Cancel this call") }, { label: "CANCEL", message: reply("Avoid this one") }, { label: "CANCEL", message: reply("Void this, do not enter") },
  { label: "EXIT_UPDATE", message: reply("Exit now, square off") }, { label: "EXIT_UPDATE", message: reply("Book partial profits") }, { label: "EXIT_UPDATE", message: reply("Book half") },
  { label: "EXIT_UPDATE", message: reply("Stop loss hit, exit") }, // an exit outranks the result claim in the same words
  { label: "TARGET_UPDATE", message: reply("New target 180") }, { label: "TARGET_UPDATE", message: reply("Revised targets 150 170") }, { label: "TARGET_UPDATE", message: reply("Extend target 200") },
  { label: "PERFORMANCE_CLAIM", message: m("Target 1 hit") }, { label: "PERFORMANCE_CLAIM", message: reply("SL hit") }, { label: "PERFORMANCE_CLAIM", message: m("All targets done, 200 points profit") },
  { label: "COMMENTARY", message: m("good morning all") }, { label: "COMMENTARY", message: m("Market looks strong today") }, { label: "COMMENTARY", message: m("Join our premium group", { parse: null }) },
  { label: "UNCLASSIFIED", message: m(SIGNAL, { parse: "ambiguous" }) }, { label: "UNCLASSIFIED", message: m("BUY NIFTY CE or PE above 118?", { parse: "ambiguous" }) },
  { label: "UNCLASSIFIED", message: m("Cancel this call") }, { label: "UNCLASSIFIED", message: m("Trail SL to 110") }, // follow-up wording, but not a reply: not linked by guess
  { label: "UNCLASSIFIED", message: m("BUY XYZCORP 500 CE ABOVE 12 SL 9", { parse: "unsupported" }) },
  { label: "UNCLASSIFIED", message: m("Cancel the earlier one. BUY NIFTY 24600 CE ABOVE 120 SL 100 TGT 150", { parse: "claim" }) }, // a claim and an unlinked change in one message
];

describe("live message types (CL-01)", () => {
  it("the labelled fixtures, at least three per class, give a diagonal confusion table", () => {
    for (const t of MESSAGE_TYPES) expect(LABELLED.filter((x) => x.label === t).length, t).toBeGreaterThanOrEqual(3);
    const c = confusionTable(LABELLED);
    expect(c).toMatchObject({ correct: LABELLED.length, total: LABELLED.length });
    for (const r of MESSAGE_TYPES) for (const col of MESSAGE_TYPES) if (r !== col) expect(c.table[r][col], `${r} read as ${col}`).toBe(0);
    expect(c.table.NEW_SIGNAL.NEW_SIGNAL).toBe(3); expect(c.table.UNCLASSIFIED.UNCLASSIFIED).toBe(6); expect(MESSAGE_TYPE_VERSION).toBe("telegram-message-type-v1");
  });
  it("an uncertain message is UNCLASSIFIED with its reason, never NEW_SIGNAL", () => {
    expect(liveMessageType(m(SIGNAL, { parse: "ambiguous" }))).toEqual({ type: "UNCLASSIFIED", reason: "PARSE_AMBIGUOUS", relation: null });
    expect(liveMessageType(m("Cancel the earlier one. BUY NIFTY 24600 CE ABOVE 120 SL 100 TGT 150", { parse: "claim" }))).toMatchObject({ type: "UNCLASSIFIED", reason: "CLAIM_WITH_FOLLOW_UP_WORDING", relation: "CANCELLATION" }); // a new call AND an unlinked change
    expect(liveMessageType(m("Cancel this call"))).toMatchObject({ type: "UNCLASSIFIED", reason: "FOLLOW_UP_NOT_A_REPLY", relation: "CANCELLATION" });
    expect(liveMessageType(m("BUY XYZCORP 500 CE ABOVE 12 SL 9", { parse: "unsupported" }))).toMatchObject({ type: "UNCLASSIFIED", reason: "PARSE_UNSUPPORTED" });
    for (const e of LABELLED.filter((x) => x.label === "UNCLASSIFIED")) expect(liveMessageType(e.message).type).not.toBe("NEW_SIGNAL");
  });
  it("a mislabelled fixture shows in the table as an off-diagonal cell (the table is not a tautology)", () => {
    const c = confusionTable([{ label: "NEW_SIGNAL", message: m(SIGNAL, { parse: "ambiguous" }) }, { label: "CANCEL", message: m("Cancel this call") }]);
    expect(c).toMatchObject({ correct: 0, total: 2 }); expect(c.table.NEW_SIGNAL.UNCLASSIFIED).toBe(1); expect(c.table.CANCEL.UNCLASSIFIED).toBe(1);
  });
});
