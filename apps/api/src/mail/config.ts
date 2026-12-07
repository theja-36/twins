import { accessCodeInEmailFromEnv, createMailer } from "./notifier.js";
import { isMailbox, loadMailTransport, MailConfigError, type MailTransport } from "./transport.js";
import { SmtpError } from "./smtp.js";

/**
 * T4 (5 Dec 2026, owner item 3 "SMTP account details"; gaps SA-13, ADM-02, ADM-03, I-12, OD-07): e-mail is READY except for the owner's SMTP account.
 * This module is the one place that says, without ever printing a value, whether the mail settings are complete and valid, and what is still missing.
 * The exact variables (each is a secret FILE of the same lower-case name on the VPS, read by the API entry script; docs/ops/EMAIL_SMTP.md):
 */
export const MAIL_ENV = {
  transport: "TWINS_MAIL_TRANSPORT",        // none (default) | outbox (never in production) | smtp
  from: "TWINS_MAIL_FROM",                  // the sender mailbox, e.g. alerts@yourdomain (owner)
  fromName: "TWINS_MAIL_FROM_NAME",         // optional display name (default TWINS)
  host: "TWINS_SMTP_HOST",                  // OWNER: the provider's submission host
  port: "TWINS_SMTP_PORT",                  // 587 (STARTTLS, default) or 465 (implicit TLS)
  security: "TWINS_SMTP_SECURITY",          // starttls | tls (default from the port)
  user: "TWINS_SMTP_USER",                  // OWNER
  password: "TWINS_SMTP_PASSWORD",          // OWNER
  accessCodeInEmail: "TWINS_MAIL_ACCESS_CODE_IN_EMAIL", // on | off (default off for smtp: Access Codes are handed over directly until SPF/DKIM/DMARC are verified)
  publicOrigin: "TWINS_PUBLIC_ORIGIN",      // https origin every e-mailed link is built from
  outboxDir: "TWINS_MAIL_OUTBOX_DIR",       // outbox only
  alertTo: "TWINS_ALERT_EMAIL_TO",          // optional: the alert relay also e-mails WARNING/CRITICAL alerts to this mailbox (scripts/ops/alert-relay.ts)
} as const;
/** The only values the owner must supply; everything else has a default or is decided already. */
export const OWNER_MAIL_ITEMS = [MAIL_ENV.host, MAIL_ENV.user, MAIL_ENV.password, MAIL_ENV.from] as const;

export interface MailConfigReport {
  transport: "none" | "outbox" | "smtp" | "invalid";
  ok: boolean;
  /** Variable NAMES that are empty but needed for SMTP (never a value). */
  missing: string[];
  /** Fixed problem texts (they name variables, never values). */
  problems: string[];
  /** True only when a message would actually leave this host (smtp). An outbox never reaches an inbox. */
  leavesHost: boolean;
  accessCodeInEmail: boolean | null;
}

const set = (env: Record<string, string | undefined>, k: string): boolean => (env[k] ?? "").trim() !== "";

/** Validates the mail settings. Never throws, never returns a value of any variable. `wantSmtp`: report what SMTP still needs even while the transport is none. */
export function checkMailConfig(env: Record<string, string | undefined>, o: { wantSmtp?: boolean } = {}): MailConfigReport {
  const kind = (env[MAIL_ENV.transport] ?? "none").trim() || "none", problems: string[] = [], missing: string[] = [];
  const smtpWanted = kind === "smtp" || o.wantSmtp === true;
  if (smtpWanted) for (const k of OWNER_MAIL_ITEMS) if (!set(env, k)) missing.push(k);
  if (smtpWanted && set(env, MAIL_ENV.from) && !isMailbox((env[MAIL_ENV.from] ?? "").trim())) problems.push(`${MAIL_ENV.from} must be one plain e-mail address`);
  if (set(env, MAIL_ENV.alertTo) && !isMailbox((env[MAIL_ENV.alertTo] ?? "").trim())) problems.push(`${MAIL_ENV.alertTo} must be one plain e-mail address`);
  if (kind !== "none") {
    const origin = env[MAIL_ENV.publicOrigin] ?? "";
    if (!/^https:\/\/[A-Za-z0-9.-]+(:\d+)?\/?$/.test(origin) && !(kind === "outbox" && /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?\/?$/.test(origin))) problems.push(`${MAIL_ENV.publicOrigin} must be the https origin of this site (every e-mailed link is built from it)`);
  }
  let t: MailTransport | null = null;
  if (kind !== "smtp" || missing.length === 0) {
    try { t = loadMailTransport(env); } catch (e) { problems.push(e instanceof MailConfigError ? e.message : "the mail settings could not be read"); }
  }
  let access: boolean | null = null;
  if (t) { try { access = accessCodeInEmailFromEnv(env, t.kind); } catch (e) { problems.push(e instanceof Error ? e.message : "invalid"); } }
  const transport = kind === "none" || kind === "outbox" || kind === "smtp" ? kind : "invalid";
  if (transport === "invalid" && !problems.length) problems.push(`${MAIL_ENV.transport} must be none, outbox or smtp`);
  return { transport, ok: problems.length === 0 && missing.length === 0 && transport !== "invalid", missing, problems, leavesHost: transport === "smtp" && t !== null, accessCodeInEmail: access };
}

export interface MailTestResult { report: MailConfigReport; sent: boolean; outcome: "CHECK_ONLY" | "SENT" | "NOT_CONFIGURED" | "INVALID" | "FAILED"; step: string | null; code: number | null }
/**
 * The test-send command's logic (scripts/ops/mail-test.ts). `--check`: validates only (no network). `--send <to>`: sends ONE fixed notice ("TWINS mail test") through the
 * configured transport exactly as the API would (templates, TLS, AUTH PLAIN). Errors name the SMTP step and reply code only. `transport` is a test seam.
 */
export async function runMailTest(env: Record<string, string | undefined>, o: { to?: string; transport?: MailTransport; now?: Date } = {}): Promise<MailTestResult> {
  const report = checkMailConfig(env);
  if (!o.to) return { report, sent: false, outcome: "CHECK_ONLY", step: null, code: null };
  if (!isMailbox(o.to)) return { report: { ...report, problems: [...report.problems, "the test recipient must be one plain e-mail address"], ok: false }, sent: false, outcome: "INVALID", step: null, code: null };
  if (report.transport === "none") return { report, sent: false, outcome: "NOT_CONFIGURED", step: null, code: null };
  if (!report.ok) return { report, sent: false, outcome: "INVALID", step: null, code: null };
  const t = o.transport ?? loadMailTransport(env);
  if (!t) return { report, sent: false, outcome: "NOT_CONFIGURED", step: null, code: null };
  const mailer = createMailer(t, env[MAIL_ENV.publicOrigin] ?? "https://localhost", { accessCodeInEmail: false });
  try {
    await mailer.systemNotice(o.to, { title: "TWINS mail test", lines: [`This is a test message from TWINS, sent at ${(o.now ?? new Date()).toISOString()}.`, "If you can read it, e-mail delivery works: password resets, account notices and alerts can reach you.", "No action is needed."] });
    return { report, sent: true, outcome: "SENT", step: null, code: null };
  } catch (e) {
    return { report, sent: false, outcome: "FAILED", step: e instanceof SmtpError ? e.step : e instanceof MailConfigError ? "message_invalid" : "transport", code: e instanceof SmtpError ? e.code : null };
  }
}
