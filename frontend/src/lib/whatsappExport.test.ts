import { describe, expect, it } from "vitest";
import { WaError, whatsappToStructured } from "./whatsappExport";

const ANDROID = ["19/11/2026, 09:15 - Messages and calls are end-to-end encrypted. No one outside of this chat can read them.", "19/11/2026, 09:20 - Asha Trader: BUY NIFTY 24500 CE @ 120 SL 95", "TGT 150 180", "19/11/2026, 09:21 - +91 98765 43210: <Media omitted>", "19/11/2026, 10:05 - Asha Trader: Trail SL to cost <This message was edited>", "19/11/2026, 10:06 - Asha Trader: This message was deleted", "19/11/2026, 10:07 - Ravi joined using this group's invite link"].join("\n");
const IOS = ["[19/11/26, 9:20:15 AM] Asha Trader: BUY SYNTH @ 100 SL 95", "[19/11/26, 1:05:00 PM] Asha Trader: Exit now", "‎[19/11/26, 1:06:00 PM] Asha Trader: ‎image omitted"].join("\n");

describe("WhatsApp export to twins-signals-v1 (in the browser)", () => {
  it("reads an Android export: continuation lines join their message, local IST times become instants, names never appear, media/deleted/system lines are counted", () => {
    const r = whatsappToStructured(ANDROID, { dayFirst: true, zone: "IST" });
    expect(r.messages).toEqual([{ ref: "wa-1", at: "2026-11-19T03:50:00.000+00:00", text: "BUY NIFTY 24500 CE @ 120 SL 95\nTGT 150 180" }, { ref: "wa-2", at: "2026-11-19T04:35:00.000+00:00", text: "Trail SL to cost" }]);
    expect(r.skipped).toEqual({ media: 1, deleted: 1, system: 2 }); expect(r.edited).toBe(1);
    expect(JSON.stringify(r)).not.toMatch(/Asha|98765|Ravi/);
  });
  it("reads an iOS export with seconds and 12-hour times", () => {
    const r = whatsappToStructured(IOS, { dayFirst: true, zone: "UTC" });
    expect(r.messages.map((m) => m.at)).toEqual(["2026-11-19T09:20:15.000+00:00", "2026-11-19T13:05:00.000+00:00"]); expect(r.skipped.media).toBe(1);
  });
  it("never guesses: a date that does not fit the chosen order, an impossible date, or no message refuses the file", () => {
    expect(() => whatsappToStructured(ANDROID, { dayFirst: false, zone: "IST" })).toThrow(WaError); // month 19
    expect(() => whatsappToStructured("31/02/2026, 09:20 - A: x", { dayFirst: true, zone: "IST" })).toThrow("BAD_DATE");
    expect(() => whatsappToStructured("just some text", { dayFirst: true, zone: "IST" })).toThrow("NO_MESSAGES");
  });
});
