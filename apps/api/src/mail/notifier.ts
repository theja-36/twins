import type { AuthNotifier } from "@twins/auth";
import type { MailTransport } from "./transport.js";
import { render, type MailContent } from "./templates.js";

/**
 * The messages TWINS sends (D36, D43-D45; templates and new notices 25 Nov 2026). Every message is built from templates.ts: a plain-text part and an HTML alternative that say the same thing.
 * Every link is built from the configured public origin (TWINS_PUBLIC_ORIGIN), never from a request's Host header (OWASP Forgot Password Cheat Sheet). Secrets travel in the link's FRAGMENT
 * (after '#'), which a browser never sends to a server, so they cannot reach a server log or a Referer header.
 * `transport` tells the caller HOW a message left: "smtp" (handed to the SMTP server) or "outbox" (written to this server's private folder: it has NOT reached the person's inbox).
 *
 * ACCESS CODES BY E-MAIL (25 Nov 2026). The administrator always sees a new Access Code once, on screen (D52). Whether the code ALSO travels in the trader's e-mail is a setting:
 *   - outbox (local instance): yes, as before (the file stays on this computer, mode 0600);
 *   - smtp: NO unless the owner turns it on (TWINS_MAIL_ACCESS_CODE_IN_EMAIL=on) after the sending domain is verified (SPF, DKIM, DMARC). Without it, the e-mail carries the Admin ID
 *     and the Trader ID and says the administrator gives the Access Code directly. An Access Code is a password: it never crosses an unverified channel by default.
 */
export interface TraderCredentials { name: string; adminId: string; traderId: string; accessCode: string; reissue: boolean; /** D51: the administrator created the account directly (no request was made by the trader). */ created?: boolean; /** D52: when this code stops working (none: until replaced). */ expiresAt?: Date | null }
export interface Mailer extends AuthNotifier {
  readonly transport: MailTransport["kind"];
  /** Whether trader e-mails carry the Access Code itself (see above). */
  readonly accessCodeInEmail: boolean;
  /** The platform owner pre-authorized this e-mail to become an administrator (no code: the person creates their own account and confirms the address). */
  adminInvitation(to: string, i: { expiresAt: Date }): Promise<void>;
  traderCredentials(to: string, c: TraderCredentials): Promise<void>;
  requestDeclined(to: string, ctx: { kind: "TRADER" | "ADMIN" }): Promise<void>;
  /** An administrator suspended (false) or reactivated (true) this account. */
  accountStatusChanged(to: string, ctx: { active: boolean; role: "ADMIN" | "TRADER" }): Promise<void>;
  /** An important platform notice to an administrator (for example: e-mail delivery is failing). Plain facts only: never a secret. */
  systemNotice(to: string, n: { title: string; lines: string[] }): Promise<void>;
}
export interface MailerOptions { accessCodeInEmail?: boolean }
/** TWINS_MAIL_ACCESS_CODE_IN_EMAIL: "on" or "off"; unset = on for the local outbox only. Anything else refuses to start (never a silent default for a secret). */
export function accessCodeInEmailFromEnv(env: Record<string, string | undefined>, kind: MailTransport["kind"]): boolean {
  const v = (env["TWINS_MAIL_ACCESS_CODE_IN_EMAIL"] ?? "").trim();
  if (v === "") return kind === "outbox";
  if (v === "on" || v === "off") return v === "on";
  throw new Error("TWINS_MAIL_ACCESS_CODE_IN_EMAIL must be on or off");
}

const fmt = (d: Date): string => d.toLocaleString("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" }) + " IST";
const utc = (d: Date): string => `${d.toISOString().slice(0, 16).replace("T", " ")} UTC`;

export function createMailer(transport: MailTransport, publicOrigin: string, opts: MailerOptions = {}): Mailer {
  const origin = new URL(publicOrigin).origin, accessCodeInEmail = opts.accessCodeInEmail ?? transport.kind === "outbox";
  const link = (path: string, fragment: Record<string, string>): string => `${origin}${path}#${new URLSearchParams(fragment).toString()}`;
  const send = (to: string, subject: string, c: MailContent, idempotencyKey?: string): Promise<void> =>
    transport.send({ to, subject, ...render(c), category: c.category, ...(idempotencyKey ? { idempotencyKey } : {}) });
  return {
    transport: transport.kind,
    accessCodeInEmail,
    async registrationCode(to, code, ctx) {
      await send(to, `Your TWINS verification code: ${code}`, { category: "SECURITY", preheader: `Your code works once, for ${ctx.minutes} minutes.`, title: "Confirm your e-mail address",
        intro: ["Your verification code is:"], code,
        after: [`Enter it on the TWINS account page within ${ctx.minutes} minutes. It works once.`, "Never share this code: TWINS staff will never ask you for it."] });
    },
    async passwordReset(to, token, ctx) {
      await send(to, "Reset your TWINS password", { category: "PASSWORD_RESET", preheader: `The link works once, for ${ctx.minutes} minutes.`, title: "Reset your password",
        intro: ["Someone asked to reset the password of the TWINS account for this address."],
        action: { label: `To choose a new password, open this link within ${ctx.minutes} minutes (it works once)`, url: link("/reset-password", { token }) },
        after: ["Resetting signs the account out on every device. If you did not ask for this, ignore this e-mail: your password stays as it is."] });
    },
    async passwordChanged(to) {
      await send(to, "Your TWINS password was changed", { category: "SECURITY", preheader: "Other devices were signed out.", title: "Your password was changed",
        intro: ["The password of the TWINS account for this address was just changed, and other devices were signed out."],
        after: ["If this was not you, reset your password now from the sign-in page (\"Forgot password?\") and tell your administrator."] });
    },
    async duplicateRequest(to) {
      await send(to, "About your TWINS account request", { category: "ACCOUNT", preheader: "Nothing new was created.", title: "About your account request",
        intro: ["Someone asked for a TWINS account with this e-mail address. This address already has an account or a request that is waiting, so nothing new was created."],
        after: [`If you already have an account, sign in at ${origin}/login. If it was not you, you can ignore this e-mail.`] });
    },
    async adminAccountActive(to, ctx) {
      await send(to, "Your TWINS administrator account is active", { category: "ACCOUNT", preheader: "Your Admin ID is inside.", title: "Your administrator account is active",
        intro: ["Your TWINS administrator account is active."], facts: [{ label: "Admin ID", value: ctx.adminId, mono: true }],
        after: [`Sign in at ${origin}/login with your e-mail and the password you chose. Give your Admin ID to the traders who should work under you: they enter it when they ask for an account.`] });
    },
    async adminInvitation(to, i) {
      await send(to, "You are invited to administer TWINS", { category: "ACCOUNT", preheader: `The authorization expires on ${fmt(i.expiresAt)}.`, title: "You are invited to administer TWINS",
        intro: ["The TWINS platform owner has authorized this e-mail address to become an administrator."],
        action: { label: "Create your administrator account here, with this e-mail address and a password of your choice", url: link("/register", { as: "admin" }) },
        after: [`You will confirm the address with a 6-digit code; the account is then active at once. The authorization expires on ${fmt(i.expiresAt)}.`] });
    },
    async traderCredentials(to, c) {
      const head = c.reissue ? "A new Access Code was issued for your TWINS trader account. The previous code no longer works, and you were signed out everywhere." : c.created ? `Hello${c.name ? ` ${c.name}` : ""}, your administrator created a TWINS trader account for you.` : `Hello${c.name ? ` ${c.name}` : ""}, your TWINS trader account is approved and active.`;
      const subject = c.reissue ? "Your new TWINS Access Code" : c.created ? "Your TWINS trader account" : "Your TWINS trader account is approved";
      const facts = [{ label: "Admin ID", value: c.adminId, mono: true }, { label: "Trader ID", value: c.traderId, mono: true }, accessCodeInEmail ? { label: "Access Code", value: c.accessCode, mono: true } : { label: "Access Code", value: "given to you by your administrator" }];
      await send(to, subject, { category: c.reissue ? "SECURITY" : "ACCOUNT", preheader: c.reissue ? "The previous code no longer works." : "How to sign in to TWINS.", title: subject.replace(/^Your TWINS /, "Your ").replace(/^Your new TWINS /, "Your new "),
        intro: [head, `Sign in at ${origin}/login with all three:`], facts,
        after: [
          ...(c.expiresAt ? [`This Access Code works until ${utc(c.expiresAt)}; ask your administrator for a new one after that.`] : []),
          accessCodeInEmail ? "Keep the Access Code secret, like a password: anyone with all three values can sign in as you. If you lose it, ask your administrator to issue a new one."
            : "For your safety the Access Code is never sent by e-mail: your administrator gives it to you directly. Keep it secret, like a password; if you lose it, ask for a new one.",
        ] }, `trader-credentials:${c.traderId}:${c.accessCode}`);
    },
    async requestDeclined(to, ctx) {
      await send(to, "Your TWINS account request", { category: "ACCOUNT", preheader: "No account was created.", title: "Your account request",
        intro: [`Your request for a TWINS ${ctx.kind === "ADMIN" ? "administrator" : "trader"} account was not approved, so no account was created.`],
        after: [`If you think this is a mistake, contact ${ctx.kind === "ADMIN" ? "the platform owner" : "your administrator"} directly.`] });
    },
    async accountStatusChanged(to, ctx) {
      const how = ctx.role === "TRADER" ? "with your Admin ID, Trader ID and Access Code" : "with your e-mail and password";
      await send(to, ctx.active ? "Your TWINS account is active again" : "Your TWINS account was suspended", ctx.active
        ? { category: "ACCOUNT", preheader: "You can sign in again.", title: "Your account is active again", intro: ["An administrator reactivated your TWINS account."], after: [`Sign in at ${origin}/login ${how}.`] }
        : { category: "SECURITY", preheader: "You were signed out everywhere.", title: "Your account was suspended", intro: ["An administrator suspended your TWINS account, and you were signed out on every device. Nothing in your paper account was changed."],
          after: [`Contact ${ctx.role === "TRADER" ? "your administrator" : "the platform owner"} if you think this is a mistake.`] });
    },
    async systemNotice(to, n) {
      await send(to, `TWINS notice: ${n.title}`.slice(0, 200), { category: "SYSTEM", preheader: n.lines[0] ?? n.title, title: n.title, intro: n.lines.slice(0, 12) });
    },
  };
}
