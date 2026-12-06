/**
 * SYNTHETIC two-year history of one options signal channel, and the synthetic premium bars that decide each call (5 Dec 2026, signal-history tests). Deterministic; no provider, no Telegram.
 *
 *   A  every Tuesday 09:31 IST: BUY NIFTY <strike> CE <this Thursday> ABOVE 120 SL 90 TGT 150 180 premium   wins when week % 10 < 7 (70%, the whole period): a real, stable edge
 *   B  every Thursday 12:01 IST: BUY NIFTY <strike> PE <next Thursday> @ 120 SL 90 TGT 150 180 premium        wins 80% in the first 70% of the weeks, then 10%: an edge that does NOT last
 *   C  four Wednesdays 09:31 IST: a CE breakout call withdrawn by a reply "Cancel this call" 50 minutes later; the premium never reached the entry before it
 *   D  one Friday 12:01 IST: a CE call (BELOW 120) posted twice within 30 minutes (the repeat is a duplicate)
 *   E  two Fridays: a call edited ten minutes after posting (hindsight risk: not scored)
 *   W  three Mondays 09:31 IST: CE breakout calls whose premium bars are NOT stored at first (the evaluation must wait, then score them once a file is uploaded); all win
 *   plus a "Good morning" message every Monday and a "Target 1 hit" reply to some winning A calls (a claim: recorded, never an outcome).
 * A win: the first bar after the call touches 120, then the premium climbs through 150 and 180 (T2: +2R). A loss: it falls through 90 (-1R). Bars are 15-minute, IST market hours.
 */
export interface SynthMessage { id: number; date: number; editDate?: number; text: string; replyToMessageId?: number }
export interface SynthBar { t: string; o: number; h: number; l: number; c: number }
export interface SynthSeries { symbol: string; strike: number; optionType: "CE" | "PE"; expiry: string; bars: SynthBar[] }
export interface SynthCall { id: number; group: "A" | "B" | "C" | "D" | "W"; at: Date; week: number; win: boolean | null; timeOfDay: "OPENING" | "MIDDAY"; style: "breakout" | "level" | "pullback"; direction: "BULLISH" | "BEARISH"; series: SynthSeries }
export interface SynthHistory { messages: SynthMessage[]; calls: SynthCall[]; weeks: number; first: Date; last: Date }

const DAY = 86_400_000, MIN = 60_000;
const MON = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];
const ymd = (d: Date): string => d.toISOString().slice(0, 10);
const words = (d: Date): string => `${String(d.getUTCDate()).padStart(2, "0")} ${MON[d.getUTCMonth()] as string} ${d.getUTCFullYear()}`;
const unix = (d: Date): number => Math.floor(d.getTime() / 1000);

/** The premium path after a call made at `at` (IST market hours; bars start at the next quarter hour). */
export function premiumBars(at: Date, outcome: "win" | "loss" | "no_entry"): SynthBar[] {
  const first = new Date(Math.ceil((at.getTime() + 1) / (15 * MIN)) * 15 * MIN), bar = (k: number, o: number, h: number, l: number, c: number): SynthBar => ({ t: new Date(first.getTime() + k * 15 * MIN).toISOString(), o, h, l, c });
  if (outcome === "no_entry") return [bar(0, 110, 115, 105, 112), bar(1, 112, 114, 108, 110), bar(2, 110, 113, 106, 109)];
  const entry = bar(0, 110, 121, 105, 118); // touches 120 (above / at / below), neither 90 nor 150
  return outcome === "win"
    ? [entry, bar(1, 118, 135, 112, 133), bar(2, 133, 152, 130, 150), bar(3, 150, 165, 145, 160), bar(4, 160, 181, 158, 178), bar(5, 178, 180, 170, 175)]
    : [entry, bar(1, 118, 119, 100, 102), bar(2, 102, 104, 89, 90), bar(3, 90, 95, 85, 92)];
}

/** `start` must be a Monday (UTC). `strikeOffset` (a multiple of 50) gives every contract a fresh key, so a re-run on the same database never finds the previous run's bars. */
export function synthHistory(start: Date, weeks = 104, strikeOffset = 0): SynthHistory {
  const messages: SynthMessage[] = [], calls: SynthCall[] = [];
  let id = 1000;
  const at = (week: number, weekday: number, utcMinutes: number): Date => new Date(start.getTime() + (week * 7 + weekday) * DAY + utcMinutes * MIN);
  const thursdayOf = (d: Date, nextWeek: boolean): Date => { const dow = (d.getUTCDay() + 6) % 7; return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) + ((3 - dow + 7) % 7 + (nextWeek ? 7 : 0)) * DAY); };
  const call = (group: SynthCall["group"], week: number, when: Date, o: { type: "CE" | "PE"; entry: string; win: boolean | null; strike: number; nextWeek?: boolean; edit?: number; tod: SynthCall["timeOfDay"]; style: SynthCall["style"] }): SynthCall => {
    const expiry = thursdayOf(when, o.nextWeek ?? false), mid = ++id, strike = o.strike + strikeOffset;
    const text = `BUY NIFTY ${strike} ${o.type} ${words(expiry)} ${o.entry} SL 90 TGT 150 180 premium`;
    messages.push({ id: mid, date: unix(when), ...(o.edit ? { editDate: unix(when) + o.edit } : {}), text });
    const series: SynthSeries = { symbol: "NIFTY", strike, optionType: o.type, expiry: ymd(expiry), bars: premiumBars(o.edit ? new Date(when.getTime() + o.edit * 1000) : when, o.win === null ? "no_entry" : o.win ? "win" : "loss") };
    const c: SynthCall = { id: mid, group, at: when, week, win: o.win, timeOfDay: o.tod, style: o.style, direction: o.type === "CE" ? "BULLISH" : "BEARISH", series };
    calls.push(c); return c;
  };
  for (let w = 0; w < weeks; w++) {
    messages.push({ id: ++id, date: unix(at(w, 0, 3 * 60 + 30)), text: "Good morning traders, markets open soon" });
    if (w === 7 || w === 57 || w === 97) call("W", w, at(w, 0, 4 * 60 + 1), { type: "CE", entry: "ABOVE 120", win: true, strike: 26000 + w * 50, tod: "OPENING", style: "breakout" });
    const a = call("A", w, at(w, 1, 4 * 60 + 1), { type: "CE", entry: "ABOVE 120", win: w % 10 < 7, strike: 20000 + (w % 40) * 50, tod: "OPENING", style: "breakout" });
    if (a.win && w % 5 === 0) messages.push({ id: ++id, date: unix(a.at) + 7200, text: "Target 1 hit ✅", replyToMessageId: a.id });
    if (w === 3 || w === 23 || w === 43 || w === 63) {
      const c = call("C", w, at(w, 2, 4 * 60 + 1), { type: "CE", entry: "ABOVE 120", win: null, strike: 23000 + w * 50, tod: "OPENING", style: "breakout" });
      messages.push({ id: ++id, date: unix(c.at) + 50 * 60, text: "Cancel this call", replyToMessageId: c.id });
    }
    const late = w >= Math.floor(weeks * 0.7);
    call("B", w, at(w, 3, 6 * 60 + 31), { type: "PE", entry: "@ 120", win: late ? w % 10 < 1 : w % 10 < 8, strike: 21000 + (w % 40) * 50, nextWeek: true, tod: "MIDDAY", style: "level" });
    if (w === 10) {
      const d = call("D", w, at(w, 4, 6 * 60 + 31), { type: "CE", entry: "BELOW 120", win: true, strike: 24000, tod: "MIDDAY", style: "pullback" });
      messages.push({ id: ++id, date: unix(d.at) + 30 * 60, text: messages.find((m) => m.id === d.id)?.text ?? "" }); // the same call again: a duplicate
    }
    if (w === 5 || w === 50) {
      const e = call("A", w, at(w, 4, 4 * 60 + 1), { type: "CE", entry: "ABOVE 120", win: true, strike: 25000 + w * 50, edit: 600, tod: "OPENING", style: "breakout" });
      e.group = "D"; // edited late: never scored (tagged D so it is not counted with A)
      e.win = null;
    }
  }
  messages.sort((x, y) => x.date - y.date || x.id - y.id);
  return { messages, calls, weeks, first: new Date((messages[0] as SynthMessage).date * 1000), last: new Date((messages[messages.length - 1] as SynthMessage).date * 1000) };
}
/** The series a call needs, in the upload (twins-historical-bars-v1) shape. */
export const datasetOf = (series: readonly SynthSeries[], id = "synthetic-premium"): Record<string, unknown> => ({
  format: "twins-historical-bars-v1", provider: "synthetic", dataset_id: id, dataset_version: "v1",
  series: series.map((s) => ({ kind: "option_premium", symbol: s.symbol, market: "NSE", strike: s.strike, option_type: s.optionType, expiry: s.expiry, interval_seconds: 900, allowed_gap_seconds: 345_600, bars: s.bars })),
});
/** Traded calls of the scored groups and their wins (what the evaluation must report). */
export function expectedTrades(h: SynthHistory, filter: (c: SynthCall) => boolean): { traded: number; wins: number } {
  const xs = h.calls.filter((c) => (c.group === "A" || c.group === "B" || c.group === "W" || (c.group === "D" && c.win !== null && c.style === "pullback")) && filter(c));
  return { traded: xs.length, wins: xs.filter((c) => c.win === true).length };
}

/**
 * A channel whose every call repeats ONE live call's shape (5 Dec 2026, the track-record e2e): `BUY NIFTY <strike> CE <expiry> ABOVE 120 SL 90 TGT 150 180 premium`, one a week at `utcMinutes`
 * (default 04:28 UTC = 09:58 IST) with the expiry `daysToExpiry` later (default 24), `wins` winning (+2R) and `losses` losing (-1R), interleaved evenly so the record has no drift.
 * Every contract has its own strike from `strikeBase` (a multiple of 50), so no other test's stored series is reused.
 */
export function repeatedCallHistory(start: Date, o: { wins: number; losses: number; strikeBase: number; utcMinutes?: number; daysToExpiry?: number; firstId?: number }): SynthHistory {
  const kinds: boolean[] = []; let w = 0, l = 0;
  while (w < o.wins || l < o.losses) { if (w < o.wins && (l >= o.losses || w / o.wins <= l / o.losses)) { kinds.push(true); w++; } else { kinds.push(false); l++; } }
  const messages: SynthMessage[] = [], calls: SynthCall[] = [];
  kinds.forEach((win, i) => {
    const when = new Date(start.getTime() + i * 7 * DAY + (o.utcMinutes ?? 4 * 60 + 28) * MIN), expiry = new Date(Date.UTC(when.getUTCFullYear(), when.getUTCMonth(), when.getUTCDate()) + (o.daysToExpiry ?? 24) * DAY);
    const id = (o.firstId ?? 5000) + i, strike = o.strikeBase + i * 50;
    messages.push({ id, date: unix(when), text: `BUY NIFTY ${strike} CE ${words(expiry)} ABOVE 120 SL 90 TGT 150 180 premium` });
    calls.push({ id, group: "A", at: when, week: i, win, timeOfDay: "OPENING", style: "breakout", direction: "BULLISH", series: { symbol: "NIFTY", strike, optionType: "CE", expiry: ymd(expiry), bars: premiumBars(when, win ? "win" : "loss") } });
  });
  return { messages, calls, weeks: kinds.length, first: new Date(start.getTime()), last: calls.length ? (calls[calls.length - 1] as SynthCall).at : start };
}
