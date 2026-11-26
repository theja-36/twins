/**
 * Reliable e-mail delivery and the HTML templates (owner directive of 25 Nov 2026, "Remaining tasks", Section 5). Everything runs against a local mock SMTP server on 127.0.0.1 or an
 * in-memory transport: no message leaves this computer and no provider is contacted.
 * Covered: a successful send over the wire (text + HTML parts), an authentication failure, an SMTP connection failure, retry with bounded backoff, duplicate prevention, an invalid recipient,
 * a queue (transport) failure that ends in the dead-letter list, the delivery status (no recipient, subject or body on the shared view), rate limits, template rendering and escaping,
 * the Access Code policy, and the suspension / reactivation notices from the auth service.
 */
import net from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { AuthService, hashSetupCode, memoryAuthStore, newSetupCode, normaliseOneTimeCode } from "@twins/auth";
import { classify, mailStatusView, MailDeferredError, MailRateLimitedError, maskRecipient, reliableTransport, type ReliableTransport } from "../../../apps/api/src/mail/delivery";
import { accessCodeInEmailFromEnv, createMailer } from "../../../apps/api/src/mail/notifier";
import { SmtpError } from "../../../apps/api/src/mail/smtp";
import { escapeHtml, render, renderHtml } from "../../../apps/api/src/mail/templates";
import { MailConfigError, smtpTransport, type MailMessage, type MailTransport } from "../../../apps/api/src/mail/transport";

const FROM = "no-reply@twins.example", ORIGIN = "https://twins.example.com";
const live: ReliableTransport[] = [];
afterEach(() => { for (const t of live.splice(0)) t.stop(); });
const track = (t: ReliableTransport): ReliableTransport => { live.push(t); return t; };
const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
async function until(f: () => boolean, ms = 3000): Promise<void> { const end = Date.now() + ms; while (!f()) { if (Date.now() > end) throw new Error("timed out"); await wait(10); } }

/** A minimal RFC 5321 server on 127.0.0.1: records each DATA body; can answer one verb with a chosen reply. */
async function mockSmtp(o: { reply?: { verb: string; line: string } } = {}): Promise<{ port: number; data: string[]; close: () => Promise<void> }> {
  const data: string[] = [];
  const srv = net.createServer((s) => {
    let inData = false, buf = "", body = "";
    s.write("220 mock ESMTP\r\n");
    s.on("data", (d) => {
      buf += d.toString("latin1"); let i: number;
      while ((i = buf.indexOf("\r\n")) >= 0) {
        const line = buf.slice(0, i); buf = buf.slice(i + 2);
        if (inData) { if (line === ".") { inData = false; data.push(body); body = ""; s.write("250 queued\r\n"); } else body += `${line}\r\n`; continue; }
        const verb = line.split(/[ :]/)[0]!.toUpperCase();
        if (o.reply && verb === o.reply.verb) { s.write(`${o.reply.line}\r\n`); continue; }
        if (verb === "EHLO") s.write("250-mock\r\n250 8BITMIME\r\n");
        else if (verb === "MAIL" || verb === "RCPT") s.write("250 ok\r\n");
        else if (verb === "DATA") { inData = true; s.write("354 go\r\n"); }
        else if (verb === "QUIT") { s.write("221 bye\r\n"); s.end(); }
        else s.write("502 no\r\n");
      }
    });
  });
  await new Promise<void>((r) => srv.listen(0, "127.0.0.1", () => r()));
  return { port: (srv.address() as net.AddressInfo).port, data, close: () => new Promise((r) => srv.close(() => r())) };
}
const wire = (port: number): MailTransport => smtpTransport({ host: "127.0.0.1", port, security: "starttls", user: null, password: null, from: FROM, insecureLoopback: true, timeoutMs: 1500 }, "TWINS");
/** An in-memory transport whose n-th call fails with the given errors (then succeeds). */
function scripted(failures: unknown[]): MailTransport & { calls: MailMessage[] } {
  const calls: MailMessage[] = [];
  return { kind: "smtp", calls, async send(m) { calls.push(m); const f = failures.shift(); if (f) throw f; } };
}
const decodeParts = (raw: string): { text: string; html: string } => {
  const parts = raw.split(/\r\n--twins-[0-9a-f-]+(?:--)?\r\n/);
  const pick = (type: string): string => { const p = parts.find((x) => x.startsWith(`Content-Type: ${type}`)) ?? ""; return Buffer.from(p.split("\r\n\r\n")[1]!.replace(/\r\n/g, ""), "base64").toString("utf8"); };
  return { text: pick("text/plain"), html: pick("text/html") };
};

describe("delivery over a mock SMTP server", () => {
  it("a successful send: one message, a text and an HTML part that say the same thing, status SENT; the shared status shows no recipient, subject or secret", async () => {
    const s = await mockSmtp(), t = track(reliableTransport(wire(s.port))), m = createMailer(t, ORIGIN);
    const token = `twr_${"k".repeat(43)}`;
    await m.passwordReset("jane.doe@example.com", token, { minutes: 30 }); await s.close();
    expect(s.data).toHaveLength(1);
    expect(s.data[0]).toMatch(/Content-Type: multipart\/alternative; boundary="twins-/);
    const { text, html } = decodeParts(s.data[0]!);
    expect(text).toContain(`${ORIGIN}/reset-password#token=${token}`); expect(html).toContain(`href="${ORIGIN}/reset-password#token=${token}"`);
    expect(html).toContain("Password reset"); expect(html).not.toMatch(/<img|<script|src=["']https?:/i); // no remote image, script or tracking pixel
    const st = t.status(); expect(st.counts.SENT).toBe(1); expect(st.queueDepth).toBe(0);
    expect(st.recent[0]).toMatchObject({ status: "SENT", attempts: 1, category: "PASSWORD_RESET", recipient: "j***@example.com", lastError: null });
    const shared = JSON.stringify(mailStatusView(st, m));
    for (const secret of [token, "jane.doe", "j***@example.com", "Reset your TWINS password"]) expect(shared).not.toContain(secret);
  });

  it("an invalid recipient (550 at RCPT) is permanent: one attempt, dead-lettered, never retried", async () => {
    const s = await mockSmtp({ reply: { verb: "RCPT", line: "550 5.1.1 no such user" } }), t = track(reliableTransport(wire(s.port), { baseDelayMs: 20 }));
    await expect(t.send({ to: "nobody@example.com", subject: "s", text: "t" })).rejects.toMatchObject({ name: "SmtpError", step: "rcpt_to", code: 550 });
    await wait(80); await s.close();
    const st = t.status(); expect(st.counts.DEAD_LETTER).toBe(1); expect(st.deadLetters[0]).toMatchObject({ attempts: 1, lastError: { step: "rcpt_to", code: 550, permanent: true } }); expect(st.queueDepth).toBe(0);
  });

  it("an SMTP connection failure is transient: queued (MailDeferredError), retried with backoff, dead-lettered after the last attempt", async () => {
    const closed = await mockSmtp(); const port = closed.port; await closed.close(); // nothing listens there now: connection refused
    const t = track(reliableTransport(wire(port), { maxAttempts: 3, baseDelayMs: 25, factor: 2, random: () => 0.5 }));
    await expect(t.send({ to: "a@example.com", subject: "s", text: "t" })).rejects.toBeInstanceOf(MailDeferredError);
    expect(t.status().recent[0]).toMatchObject({ status: "RETRYING", attempts: 1, lastError: { permanent: false } });
    await until(() => t.status().counts.DEAD_LETTER === 1);
    expect(t.status().deadLetters[0]).toMatchObject({ attempts: 3 }); expect(t.status().queueDepth).toBe(0);
  });

  it("a temporary refusal (451) is retried and then delivered", async () => {
    const flaky = scripted([new SmtpError("message", 451), new SmtpError("connection", null)]);
    const t = track(reliableTransport(flaky, { baseDelayMs: 15, factor: 2, random: () => 0.5 }));
    await expect(t.send({ to: "a@example.com", subject: "s", text: "t" })).rejects.toBeInstanceOf(MailDeferredError);
    await until(() => t.status().counts.SENT === 1);
    expect(flaky.calls).toHaveLength(3); expect(t.status().recent[0]).toMatchObject({ status: "SENT", attempts: 3, lastError: null });
  });
});

describe("failure classes", () => {
  it("an authentication failure (535) is permanent and dead-lettered at once; configuration and message errors too", async () => {
    const t = track(reliableTransport(scripted([new SmtpError("auth", 535)]), { baseDelayMs: 10 }));
    await expect(t.send({ to: "a@example.com", subject: "s", text: "t" })).rejects.toMatchObject({ step: "auth", code: 535 });
    expect(t.status().deadLetters[0]).toMatchObject({ attempts: 1, lastError: { step: "auth", code: 535, permanent: true } });
    expect(classify(new SmtpError("starttls_unsupported", null)).permanent).toBe(true);
    expect(classify(new MailConfigError("invalid mailbox")).permanent).toBe(true);
    expect(classify(new SmtpError("greeting_timeout", null)).permanent).toBe(false);
    expect(classify(new SmtpError("rcpt_to", 452)).permanent).toBe(false);
  });
  it("a queue (transport) failure such as an unwritable outbox is retried, then dead-lettered; the body is not kept", async () => {
    const t = track(reliableTransport(scripted([new Error("EACCES"), new Error("EACCES"), new Error("EACCES")]), { maxAttempts: 3, baseDelayMs: 10, factor: 1 }));
    await expect(t.send({ to: "a@example.com", subject: "subject-x", text: "body-secret-123" })).rejects.toBeInstanceOf(MailDeferredError);
    await until(() => t.status().counts.DEAD_LETTER === 1);
    expect(JSON.stringify(t.status())).not.toMatch(/body-secret-123|subject-x/);
  });
  it("the retry schedule is bounded: 5 attempts, 5 s x3 up to 5 minutes, with +-20 % jitter", () => {
    const t = track(reliableTransport(scripted([])));
    expect(t.status().limits).toEqual({ maxAttempts: 5, perMinute: 30, perRecipientPer10Min: 6, retrySchedule: [5_000, 15_000, 45_000, 135_000] });
    const capped = track(reliableTransport(scripted([]), { maxAttempts: 8 }));
    expect(Math.max(...capped.status().limits.retrySchedule)).toBe(300_000);
  });
});

describe("duplicates and rate limits", () => {
  it("the same message twice is ONE delivery; the same Access Code e-mail twice is one delivery too", async () => {
    const inner = scripted([]), t = track(reliableTransport(inner)), m = createMailer(t, ORIGIN);
    const msg = { to: "a@example.com", subject: "s", text: "t" };
    await t.send(msg); await t.send(msg);
    expect(inner.calls).toHaveLength(1); expect(t.status().counts.DUPLICATE).toBe(1);
    const c = { name: "Asha", adminId: "ADM-7K2Q-9ZXM", traderId: "TRD-4K7Q-9ZXM", accessCode: "ABCD-EFGH-JKMN-PQRS-TVWX-YZ23", reissue: false };
    await m.traderCredentials("t@example.com", c); await m.traderCredentials("t@example.com", c);
    expect(inner.calls).toHaveLength(2);
    await m.traderCredentials("t@example.com", { ...c, accessCode: "ZZZZ-EFGH-JKMN-PQRS-TVWX-YZ23", reissue: true }); // a NEW code is a new message
    expect(inner.calls).toHaveLength(3);
  });
  it("a recipient cannot be flooded, and the server has a ceiling; another recipient still gets mail", async () => {
    const inner = scripted([]), t = track(reliableTransport(inner, { perRecipientPer10Min: 2, perMinute: 3 }));
    await t.send({ to: "a@example.com", subject: "1", text: "1" }); await t.send({ to: "a@example.com", subject: "2", text: "2" });
    await expect(t.send({ to: "A@example.com", subject: "3", text: "3" })).rejects.toBeInstanceOf(MailRateLimitedError);
    await t.send({ to: "b@example.com", subject: "4", text: "4" });
    await expect(t.send({ to: "c@example.com", subject: "5", text: "5" })).rejects.toBeInstanceOf(MailRateLimitedError);
    expect(inner.calls).toHaveLength(3); expect(t.status().counts.RATE_LIMITED).toBe(2);
  });
});

describe("templates", () => {
  it("escape every value, draw one category band, and keep links to http(s) only", () => {
    const html = renderHtml({ category: "SECURITY", preheader: "p", title: "<b>x</b>", intro: ["Tom & \"Jerry\" <script>alert(1)</script>"], facts: [{ label: "Code", value: "<img src=x>", mono: true }] });
    expect(html).not.toContain("<script>alert"); expect(html).not.toContain("<img src=x>"); expect(html).toContain(escapeHtml("<img src=x>")); expect(html).toContain("Security");
    expect(() => renderHtml({ category: "SYSTEM", preheader: "p", title: "t", intro: [], action: { label: "x", url: "javascript:alert(1)" } })).toThrow();
    const both = render({ category: "ACCOUNT", preheader: "p", title: "Title", intro: ["Hello"], facts: [{ label: "Admin ID", value: "ADM-7K2Q-9ZXM" }] });
    expect(both.text).toContain("Admin ID:  ADM-7K2Q-9ZXM"); expect(both.text).toContain("No live trading is available."); expect(both.html).toContain("ADM-7K2Q-9ZXM");
  });
  it("four categories are told apart: account, security, password reset and system", async () => {
    const sent: MailMessage[] = [], m = createMailer({ kind: "outbox", async send(x) { sent.push(x); } }, ORIGIN);
    await m.adminAccountActive("a@example.com", { name: "", adminId: "ADM-7K2Q-9ZXM" }); await m.passwordChanged("a@example.com");
    await m.passwordReset("a@example.com", `twr_${"x".repeat(43)}`, { minutes: 30 }); await m.systemNotice("a@example.com", { title: "E-mail delivery is failing", lines: ["3 messages could not be delivered."] });
    expect(sent.map((x) => x.category)).toEqual(["ACCOUNT", "SECURITY", "PASSWORD_RESET", "SYSTEM"]);
    for (const [i, label] of ["Account", "Security", "Password reset", "System notice"].entries()) expect(sent[i]!.html).toContain(`>${label}</span>`);
  });
  it("the Access Code travels by e-mail on the local outbox only, unless the owner turns it on for SMTP", async () => {
    const c = { name: "Asha", adminId: "ADM-7K2Q-9ZXM", traderId: "TRD-4K7Q-9ZXM", accessCode: "ABCD-EFGH-JKMN-PQRS-TVWX-YZ23", reissue: false, created: true };
    const sent: MailMessage[] = [];
    const smtpLike = createMailer({ kind: "smtp", async send(x) { sent.push(x); } }, ORIGIN);
    expect(smtpLike.accessCodeInEmail).toBe(false); await smtpLike.traderCredentials("t@example.com", c);
    expect(sent[0]!.text).not.toContain(c.accessCode); expect(sent[0]!.html).not.toContain(c.accessCode); expect(sent[0]!.text).toContain("never sent by e-mail"); expect(sent[0]!.text).toContain("TRD-4K7Q-9ZXM");
    const outbox = createMailer({ kind: "outbox", async send(x) { sent.push(x); } }, ORIGIN);
    await outbox.traderCredentials("t@example.com", c); expect(sent[1]!.text).toContain(c.accessCode);
    expect(accessCodeInEmailFromEnv({}, "smtp")).toBe(false); expect(accessCodeInEmailFromEnv({}, "outbox")).toBe(true);
    expect(accessCodeInEmailFromEnv({ TWINS_MAIL_ACCESS_CODE_IN_EMAIL: "on" }, "smtp")).toBe(true);
    expect(() => accessCodeInEmailFromEnv({ TWINS_MAIL_ACCESS_CODE_IN_EMAIL: "yes" }, "smtp")).toThrow(/on or off/);
    expect(maskRecipient("jane.doe@example.com")).toBe("j***@example.com");
  });
});

describe("account notices from the auth service", () => {
  it("suspending and reactivating a trader e-mails them each time the state really changes", async () => {
    const store = memoryAuthStore(), notices: Array<{ to: string; active: boolean; role: string }> = [];
    const svc = new AuthService({ store, audit: async () => undefined, config: { scrypt: { N: 2 ** 10, r: 8, p: 1 } }, notifier: {
      async registrationCode() {}, async passwordReset() {}, async passwordChanged() {}, async duplicateRequest() {}, async adminAccountActive() {},
      async accountStatusChanged(to, ctx) { notices.push({ to, ...ctx }); },
    } });
    const c = newSetupCode(); store.setup.codeHash = hashSetupCode(normaliseOneTimeCode(c)!); store.setup.codeExpiresAt = new Date(Date.now() + 600_000);
    await svc.completeSetup({ setupCode: c, email: "owner@example.test", password: "correct horse battery staple" });
    const a = await svc.authenticate((await svc.login({ email: "owner@example.test", password: "correct horse battery staple" })).token);
    const t = await store.createUser({ email: "trader@example.test", passwordHash: "scrypt$unused", displayName: null, role: "TRADER", actorId: a.user.id });
    await svc.setActive(a.principal, t!.id, false); await svc.setActive(a.principal, t!.id, false); await svc.setActive(a.principal, t!.id, true);
    await wait(15);
    expect(notices).toEqual([{ to: "trader@example.test", active: false, role: "TRADER" }, { to: "trader@example.test", active: true, role: "TRADER" }]);
  });
});
