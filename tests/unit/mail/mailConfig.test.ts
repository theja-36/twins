import net from "node:net";
import { describe, expect, it } from "vitest";
import { checkMailConfig, MAIL_ENV, OWNER_MAIL_ITEMS, runMailTest } from "../../../apps/api/src/mail/config";
import { buildMessage, type MailMessage, type MailTransport } from "../../../apps/api/src/mail/transport";
import { smtpSend, SmtpError } from "../../../apps/api/src/mail/smtp";
import { main } from "../../../scripts/ops/mail-test";
import { buildAlert, createEmailSender, emailAlertSubject } from "../../../packages/alerting/src/index";

const SECRET = "s3cret-Pa55word-never-printed";
const smtpEnv = { TWINS_MAIL_TRANSPORT: "smtp", TWINS_MAIL_FROM: "alerts@twins.example.in", TWINS_SMTP_HOST: "smtp.example.in", TWINS_SMTP_USER: "alerts@twins.example.in", TWINS_SMTP_PASSWORD: SECRET, TWINS_PUBLIC_ORIGIN: "https://twins.example.in" };
const recording = (fail?: Error): MailTransport & { sent: MailMessage[] } => { const sent: MailMessage[] = []; return { kind: "smtp", sent, async send(m) { if (fail) throw fail; sent.push(m); } }; };

/** A minimal loopback SMTP server (plain, test only): records MAIL/RCPT and the message bodies. */
async function fakeSmtp(): Promise<{ port: number; data: string[]; lines: string[]; close: () => Promise<void> }> {
  const data: string[] = [], lines: string[] = [];
  const srv = net.createServer((s) => {
    let inData = false, buf = "", body = ""; s.write("220 fake ESMTP\r\n");
    s.on("data", (d) => { buf += d.toString("latin1"); let i: number;
      while ((i = buf.indexOf("\r\n")) >= 0) { const line = buf.slice(0, i); buf = buf.slice(i + 2);
        if (inData) { if (line === ".") { inData = false; data.push(body); body = ""; s.write("250 queued\r\n"); } else body += `${line}\r\n`; continue; }
        lines.push(line); const v = line.split(/[ :]/)[0]!.toUpperCase();
        if (v === "EHLO") s.write("250-fake\r\n250 8BITMIME\r\n"); else if (v === "MAIL" || v === "RCPT") s.write("250 ok\r\n"); else if (v === "DATA") { inData = true; s.write("354 go\r\n"); } else if (v === "QUIT") { s.write("221 bye\r\n"); s.end(); } else s.write("502 no\r\n"); } });
  });
  await new Promise<void>((r) => srv.listen(0, "127.0.0.1", () => r()));
  return { port: (srv.address() as net.AddressInfo).port, data, lines, close: () => new Promise((r) => srv.close(() => r())) };
}

describe("SMTP readiness: only the owner's account details are missing", () => {
  it("names exactly what is missing for SMTP, never a value", () => {
    const r = checkMailConfig({ TWINS_MAIL_TRANSPORT: "smtp", TWINS_PUBLIC_ORIGIN: "https://twins.example.in" });
    expect(r).toMatchObject({ transport: "smtp", ok: false, leavesHost: false });
    expect(r.missing.sort()).toEqual([...OWNER_MAIL_ITEMS].sort());
    expect(checkMailConfig({}, { wantSmtp: true }).missing.sort()).toEqual([...OWNER_MAIL_ITEMS].sort());
    const ok = checkMailConfig(smtpEnv);
    expect(ok).toMatchObject({ transport: "smtp", ok: true, leavesHost: true, missing: [], problems: [], accessCodeInEmail: false });
    expect(JSON.stringify(ok)).not.toContain(SECRET);
  });
  it("refuses invalid settings with fixed texts that name variables only", () => {
    expect(checkMailConfig({ ...smtpEnv, TWINS_SMTP_PORT: "99999" }).problems.join()).toContain("TWINS_SMTP_HOST / TWINS_SMTP_PORT");
    expect(checkMailConfig({ ...smtpEnv, TWINS_PUBLIC_ORIGIN: "http://twins.example.in" }).problems.join()).toContain(MAIL_ENV.publicOrigin);
    expect(checkMailConfig({ ...smtpEnv, TWINS_MAIL_ACCESS_CODE_IN_EMAIL: "maybe" }).ok).toBe(false);
    expect(checkMailConfig({ ...smtpEnv, TWINS_ALERT_EMAIL_TO: "a@b@c" }).problems.join()).toContain("TWINS_ALERT_EMAIL_TO");
    expect(checkMailConfig({ TWINS_MAIL_TRANSPORT: "outbox", APP_ENV: "production", TWINS_MAIL_FROM: "a@b.in", TWINS_MAIL_OUTBOX_DIR: "/x", TWINS_PUBLIC_ORIGIN: "https://a.in" }).problems.join()).toContain("refused in production");
    expect(checkMailConfig({ TWINS_MAIL_TRANSPORT: "pigeon" })).toMatchObject({ transport: "invalid", ok: false });
    const err = checkMailConfig({ ...smtpEnv, TWINS_SMTP_PASSWORD: undefined as never });
    expect(err.missing).toEqual(["TWINS_SMTP_PASSWORD"]);
  });
  it("the test-send sends ONE fixed notice through the transport; failures name the SMTP step and code only", async () => {
    const t = recording();
    expect(await runMailTest(smtpEnv, { to: "owner@example.in", transport: t })).toMatchObject({ outcome: "SENT", sent: true });
    expect(t.sent).toHaveLength(1); expect(t.sent[0]).toMatchObject({ to: "owner@example.in", subject: "TWINS notice: TWINS mail test", category: "SYSTEM" });
    expect(await runMailTest(smtpEnv, { to: "owner@example.in", transport: recording(new SmtpError("auth", 535)) })).toMatchObject({ outcome: "FAILED", step: "auth", code: 535 });
    expect(await runMailTest({}, { to: "owner@example.in" })).toMatchObject({ outcome: "NOT_CONFIGURED" });
    expect(await runMailTest(smtpEnv, { to: "not-an-address" })).toMatchObject({ outcome: "INVALID" });
    expect(await runMailTest({ TWINS_MAIL_TRANSPORT: "smtp" }, { to: "owner@example.in" })).toMatchObject({ outcome: "INVALID" });
  });
  it("mail-test CLI: --check exit codes; output carries names, never the password", async () => {
    const out: string[] = [];
    expect(await main(["--check"], smtpEnv, (l) => out.push(l))).toBe(0);
    expect(await main(["--check"], { TWINS_MAIL_TRANSPORT: "smtp" }, (l) => out.push(l))).toBe(2);
    expect(await main([], smtpEnv, (l) => out.push(l))).toBe(2);
    expect(out.join("\n")).not.toContain(SECRET); expect(out[1]).toContain("TWINS_SMTP_PASSWORD");
  });
  it("alert e-mail destination: WARNING/CRITICAL delivered over a (fake, loopback) SMTP server; INFO is not e-mailed; a failure is reported, not thrown", async () => {
    const srv = await fakeSmtp();
    try {
      const deliver = async (subject: string, text: string) => { await smtpSend({ host: "127.0.0.1", port: srv.port, security: "starttls", user: null, password: null, from: "alerts@twins.example.in", insecureLoopback: true, timeoutMs: 2000 }, "owner@example.in", buildMessage({ to: "owner@example.in", subject, text }, "alerts@twins.example.in", "TWINS")); };
      const sender = createEmailSender({ deliver });
      const ctx = { environment: "production", service: "scheduler", build: "abc123" };
      const crit = buildAlert({ event: "ops.telegram.channel_silent", severity: "WARNING", code: "channel_silent", summary: "Signal channel has posted nothing.", details: { ageSeconds: 3600 } }, ctx as never);
      expect(await sender.send(crit)).toBe(true);
      expect(await sender.send(buildAlert({ event: "x.info", severity: "INFO", code: "i", summary: "info", details: {} }, ctx as never))).toBe(true);
      expect(srv.data).toHaveLength(1);
      expect(srv.lines).toContain("RCPT TO:<owner@example.in>");
      expect(Buffer.from(srv.data[0]!.split("\r\n\r\n")[1]!.replace(/\r\n/g, ""), "base64").toString("utf8")).toContain("ops.telegram.channel_silent");
      expect(emailAlertSubject(crit)).toBe("[TWINS WARNING] ops.telegram.channel_silent (production)");
      expect(await createEmailSender({ deliver: async () => { throw new Error("down"); } }).send(crit)).toBe(false);
      expect(sender.label).toBe("email");
    } finally { await srv.close(); }
  });
});
