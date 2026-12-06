import type { AlertPayload } from "./payload";
import type { AlertSender } from "./sender";
import { formatTelegramText } from "./telegram";

/**
 * T4 (5 Dec 2026, OD-04 (b) / OD-07): the alert relay's e-mail destination. Transport-agnostic: the relay hands it a `deliver(subject, text)` built on the API's SMTP client
 * (apps/api/src/mail), so this package adds no mail dependency. Only the already-sanitised payload is formatted (the same fixed fields as the Telegram text). INFO is never
 * e-mailed (`minSeverity`, default WARNING). The recipient and credentials never appear in the label, a log or an error.
 */
export interface EmailAlertConfig { deliver(subject: string, text: string): Promise<void>; minSeverity?: "WARNING" | "CRITICAL" }
export function emailAlertSubject(p: AlertPayload): string { return `[TWINS ${p.severity}] ${p.event} (${p.environment})`.replace(/[\r\n]/g, " ").slice(0, 160); }
export function createEmailSender(c: EmailAlertConfig): AlertSender {
  const rank = { INFO: 0, WARNING: 1, CRITICAL: 2 } as const, min = rank[c.minSeverity ?? "WARNING"];
  return {
    label: "email",
    async send(p) {
      if (rank[p.severity] < min) return true; // below the e-mail threshold: nothing to deliver here, which is not a failure
      try { await c.deliver(emailAlertSubject(p), `${formatTelegramText(p)}\n\nThis alert was sent by the TWINS alert relay. Open TWINS, Operations, Alerts for the full history.`); return true; } catch { return false; }
    },
  };
}
