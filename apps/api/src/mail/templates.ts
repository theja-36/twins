/**
 * E-MAIL TEMPLATES (owner directive of 25 Nov 2026, "Remaining tasks", Section 5). Every message TWINS sends is built here from ONE layout, in two parts that say the same thing:
 *   - plain text (what the D36 messages always were: readable in any client, and what the local outbox shows), and
 *   - a light, responsive HTML version: white card on the #F8FAFC page, the TWINS blue, one category band, the facts in a quiet table, at most one button, and the footer.
 * Four categories, each with its own colour and label so a reader can tell them apart at a glance: ACCOUNT (blue), SECURITY (amber), PASSWORD_RESET (violet) and SYSTEM (slate).
 * Rules: every value is HTML-escaped; links come only from the caller (who builds them from TWINS_PUBLIC_ORIGIN); no remote image, font, script or tracking pixel; inline styles only (mail
 * clients drop <style> blocks unevenly); a hidden preheader gives the inbox preview line. Nothing here logs, stores or sends.
 */
export type MailCategory = "ACCOUNT" | "SECURITY" | "PASSWORD_RESET" | "SYSTEM";

export interface MailContent {
  category: MailCategory;
  /** The inbox preview line (hidden in the body). One sentence. */
  preheader: string;
  title: string;
  /** Paragraphs before the facts. */
  intro: string[];
  /** A one-time code shown on its own, large (text part: on its own indented line right after the intro, exactly as the D36 messages always had it). */
  code?: string;
  /** Label / value rows (identifiers, codes, dates). `mono` draws the value in a fixed-width face, for codes and IDs. */
  facts?: Array<{ label: string; value: string; mono?: boolean }>;
  /** One call to action. The URL is shown in full in the text part and under the button in HTML (so it can be checked before it is opened). */
  action?: { label: string; url: string };
  /** Paragraphs after the facts (what to do next, what happens if ignored). */
  after?: string[];
}

export const CATEGORY_STYLE: Record<MailCategory, { label: string; ink: string; wash: string; line: string }> = {
  ACCOUNT: { label: "Account", ink: "#1d4ed8", wash: "#eff6ff", line: "#bfdbfe" },
  SECURITY: { label: "Security", ink: "#92400e", wash: "#fffbeb", line: "#fde68a" },
  PASSWORD_RESET: { label: "Password reset", ink: "#6d28d9", wash: "#f5f3ff", line: "#ddd6fe" },
  SYSTEM: { label: "System notice", ink: "#334155", wash: "#f1f5f9", line: "#cbd5e1" },
};

export const FOOTER_TEXT = "TWINS is a private research and paper-trading desk. No live trading is available.\nIf you did not expect this message, you can ignore it; nothing changes unless the code or link is used.";

const ESC: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
export const escapeHtml = (s: string): string => s.replace(/[&<>"']/g, (c) => ESC[c] as string);
/** Only http(s) links are ever drawn as a button; anything else is refused (a template bug, never user input). */
const safeUrl = (u: string): string => { const x = new URL(u); if (x.protocol !== "https:" && x.protocol !== "http:") throw new Error("mail template: only http(s) links"); return x.toString(); };

export function renderText(c: MailContent): string {
  const parts: string[] = [c.title, "", ...c.intro.flatMap((p) => [p, ""])];
  if (c.code) parts.push(`    ${c.code}`, "");
  if (c.facts?.length) { const w = Math.max(...c.facts.map((f) => f.label.length)) + 3; parts.push(...c.facts.map((f) => `    ${`${f.label}:`.padEnd(w)}${f.value}`), ""); }
  if (c.action) parts.push(`${c.action.label}:`, "", safeUrl(c.action.url), "");
  if (c.after?.length) parts.push(...c.after.flatMap((p) => [p, ""]));
  parts.push("-- ", FOOTER_TEXT);
  return parts.join("\n");
}

const FONT = "-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,'Helvetica Neue',Arial,sans-serif";
const MONO = "ui-monospace,SFMono-Regular,Menlo,Consolas,monospace";
const p = (t: string): string => `<p style="margin:0 0 14px;font:400 15px/24px ${FONT};color:#334155">${escapeHtml(t).replace(/\n/g, "<br>")}</p>`;

export function renderHtml(c: MailContent): string {
  const s = CATEGORY_STYLE[c.category];
  const facts = c.facts?.length
    ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:6px 0 20px;border:1px solid #e5e7eb;border-radius:12px;border-collapse:separate;background:#f8fafc">${c.facts.map((f, i) =>
      `<tr><td style="padding:12px 16px;${i ? "border-top:1px solid #e5e7eb;" : ""}font:500 13px/20px ${FONT};color:#64748b;width:38%;vertical-align:top">${escapeHtml(f.label)}</td><td style="padding:12px 16px;${i ? "border-top:1px solid #e5e7eb;" : ""}font:${f.mono ? `600 14px/20px ${MONO}` : `600 14px/20px ${FONT}`};color:#111827;word-break:break-all">${escapeHtml(f.value)}</td></tr>`).join("")}</table>`
    : "";
  const action = c.action
    ? `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:4px 0 10px"><tr><td style="border-radius:10px;background:#2563eb"><a href="${escapeHtml(safeUrl(c.action.url))}" style="display:inline-block;padding:12px 22px;font:600 15px/20px ${FONT};color:#ffffff;text-decoration:none;border-radius:10px">${escapeHtml(c.action.label)}</a></td></tr></table><p style="margin:0 0 18px;font:400 12.5px/18px ${FONT};color:#64748b;word-break:break-all">Or paste this address into your browser: ${escapeHtml(safeUrl(c.action.url))}</p>`
    : "";
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light only"><meta name="supported-color-schemes" content="light"><title>${escapeHtml(c.title)}</title></head>`
    + `<body style="margin:0;padding:0;background:#f8fafc">`
    + `<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent">${escapeHtml(c.preheader)}</div>`
    + `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f8fafc"><tr><td align="center" style="padding:32px 16px">`
    + `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px">`
    // brand row: the TWINS mark (two slanted white bars on the brand blue), drawn in a table cell (no image to download; clients without transforms show straight bars)
    + `<tr><td style="padding:0 4px 16px"><table role="presentation" cellpadding="0" cellspacing="0"><tr>`
    + `<td style="width:30px;height:30px;border-radius:9px;background:#2563eb;background-image:linear-gradient(135deg,#2563eb,#4f46e5);text-align:center;vertical-align:middle;line-height:0"><span style="display:inline-block;width:4px;height:15px;background:#ffffff;border-radius:1px;margin-right:3px;transform:skewX(-15deg)"></span><span style="display:inline-block;width:4px;height:15px;background:#c7d2fe;border-radius:1px;transform:skewX(-15deg)"></span></td>`
    + `<td style="padding-left:10px;font:700 17px/20px ${FONT};color:#111827;letter-spacing:-.01em">TWINS</td></tr></table></td></tr>`
    + `<tr><td style="background:#ffffff;border:1px solid #e5e7eb;border-radius:16px;padding:0">`
    + `<div style="height:4px;background:${s.ink};border-radius:16px 16px 0 0"></div>`
    + `<div style="padding:28px 28px 12px">`
    + `<span style="display:inline-block;margin:0 0 14px;padding:4px 10px;border:1px solid ${s.line};border-radius:999px;background:${s.wash};font:600 12px/16px ${FONT};color:${s.ink};letter-spacing:.02em">${escapeHtml(s.label)}</span>`
    + `<h1 style="margin:0 0 14px;font:700 22px/30px ${FONT};color:#111827;letter-spacing:-.015em">${escapeHtml(c.title)}</h1>`
    + c.intro.map(p).join("") + (c.code ? `<div style="margin:4px 0 20px;padding:16px;border:1px dashed ${s.line};border-radius:12px;background:${s.wash};text-align:center;font:700 28px/36px ${MONO};letter-spacing:.18em;color:#0f172a">${escapeHtml(c.code)}</div>` : "") + facts + action + (c.after ?? []).map(p).join("")
    + `</div></td></tr>`
    + `<tr><td style="padding:18px 8px 0;font:400 12.5px/19px ${FONT};color:#64748b">${escapeHtml(FOOTER_TEXT).replace(/\n/g, "<br>")}</td></tr>`
    + `</table></td></tr></table></body></html>`;
}

export const render = (c: MailContent): { text: string; html: string } => ({ text: renderText(c), html: renderHtml(c) });
