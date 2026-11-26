/**
 * WhatsApp "Export chat" (without media) to the structured signal-history format (`twins-signals-v1`), IN THE BROWSER, so that sender names and phone numbers never leave the reader's machine.
 * WhatsApp offers no official API for reading groups, channels or history (docs/twins/WHATSAPP_INVESTIGATION_2026-11-19.md); the owner's own export is the only legitimate source of history.
 * Formats read (one message starts a line; following lines without a date belong to the same message):
 *   Android  "19/11/2026, 09:20 - Name: text"   "19/11/26, 9:20 am - Name: text"
 *   iOS      "[19/11/26, 9:20:15 AM] Name: text"
 * An export carries LOCAL times without an offset, and the order of day and month depends on the phone's settings: both are the reader's explicit choice, never guessed. A date that does not fit
 * the chosen order refuses the whole file. Media placeholders, deleted messages and system lines (no "Name:") are skipped and counted. "<This message was edited>" is removed from the text; the
 * export does not say WHEN it was edited, so no edit time is invented. The export has no reply links, so follow-ups can only be linked by the reconstruction's "only open signal" rule.
 * Nothing here computes a price or a result: it only splits text and converts stated local times to instants.
 */
export type WaZone = "IST" | "UTC";
export interface WaResult { format: "twins-signals-v1"; messages: Array<{ ref: string; at: string; text: string }>; skipped: { media: number; deleted: number; system: number }; edited: number }
export class WaError extends Error { constructor(readonly code: "NO_MESSAGES" | "DATE_ORDER" | "BAD_DATE" | "TOO_MANY_MESSAGES") { super(code); } }

const LINE = /^‎?\[?(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4}),?\s+(\d{1,2}):(\d{2})(?::(\d{2}))?(?:\s*([AaPp])\.?\s?[Mm]\.?)?\]?\s*(?:-\s+)?(.*)$/;
const MEDIA = /^‎?<(Media omitted|[a-z ]+ omitted)>$|^‎?(image|video|audio|sticker|GIF|document) omitted$/i;
const DELETED = /^‎?(This message was deleted|You deleted this message)\.?$/i;
const EDITED = /\s*‎?<This message was edited>\s*$/i;
const MAX = 20_000;

export function whatsappToStructured(text: string, o: { dayFirst: boolean; zone: WaZone }): WaResult {
  const out: WaResult = { format: "twins-signals-v1", messages: [], skipped: { media: 0, deleted: 0, system: 0 }, edited: 0 };
  let cur: { at: number; body: string } | null = null;
  const flush = (): void => {
    if (!cur) return; const at = cur.at; let body = cur.body; cur = null;
    if (EDITED.test(body)) { body = body.replace(EDITED, ""); out.edited++; }
    if (MEDIA.test(body.trim())) { out.skipped.media++; return; }
    if (DELETED.test(body.trim())) { out.skipped.deleted++; return; }
    if (body.trim() === "") { out.skipped.media++; return; }
    if (out.messages.length >= MAX) throw new WaError("TOO_MANY_MESSAGES");
    out.messages.push({ ref: `wa-${out.messages.length + 1}`, at: new Date(at).toISOString().replace("Z", "+00:00"), text: body });
  };
  for (const raw of text.replace(/\r\n?/g, "\n").split("\n")) {
    const m = LINE.exec(raw);
    if (!m) { if (cur) (cur as { body: string }).body += `\n${raw}`; continue; }
    const a = Number(m[1]), b = Number(m[2]), yy = Number(m[3]), hh = Number(m[4]), mi = Number(m[5]), ss = m[6] ? Number(m[6]) : 0, ampm = m[7]?.toLowerCase() ?? null, rest = m[8] ?? "";
    const day = o.dayFirst ? a : b, month = o.dayFirst ? b : a, year = yy < 100 ? 2000 + yy : yy;
    if (month > 12 || month < 1) throw new WaError("DATE_ORDER");
    if (day < 1 || day > 31 || hh > 23 || mi > 59 || ss > 59 || (ampm !== null && (hh < 1 || hh > 12))) throw new WaError("BAD_DATE");
    const h24 = ampm === null ? hh : (hh % 12) + (ampm === "p" ? 12 : 0);
    const utc = Date.UTC(year, month - 1, day, h24, mi, ss), check = new Date(utc);
    if (check.getUTCDate() !== day || check.getUTCMonth() !== month - 1) throw new WaError("BAD_DATE");
    flush();
    const colon = rest.indexOf(": ");
    if (colon <= 0) { out.skipped.system++; continue; } // "Messages are end-to-end encrypted", "X joined", ...
    cur = { at: utc - (o.zone === "IST" ? 19_800_000 : 0), body: rest.slice(colon + 2) };
  }
  flush();
  if (out.messages.length === 0) throw new WaError("NO_MESSAGES");
  return out;
}
