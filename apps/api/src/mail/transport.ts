import { randomUUID } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { smtpSend, type SmtpConfig } from "./smtp.js";
import type { MailCategory } from "./templates.js";

/**
 * E-MAIL DELIVERY (decision D36). Three transports, chosen by configuration only:
 *   none    (default) nothing is sent; registration and password recovery report "e-mail delivery is not configured" and every other feature works.
 *   outbox  each message is written as one .eml file (mode 0600, folder 0700) for a local or staging instance whose operator reads it there. REFUSED when APP_ENV is production.
 *   smtp    a TLS-protected SMTP submission server (implicit TLS on 465, or STARTTLS on 587). Credentials come from the environment (the launcher reads them from the Keychain), never a file.
 * Every message has a plain-text part built from fixed templates and, since 25 Nov 2026, an optional HTML part (multipart/alternative; templates.ts): no header can carry a line break, and an
 * address must be one plain mailbox. Nothing is logged except a delivery outcome code.
 */
export interface MailMessage {
  to: string; subject: string; text: string;
  /** The HTML alternative of `text` (templates.ts). Omitted: a text-only message, as before. */
  html?: string;
  /** For delivery tracking and the status page only (never a header). */
  category?: MailCategory;
  /** Two messages with the same key within the delivery window are ONE delivery (delivery.ts). Omitted: derived from the recipient, subject and text. */
  idempotencyKey?: string;
}
export interface MailTransport { readonly kind: "outbox" | "smtp"; send(m: MailMessage): Promise<void> }
export class MailConfigError extends Error { constructor(m: string) { super(m); this.name = "MailConfigError"; } }

const MAILBOX = /^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]{1,64}@[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)+$/;
export const isMailbox = (a: string): boolean => a.length <= 254 && MAILBOX.test(a);
const noBreaks = (s: string): boolean => !/[\r\n\0]/.test(s);
/** Refuses anything that could smuggle a header or a second recipient. */
export function checkMessage(m: MailMessage, from: string): void {
  if (!isMailbox(m.to) || !isMailbox(from)) throw new MailConfigError("invalid mailbox");
  if (!noBreaks(m.subject) || m.subject.length > 200) throw new MailConfigError("invalid subject");
  if (m.text.length > 20_000) throw new MailConfigError("message too long");
  if (m.html !== undefined && m.html.length > 120_000) throw new MailConfigError("message too long");
}
const encodeWord = (s: string): string => (/^[\x20-\x7e]*$/.test(s) ? s : `=?UTF-8?B?${Buffer.from(s, "utf8").toString("base64")}?=`);
const b64 = (t: string): string => Buffer.from(t.replace(/\r?\n/g, "\r\n"), "utf8").toString("base64").replace(/.{1,76}/g, (l) => `${l}\r\n`);
/** RFC 5322 message: fixed headers and base64 UTF-8 parts (7-bit safe on every server): text only, or text + HTML as multipart/alternative (RFC 2046), text first so it is the fallback. */
export function buildMessage(m: MailMessage, from: string, fromName: string, now: Date = new Date()): string {
  checkMessage(m, from);
  const domain = from.split("@")[1] ?? "localhost";
  const head = [`From: ${encodeWord(fromName)} <${from}>`, `To: <${m.to}>`, `Subject: ${encodeWord(m.subject)}`, `Date: ${now.toUTCString().replace("GMT", "+0000")}`, `Message-ID: <${randomUUID()}@${domain}>`, "MIME-Version: 1.0"];
  if (m.html === undefined) return [...head, "Content-Type: text/plain; charset=UTF-8", "Content-Transfer-Encoding: base64", "Auto-Submitted: auto-generated", "", b64(m.text)].join("\r\n");
  const boundary = `twins-${randomUUID()}`;
  return [...head, `Content-Type: multipart/alternative; boundary="${boundary}"`, "Auto-Submitted: auto-generated", "",
    `--${boundary}`, "Content-Type: text/plain; charset=UTF-8", "Content-Transfer-Encoding: base64", "", b64(m.text),
    `--${boundary}`, "Content-Type: text/html; charset=UTF-8", "Content-Transfer-Encoding: base64", "", b64(m.html),
    `--${boundary}--`, ""].join("\r\n");
}

export function outboxTransport(dir: string, from: string, fromName: string): MailTransport {
  return {
    kind: "outbox",
    async send(m) {
      const raw = buildMessage(m, from, fromName);
      mkdirSync(dir, { recursive: true, mode: 0o700 });
      writeFileSync(join(dir, `${new Date().toISOString().replace(/[:.]/g, "-")}-${randomUUID().slice(0, 8)}.eml`), raw, { mode: 0o600, flag: "wx" });
    },
  };
}
export function smtpTransport(cfg: SmtpConfig, fromName: string): MailTransport {
  return { kind: "smtp", async send(m) { await smtpSend(cfg, m.to, buildMessage(m, cfg.from, fromName)); } };
}

/** The configured transport, or null for "none". A broken configuration refuses to start (never a silent fallback to another transport). */
export function loadMailTransport(env: Record<string, string | undefined> = process.env): MailTransport | null {
  const kind = (env["TWINS_MAIL_TRANSPORT"] ?? "none").trim() || "none", from = env["TWINS_MAIL_FROM"] ?? "", fromName = (env["TWINS_MAIL_FROM_NAME"] ?? "TWINS").slice(0, 60);
  if (kind === "none") return null;
  if (!isMailbox(from) || !noBreaks(fromName)) throw new MailConfigError("TWINS_MAIL_FROM must be one plain e-mail address");
  if (kind === "outbox") {
    if ((env["APP_ENV"] ?? "") === "production") throw new MailConfigError("the outbox transport is refused in production: configure smtp");
    const dir = env["TWINS_MAIL_OUTBOX_DIR"] ?? ""; if (!dir.startsWith("/")) throw new MailConfigError("TWINS_MAIL_OUTBOX_DIR must be an absolute path");
    return outboxTransport(dir, from, fromName);
  }
  if (kind === "smtp") {
    const host = env["TWINS_SMTP_HOST"] ?? "", port = Number(env["TWINS_SMTP_PORT"] ?? "587"), security = env["TWINS_SMTP_SECURITY"] ?? (port === 465 ? "tls" : "starttls");
    if (!/^[A-Za-z0-9.-]{1,253}$/.test(host) || !Number.isInteger(port) || port < 1 || port > 65535) throw new MailConfigError("TWINS_SMTP_HOST / TWINS_SMTP_PORT are not valid");
    if (security !== "tls" && security !== "starttls") throw new MailConfigError("TWINS_SMTP_SECURITY must be tls or starttls");
    const user = env["TWINS_SMTP_USER"] ?? null, password = env["TWINS_SMTP_PASSWORD"] ?? null;
    if ((user === null) !== (password === null)) throw new MailConfigError("set both TWINS_SMTP_USER and TWINS_SMTP_PASSWORD, or neither");
    return smtpTransport({ host, port, security, user, password, from }, fromName);
  }
  throw new MailConfigError("TWINS_MAIL_TRANSPORT must be none, outbox or smtp");
}
